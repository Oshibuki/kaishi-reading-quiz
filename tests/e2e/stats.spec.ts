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
  DECK_ID,
  deckKey,
  seedV2Part,
  v2Session,
  v2Stats,
  type StoredSession,
  type StoredStats,
  type WordStats,
} from './helpers/app';
import {
  answerCorrectly,
  currentHeadword,
  deckWords,
  expectDone,
  expectQuiz,
  goHome,
  nextCard,
  progress,
  reloadApp,
  resumeRound,
  startRound,
  submitAnswer,
  WRONG_READING,
} from './helpers/quiz';
import { gotoView } from './helpers/nav';
import { documentOverflow } from './helpers/layout';
import {
  challenge,
  challengeAnswerCorrectly,
  expectChallengeDone,
  startChallenge,
} from './helpers/challenge';
import {
  askClearStats,
  chartBars,
  clearCancelButton,
  clearConfirmButton,
  clearStats,
  clearStatsButton,
  expectStats,
  listHeaders,
  listWords,
  masteryRows,
  openStats,
  pagerButton,
  pagerStatus,
  statValue,
  searchWords,
  statsNumbers,
  storedMastery,
} from './helpers/stats';

test.describe('统计只有导航一个入口', () => {
  test('练习设置页不再有查看统计入口，统计只能从导航项进入', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await expectHome(page);

    await expect(page.locator('[data-act="stats"]'), '练习设置页不该再有页内统计入口').toHaveCount(0);
    await expect(page.getByText('查看统计'), '练习设置页不该再有「查看统计」文案').toHaveCount(0);
    await setLanguage(page, 'en');
    await expect(page.getByText('View stats'), '英文练习设置页也不该有统计入口').toHaveCount(0);
    await setLanguage(page, 'zh');

    // 导航项是唯一入口
    await openStats(page);
  });

  test('练习结算页不再有查看统计入口', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 1 }) } });
    await startRound(page);
    await answerCorrectly(page);
    await nextCard(page);
    await expectDone(page);

    await expect(page.locator('[data-act="stats"]'), '结算页不该再有页内统计入口').toHaveCount(0);
    await expect(page.getByText('查看统计'), '结算页不该再有「查看统计」文案').toHaveCount(0);
  });

  test('自由挑战结算页按 #94 提供「查看统计」操作，旧页内统计入口仍只有练习两处不变', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countN: 1 }),
      },
    });
    await startChallenge(page);
    await challengeAnswerCorrectly(page);
    await expectChallengeDone(page);

    // #94：结算页操作改为「再来一次 / 返回设置 / 查看统计」
    await expect(page.locator('[data-act="stats"]'), '结算页不该再有旧的页内统计入口动作').toHaveCount(0);
    await expect(
      page.locator('#ch-done [data-act="ch-stats"]'),
      '挑战结算页应提供「查看统计」操作（#94）',
    ).toBeVisible();
  });

  test('统计视图没有返回按钮，清空统计仍在，离开只能走导航项', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await openStats(page);

    await expect(page.locator('[data-act="stats-back"]'), '统计视图不该再有页内返回按钮').toHaveCount(0);
    await expect(
      page.locator('#stats').getByRole('button', { name: /^(返回|Back)$/ }),
      '统计视图不该再有「返回」按钮',
    ).toHaveCount(0);
    await expect(clearStatsButton(page), '清空统计是页内操作，应保留').toBeVisible();

    // 离开统计视图只有导航项这一条路
    await gotoView(page, 'practice');
    await expectHome(page);
    await expect(page.locator('#stats')).toHaveCount(0);
  });
});

