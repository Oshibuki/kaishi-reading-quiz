import { test, expect } from '@playwright/test';
import {
  cjkStrings,
  deckKey,
  DECK_ID,
  expectHome,
  openApp,
  readStored,
  seedV2Part,
  setLanguage,
  settings,
  STORAGE,
  tally,
  uiStrings,
  V2_KEY,
  v2Session,
  v2Stats,
  type StoredSession,
  type StoredStats,
} from './helpers/app';
import {
  acceptedReadings,
  currentHeadword,
  deckWords,
  dropCurrent,
  expectDone,
  expectQuiz,
  goHome,
  nextCard,
  progress,
  reloadApp,
  resumeLabel,
  startRound,
  submitAnswer,
  verdict,
  WRONG_READING,
} from './helpers/quiz';
import { expectStats, openStats, statsNumbers } from './helpers/stats';
import {
  challenge,
  challengeAnswerCorrectly,
  challengeAnswerWrong,
  challengeEntry,
  challengeForm,
  challengeNumbers,
  challengeProgress,
  challengeReason,
  expectChallengeDone,
  expectChallengeForm,
  expectChallengeQuiz,
  endChallenge,
  remainingTime,
  secondsOf,
  startChallenge,
} from './helpers/challenge';
import { overflowAt, WIDTHS } from './helpers/layout';
import { expectCurrentView, gotoView } from './helpers/nav';

test.describe('自由挑战：入口与结束条件设置', () => {
  test('自由挑战是独立视图，默认按题数结束，可以开始连续答题', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    // 条件表单不再挂在练习设置页底部
    await expectHome(page);
    await expect(page.locator('#ch-opts'), '练习设置页不该再有挑战条件表单').toHaveCount(0);

    await expectChallengeForm(page);
    await expect(challengeForm(page, 'countOn'), '默认设好题数条件').toBeChecked();
    await expect(challengeForm(page, 'countN')).toHaveValue('20');
    await expect(challengeForm(page, 'timeOn')).not.toBeChecked();
    await expect(challengeForm(page, 'accOn')).not.toBeChecked();

    await startChallenge(page);
    expect(await challengeProgress(page)).toEqual({ answered: 0, correct: 0 });
    await expect(page.locator('#app [data-chal="conditions"]')).toContainText('20');
  });

  test('一项结束条件都不设时不能开始，勾选后才能开始', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countOn: false }),
      },
    });
    await gotoView(page, 'challenge');

    await expect(challengeEntry(page), '没有结束条件时开始按钮应不可用').toBeDisabled();
    await expect(page.locator('#ch-need'), '应提示至少设置一项结束条件').toBeVisible();

    await challengeForm(page, 'countOn').check();
    await expect(challengeEntry(page)).toBeEnabled();
    await startChallenge(page);
  });

  test('复用首页的筛选与出题顺序：第一题与轮次练习相同', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings({ order: 'freq', count: 5 }),
        [STORAGE.challenge]: challenge(),
      },
    });

    await startRound(page);
    const roundFirst = await currentHeadword(page);
    await goHome(page);
    await expectHome(page);

    await startChallenge(page);
    expect(await currentHeadword(page), '自由挑战应沿用首页的出题顺序').toBe(roundFirst);
  });

  test('未勾选的结束条件输入框禁用且变灰，勾选后可用（#94）', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countOn: true, timeOn: false, accOn: false }),
      },
    });
    await gotoView(page, 'challenge');

    // 题数已勾选：输入框可用
    await expect(challengeForm(page, 'countN')).toBeEnabled();
    // 时长与正确率未勾选：输入框禁用
    await expect(challengeForm(page, 'timeMin'), '未勾选的时长输入框应禁用').toBeDisabled();
    await expect(challengeForm(page, 'accPct'), '未勾选的正确率输入框应禁用').toBeDisabled();

    // 禁用态变灰：文字取弱化前景，底色不再是卡片表面；启用项仍是卡片表面
    const graying = await page.evaluate(() => {
      const pick = (name: string) => {
        const el = document.querySelector<HTMLInputElement>(`#ch-opts input[name="${name}"]`);
        if (!el) throw new Error(`缺少输入框 ${name}`);
        const cs = getComputedStyle(el);
        return { color: cs.color, bg: cs.backgroundColor, disabled: el.disabled };
      };
      return { on: pick('countN'), off: [pick('timeMin'), pick('accPct')] };
    });
    expect(graying.on.disabled, '题数输入框不应禁用').toBe(false);
    expect(graying.on.bg, '启用输入框应为卡片表面色').toBe('rgb(255, 255, 255)');
    for (const off of graying.off) {
      expect(off.disabled, '未勾选输入框应禁用').toBe(true);
      expect(off.color, '禁用输入框文字应变灰（弱化前景）').toBe('rgb(121, 108, 115)');
      expect(off.bg, '禁用输入框底色应离开卡片表面（灰底）').not.toBe('rgb(255, 255, 255)');
    }

    // 勾选后立刻可用、恢复常规配色
    await challengeForm(page, 'timeOn').check();
    await expect(challengeForm(page, 'timeMin')).toBeEnabled();
  });

  test('底部固定栏显示条件摘要与开始按钮；一项未勾时提示「至少设置一项」且开始禁用（#94）', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countOn: true, countN: 30, timeOn: false, accOn: false }),
      },
    });
    await gotoView(page, 'challenge');

    const bar = page.locator('#ch-opts .action-bar');
    await expect(bar, '条件表单应有底部固定操作栏').toBeVisible();
    await expect(bar.locator('.bar-sum'), '摘要应列出题数条件').toContainText('30');
    await expect(bar.locator('[data-act="ch-start"]'), '操作栏里应有开始按钮').toBeEnabled();

    // 取消唯一勾选：摘要改为「至少设置一项」，开始按钮禁用
    await challengeForm(page, 'countOn').uncheck();
    await expect(bar.locator('.bar-sum'), '没有条件时摘要应提示至少设置一项').toContainText('至少设置一项');
    await expect(challengeEntry(page)).toBeDisabled();

    // 重新勾选一项：恢复
    await challengeForm(page, 'accOn').check();
    await expect(bar.locator('.bar-sum')).toContainText('正确率');
    await expect(challengeEntry(page)).toBeEnabled();
  });

  test('词条范围与练习设置共用：挑战页改动写回练习设置（#94）', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings({ kanji: true, maxRead: true, maxLen: true }),
        [STORAGE.challenge]: challenge(),
      },
    });
    await gotoView(page, 'challenge');

    const scope = page.locator('#ch-opts [name="kanji"]');
    await expect(scope, '挑战页应有词条范围筛选（与练习共用）').toBeChecked();
    await scope.uncheck();

    expect(
      await readStored(page, STORAGE.settings),
      '挑战页取消「只含汉字的词」应写回练习设置',
    ).toMatchObject({ kanji: false, maxRead: true, maxLen: true });

    await gotoView(page, 'practice');
    await expectHome(page);
    await expect(page.locator('#opts [name="kanji"]'), '练习设置应同步取消勾选').not.toBeChecked();
  });
});

