import { test, expect } from '@playwright/test';
import {
  openApp,
  expectHome,
  settings,
  setLanguage,
  readStored,
  uiStrings,
  cjkStrings,
  STORAGE,
  type StoredStats,
} from './helpers/app';
import {
  answerCorrectly,
  deckWords,
  expectDone,
  goHome,
  nextCard,
  reloadApp,
  startRound,
  submitAnswer,
} from './helpers/quiz';
import {
  backFromStats,
  expectStats,
  listWords,
  openStats,
  pagerButton,
  pagerStatus,
  searchWords,
  statsNumbers,
} from './helpers/stats';

const WRONG = 'ちがうよみ';

test.describe('统计页：入口与数字', () => {
  test('首页可进入统计页，看到累计与本轮数字，并能返回首页', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    await startRound(page);

    // 一轮三题：答对一题、跳过一题、答错一题
    await answerCorrectly(page);
    await nextCard(page);
    await submitAnswer(page, 's');
    await nextCard(page);
    await submitAnswer(page, WRONG);
    await nextCard(page);

    await goHome(page);
    await openStats(page);

    expect(await statsNumbers(page)).toEqual({
      // 累计作答 2 次（跳过不算作答），答对 1 次
      total: '2',
      correct: '1',
      accuracy: '50%',
      // 本轮三题，首次答对 1 题，跳过 1 次，错词被重排回本题 1 次
      'round-total': '3',
      'round-first-ok': '1',
      'round-skip': '1',
      'round-redo': '1',
    });

    await backFromStats(page);
    await expectHome(page);
  });

  test('结算页可进入统计页，并能返回结算页', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 2 }) } });
    await startRound(page);
    await answerCorrectly(page);
    await nextCard(page);
    await answerCorrectly(page);
    await nextCard(page);
    await expectDone(page);

    await openStats(page);

    expect(await statsNumbers(page)).toEqual({
      total: '2',
      correct: '2',
      accuracy: '100%',
      'round-total': '2',
      'round-first-ok': '2',
      'round-skip': '0',
      'round-redo': '0',
    });

    await backFromStats(page);
    await expectDone(page);
  });
});

test.describe('统计页的词条列表', () => {
  test('默认只列前 50 个词条，可翻页，可按词头搜索', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const words = await deckWords(page, 60);
    // 每个词的作答次数不同，排序才有确定的顺序
    const w: Record<string, { ok: number; bad: number }> = {};
    words.forEach((word, i) => { w[word] = { ok: i + 1, bad: 0 }; });
    await page.evaluate(
      (stats) => localStorage.setItem('kaishi-stats', JSON.stringify(stats)),
      { v: 2, n: 0, ok: 0, w },
    );
    await reloadApp(page);
    await openStats(page);

    // 默认第一页 50 行，作答次数多的在前
    expect(await listWords(page)).toHaveLength(50);
    expect((await listWords(page))[0], '作答次数最多的词应排在最前').toBe(words[59]);
    await expect(pagerStatus(page)).toHaveText('第 1 / 2 页');

    await pagerButton(page, 'next').click();
    expect(await listWords(page)).toHaveLength(10);
    await expect(pagerStatus(page)).toHaveText('第 2 / 2 页');

    // 搜索：只留匹配的词条，并回到第一页
    const query = words[0];
    const expected = words
      .map((word, i) => ({ word, i }))
      .filter(({ word }) => word.includes(query))
      .sort((a, b) => b.i - a.i)
      .map(({ word }) => word);
    await searchWords(page, query);
    expect(await listWords(page)).toEqual(expected);
    await expect(pagerStatus(page)).toHaveCount(0);

    // 清空搜索后回到第一页
    await searchWords(page, '');
    await expect(pagerStatus(page)).toHaveText('第 1 / 2 页');
    expect(await listWords(page)).toHaveLength(50);

    // 没有匹配时给出空状态提示
    await searchWords(page, 'zzzzz');
    expect(await listWords(page)).toEqual([]);
    await expect(page.getByText('没有匹配的词条。')).toBeVisible();
  });
});

