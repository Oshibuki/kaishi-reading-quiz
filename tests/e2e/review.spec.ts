import { expect, test } from '@playwright/test';
import { cjkStrings, openApp, settings, STORAGE, type StoredSession, uiStrings } from './helpers/app';
import { expectCurrentView, gotoView } from './helpers/nav';
import { challenge, challengeAnswerWrong, startChallenge } from './helpers/challenge';
import { openStats } from './helpers/stats';
import {
  currentHeadword,
  dropCurrent,
  expectDone,
  expectQuiz,
  nextCard,
  reloadApp,
  startRound,
  submitAnswer,
  verdict,
  WRONG_READING,
} from './helpers/quiz';
import {
  EMPTY_FSRS,
  FSRS_STATE,
  dueBadge,
  dueCount,
  dueMs,
  reviewEntry,
  reviewStartButton,
  storedCards,
} from './helpers/review';

test.describe('错词复习入口与待复习数量', () => {
  test('没有待复习词条时，统计视图顶部显示空态并禁用「开始复习」', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.fsrs]: EMPTY_FSRS } });
    await openStats(page);

    const entry = reviewEntry(page);
    await expect(entry, '统计视图应有错词复习入口').toBeVisible();
    await expect(page.locator('#review-title'), '入口卡应有标题').toHaveText('错词复习');
    await expect(dueBadge(page), '还没有错词时待复习数量应是 0').toHaveText('0');
    expect(await dueCount(page), '徽标应以数字显示待复习数量').toBe(0);

    const start = reviewStartButton(page);
    await expect(start, '没有待复习词条时「开始复习」应禁用').toBeDisabled();
    await expect(start, '入口按钮应有文案').toHaveText('开始复习');
    await expect(
      entry,
      '数量为 0 时应显示空态引导',
    ).toContainText('先做一轮练习，答错的词条会出现在这里');

    // 入口在统计视图最上方：位于「统计」标题之前
    const entryBox = await entry.boundingBox();
    const headingBox = await page.locator('#stats h2.head').boundingBox();
    expect(entryBox, '入口卡应有可见的包围盒').not.toBeNull();
    expect(headingBox, '统计标题应有可见的包围盒').not.toBeNull();
    expect(entryBox!.y, `入口卡应在统计标题上方（入口 ${entryBox!.y}，标题 ${headingBox!.y}）`)
      .toBeLessThan(headingBox!.y);

    // ADR-0006 的触控目标下限：徽标与按钮都不小于 44px 高
    const startBox = await start.boundingBox();
    expect(startBox!.height, `「开始复习」的触控目标应不小于 44px，实际：${startBox!.height}`)
      .toBeGreaterThanOrEqual(44);
    const badgeBox = await dueBadge(page).boundingBox();
    expect(badgeBox!.height, `徽标高度应不小于 44px，实际：${badgeBox!.height}`)
      .toBeGreaterThanOrEqual(44);
  });

  test('练习里首次答错：按规范词头建卡，卡立即到期并计入待复习数量', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.settings]: settings({ count: 1 }), [STORAGE.fsrs]: EMPTY_FSRS },
    });
    await startRound(page);
    const word = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    expect((await verdict(page)).kind, `「${word}」应判为答错`).toBe('bad');

    const cards = await storedCards(page);
    expect(Object.keys(cards ?? {}), '答错后应按规范词头建一张调度卡').toEqual([word]);
    const card = cards![word];
    expect(card.state, `首次答错的新卡应是学习中（Learning），实际 state=${card.state}`)
      .toBe(FSRS_STATE.Learning);
    expect(card.reps, `新卡应已按 Again 评过一次，实际 reps=${card.reps}`).toBeGreaterThanOrEqual(1);
    expect(dueMs(card), '新错词的 due 应是当前时间，因此立即进入待复习清单')
      .toBeLessThanOrEqual(Date.now());
    expect(typeof card.stability, `卡上应有数值的 stability，实际：${String(card.stability)}`)
      .toBe('number');
    expect(typeof card.difficulty, `卡上应有数值的 difficulty，实际：${String(card.difficulty)}`)
      .toBe('number');
    expect(typeof card.last_review, `卡上应记录最近一次评分的毫秒时间，实际：${String(card.last_review)}`)
      .toBe('number');
    expect(card.elapsed_days, `卡上应有 elapsed_days，实际：${String(card.elapsed_days)}`).toBe(0);

    await openStats(page);
    expect(await dueCount(page), '首次答错后待复习数量应为 1').toBe(1);
    await expect(dueBadge(page)).toHaveText('1');
    await expect(reviewStartButton(page), '有待复习词条时「开始复习」应可用').toBeEnabled();
    await expect(
      reviewEntry(page),
      '有待复习词条时不再显示空态文案',
    ).not.toContainText('先做一轮练习');
  });

  test('同一词本轮重做时再次答错：只有一张卡，待复习数量不涨到 2', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.settings]: settings({ count: 1 }), [STORAGE.fsrs]: EMPTY_FSRS },
    });
    await startRound(page);
    const word = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    await nextCard(page);
    expect(await currentHeadword(page), '本轮只有一题，答错后应重做同一个词').toBe(word);
    await submitAnswer(page, WRONG_READING);
    expect((await verdict(page)).kind, `「${word}」重做时应仍判为答错`).toBe('bad');

    const cards = await storedCards(page);
    expect(Object.keys(cards ?? {}), '重做答错不该再建一张卡').toEqual([word]);
    expect(dueMs(cards![word]), '重做后该卡仍立即到期').toBeLessThanOrEqual(Date.now());

    await openStats(page);
    expect(await dueCount(page), '重做答错不该把待复习数量涨成 2').toBe(1);
  });

  test('跳过与「不再出现」的词条都不进入待复习清单', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.settings]: settings({ count: 1 }), [STORAGE.fsrs]: EMPTY_FSRS },
    });
    await startRound(page);
    const skipped = await currentHeadword(page);
    await submitAnswer(page, 's');
    expect((await verdict(page)).kind, `输入 s 后「${skipped}」应判为跳过`).toBe('skip');
    await nextCard(page);
    await expectDone(page);

    // 同一页再开一轮，用 d 让这一题本轮不再出现
    await startRound(page);
    const dropped = await currentHeadword(page);
    await dropCurrent(page);
    await expectDone(page);

    const cards = (await storedCards(page)) ?? {};
    expect(Object.keys(cards), `「${dropped}」本轮不再出现后不该建卡`).not.toContain(dropped);
    expect(cards, '跳过与「不再出现」都不该建卡').toEqual({});
    await openStats(page);
    expect(await dueCount(page), '两种操作后待复习数量都应是 0').toBe(0);
    await expect(reviewStartButton(page), '数量为 0 时按钮应仍禁用').toBeDisabled();
  });

  test('刷新页面后待复习数量与调度卡保持不变', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.settings]: settings({ count: 1 }), [STORAGE.fsrs]: EMPTY_FSRS },
    });
    await startRound(page);
    const word = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    const before = (await storedCards(page))![word];

    await reloadApp(page);

    const after = (await storedCards(page)) ?? {};
    expect(Object.keys(after), '刷新后应仍有该词的调度卡').toEqual([word]);
    expect(after[word].due, '刷新后到期时间应与刷新前一致').toBe(before.due);
    expect(after[word].state, '刷新后状态应与刷新前一致').toBe(before.state);

    await openStats(page);
    expect(await dueCount(page), '刷新后待复习数量应仍为 1').toBe(1);
    await expect(reviewStartButton(page), '刷新后按钮仍应可用').toBeEnabled();
  });

  test('自由挑战里答错同样建卡入队', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.challenge]: challenge({ countOn: true, countN: 5 }),
        [STORAGE.fsrs]: EMPTY_FSRS,
      },
    });
    await startChallenge(page);
    const word = await challengeAnswerWrong(page);

    const cards = (await storedCards(page)) ?? {};
    expect(Object.keys(cards), '挑战里答错的词也应进入待复习清单').toEqual([word]);
    expect(dueMs(cards[word]), '挑战里的新错词也应立即到期').toBeLessThanOrEqual(Date.now());

    await openStats(page);
    expect(await dueCount(page), '挑战答错后待复习数量应为 1').toBe(1);
  });

  test('异形词与旧数据：别名键归并到规范词头，ISO 字符串日期也能读取', async ({ page }) => {
    // 旧格式：键用的是英文牌组的异形词（連れて来る），日期是 ISO 字符串
    const iso = '2020-01-01T00:00:00.000Z';
    const session: StoredSession = {
      phase: 'quiz',
      total: 1,
      firstOk: 0,
      Q: [['連れてくる', 0]],
      missed: [],
      last: null,
      lr: null,
    };
    await openApp(page, {
      storage: {
        [STORAGE.fsrs]: {
          v: 1,
          cards: {
            連れて来る: {
              due: iso,
              last_review: iso,
              stability: 1,
              difficulty: 5,
              elapsed_days: 0,
              scheduled_days: 1,
              learning_steps: 0,
              reps: 1,
              lapses: 0,
              state: FSRS_STATE.Learning,
            },
          },
        },
        [STORAGE.session]: session,
      },
    });

    await openStats(page);
    expect(await dueCount(page), '别名键应归并成一张规范词头的卡，数量按 1 计').toBe(1);

    await gotoView(page, 'practice');
    await expectQuiz(page);
    expect(await currentHeadword(page), '应停在预置会话的当前题').toBe('連れてくる');
    await submitAnswer(page, WRONG_READING);

    const cards = (await storedCards(page)) ?? {};
    expect(Object.keys(cards), '异形词不该再建一条自己的卡').toEqual(['連れてくる']);
    expect(typeof cards['連れてくる'].due, '重新写入时日期存 epoch 毫秒')
      .toBe('number');
    expect(dueMs(cards['連れてくる']), '答错后归并的卡立即到期').toBeLessThanOrEqual(Date.now());

    await openStats(page);
    expect(await dueCount(page), '异形词不重复计数，数量仍为 1').toBe(1);
  });

  test('英文界面下复习入口用英文文案，不混入中文', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.language]: 'en', [STORAGE.fsrs]: EMPTY_FSRS },
    });
    await openStats(page);

    const entry = reviewEntry(page);
    await expect(page.locator('#review-title'), '入口标题应跟随界面语言').toHaveText(
      'Review mistakes',
    );
    await expect(entry, '徽标旁应标出 Due').toContainText('Due');
    await expect(reviewStartButton(page), '按钮文案应跟随界面语言').toHaveText('Start review');
    await expect(reviewStartButton(page), '英文界面下空态按钮同样禁用').toBeDisabled();
    await expect(entry, '英文界面应有英文空态引导').toContainText('Practice a round first');

    const cjk = cjkStrings(await uiStrings(page, '#stats [data-review="entry"]'));
    expect(cjk, `英文模式下入口卡不该有中日文，实际：${cjk.join('、')}`).toEqual([]);
  });

  test('点「开始复习」暂不进入复习答题页（复习答题由 #38 接入）', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.settings]: settings({ count: 1 }), [STORAGE.fsrs]: EMPTY_FSRS },
    });
    await startRound(page);
    await submitAnswer(page, WRONG_READING);
    await openStats(page);
    expect(await dueCount(page), '先制造一个待复习词条').toBe(1);

    await reviewStartButton(page).click();

    await expect(page.locator('#stats'), '点击后仍应停在统计视图').toBeVisible();
    await expect(page.locator('#qf'), '本工单不该进入复习答题页').toHaveCount(0);
    await expectCurrentView(page, 'stats');
  });
});