test.describe('自由挑战：结束条件', () => {
  test('题数条件：答满设定题数自动结算', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countN: 2 }),
      },
    });
    await startChallenge(page);

    await challengeAnswerCorrectly(page);
    expect((await verdict(page)).kind).toBe('ok');
    await nextCard(page);
    expect(await challengeProgress(page)).toEqual({ answered: 1, correct: 1 });

    // 第二题答完即达到题数条件，无需再点一次
    await challengeAnswerCorrectly(page);
    await expectChallengeDone(page);

    expect(await challengeNumbers(page)).toMatchObject({
      total: '2',
      ok: '2',
      bad: '0',
      skip: '0',
      accuracy: '100%',
    });
    expect(await challengeReason(page)).toContain('2');
  });

  test('正确率条件：达到设定正确率自动结算，未达到则继续', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countOn: false, accOn: true, accPct: 70 }),
      },
    });
    await startChallenge(page);

    // 0% < 70%：不应结束
    await challengeAnswerWrong(page);
    expect((await verdict(page)).kind).toBe('bad');
    await expect(page.locator('#ch-done'), '正确率还没到条件，不应结算').toHaveCount(0);
    await nextCard(page);

    // 50%、67%：仍不够
    await challengeAnswerCorrectly(page);
    await nextCard(page);
    await challengeAnswerCorrectly(page);
    await nextCard(page);
    await expect(page.locator('#ch-done')).toHaveCount(0);

    // 75% ≥ 70%，但只有 4 题样本：样本不足时先不结算
    await challengeAnswerCorrectly(page);
    await expect(page.locator('#ch-done'), '样本不足 5 题时不应按正确率结算').toHaveCount(0);
    await nextCard(page);

    // 第 5 题答对：80% ≥ 70% 且样本够了，自动结算
    await challengeAnswerCorrectly(page);
    await expectChallengeDone(page);

    expect(await challengeNumbers(page)).toMatchObject({
      total: '5',
      ok: '4',
      bad: '1',
      accuracy: '80%',
    });
    expect(await challengeReason(page)).toContain('70');
  });

  test('正确率条件需要足够样本：第 1 题答对不会立即结束挑战', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countOn: false, accOn: true, accPct: 90 }),
      },
    });
    await startChallenge(page);

    // 1/1 = 100% ≥ 90%，但一题的样本不足以判断正确率
    await challengeAnswerCorrectly(page);
    expect((await verdict(page)).kind).toBe('ok');
    await expect(page.locator('#ch-done'), '只答了 1 题就按正确率结束，样本太少').toHaveCount(0);
    await nextCard(page);
    expect(await challengeProgress(page)).toEqual({ answered: 1, correct: 1 });

    // 继续答到 5 题：100% ≥ 90%，这时才结算
    for (let answered = 2; answered <= 5; answered += 1) {
      await challengeAnswerCorrectly(page);
      if (answered === 5) break;
      await expect(page.locator('#ch-done'), `${answered} 题时样本仍不足`).toHaveCount(0);
      await nextCard(page);
    }
    await expectChallengeDone(page);
    expect(await challengeNumbers(page)).toMatchObject({
      total: '5',
      ok: '5',
      bad: '0',
      accuracy: '100%',
    });
  });

  test('时间条件：到时即使没有交互也会结算，之后按键不会继续出题', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countOn: false, timeOn: true, timeSec: 2 }),
      },
    });
    await startChallenge(page);
    await remainingTime(page);

    // 完全不输入、不点击，只等页面的计时结束
    await expectChallengeDone(page);

    expect(await challengeNumbers(page)).toMatchObject({ total: '0', ok: '0' });
    expect(await challengeReason(page)).toMatch(/时间到|Time is up/);

    await page.keyboard.press('Enter');
    await expectChallengeDone(page);
    await expect(page.locator('#in'), '结算后不应再出现答题输入框').toHaveCount(0);
  });

  test('随时可以手动结束，答题视图里也能结束', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countN: 200 }),
      },
    });
    await startChallenge(page);

    await challengeAnswerCorrectly(page);
    await expect(page.locator('#app .verdict')).toBeVisible();

    await endChallenge(page);
    expect(await challengeNumbers(page)).toMatchObject({ total: '1', ok: '1', bad: '0' });
    expect(await challengeReason(page)).toMatch(/手动|ended/);
  });

  test('进行中：顶部统计+倒计时+剩余进度条+「结束条件…·剩余…」行（#94）', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countN: 30, timeOn: true, timeSec: 300 }),
      },
    });
    await startChallenge(page);

    await expect(page.locator('#app [data-chal="progress"]')).toContainText('已答 0 题');
    await expect(page.locator('#app [data-chal="remaining"]')).toBeVisible();

    // 剩余进度条：按剩余题数推进
    const bar = page.locator('#app [data-chal="bar"]');
    await expect(bar, '进行中的剩余进度条').toBeVisible();
    await expect(bar).toHaveAttribute('role', 'progressbar');
    await expect(bar).toHaveAttribute('aria-valuenow', '30');
    await expect(bar).toHaveAttribute('aria-valuemax', '30');

    // 「结束条件:… · 剩余 …」行同时给出条件与剩余量
    await expect(page.locator('#app [data-chal="conditions"]')).toContainText('结束条件');
    await expect(page.locator('#app [data-chal="left"]')).toContainText('剩余 30 题');

    // 答一题后剩余量跟着减
    await challengeAnswerCorrectly(page);
    await nextCard(page);
    await expect(page.locator('#app [data-chal="bar"]')).toHaveAttribute('aria-valuenow', '29');
    await expect(page.locator('#app [data-chal="left"]')).toContainText('剩余 29 题');
  });

  test('「结束挑战」是危险描边按钮，与「提交」明显区分（#94）', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countN: 200 }),
      },
    });
    await startChallenge(page);

    const endBtn = page.locator('#ch-end-btn');
    await expect(endBtn, '答题页应有独立的结束挑战按钮').toBeVisible();
    await expect(endBtn).toHaveClass(/btn-danger/);
    const compare = await page.evaluate(() => {
      const end = document.querySelector<HTMLElement>('#ch-end-btn')!;
      const submit = document.querySelector<HTMLElement>('#qf .btn.primary')!;
      const ce = getComputedStyle(end);
      const cs = getComputedStyle(submit);
      return {
        endBorder: ce.borderTopColor,
        endFill: ce.backgroundColor,
        submitFill: cs.backgroundColor,
        endIsPrimary: end.classList.contains('primary'),
        endHeight: end.getBoundingClientRect().height,
      };
    });
    // 提交是实心主色填充；结束挑战是描边（表面色底），二者填充不同
    expect(compare.endIsPrimary, '结束挑战不应是实心主按钮').toBe(false);
    expect(compare.endFill, '结束挑战是描边按钮：底色不是提交的实心填充').not.toBe(compare.submitFill);
    // 四主题 --error 与 --primary 同值：危险感由「描边 vs 实心 + 位置独立」表达，色值仍取错误角色令牌
    expect(compare.endBorder, '结束挑战描边取 --error 角色令牌').toBe('rgb(204, 49, 103)');
    expect(compare.endHeight, '结束挑战最小高度 44px').toBeGreaterThanOrEqual(44);

    // 判定页（答案视图）里同样是危险描边样式
    await challengeAnswerCorrectly(page);
    const verdictEnd = page.locator('.answer .nav [data-act="ch-end"]');
    await expect(verdictEnd, '判定页仍提供结束挑战').toBeVisible();
    const vc = await verdictEnd.evaluate((el) => getComputedStyle(el).borderTopColor);
    expect(vc, '判定页的结束挑战描边同样取 --error').toBe('rgb(204, 49, 103)');
  });

  test('结果页：六数字+结束原因+计入说明+再来一次/返回设置/查看统计（#94）', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countN: 200, accOn: false }),
      },
    });
    await startChallenge(page);
    await challengeAnswerCorrectly(page);
    await nextCard(page);
    await challengeAnswerWrong(page);
    await nextCard(page);
    await page.locator('#in').fill('s');
    await page.locator('#in').press('Enter');
    await endChallenge(page);

    // 六数字：题数 3、答对 1、答错 1、跳过 1、正确率 33%、用时 mm:ss
    const nums = await challengeNumbers(page);
    expect(nums).toMatchObject({ total: '3', ok: '1', bad: '1', skip: '1', accuracy: '33%' });
    expect(nums.elapsed, '用时应为 mm:ss 形态').toMatch(/\d+:\d{2}$/);
    await expect(page.locator('#ch-done [data-chal="reason"]')).toBeVisible();

    // 计入说明
    await expect(page.locator('#ch-done .ch-note'), '结算页应说明结果计入与不保存进度').toContainText('不保存进度');

    // 三个操作都在
    await expect(page.locator('#ch-done [data-act="ch-start"]')).toBeVisible();
    await expect(page.locator('#ch-done [data-act="ch-setup"]')).toBeVisible();
    await expect(page.locator('#ch-done [data-act="ch-stats"]')).toBeVisible();

    // 查看统计：切到统计视图；累计只计有作答的两题（跳过不进累计，既有契约）
    await page.locator('#ch-done [data-act="ch-stats"]').click();
    await expectCurrentView(page, 'stats');
    await expect(tally(page)).toHaveText('累计 2 题 · 正确率 50%');

    // 返回设置：回到挑战条件表单，挑战状态清空
    await gotoView(page, 'challenge');
    await page.locator('#ch-done [data-act="ch-setup"]').click();
    await expect(page.locator('#ch-opts'), '返回设置应回到条件表单').toBeVisible();
    await expect(page.locator('#ch-done')).toHaveCount(0);

    // 再来一次：直接从表单开新的一局
    await startChallenge(page);
    expect(await challengeProgress(page)).toEqual({ answered: 0, correct: 0 });
  });

  test('跳过也计入本次统计，答案视图里同样可以结束', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countN: 200 }),
      },
    });
    await startChallenge(page);

    await page.locator('#in').fill('s');
    await page.locator('#in').press('Enter');
    expect((await verdict(page)).kind).toBe('skip');

    await endChallenge(page);
    expect(await challengeNumbers(page)).toMatchObject({
      total: '1',
      ok: '0',
      bad: '0',
      skip: '1',
      accuracy: '0%',
    });
  });
});