test.describe('统计页：导航入口与数字', () => {
  test('区块自上而下按 §4.6：复习卡 → 累计/本轮 → 清单 → 掌握度 → 清空', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.fsrs]: { v: 1, cards: {} },
        [STORAGE.stats]: { v: 2, n: 4, ok: 3, w: { 私: { ok: 3, bad: 1, last: 'ok', streak: 1 } } },
      },
    });
    await openStats(page);

    const tops: Array<[string, number]> = [];
    for (const sel of [
      '#stats [data-review="entry"]',
      '#stats [data-stats="alltime"]',
      '#stats [data-stats="round"]',
      '#stats [data-review="list"]',
      '#stats [data-stats="mastery"]',
      '#stats [data-stats="clear"]',
    ]) {
      const box = await page.locator(sel).boundingBox();
      expect(box, `统计页应有区块 ${sel}`).not.toBeNull();
      tops.push([sel, box!.y]);
    }
    for (let i = 1; i < tops.length; i++) {
      expect(
        tops[i][1],
        `${tops[i][0]} 应在 ${tops[i - 1][0]} 之后（自上而下）`,
      ).toBeGreaterThan(tops[i - 1][1]);
    }
  });

  test('从首页点导航项进统计页，看到累计与本轮数字，再点「练习」回首页', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    await startRound(page);

    // 一轮三题：答对一题、跳过一题、答错一题
    await answerCorrectly(page);
    await nextCard(page);
    await submitAnswer(page, 's');
    await nextCard(page);
    await submitAnswer(page, WRONG_READING);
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

    await gotoView(page, 'practice');
    await expectHome(page);
  });

  test('结算页可进入统计页，点「练习」回到结算页', async ({ page }) => {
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

    await gotoView(page, 'practice');
    await expectDone(page);
  });
});

test.describe('统计页的条形图', () => {
  test('用条形图展示答对与答错的占比，切语言只换标签不换比例', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.stats]: { v: 2, n: 12, ok: 7, w: { 私: { ok: 7, bad: 5, last: 'ok', streak: 1 } } },
      },
    });
    await openStats(page);

    // 7/12 = 58%，5/12 = 42%
    expect(await chartBars(page)).toEqual([
      { name: 'ok', label: '答对', width: '58%', value: '58%' },
      { name: 'bad', label: '答错', width: '42%', value: '42%' },
    ]);

    await setLanguage(page, 'en');

    expect(await chartBars(page), '切语言后比例不变、标签变英文').toEqual([
      { name: 'ok', label: 'Correct', width: '58%', value: '58%' },
      { name: 'bad', label: 'Wrong', width: '42%', value: '42%' },
    ]);
    const texts = [...(await uiStrings(page, '#app')), ...(await uiStrings(page, '#tally'))];
    expect(cjkStrings(texts), `英文统计页不应出现中文：${JSON.stringify(texts)}`).toEqual([]);
  });

  test('还没有统计时条形图为 0%，清空统计后归零', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await openStats(page);
    expect(await chartBars(page)).toEqual([
      { name: 'ok', label: '答对', width: '0%', value: '0%' },
      { name: 'bad', label: '答错', width: '0%', value: '0%' },
    ]);

    await gotoView(page, 'practice');
    await startRound(page);
    await answerCorrectly(page);
    await nextCard(page);
    await goHome(page);
    await openStats(page);
    expect(await chartBars(page), '答对 1 题时全部占比在答对一侧').toEqual([
      { name: 'ok', label: '答对', width: '100%', value: '100%' },
      { name: 'bad', label: '答错', width: '0%', value: '0%' },
    ]);

    await clearStats(page);
    expect(await chartBars(page), '清空统计后条形图归零').toEqual([
      { name: 'ok', label: '答对', width: '0%', value: '0%' },
      { name: 'bad', label: '答错', width: '0%', value: '0%' },
    ]);
  });
});

