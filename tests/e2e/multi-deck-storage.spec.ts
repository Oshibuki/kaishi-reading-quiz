import { test, expect } from '@playwright/test';
import {
  openApp,
  readStored,
  STORAGE,
  V2_KEY,
  DECK_ID,
  deckKey,
  v2Stats,
  v2Session,
  v2Fsrs,
  openAppearanceMenu,
  segOption,
  type StoredSession,
  type StoredStats,
} from './helpers/app';
import { currentHeadword, deckEntry, reloadApp, startRound, submitAnswer, nextCard } from './helpers/quiz';
import { openStats, statValue } from './helpers/stats';
import { fsrsCard, fsrsWith } from './helpers/review';

/**
 * 多练习集存储与一次性迁移（spec #79 / ticket #81）：
 * - 词条身份是 (练习集ID, 规范词头)，统计、调度卡、待复习清单与会话都按练习集隔离
 * - 首次启动且 kaishi-v2 不存在时，旧裸词头键一次性迁移进 byDeck['kaishi-1.5k']
 * - 旧键保留只读不删；迁移失败（损坏数据 / 写入抛错）不影响启动
 * - 界面语言等偏好键仍全局，不进 byDeck
 *
 * 断言只走 localStorage 对外形状与页面可见数字，不读页面内部变量。
 */

const OLD_STATS: StoredStats = {
  v: 2,
  n: 12,
  ok: 7,
  w: { 私: { ok: 7, bad: 5, last: 'ok', streak: 1 } },
};

const OLD_SESSION: StoredSession = {
  phase: 'quiz',
  total: 1,
  firstOk: 0,
  Q: [['私', 0]],
  missed: [],
  last: null,
  lr: null,
};

