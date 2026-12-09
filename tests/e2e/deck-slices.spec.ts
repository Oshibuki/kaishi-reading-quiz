import { test, expect, type Page } from '@playwright/test';
import { openApp, settings, STORAGE, type StoredSession } from './helpers/app';
import { trackRequests, settled } from './helpers/request-tracking';
import { act, startRound, submitAnswer, expectQuiz, expectDone } from './helpers/quiz';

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

/** 用版本/条数不一致的合法模块替换全量词表，模拟数据漂移（版本不一致即视为不可用）。 */
async function wrongVersionFullDeck(page: Page, onRequest?: () => void): Promise<void> {
  await page.route('**/assets/deck.js', (route) => {
    onRequest?.();
    return route.fulfill({
      contentType: 'text/javascript',
      body: "export const DECK_VERSION='00000000';\nexport const DECK=[];\nexport const ALIASES={};\n",
    });
  });
}

test.describe('词条分片：判定页按需加载与双向回退', () => {
  test('启动完成标记在首次渲染后出现，刷新恢复判定页后同样置位', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await expect(page.locator('html'), '首次渲染完成后应置启动完成标记')
      .toHaveAttribute('data-booted', '1');

    await startRound(page);
    const word = (await page.locator('#app h2.head').first().innerText()).trim();
    const index = await deckIndex(page);
    const row = index.DECK_INDEX.find(([w]) => w === word)!;
    await submitAnswer(page, row[1][0]);
    await expect(page.locator('#app .verdict')).toBeVisible();
    const session: StoredSession = {
      phase: 'answer', total: 1, firstOk: 1,
      Q: [], missed: [], last: word,
      lr: { kind: 'ans', ok: true, typed: row[1][0] },
    };
    await page.evaluate(([key, value]) => localStorage.setItem(key, JSON.stringify(value)),
      [STORAGE.session, session] as const);
    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('html'), '恢复判定页渲染完成后应重新置启动完成标记')
      .toHaveAttribute('data-booted', '1');
    await expect(page.locator('#app .verdict')).toBeVisible();
  });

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

  test('全量词表版本不一致时回退分片，仍能完成一轮', async ({ page }) => {
    const urls = trackRequests(page);
    // 在全量词表被请求之前，所有分片请求都失败：强制判定页走
    // 「分片失败→全量（版本错配）→分片重试」链路；之后分片恢复，证明错配不应直接判失败。
    let sliceAttempts = 0;
    let fullRequested = false;
    await wrongVersionFullDeck(page, () => { fullRequested = true; });
    await page.route('**/assets/deck-slices/slice-*.js', (route) => {
      sliceAttempts += 1;
      if (!fullRequested) return route.abort();
      return route.continue();
    });
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 2 }) } });
    await startRound(page);

    // 全量词表版本错配：按契约回退分片，用索引读音仍能完成一轮
    const index = await deckIndex(page);
    for (let guard = 0; guard < 2; guard += 1) {
      const word = (await page.locator('#app h2.head').first().innerText()).trim();
      const row = index.DECK_INDEX.find(([w]) => w === word);
      expect(row, '索引里应能找到当前题').toBeDefined();
      await submitAnswer(page, row![1][0]);
      await page.locator(act('next')).click();
    }

    await expectDone(page);
    expect(urls, '应尝试过全量词表').toContain('/assets/deck.js');
    expect(urls.filter((u) => u.startsWith('/assets/deck-slices/slice-')).length,
      '版本错配后应回退分片').toBeGreaterThan(0);
    expect(sliceAttempts, '分片应被重试并最终成功').toBeGreaterThan(1);
  });

  test('分片与全量词表都不可用时保留当前页并给出错误提示', async ({ page }) => {
    await block(page, '**/assets/deck-slices/slice-*.js');
    await wrongVersionFullDeck(page);
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);

    const word = (await page.locator('#app h2.head').first().innerText()).trim();
    const index = await deckIndex(page);
    const row = index.DECK_INDEX.find(([w]) => w === word)!;
    // 两条数据路径都失败：判定页不出现，当前答题页保留并显示可重试提示
    await page.locator('#in').fill(row[1][0]);
    await page.locator('#in').press('Enter');
    await expect(page.locator('#app .data-error'), '数据都取不到时应给出错误提示')
      .toContainText(/词表加载失败/);
    await expect(page.locator('#app .verdict'), '不应错误进入判定页').toHaveCount(0);
    await expectQuiz(page);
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