test.describe('统计页的词条列表', () => {
  test('默认只列前 50 个词条，可翻页，可按词头搜索', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const words = await deckWords(page, 60);
    // 每个词的作答次数不同，排序才有确定的顺序
    const w: Record<string, { ok: number; bad: number }> = {};
    words.forEach((word, i) => { w[deckKey(word)] = { ok: i + 1, bad: 0 }; });
    await seedV2Part(page, { stats: { v: 2, n: 0, ok: 0, w }, fsrs: null, session: null });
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

    const stored = await v2Stats(page);
    expect(stored, '迁移后应保留累计题数与答对数').toMatchObject({ n: 12, ok: 7 });
    expect(stored?.w[deckKey('私')], '旧的数字应变成答对次数，历史不丢').toEqual({
      ok: 5,
      bad: 0,
      last: null,
      streak: 0,
    });
    expect(stored?.w[deckKey('連れてくる')], '异形词应归并到规范词头').toEqual({
      ok: 2,
      bad: 0,
      last: null,
      streak: 0,
    });
    expect(stored?.w[deckKey('連れて来る')], '归并后不应留下异形词的键').toBeUndefined();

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
    expect(await v2Stats(page)).toEqual(stored);
  });

  test('v2 记录缺少 last/streak 时补齐缺省值，已有值不动且迁移只写一次', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        // ticket 05 写下的形状：每词只有答对与答错
        [STORAGE.stats]: {
          v: 2,
          n: 5,
          ok: 4,
          w: { 私: { ok: 2, bad: 1 }, 学校: { ok: 1, bad: 1, last: 'ok', streak: 2 } },
        },
      },
    });

    const stored = await v2Stats(page);
    expect(stored?.w[deckKey('私')], '缺失的最近结果与连续答对应补成未知与 0').toEqual({
      ok: 2,
      bad: 1,
      last: null,
      streak: 0,
    });
    expect(stored?.w[deckKey('学校')], '已有掌握度的记录不应被重置').toEqual({
      ok: 1,
      bad: 1,
      last: 'ok',
      streak: 2,
    });

    // 幂等：补齐后再刷新，存储内容也不再变化
    await reloadApp(page);
    expect(await v2Stats(page), '补齐缺省值只应写一次').toEqual(stored);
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
    await gotoView(page, 'practice');
    await expectHome(page);
  });
});

test.describe('旧的统计返回目的地', () => {
  test('旧 kaishi-session 带着 from 字段也能加载，练习进度与原题都保留', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    const [first, second, third] = await deckWords(page, 3);

    // 旧版本进统计页时会写下「从哪来回哪去」的 from：现在不再读它
    const legacy = {
      phase: 'quiz',
      total: 3,
      firstOk: 0,
      from: 'stats',
      Q: [
        [first, 0],
        [second, 0],
        [third, 0],
      ],
      missed: [],
      last: null,
      lr: null,
    } as unknown as StoredSession;
    await seedV2Part(page, { stats: null, fsrs: null, session: legacy });

    await reloadApp(page);
    await expectQuiz(page);
    expect(await currentHeadword(page), '旧会话的当前题应被恢复').toBe(first);
    expect(await progress(page), '旧会话的练习进度不该丢').toEqual({
      done: 0,
      total: 3,
      remaining: 3,
    });

    // 带着 from 也不会把人带去统计视图：练习视图照旧
    await expect(page.locator('#stats'), '旧会话的 from 不该把人带进统计视图').toHaveCount(0);
    expect(
      await v2Session(page),
      '重新写下的会话里不再有 from 字段',
    ).not.toHaveProperty('from');
  });
});