test.describe('自由挑战：统计与续玩会话', () => {
  test('挑战结果计入累计统计与词条掌握度，统计页本轮显示本次挑战', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countN: 2 }),
      },
    });
    await startChallenge(page);

    const okWord = await challengeAnswerCorrectly(page);
    await nextCard(page);
    const badWord = await challengeAnswerWrong(page);
    await expectChallengeDone(page);

    await expect(tally(page)).toHaveText('累计 2 题 · 正确率 50%');
    const stats = await v2Stats(page);
    expect(stats).toMatchObject({ n: 2, ok: 1 });
    expect(stats?.w[deckKey(okWord)], '答对的词条应记入掌握度').toEqual({
      ok: 1,
      bad: 0,
      last: 'ok',
      streak: 1,
    });
    expect(stats?.w[deckKey(badWord)], '答错的词条应记入掌握度').toEqual({
      ok: 0,
      bad: 1,
      last: 'bad',
      streak: 0,
    });

    await openStats(page);
    expect(await statsNumbers(page)).toMatchObject({
      total: '2',
      correct: '1',
      accuracy: '50%',
      'round-total': '2',
      'round-first-ok': '1',
      'round-skip': '0',
      'round-redo': '0',
    });

    await gotoView(page, 'challenge');
    await expectChallengeDone(page);
  });

  test('挑战进行中在练习里作答会写进 kaishi-session，刷新后练习进度保留', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings({ count: 3 }),
        [STORAGE.challenge]: challenge({ countN: 200 }),
      },
    });

    await startRound(page);
    expect(await progress(page), '刚开一轮时应一题未答').toEqual({
      done: 0,
      total: 3,
      remaining: 3,
    });

    // 挑战跑起来之后回到练习答一题：这一笔也得落盘，否则刷新就丢进度
    await startChallenge(page);
    await gotoView(page, 'practice');
    await expectQuiz(page);
    await submitAnswer(page, 's');
    await nextCard(page);

    const saved = await v2Session(page);
    expect(
      saved?.Q.length,
      `挑战进行中练习作答也应写进 kaishi-session，实际剩余题数：${saved?.Q.length}`,
    ).toBe(2);
    expect(
      saved,
      `会话应记下当前视图与练习本轮进度，实际：${JSON.stringify(saved)}`,
    ).toMatchObject({ view: 'practice', phase: 'quiz', total: 3, skip: 1 });

    await reloadApp(page);
    await expectCurrentView(page, 'practice');
    await expectQuiz(page);
    expect(await progress(page), '刷新后练习进度应保留').toEqual({
      done: 1,
      total: 3,
      remaining: 2,
    });
  });

  test('挑战进行中切到统计后刷新，仍停在统计视图', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countN: 200 }),
      },
    });

    await startChallenge(page);
    await openStats(page);

    const saved = await v2Session(page);
    expect(
      saved?.view,
      `挑战进行中切视图也要把当前视图落盘，实际 kaishi-session.view：${saved?.view}`,
    ).toBe('stats');

    await reloadApp(page);
    await expectCurrentView(page, 'stats');
    await expectStats(page);
  });

  test('不写入也不覆盖 kaishi-session，已有的续玩进度保持原样', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    const [first, second] = await deckWords(page, 2);
    const seeded: StoredSession = {
      phase: 'home',
      total: 4,
      firstOk: 1,
      Q: [
        [first, 0],
        [second, 0],
      ],
      missed: [],
      last: null,
      lr: null,
    };
    await seedV2Part(page, { stats: null, fsrs: null, session: seeded });
    await reloadApp(page);

    const before = await v2Session(page);
    await expect(page.locator('#app .resume-card'), '应出现续玩卡').toBeVisible();
    await expect(page.locator('#app .resume-progress')).toHaveText('已完成 2 / 4 题');
    await expect(resumeLabel(page)).toHaveText('继续上一轮');

    await startChallenge(page);
    // 挑战期间的一个快照：此后挑战不再写会话，结束时应当一字不差
    const during = await v2Session(page);
    expect(
      { Q: during?.Q, total: during?.total, firstOk: during?.firstOk },
      '进挑战视图不应动到已有的续玩进度',
    ).toEqual({ Q: before?.Q, total: before?.total, firstOk: before?.firstOk });

    await challengeAnswerCorrectly(page);
    await nextCard(page);
    await challengeAnswerWrong(page);
    await endChallenge(page);

    expect(await v2Session(page), '挑战不应改写续玩会话').toEqual(
      during,
    );
  });

  test('挑战期间切走与到点都不动轮次进度，只更新当前视图', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    const [first, second] = await deckWords(page, 2);
    const seeded: StoredSession = {
      phase: 'home',
      total: 4,
      firstOk: 1,
      Q: [
        [first, 0],
        [second, 0],
      ],
      missed: [],
      last: null,
      lr: null,
    };
    await seedV2Part(page, { stats: null, fsrs: null, session: seeded });
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, JSON.stringify(value)),
      [STORAGE.challenge, challenge({ countN: 200, timeOn: true, timeSec: 3 })] as const,
    );
    await reloadApp(page);
    await expect(page.locator('#app .resume-card'), '应出现续玩卡').toBeVisible();
    await expect(page.locator('#app .resume-progress')).toHaveText('已完成 2 / 4 题');
    await expect(resumeLabel(page)).toHaveText('继续上一轮');
    const beforeChallenge = await v2Session(page);

    await startChallenge(page);
    // 进挑战视图只会把「当前视图」记成 challenge（刷新后回到条件表单要用它），
    // 轮次进度本身不动；挑战跑起来后会话只剩 `view` 会随导航更新
    expect(await v2Session(page), '进挑战视图不该动轮次进度').toMatchObject({
      view: 'challenge',
      phase: beforeChallenge?.phase,
      total: beforeChallenge?.total,
      firstOk: beforeChallenge?.firstOk,
      Q: beforeChallenge?.Q,
    });
    const baseline = await v2Session(page);

    await challengeAnswerCorrectly(page);
    expect(await v2Session(page), '挑战答题不该改写会话').toEqual(baseline);

    // 切到统计会记下「当前视图」（刷新要回到统计），轮次进度仍然一字不动
    await gotoView(page, 'stats');
    await expectStats(page);
    const inStats = { ...baseline, view: 'stats' };
    expect(await v2Session(page), '挑战中切到统计只该更新当前视图').toEqual(inStats);

    // 停在统计视图等计时到点，挑战在后台结算
    await page.waitForTimeout(3500);
    expect(await v2Session(page), '到点结算不该改写会话').toEqual(inStats);

    await gotoView(page, 'challenge');
    await expectChallengeDone(page);
    expect(await v2Session(page), '看到结算页也不该改写会话').toEqual(inStats);
  });

  test('挑战中进统计视图后时间到时，切回「自由挑战」仍看到本次结算', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countOn: false, timeOn: true, timeSec: 2 }),
      },
    });
    await startChallenge(page);
    await challengeAnswerCorrectly(page);

    await openStats(page);
    // 时间条件 2 秒：留在统计页等它到时，挑战应在后台结算但不打断统计页
    await page.waitForTimeout(2500);
    await expectStats(page);

    await gotoView(page, 'challenge');
    await expectChallengeDone(page);
    expect(await challengeReason(page)).toMatch(/时间到|Time is up/);
    expect(await challengeNumbers(page)).toMatchObject({ total: '1', ok: '1' });
  });

  test('刷新后不会回到挑战结算页：挑战页面不持久化，按导航恢复', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const [first] = await deckWords(page, 1);
    // 旧版本在挑战结算时刻写下的会话：它给统计页记了一个「返回目的地」
    const seeded = {
      phase: 'stats',
      total: 0,
      firstOk: 0,
      from: 'chdone',
      Q: [[first, 0]],
      missed: [],
      last: null,
      lr: null,
    } as unknown as StoredSession;
    await seedV2Part(page, { stats: null, fsrs: null, session: seeded });
    await reloadApp(page);

    await expectStats(page);
    await gotoView(page, 'practice');
    await expectHome(page);
    await expect(page.locator('#ch-done'), '刷新后没有挑战可回，不应显示挑战结算页').toHaveCount(0);

    // 直接以挑战页面作为恢复目标时也不应崩：挑战不持久化，回首页
    await page.evaluate(([key, deckId]) => {
      const v2 = JSON.parse(localStorage.getItem(key) ?? '{}');
      const part = v2.byDeck?.[deckId] ?? {};
      part.session = { ...(part.session ?? {}), phase: 'chdone' };
      v2.byDeck = { ...v2.byDeck, [deckId]: part };
      localStorage.setItem(key, JSON.stringify(v2));
    }, [V2_KEY, DECK_ID] as const);
    await reloadApp(page);
    await expectHome(page);
  });

  test('刷新后挑战结束，回到「自由挑战」的条件表单，已答的题仍留在累计统计里', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countN: 200 }),
      },
    });
    await startChallenge(page);
    await challengeAnswerCorrectly(page);

    await reloadApp(page);

    // 挑战不持久化：视图还在「自由挑战」，内容回到条件表单
    await expectCurrentView(page, 'challenge');
    await expect(page.locator('#ch-opts'), '刷新后应回到挑战条件表单').toBeVisible();
    await expect(page.locator('#app [data-chal="progress"]'), '刷新后不应恢复挑战').toHaveCount(0);
    await expect(page.locator('#ch-done')).toHaveCount(0);
    await expect(resumeLabel(page), '挑战不产生续玩会话').toHaveCount(0);
    await expect(tally(page)).toHaveText('累计 1 题 · 正确率 100%');

    // 结束条件的设置照旧留着，表单可以直接再用
    expect(await readStored(page, STORAGE.challenge)).toMatchObject({
      countOn: true,
      countN: 200,
    });
    await expect(challengeForm(page, 'countOn'), '刷新后结束条件设置仍应保留').toBeChecked();
    await expect(challengeForm(page, 'countN')).toHaveValue('200');
    await expect(challengeEntry(page), '刷新后应能直接再开一局').toBeEnabled();

    // 再开一局：从零开始，不接着上次的进度
    await startChallenge(page);
    expect(await challengeProgress(page), '刷新后的新挑战不应带上上次进度').toEqual({
      answered: 0,
      correct: 0,
    });

    // 练习视图照旧是设置页
    await gotoView(page, 'practice');
    await expectHome(page);
  });
});

