import { test, expect, type Page } from '@playwright/test';
import { openApp, settings, STORAGE, type StoredSession } from './helpers/app';
import { act, startRound, submitAnswer, expectQuiz, expectDone } from './helpers/quiz';

/** 站点内请求的相对路径（去掉 origin），按发生顺序收集。 */
function trackRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (request) => {
    urls.push(new URL(request.url()).pathname);
  });
  return urls;
}

/** 等待网络安静：预取与按需加载都落定后请求清单才完整。 */
async function settled(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
}

/** 产物里的轻量索引（数据夹具：断言词条位置与读音用，与页面共用同一模块实例）。 */
async function deckIndex(page: Page): Promise<{ DECK_INDEX: [string, string[], number, string, string | null][] }> {
  return page.evaluate(async () => {
    const url = new URL('assets/deck-index.js', document.baseURI).href;
    return { DECK_INDEX: (await import(url)).DECK_INDEX };
  });
}

/** 某个词头在分片加载表里的片号（分片按位置与索引一一对齐）。 */
async function sliceOf(page: Page, word: string): Promise<number> {
  const index = await deckIndex(page);
  const i = index.DECK_INDEX.findIndex(([w]) => w === word);
  expect(i, '索引里应能找到词条').toBeGreaterThanOrEqual(0);
  return Math.floor(i / 250);
}

/** 阻断产物里的某类资源（分片或全量词表），模拟断网/服务失败。 */
async function block(page: Page, pattern: string): Promise<void> {
  await page.route(pattern, (route) => route.abort());
}

test.describe('词条分片：判定页按需加载与双向回退', () => {
  test('首屏不请求分片；开始一轮后只请求 1–3 个分片（预取允许）', async ({ page }) => {
    const urls = trackRequests(page);
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await settled(page);
    expect(urls, '首屏不应请求任何分片').not.toContain('/assets/deck-slices/slice-');

    await startRound(page);
    await settled(page);

    const slices = urls.filter((u) => u.startsWith('/assets/deck-slices/slice-'));
    expect(slices.length, '开始一轮后应只请求 1–3 个分片').toBeGreaterThanOrEqual(1);
    expect(slices.length, '预取只应拉当前题之后两三题的片').toBeLessThanOrEqual(3);
  });

  test('阻断全部分片时回退全量词表，仍能答对并进入判定页', async ({ page }) => {
    const urls = trackRequests(page);
    await block(page, '**/assets/deck-slices/slice-*.js');
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);

    // 正确读音从全量词表夹具读（分片已阻断，回退路径应取到它）
    const word = (await page.locator('#app h2.head').first().innerText()).trim();
    const deck = await page.evaluate(async (w) => {
      const url = new URL('assets/deck.js', document.baseURI).href;
      const { DECK } = (await import(url)) as { DECK: { w: string; a: string[] }[] };
      return DECK.find((d) => d.w === w)?.a ?? [];
    }, word);
    await submitAnswer(page, deck[0]);

    // 判定页应正常出现：义项来自回退的全量词表
    await expect(page.locator('#app .verdict'), '分片全断时应回退全量词表并进入判定页').toBeVisible();
    await expect(page.locator('#app .rd-list li').first(), '判定页义项应完整').toBeVisible();
    expect(urls, '回退路径应请求全量词表').toContain('/assets/deck.js');
    const failed = urls.filter((u) => u.startsWith('/assets/deck-slices/') && u.includes('slice-'));
    expect(failed.length, '分片应全部失败（不产生成功加载）').toBeGreaterThan(0);
  });

  test('只阻断全量词表时走分片，仍能完成一轮', async ({ page }) => {
    const urls = trackRequests(page);
    await block(page, '**/assets/deck.js');
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 2 }) } });
    await startRound(page);

    // 正确读音从轻量索引读（全量词表已阻断，不能再拿它当夹具）
    const index = await deckIndex(page);
    for (let guard = 0; guard < 2; guard += 1) {
      const word = (await page.locator('#app h2.head').first().innerText()).trim();
      const row = index.DECK_INDEX.find(([w]) => w === word);
      expect(row, '索引里应能找到当前题').toBeDefined();
      await submitAnswer(page, row![1][0]);
      await page.locator(act('next')).click();
    }

    await expectDone(page);
    expect(urls, '全量词表被阻断时不应有它的成功请求').not.toContain('/assets/deck.js');
    const slices = urls.filter((u) => u.startsWith('/assets/deck-slices/slice-'));
    expect(slices.length, '走分片路径时应请求词条分片').toBeGreaterThan(0);
  });

  test('刷新恢复到判定页：词条分片就绪后才渲染，义项完整', async ({ page }) => {
    const urls = trackRequests(page);
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);

    const word = (await page.locator('#app h2.head').first().innerText()).trim();
    const index = await deckIndex(page);
    const row = index.DECK_INDEX.find(([w]) => w === word);
    await submitAnswer(page, row![1][0]);
    await expect(page.locator('#app .verdict')).toBeVisible();

    // 把会话定格在判定页再刷新：恢复时应先加载该词的分片再第一次渲染
    const session: StoredSession = {
      phase: 'answer', total: 1, firstOk: 1,
      Q: [], missed: [], last: word,
      lr: { kind: 'ans', ok: true, typed: row![1][0] },
    };
    await page.evaluate(([key, value]) => localStorage.setItem(key, JSON.stringify(value)),
      [STORAGE.session, session] as const);
    const reloaded = trackRequests(page);
    await page.reload({ waitUntil: 'load' });

    await expect(page.locator('#app .verdict'), '刷新后应恢复到判定页').toBeVisible();
    await expect(page.locator('#app .rd-list li').first(), '判定页义项应完整').toBeVisible();
    const n = await sliceOf(page, word);
    expect(reloaded, '恢复判定页应先加载该词所在分片').toContain(`/assets/deck-slices/slice-${String(n).padStart(2, '0')}.js`);
    expect(reloaded, '走分片路径时不应回退全量词表').not.toContain('/assets/deck.js');
  });

  test('刷新恢复到结算页：错词分片就绪后才渲染', async ({ page }) => {
    const urls = trackRequests(page);
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 2 }) } });
    await startRound(page);

    // 答错一题把词放进 missed，再刷新：结算页应先加载错词的分片
    const index = await deckIndex(page);
    const wrong = (await page.locator('#app h2.head').first().innerText()).trim();
    await submitAnswer(page, 'ちがうよみ');
    await page.locator(act('next')).click();
    await expectQuiz(page);
    const second = (await page.locator('#app h2.head').first().innerText()).trim();
    const secondRow = index.DECK_INDEX.find(([w]) => w === second);
    await submitAnswer(page, secondRow![1][0]);

    const session: StoredSession = {
      phase: 'done', total: 2, firstOk: 1,
      Q: [], missed: [wrong], last: second,
      lr: { kind: 'ans', ok: true, typed: secondRow![1][0] },
    };
    await page.evaluate(([key, value]) => localStorage.setItem(key, JSON.stringify(value)),
      [STORAGE.session, session] as const);
    const reloaded = trackRequests(page);
    await page.reload({ waitUntil: 'load' });

    await expectDone(page);
    const n = await sliceOf(page, wrong);
    expect(reloaded, '恢复结算页应先加载错词所在分片')
      .toContain(`/assets/deck-slices/slice-${String(n).padStart(2, '0')}.js`);
    await settled(page);
    expect(urls, '整轮走分片路径时不应请求全量词表').not.toContain('/assets/deck.js');
  });
});