test.describe('词条掌握度', () => {
  test('答对与答错更新对应词条的掌握度，跳过不写掌握度', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    await startRound(page);

    // 第一题答对：累计答对 1、连续答对 1、最近结果答对
    const first = await answerCorrectly(page);
    expect(await storedMastery(page, first), `「${first}」答对后应记下掌握度`).toEqual({
      ok: 1,
      bad: 0,
      last: 'ok',
      streak: 1,
    });
    await nextCard(page);

    // 第二题跳过：不写掌握度记录
    const second = await currentHeadword(page);
    await submitAnswer(page, 's');
    expect(await storedMastery(page, second), '跳过不应更新掌握度').toBeUndefined();
    await nextCard(page);

    // 第三题答错：累计答错 1、连续答对清零、最近结果为答错
    const third = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    expect(await storedMastery(page, third), `「${third}」答错后应记下答错`).toEqual({
      ok: 0,
      bad: 1,
      last: 'bad',
      streak: 0,
    });
    await nextCard(page);

    // 错词重做答对：连续答对从 0 重新累计到 1，最近结果变回答对
    expect(await currentHeadword(page), '答错的词应被重排回本轮').toBe(third);
    await answerCorrectly(page);
    expect(await storedMastery(page, third), '重做答对后连续答对应从 1 开始').toEqual({
      ok: 1,
      bad: 1,
      last: 'ok',
      streak: 1,
    });
  });

  test('跳过不改动已有记录的最近结果与连续答对', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 2 }) } });
    await startRound(page);
    const word = await currentHeadword(page);

    // 预置一条已有掌握度记录，再跳过这个词（直接写按集存储：迁移早已跑过）
    await page.evaluate(
      ([deckId, w]) => {
        const v2 = JSON.parse(localStorage.getItem('kaishi-v2') ?? '{}');
        const deck = v2.byDeck?.[deckId] ?? {};
        deck.stats = {
          v: 2, n: 4, ok: 3,
          w: { [`${deckId}\x1f${w}`]: { ok: 3, bad: 1, last: 'bad', streak: 0 } },
        };
        v2.byDeck = { ...v2.byDeck, [deckId]: deck };
        localStorage.setItem('kaishi-v2', JSON.stringify(v2));
      },
      [DECK_ID, word] as const,
    );
    await reloadApp(page);
    await expectQuiz(page);
    await submitAnswer(page, 's');

    expect(await storedMastery(page, word), '跳过不应改动已有掌握度').toEqual({
      ok: 3,
      bad: 1,
      last: 'bad',
      streak: 0,
    });
  });
});