test.describe('统计页的语言', () => {
  test('切到英文后数字不变、标签变英文，词头仍是日语且不出现中文界面文案', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.stats]: {
          v: 2,
          n: 12,
          ok: 7,
          w: { 私: { ok: 5, bad: 0 }, 連れてくる: { ok: 2, bad: 0 } },
        },
      },
    });
    await openStats(page);

    await expect(page.getByText('累计题数', { exact: true })).toBeVisible();
    await expect(page.getByText('错词重做次数', { exact: true })).toBeVisible();
    expect(await listWords(page)).toEqual(['私', '連れてくる']);
    const before = await statsNumbers(page);

    await setLanguage(page, 'en');

    expect(await statsNumbers(page), '切换语言不应改变数字').toEqual(before);
    expect(await listWords(page), '词头应保持日语原文').toEqual(['私', '連れてくる']);
    await expect(page.getByText('Questions answered', { exact: true })).toBeVisible();
    await expect(page.getByText('Redo attempts', { exact: true })).toBeVisible();

    const texts = [...(await uiStrings(page, '#app')), ...(await uiStrings(page, '#tally'))];
    expect(cjkStrings(texts), `英文模式下不应出现中文界面文案：${JSON.stringify(texts)}`).toEqual([]);
  });
});

test.describe('统计的存储结构', () => {
  test('旧结构把 w[词] 存成数字，加载后自动迁移且不丢历史数据', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        // 旧版本写下的形状：w[词] 是答对次数
        [STORAGE.stats]: { n: 12, ok: 7, w: { 私: 5, 連れて来る: 2 } },
      },
    });

    const stored = await readStored<StoredStats>(page, STORAGE.stats);
    expect(stored, '迁移后应保留累计题数与答对数').toMatchObject({ n: 12, ok: 7 });
    expect(stored?.w['私'], '旧的数字应变成答对次数，历史不丢').toEqual({ ok: 5, bad: 0 });
    expect(stored?.w['連れてくる'], '异形词应归并到规范词头').toEqual({ ok: 2, bad: 0 });
    expect(stored?.w['連れて来る'], '归并后不应留下异形词的键').toBeUndefined();

    await openStats(page);
    expect(await statsNumbers(page)).toMatchObject({
      total: '12',
      correct: '7',
      accuracy: '58%',
      'round-total': '0',
      'round-first-ok': '0',
    });

    // 迁移只做一次：刷新后仍是同一份数据
    await reloadApp(page);
    expect(await readStored<StoredStats>(page, STORAGE.stats)).toEqual(stored);
  });
});

test.describe('统计页的窄屏', () => {
  test('320px 英文模式下统计页不横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.stats]: { v: 2, n: 12, ok: 7, w: { 連れてくる: { ok: 5, bad: 0 } } },
      },
    });
    await setLanguage(page, 'en');
    await openStats(page);

    const overflow = await page.evaluate(() => {
      const doc = document.documentElement;
      return doc.scrollWidth - doc.clientWidth;
    });
    expect(overflow, '统计页在 320px 下不应超出视口宽度').toBeLessThanOrEqual(1);
  });
});

test.describe('统计的持久化', () => {
  test('刷新后累计与本轮统计仍在，统计页也能恢复', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    await startRound(page);
    await answerCorrectly(page);
    await nextCard(page);
    await submitAnswer(page, 's');
    await nextCard(page);

    const expected = {
      total: '1',
      correct: '1',
      accuracy: '100%',
      'round-total': '3',
      'round-first-ok': '1',
      'round-skip': '1',
      'round-redo': '0',
    };

    // 刷新后回到答题页，数字来自 localStorage 而不是内存
    await reloadApp(page);
    await goHome(page);
    await openStats(page);
    expect(await statsNumbers(page)).toEqual(expected);

    // 在统计页刷新：仍停在统计页，数字不变
    await reloadApp(page);
    await expectStats(page);
    expect(await statsNumbers(page)).toEqual(expected);
    await backFromStats(page);
    await expectHome(page);
  });
});