test.describe('按练习集隔离的存储与一次性迁移', () => {
  test('首次启动把旧统计、调度卡与会话包进 kaishi-v2 的默认练习集，逐项一致', async ({ page }) => {
    const card = fsrsCard();
    await openApp(page, {
      storage: {
        [STORAGE.stats]: OLD_STATS,
        [STORAGE.session]: OLD_SESSION,
        [STORAGE.fsrs]: fsrsWith({ 私: card }),
      },
    });

    const v2 = await readStored<{ v: number; byDeck: Record<string, {
      stats: StoredStats | null;
      fsrs: { v: number; cards: Record<string, unknown> } | null;
      session: StoredSession | null;
    }> }>(page, V2_KEY);
    expect(v2, '首次启动应写出 kaishi-v2').not.toBeNull();
    const part = v2!.byDeck[DECK_ID];
    expect(part, '默认练习集 kaishi-1.5k 应在 byDeck 里').not.toBeNull();
    expect(part!.stats, '累计统计应逐项一致').toMatchObject({ n: 12, ok: 7 });
    expect(part!.stats!.w[deckKey('私')], '掌握度按复合身份归一后逐项一致').toEqual({
      ok: 7, bad: 5, last: 'ok', streak: 1,
    });
    // 启动恢复会话后照常落盘：轮次数据逐项保留（视图/计数补齐是既有行为）
    expect(part!.session, '续玩会话的轮次数据应逐项一致').toMatchObject({
      phase: 'quiz', total: 1, firstOk: 0,
      Q: [['私', 0]], missed: [], last: null, lr: null,
    });
    // 迁移是原样包裹：旧裸词头键进 byDeck 后，首次加载归一成复合身份并写回
    expect(part!.fsrs, '调度卡应逐项一致').toEqual({
      v: 1,
      cards: { [deckKey('私')]: card },
    });
  });

  test('迁移后旧键保留只读：内容不变，页面作答也不再改写它们', async ({ page }) => {
    const homeSession: StoredSession = {
      phase: 'home', total: 0, firstOk: 0, Q: [], missed: [], last: null, lr: null,
    };
    await openApp(page, {
      storage: { [STORAGE.stats]: OLD_STATS, [STORAGE.session]: homeSession },
    });
    const statsBefore = await readStored(page, STORAGE.stats);
    const sessionBefore = await readStored(page, STORAGE.session);

    await startRound(page);
    await submitAnswer(page, 'ちがうよみ');   // 答错：写掌握度与调度卡

    expect(await readStored(page, STORAGE.stats), '旧 kaishi-stats 应保留只读').toEqual(statsBefore);
    expect(await readStored(page, STORAGE.session), '旧 kaishi-session 应保留只读').toEqual(sessionBefore);
  });

  test('新键已存在时不再迁移：预置的 kaishi-v2 与旧键都保持原样', async ({ page }) => {
    const presetV2 = {
      v: 1,
      byDeck: {
        [DECK_ID]: {
          stats: { v: 2, n: 3, ok: 1, w: { [deckKey('私')]: { ok: 1, bad: 0, last: 'ok', streak: 1 } } },
          fsrs: null,
          session: null,
        },
      },
    };
    await openApp(page, {
      storage: {
        [STORAGE.stats]: OLD_STATS,
        [STORAGE.session]: OLD_SESSION,
        [V2_KEY]: presetV2,
      },
    });

    // 启动会照常写续玩会话（视图/阶段），但统计段与调度卡段不被迁移覆盖
    const v2After = await readStored(page, V2_KEY);
    expect(v2After, 'kaishi-v2 应存在').not.toBeNull();
    expect(v2After!.byDeck[DECK_ID]!.stats, '已存在的统计段不应被迁移覆盖').toEqual(presetV2.byDeck[DECK_ID]!.stats);
    expect(v2After!.byDeck[DECK_ID]!.fsrs, '已存在的调度卡段不应被迁移覆盖').toBeNull();
    expect(await readStored(page, STORAGE.stats), '旧键仍保留只读').toEqual(OLD_STATS);
    expect(await readStored(page, STORAGE.session), '旧键仍保留只读').toEqual(OLD_SESSION);
  });

  test('损坏的旧数据不阻断启动：迁移吞掉异常，页面照常首帧', async ({ page }) => {
    // 形状坏掉的旧统计（v 不是数字、w 不是对象）：迁移照常写新键，页面读回空统计
    await openApp(page, {
      storage: { [STORAGE.stats]: { v: 'oops', w: 'nope' } as unknown as StoredStats },
    });

    expect(await v2Stats(page), '损坏数据也应迁移出结构').toEqual({ v: 2, n: 0, ok: 0, w: {} });
    expect(await readStored(page, STORAGE.stats), '旧键内容原样保留').toEqual({ v: 'oops', w: 'nope' });

    // 旧键根本不是合法 JSON：迁移读回默认值包成 null，页面照常首帧、按全新结构启动
    await page.addInitScript((key: string) => {
      try { localStorage.clear(); } catch (e) { /* ignore */ }
      localStorage.setItem(key, '{oops');
    }, STORAGE.stats);
    await page.goto('/index.html', { waitUntil: 'load' });
    await expect(page.locator('html[data-booted="1"]'), '损坏 JSON 的旧键不应阻断启动')
      .toHaveAttribute('data-booted', '1');
    expect(await v2Stats(page), '迁移失败时按全新结构启动：统计段为空').toBeNull();
  });

  test('作答与答错都写复合身份键，旧键里没有这些记录', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.stats]: { v: 2, n: 0, ok: 0, w: {} } } });
    await startRound(page);
    const first = await currentHeadword(page);
    const reading = (await deckEntry(page, first)).a[0];
    await submitAnswer(page, reading);      // 答对
    await nextCard(page);
    const second = await currentHeadword(page);
    await submitAnswer(page, 'ちがうよみ'); // 答错：建调度卡

    const stats = await v2Stats(page);
    expect(stats, '作答应写进 kaishi-v2').not.toBeNull();
    expect(stats!.w[deckKey(first)], '掌握度应按复合身份记录').toEqual({
      ok: 1, bad: 0, last: 'ok', streak: 1,
    });
    expect(stats!.w[deckKey(second)], '答错同样按复合身份记录').toEqual({
      ok: 0, bad: 1, last: 'bad', streak: 0,
    });
    expect(Object.keys(stats!.w).every(k => k.startsWith(DECK_ID + '\x1f')),
      '统计键应全部是复合身份').toBe(true);

    const fsrs = await v2Fsrs(page);
    expect(fsrs, '答错应建调度卡').not.toBeNull();
    expect(fsrs!.cards[deckKey(second)], '调度卡应按同一复合身份记录').toBeTruthy();

    const old = await readStored<StoredStats>(page, STORAGE.stats);
    expect(old!.w, '旧键不应被写入复合身份记录').toEqual({});
  });

  test('默认练习集迁移后统计页数字与旧数据逐项一致', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.stats]: OLD_STATS } });
    await openStats(page);

    expect(await statValue(page, 'total'), '累计题数应与旧数据一致').toBe('12');
    expect(await statValue(page, 'correct'), '累计答对应与旧数据一致').toBe('7');
    expect(await statValue(page, 'accuracy'), '正确率应与旧数据一致').toBe('58%');
  });

  test('切换界面语言不重置统计与会话：偏好键仍全局', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.stats]: OLD_STATS, [STORAGE.session]: OLD_SESSION },
    });
    await expect(page.locator('#qf'), '旧会话应恢复到答题页').toBeVisible();
    expect(await currentHeadword(page), '恢复出旧会话当前题').toBe('私');

    const statsBefore = await v2Stats(page);
    const sessionBefore = await v2Session(page);

    // 界面语言在「外观与语言」菜单里直接选 English（三个开关已合并进菜单）
    await openAppearanceMenu(page);
    await segOption(page, 'lang', 'en').click();
    await expect(page.locator('html'), '切到英文后 <html lang> 应同步').toHaveAttribute('lang', 'en');

    expect(await v2Stats(page), '切语言不应改动按集统计').toEqual(statsBefore);
    expect(await v2Session(page), '切语言不应改动续玩会话').toEqual(sessionBefore);
    expect(await currentHeadword(page), '切语言应保留当前题目').toBe('私');
  });
});