test.describe('统计页的掌握度表格', () => {
  test('每行显示累计答对、累计答错、最近结果与连续答对', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.stats]: {
          v: 2,
          n: 9,
          ok: 6,
          w: {
            私: { ok: 5, bad: 2, last: 'bad', streak: 0 },
            連れて来る: { ok: 3, bad: 0, last: 'ok', streak: 3 },
            // ticket 05 写下的记录：只有答对与答错，最近结果未知
            学校: { ok: 1, bad: 1 },
          },
        },
      },
    });
    await openStats(page);

    expect(await masteryRows(page)).toEqual([
      { word: '私', ok: '5', bad: '2', last: '答错', streak: '0' },
      { word: '連れてくる', ok: '3', bad: '0', last: '答对', streak: '3' },
      { word: '学校', ok: '1', bad: '1', last: '—', streak: '0' },
    ]);
  });

  test('分页与搜索时掌握度仍与词条同一行', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const words = await deckWords(page, 60);
    const w: Record<string, WordStats> = {};
    words.forEach((word, i) => {
      w[deckKey(word)] = { ok: i + 1, bad: 0, last: 'ok', streak: i + 1 };
    });
    await seedV2Part(page, { stats: { v: 2, n: 0, ok: 0, w }, fsrs: null, session: null });
    await reloadApp(page);
    await openStats(page);

    // 第一页：作答次数多的在前，掌握度跟着同一行走
    const page1 = await masteryRows(page);
    expect(page1).toHaveLength(50);
    expect(page1[0]).toEqual({ word: words[59], ok: '60', bad: '0', last: '答对', streak: '60' });
    expect(page1[49]).toEqual({ word: words[10], ok: '11', bad: '0', last: '答对', streak: '11' });

    await pagerButton(page, 'next').click();
    const page2 = await masteryRows(page);
    expect(page2).toHaveLength(10);
    expect(page2[0]).toEqual({ word: words[9], ok: '10', bad: '0', last: '答对', streak: '10' });
    expect(page2[9]).toEqual({ word: words[0], ok: '1', bad: '0', last: '答对', streak: '1' });

    // 搜索：只剩匹配的词条，掌握度仍正确
    await searchWords(page, words[0]);
    expect(await masteryRows(page)).toEqual([
      { word: words[0], ok: '1', bad: '0', last: '答对', streak: '1' },
    ]);
  });

  test('掌握度列的中英文标签随语言切换，词头仍是日语', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.stats]: {
          v: 2,
          n: 6,
          ok: 4,
          w: { 私: { ok: 4, bad: 2, last: 'ok', streak: 2 } },
        },
      },
    });
    await openStats(page);

    expect(await listHeaders(page)).toEqual([
      '词条',
      '累计答对',
      '累计答错',
      '最近结果',
      '连续答对',
    ]);
    expect((await masteryRows(page))[0]).toEqual({
      word: '私',
      ok: '4',
      bad: '2',
      last: '答对',
      streak: '2',
    });

    await setLanguage(page, 'en');

    expect(await listHeaders(page)).toEqual([
      'Word',
      'Correct',
      'Wrong',
      'Last result',
      'Streak',
    ]);
    expect((await masteryRows(page))[0]).toEqual({
      word: '私',
      ok: '4',
      bad: '2',
      last: 'Correct',
      streak: '2',
    });

    const texts = [...(await uiStrings(page, '#app')), ...(await uiStrings(page, '#tally'))];
    expect(cjkStrings(texts), `英文模式下不应出现中文界面文案：${JSON.stringify(texts)}`).toEqual([]);
  });

  test('词条列带假名 ruby、最近结果是文字标签徽章（§4.6.4）', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.stats]: {
          v: 2,
          n: 9,
          ok: 6,
          w: {
            私: { ok: 5, bad: 2, last: 'bad', streak: 0 },
            // 纯假名读法与词头相同：不重复标注
            あなた: { ok: 1, bad: 1, last: 'ok', streak: 1 },
          },
        },
      },
    });
    await openStats(page);

    // 汉字词条带 ruby：词头是 rt 之外的部分，假名标在旁边
    const cell = page.locator('#stats tbody tr[data-word] th[lang="ja"]').first();
    await expect(cell.locator('ruby'), '「私」应有 ruby 假名标注').toBeVisible();
    const ruby = await cell.locator('ruby rt').first().innerText();
    expect(ruby.trim(), '假名应是词表里的读法').toBe('わたし');
    // 纯假名词条不加重复标注
    const kanaRow = page.locator('#stats tbody tr[data-word="あなた"] th[lang="ja"]');
    await expect(kanaRow.locator('ruby'), '「あなた」不该重复标注假名').toHaveCount(0);

    // 「最近结果」是文字徽章，不只靠颜色：徽章的文字就是「答错」，图标只是装饰
    const chip = page.locator('#stats tbody tr[data-word="私"] [data-mastery="last"] span').first();
    await expect(chip, '最近结果应有文字徽章').toContainText('答错');
    const chipText = await chip.evaluate((el) => {
      const clone = el.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
      return (clone.textContent ?? '').trim();
    });
    expect(chipText, '徽章去掉装饰图标后仍是完整文字标签').toBe('答错');
    // 徽章有底色（颜色通道）同时保留文字（非颜色通道）——色觉差异下信息不丢
    const chipBg = await chip.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(chipBg, '徽章应有底色以区分最近结果').not.toBe('rgba(0, 0, 0, 0)');
  });

  test('超过一页时注明默认只显示前 50 个（§4.6.4）', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const words = await deckWords(page, 60);
    const w: Record<string, WordStats> = {};
    words.forEach((word, i) => { w[deckKey(word)] = { ok: i + 1, bad: 0, last: 'ok', streak: 1 }; });
    await seedV2Part(page, { stats: { v: 2, n: 0, ok: 0, w }, fsrs: null, session: null });
    await reloadApp(page);
    await openStats(page);

    await expect(
      page.locator('#stats [data-stats="mastery-note"]'),
      '词条超过 50 个时应说明默认只显示前 50 个',
    ).toHaveText('默认显示前 50 个词条');
    expect(await listWords(page)).toHaveLength(50);

    // 只剩一页（搜索收窄）时不必再说这句话
    await searchWords(page, words[0]);
    await expect(page.locator('#stats [data-stats="mastery-note"]')).toHaveCount(0);
  });

  test('窄屏词条表变卡片列表：行标签可见、页面不横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.stats]: {
          v: 2, n: 9, ok: 6,
          w: { 私: { ok: 5, bad: 2, last: 'bad', streak: 0 } },
        },
      },
    });
    await openStats(page);

    // 单元格前的列名标签只在窄屏可见：卡片行靠它标明每一项是什么
    const label = await page
      .locator('#stats tbody td[data-mastery="ok"]')
      .evaluate((el) => getComputedStyle(el, '::before').content);
    expect(label, '窄屏应为卡片列表并显示列名标签').toContain('累计答对');

    // 表头在卡片模式下裁出可视区（读数只来自行内标签）
    const headClip = await page
      .locator('#stats thead')
      .evaluate((el) => getComputedStyle(el).clipPath);
    expect(headClip, '窄屏表头应被裁剪隐藏').toBe('inset(50%)');

    // 词条列与数字都在视口内：没有横向滚动
    expect(await documentOverflow(page), '窄屏词条表不应把页面撑出横向滚动').toBeLessThanOrEqual(1);

    // 宽屏恢复真表格：列名标签隐藏
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect
      .poll(
        async () =>
          page
            .locator('#stats tbody td[data-mastery="ok"]')
            .evaluate((el) => getComputedStyle(el, '::before').content),
        { message: '宽屏应隐藏卡片模式的列名标签' },
      )
      .not.toContain('累计答对');
  });
});