test.describe('自由挑战：语言切换与布局', () => {
  test('切换语言不重置计时器、当前题目与已输入内容', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countOn: false, timeOn: true, timeSec: 60 }),
      },
    });
    await startChallenge(page);

    const word = await currentHeadword(page);
    await page.locator('#in').fill('か');
    const before = await remainingTime(page);
    expect(secondsOf(before)).toBeGreaterThan(0);
    expect(secondsOf(before)).toBeLessThanOrEqual(60);

    await setLanguage(page, 'en');
    await expectChallengeQuiz(page);
    expect(await currentHeadword(page), '切换语言后仍是同一题').toBe(word);
    await expect(page.locator('#in'), '切换语言后已输入内容应保留').toHaveValue('か');
    const after = await remainingTime(page);
    expect(secondsOf(after), `计时器不应被重置：${before} → ${after}`).toBeLessThanOrEqual(
      secondsOf(before),
    );
    expect(secondsOf(after), '挑战应仍在计时中').toBeGreaterThan(0);

    await setLanguage(page, 'zh');
    await expectChallengeQuiz(page);
    expect(await currentHeadword(page)).toBe(word);
    await expect(page.locator('#in')).toHaveValue('か');
  });

  test('英文模式下自由挑战各页为英文，词头仍是日语', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.language]: 'en',
        [STORAGE.challenge]: challenge({ countN: 2 }),
      },
    });

    const homeTexts = [...(await uiStrings(page, '#app')), ...(await uiStrings(page, '#tally'))];
    expect(cjkStrings(homeTexts), `英文首页不应出现中文：${JSON.stringify(homeTexts)}`).toEqual([]);

    await startChallenge(page);
    const word = await currentHeadword(page);
    expect(word, '词头仍是日语汉字').toMatch(/[\u3400-\u9fff]/);
    expect(cjkStrings(await uiStrings(page, '#app'))).toEqual([]);

    await challengeAnswerCorrectly(page);
    await expect(page.locator('#app .verdict')).toBeVisible();
    expect(cjkStrings(await uiStrings(page, '#app'))).toEqual([]);

    await nextCard(page);
    await challengeAnswerCorrectly(page);
    await expectChallengeDone(page);
    expect(cjkStrings(await uiStrings(page, '#app'))).toEqual([]);
  });

  test('中英文 × 统计 × 自由挑战：结算后切英文看统计，数字不变、切回「自由挑战」仍是结算', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countN: 2 }),
      },
    });
    await startChallenge(page);
    await challengeAnswerCorrectly(page);
    await nextCard(page);
    await challengeAnswerWrong(page);
    await expectChallengeDone(page);

    await setLanguage(page, 'en');
    await expectChallengeDone(page);
    expect(cjkStrings(await uiStrings(page, '#app')), '英文结算页不应出现中文').toEqual([]);
    expect(await challengeNumbers(page)).toMatchObject({
      total: '2',
      ok: '1',
      bad: '1',
      accuracy: '50%',
    });

    await openStats(page);
    expect(await statsNumbers(page)).toMatchObject({
      total: '2',
      correct: '1',
      accuracy: '50%',
      'round-total': '2',
      'round-first-ok': '1',
    });
    expect(cjkStrings(await uiStrings(page, '#stats')), '英文统计页不应出现中文').toEqual([]);

    await gotoView(page, 'challenge');
    await expectChallengeDone(page);
  });

  for (const width of WIDTHS) {
    test(`自由挑战在 ${width}px 宽度下布局正常，计时器不打断输入`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openApp(page, {
        storage: {
          [STORAGE.settings]: settings(),
          [STORAGE.challenge]: challenge({ countOn: false, timeOn: true, timeSec: 300 }),
        },
      });

      await expectChallengeForm(page);
      expect(await overflowAt(page), `自由挑战条件表单在 ${width}px 下溢出`).toEqual([]);

      await startChallenge(page);
      expect(await overflowAt(page), `挑战答题页在 ${width}px 下溢出`).toEqual([]);

      // 计时每秒刷新文字，但不应重建输入框：已输入内容与焦点保持
      await page.locator('#in').fill('か');
      const first = await remainingTime(page);
      await expect(page.locator('#app [data-chal="remaining"]')).not.toHaveText(first, {
        timeout: 5000,
      });
      await expect(page.locator('#in'), '计时刷新不应清掉已输入内容').toHaveValue('か');
      await expect(page.locator('#in'), '计时刷新不应抢走焦点').toBeFocused();
      expect(await overflowAt(page), `计时刷新后在 ${width}px 下溢出`).toEqual([]);

      await endChallenge(page);
      expect(await overflowAt(page), `挑战结算页在 ${width}px 下溢出`).toEqual([]);

      await setLanguage(page, 'en');
      expect(await overflowAt(page), `英文挑战结算页在 ${width}px 下溢出`).toEqual([]);
    });
  }
});

