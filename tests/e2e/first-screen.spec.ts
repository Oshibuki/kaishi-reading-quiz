import { test, expect, type Page } from '@playwright/test';
import { openApp, settings, STORAGE } from './helpers/app';
import { act, startRound, submitAnswer, WRONG_READING } from './helpers/quiz';
import { gotoView } from './helpers/nav';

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

/** 产物里的轻量索引（数据夹具：断言首页数字与可用词数用，与页面共用同一模块实例）。 */
async function deckIndex(page: Page): Promise<{ DECK_INDEX: [string, string[], number, string, string | null][] }> {
  return page.evaluate(async () => {
    const url = new URL('assets/deck-index.js', document.baseURI).href;
    return { DECK_INDEX: (await import(url)).DECK_INDEX };
  });
}

test.describe('首屏只加载轻量词表索引', () => {
  test('首页请求索引但不请求全量词表与分片', async ({ page }) => {
    const urls = trackRequests(page);
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await settled(page);

    expect(urls, '首屏应请求轻量索引').toContain('/assets/deck-index.js');
    expect(urls, '首屏不应请求全量词表（判定页才按需加载）').not.toContain('/assets/deck.js');
    expect(urls, '首屏不应请求任何词条分片').not.toContain('/assets/deck-slices/slice-');
    const deckUrls = urls.filter(
      (u) => u === '/assets/deck.js' || u === '/assets/deck-index.js'
        || u.startsWith('/assets/deck-slices/slice-'),
    );
    expect(deckUrls, '不应有别的词表请求').toEqual(['/assets/deck-index.js']);
  });

  test('首页可用词数与索引一致：统计、筛选与搜索都不需要全量词表', async ({ page }) => {
    const urls = trackRequests(page);
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const index = await deckIndex(page);
    const kanji = index.DECK_INDEX.filter(
      ([w, a]) => /[\u3400-\u9fff\uf900-\ufaff]/.test(w) && a.length <= 3 && [...w].length <= 4,
    );
    await settled(page);

    const hint = await page.locator('#opts .hint').first().innerText();
    expect(hint).toContain(`符合条件 ${kanji.length} 个词`);
    expect(urls, '首页与统计都不该请求全量词表').not.toContain('/assets/deck.js');
  });

  test('统计视图与待复习清单只用索引：浏览、搜索、翻页都不请求全量词表', async ({ page }) => {
    const urls = trackRequests(page);
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const index = await deckIndex(page);
    // 铺 55 条掌握度让列表翻得动两页：翻页只重画列表，不该触发全量词表
    const words = index.DECK_INDEX.filter(([w]) => /[\u3400-\u9fff\uf900-\ufaff]/.test(w))
      .slice(0, 55).map(([w]) => w);
    const w: Record<string, { ok: number; bad: number; last: string; streak: number }> = {};
    for (const word of words) w[word] = { ok: 1, bad: 0, last: 'ok', streak: 1 };
    await page.evaluate((entry) => {
      localStorage.setItem('kaishi-stats', JSON.stringify(entry));
    }, { v: 2, n: words.length, ok: words.length, w } as never);
    await page.reload({ waitUntil: 'load' });
    await settled(page);
    await gotoView(page, 'stats');
    await settled(page);

    // 翻页与搜索都只重画列表，不该触发全量词表
    await page.locator(act('stats-next')).click();
    await settled(page);
    await page.locator('#stats-search').fill(words[0]);
    await settled(page);
    await expect(page.locator('#stats-list table')).toBeVisible();

    expect(urls, '统计浏览全程不应请求全量词表').not.toContain('/assets/deck.js');
    expect(await page.locator('#stats-list table').count()).toBeGreaterThan(0);
  });

  test('新题音频预取：进入答题页即按索引里的首义项录音键请求', async ({ page }) => {
    const urls = trackRequests(page);
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const index = await deckIndex(page);

    await startRound(page);
    const headword = (await page.locator('#app h2.head').first().innerText()).trim();
    const row = index.DECK_INDEX.find(([w]) => w === headword);
    expect(row, '索引里应能找到当前题').toBeDefined();
    const key = row![4];
    if (key != null) {
      await expect
        .poll(() => urls.filter((u) => u === `/assets/audio/${key}.mp3`).length, {
          message: `进入答题页应预取当前题的录音 ${key}`,
          timeout: 5000,
        })
        .toBeGreaterThan(0);
    }
    expect(urls, '答题页也不该请求全量词表').not.toContain('/assets/deck.js');
  });

  test('答题判定正常：判定页出现时才按需加载全量词表，义项完整显示', async ({ page }) => {
    const urls = trackRequests(page);
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);

    await submitAnswer(page, WRONG_READING);
    // 判定页要显示义项：此时才按需加载词条分片（或回退时的全量词表）
    await expect
      .poll(
        () => urls.some((u) => u.startsWith('/assets/deck-slices/') || u === '/assets/deck.js')
          ? true
          : false,
        { message: '判定页应按需加载词条数据', timeout: 5000 },
      )
      .toBe(true);
    await settled(page);

    const headword = (await page.locator('#app h2.head').first().innerText()).trim();
    const index = await deckIndex(page);
    const row = index.DECK_INDEX.find(([w]) => w === headword);
    expect(row, '索引里应能找到判定页的词').toBeDefined();
    // 义项来自全量词表：判定页应列出读音行（首义项至少一条）
    await expect(page.locator('#app .rd-list li').first()).toBeVisible();
    expect((await page.locator('#app .kana').allInnerTexts()).length).toBeGreaterThan(0);
  });
});