test.describe('清空统计', () => {
  test('清空入口是危险样式，点击展开警告与确认/取消（§4.6.5）', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.settings]: settings(), [STORAGE.stats]: { v: 2, n: 5, ok: 4, w: {} } },
    });
    await openStats(page);

    const trigger = clearStatsButton(page);
    await expect(trigger, '「清空统计」应是危险按钮（.btn.btn-danger）').toHaveClass(/btn-danger/);
    // 危险色取角色层 error：文字与描边同色，与标准次按钮（描边 --outline）区分开
    const look = await trigger.evaluate((el) => {
      const s = getComputedStyle(el);
      return { color: s.color, border: s.borderTopColor };
    });
    expect(look.border, '危险按钮描边应取危险色').toBe(look.color);
    const card = page.locator('#stats [data-stats="clear"]');
    await expect(card, '清空统计应有自己的区块卡片').toBeVisible();
    await expect(card, '区块标题就是「清空统计」').toContainText('清空统计');
    await expect(card.locator('[data-act="stats-clear-confirm"]'), '确认前不该出现「确认清空」').toHaveCount(0);

    // 点击展开：警告文案 + 确认清空 / 取消，全部在统计页内完成（沿用 askClear 流程）
    await askClearStats(page);
    await expect(
      page.locator('#stats .confirm'),
      '确认区应给出清空后果的警告',
    ).toContainText('清空后累计统计与词条掌握度都会归零');
    const confirm = clearConfirmButton(page);
    await expect(confirm, '「确认清空」也应是危险按钮').toHaveClass(/btn-danger/);
    await expect(clearCancelButton(page), '「取消」应是普通按钮').not.toHaveClass(/btn-danger/);

    await clearCancelButton(page).click();
    await expect(clearConfirmButton(page), '取消后确认区收起').toHaveCount(0);
    await expect(clearStatsButton(page), '取消后入口仍在').toBeVisible();
    expect(await statValue(page, 'total'), '取消后累计不变').toBe('5');
  });

  test('清空需要二次确认，取消后统计不变', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.stats]: {
          v: 2,
          n: 5,
          ok: 4,
          w: { 私: { ok: 4, bad: 1, last: 'ok', streak: 2 } },
        },
      },
    });
    await openStats(page);
    const numbersBefore = await statsNumbers(page);
    const rowsBefore = await masteryRows(page);
    const storedBefore = await v2Stats(page);

    // 第一下只是要求确认：统计这时还没被清掉
    await askClearStats(page);
    expect(await statsNumbers(page), '确认前不应清空累计').toEqual(numbersBefore);
    expect(await masteryRows(page), '确认前不应清空掌握度').toEqual(rowsBefore);

    await clearCancelButton(page).click();
    await expect(clearConfirmButton(page), '取消后确认区应消失').toHaveCount(0);
    expect(await statsNumbers(page), '取消后累计不变').toEqual(numbersBefore);
    expect(await masteryRows(page), '取消后掌握度不变').toEqual(rowsBefore);
    expect(await v2Stats(page), '取消后存储不变').toEqual(storedBefore);
  });

  test('确认后清空累计与掌握度，不影响当前会话、当前题目与设置', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    await startRound(page);
    await answerCorrectly(page);
    await nextCard(page);
    const word = await currentHeadword(page);
    await goHome(page);

    await openStats(page);
    const sessionBefore = await v2Session(page);
    expect(sessionBefore?.Q.length, '此时会话里应还剩两题').toBe(2);

    await clearStats(page);

    expect(await statsNumbers(page), '累计答对答错应归零，正确率变成占位符').toMatchObject({
      total: '0',
      correct: '0',
      accuracy: '—',
    });
    expect(await masteryRows(page), '清空后不应留下词条掌握度').toEqual([]);
    await expect(page.getByText('还没有统计数据。')).toBeVisible();
    expect(await v2Stats(page), '存储里只留空的统计结构').toEqual({
      v: 2,
      n: 0,
      ok: 0,
      w: {},
    });

    // 清空只动统计：会话与设置原封不动
    expect(await v2Session(page), '清空统计不应改动会话').toEqual(
      sessionBefore,
    );
    expect(await readStored(page, STORAGE.settings), '清空统计不应改动设置').toEqual(
      settings({ count: 3 }),
    );

    // 回到首页仍能继续上一轮，且还是原来那道题
    await gotoView(page, 'practice');
    await expectHome(page);
    await resumeRound(page);
    expect(await currentHeadword(page), '清空统计不应改变当前题目').toBe(word);
  });
});