test.describe('自由挑战：切视图后挑战仍连续', () => {
  test('挑战与练习各有自己的当前题，来回切视图互不覆盖', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings({ count: 5 }),
        [STORAGE.challenge]: challenge({ countN: 200 }),
      },
    });

    // 练习先开一轮，停在第一题
    await startRound(page);
    const practiceWord = await currentHeadword(page);

    await startChallenge(page);
    await challengeAnswerCorrectly(page);
    await nextCard(page);
    expect(await challengeProgress(page)).toEqual({ answered: 1, correct: 1 });
    const challengeWord = await currentHeadword(page);

    // 看一眼统计，再回练习：练习还是自己那一题
    await gotoView(page, 'stats');
    await gotoView(page, 'practice');
    await expectQuiz(page);
    expect(await currentHeadword(page), '练习的当前题不应被挑战覆盖').toBe(practiceWord);

    // 再切回自由挑战：挑战仍停在自己那一题，已答数也还在
    await gotoView(page, 'challenge');
    await expectChallengeQuiz(page);
    expect(await currentHeadword(page), '挑战的当前题不应被练习覆盖').toBe(challengeWord);
    expect(await challengeProgress(page)).toEqual({ answered: 1, correct: 1 });
  });

  test('挑战判定页切走再切回，仍是挑战里的那道题与那次判定', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings({ count: 5 }),
        [STORAGE.challenge]: challenge({ countN: 200 }),
      },
    });

    // 挑战里答对一题，停在判定页：这一页是「答对了 + 我们输入的读音」
    await startChallenge(page);
    const challengeWord = await challengeAnswerCorrectly(page);
    const challengeReadings = await acceptedReadings(page, challengeWord);
    const challengeVerdict = await verdict(page);
    expect(challengeVerdict.kind).toBe('ok');
    expect(challengeVerdict.typed, '判定页应显示挑战里输入的答案').not.toBeNull();

    // 切到练习另起一轮、答错一题：练习的判定卡不该顶掉挑战的
    await gotoView(page, 'practice');
    await expectHome(page);
    await startRound(page);
    await submitAnswer(page, WRONG_READING);
    expect((await verdict(page)).kind, '练习这一题应判为答错').toBe('bad');
    const practiceWord = await currentHeadword(page);

    await gotoView(page, 'challenge');
    await expect(page.locator('#app .verdict'), '挑战应仍停在自己的判定页').toBeVisible();
    expect(await currentHeadword(page), '挑战判定页不该显示练习的题目').toBe(challengeWord);
    const shown = await verdict(page);
    expect(shown.kind, `挑战那次判定仍是答对（练习答错的是「${practiceWord}」）`).toBe('ok');
    expect(shown.typed, '判定页应仍显示挑战里输入的答案').toBe(challengeVerdict.typed);
    expect(shown.readings, '判定页列出的应是挑战那道题的读音').toEqual(challengeReadings);
  });

  test('挑战中切到统计再切回：已答数与剩余时间接着走，不用重新设置', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countN: 200, timeOn: true, timeSec: 300 }),
      },
    });
    await startChallenge(page);
    await challengeAnswerCorrectly(page);
    await nextCard(page);
    const answered = await challengeProgress(page);
    expect(answered).toEqual({ answered: 1, correct: 1 });
    const beforeLeft = secondsOf(await remainingTime(page));

    await gotoView(page, 'stats');
    await expectStats(page);

    // 切回来：还是答题中、不用重新设置，已答数不变，剩余时间只少不多
    await gotoView(page, 'challenge');
    await expectChallengeQuiz(page);
    await expect(page.locator('#ch-opts'), '挑战进行中不该退回条件表单').toHaveCount(0);
    expect(await challengeProgress(page)).toEqual(answered);
    await expect
      .poll(
        async () => {
          const left = secondsOf(await remainingTime(page));
          if (left < beforeLeft) return left;
          await gotoView(page, 'stats');
          await gotoView(page, 'challenge');
          return secondsOf(await remainingTime(page));
        },
        { message: '切走再切回时倒计时应当继续走', timeout: 15_000 },
      )
      .toBeLessThan(beforeLeft);

    const afterLeft = secondsOf(await remainingTime(page));
    expect(afterLeft, '挑战应仍在计时中').toBeGreaterThan(0);
    expect(await challengeProgress(page), '倒计时刷新不该影响已答数').toEqual(answered);
  });

  test('计时中停在统计视图到点：统计不被切走，切回「自由挑战」即见结算与结束原因', async ({
    page,
  }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings(),
        [STORAGE.challenge]: challenge({ countOn: false, timeOn: true, timeSec: 2 }),
      },
    });
    await startChallenge(page);
    await challengeAnswerCorrectly(page);

    await gotoView(page, 'stats');
    await expectStats(page);

    // 停在统计视图等挑战到点：结算发生在后台，页面不被拽走
    await page.waitForTimeout(2500);
    await expectStats(page);
    await expectCurrentView(page, 'stats');
    await expect(page.locator('#ch-done'), '人还在统计视图时不该弹出挑战结算').toHaveCount(0);

    // 统计视图本身照旧可用
    await expect(page.locator('#stats [data-stat="total"]')).toHaveText('1');

    await gotoView(page, 'challenge');
    await expectChallengeDone(page);
    expect(await challengeReason(page)).toMatch(/时间到|Time is up/);
    expect(await challengeNumbers(page)).toMatchObject({ total: '1', ok: '1' });
  });
});

test.describe('自由挑战：不影响轮次练习', () => {
  test('挑战结束后仍能回到设置页开始一轮，轮次结算页照旧', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings({ count: 3 }),
        [STORAGE.challenge]: challenge({ countN: 1 }),
      },
    });
    await startChallenge(page);
    await challengeAnswerCorrectly(page);
    await expectChallengeDone(page);

    // 结算页「返回设置」回到挑战的条件表单（#94），再切回练习视图开一轮
    await page.locator('#ch-done [data-act="ch-setup"]').click();
    await expect(page.locator('#ch-opts'), '返回设置应回到挑战条件表单').toBeVisible();
    await gotoView(page, 'practice');
    await expectHome(page);
    await startRound(page);

    // 三题全部「不再出现」走到结算，验证轮次流程没有被挑战改动
    for (let guard = 0; guard < 5 && (await page.locator('#qf').count()) > 0; guard += 1) {
      await dropCurrent(page);
    }
    await expectDone(page);
  });
});