test.describe('统计页清空确认的语言', () => {
  test('英文模式下清空入口与确认区不出现中文文案', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.stats]: { v: 2, n: 3, ok: 2, w: { 私: { ok: 2, bad: 1, last: 'ok', streak: 1 } } },
      },
    });
    await setLanguage(page, 'en');
    await openStats(page);

    await expect(clearStatsButton(page)).toHaveText('Clear stats');
    await askClearStats(page);
    await expect(clearConfirmButton(page)).toHaveText('Clear everything');
    await expect(clearCancelButton(page)).toHaveText('Cancel');

    const texts = [...(await uiStrings(page, '#app')), ...(await uiStrings(page, '#tally'))];
    expect(cjkStrings(texts), `英文模式下不应出现中文界面文案：${JSON.stringify(texts)}`).toEqual([]);

    await clearCancelButton(page).click();
    await expect(clearConfirmButton(page)).toHaveCount(0);
  });
});

test.describe('掌握度表格的数据规模', () => {
  test('1476 条词条时默认只渲染一页（50 行）', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    // 用词表铺满 1476 条掌握度（DECK 是测试夹具，见 helpers/quiz.ts）
    const total = await page.evaluate(async (deckId) => {
      const { DECK } = (await import(new URL('assets/deck.js', document.baseURI).href)) as {
        DECK: { w: string }[];
      };
      const w: Record<string, { ok: number; bad: number; last: string; streak: number }> = {};
      DECK.forEach((entry, i) => {
        w[`${deckId}\x1f${entry.w}`] = { ok: (i % 5) + 1, bad: i % 2, last: i % 2 ? 'bad' : 'ok', streak: i % 3 };
      });
      const v2 = JSON.parse(localStorage.getItem('kaishi-v2') ?? '{}');
      const deck = v2.byDeck?.[deckId] ?? {};
      deck.stats = { v: 2, n: 0, ok: 0, w };
      v2.byDeck = { ...v2.byDeck, [deckId]: deck };
      localStorage.setItem('kaishi-v2', JSON.stringify(v2));
      return DECK.length;
    }, DECK_ID);
    expect(total, '构建产物应包含 1476 个词条').toBe(1476);

    await reloadApp(page);
    await openStats(page);

    expect(await masteryRows(page), '默认只渲染一页').toHaveLength(50);
    await expect(pagerStatus(page)).toHaveText('第 1 / 30 页');
  });
});
