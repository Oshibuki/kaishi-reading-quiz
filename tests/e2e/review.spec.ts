import { expect, test } from '@playwright/test';
import { cjkStrings, deckKey, openApp, setLanguage, settings, STORAGE, type StoredSession, uiStrings } from './helpers/app';
import { expectCurrentView, gotoView } from './helpers/nav';
import {
  challenge,
  challengeAnswerWrong,
  expectChallengeForm,
  startChallenge,
} from './helpers/challenge';
import { expectStats, masteryRows, openStats, storedMastery } from './helpers/stats';
import {
  answerCorrectly,
  currentHeadword,
  deckEntry,
  dropCurrent,
  expectDone,
  expectQuiz,
  nextCard,
  progress,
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
  fsrsWith,
  fsrsCard,
  laterCard,
  liveAnnouncement,
  reviewBack,
  reviewBackButton,
  reviewDoneNumbers,
  reviewEntry,
  reviewNextDays,
  reviewProgress,
  reviewStartButton,
  startReview,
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

  test('入口卡是强调卡片，同时给出待复习与需重学两个数量（§4.6.1）', async ({ page }) => {
    // 到期卡里三张学习中、两张需重学：徽标 5，重学 2
    const now = Date.now();
    await openApp(page, {
      storage: {
        [STORAGE.fsrs]: fsrsWith({
          '時間': fsrsCard({state: FSRS_STATE.Learning, due: now - 1000}),
          '一': fsrsCard({state: FSRS_STATE.Learning, due: now - 2000}),
          '上': fsrsCard({state: FSRS_STATE.New, due: now - 3000}),
          '下': fsrsCard({state: FSRS_STATE.Relearning, due: now - 4000, lapses: 1}),
          '勉強': fsrsCard({state: FSRS_STATE.Relearning, due: now - 5000, lapses: 2}),
          // 还没到期的需重学卡：两个数量都不该数进它
          '電話': fsrsCard({state: FSRS_STATE.Relearning, due: now + 86_400_000, lapses: 1}),
        }),
      },
    });
    await openStats(page);

    const entry = reviewEntry(page);
    await expect(entry, '入口卡应显示待复习总数').toContainText('5');
    // 需重学数量：只数已到期的 Relearning 卡（上面 2 张，未到期那张不算）
    const relearn = page.locator('#stats [data-review="relearn"]');
    await expect(relearn, '入口卡应显示需重学数量').toBeVisible();
    expect((await relearn.innerText()).trim(), '需重学数量应是到期卡数').toBe('2');
    await expect(entry, '入口卡应有「需重学」标签').toContainText('需重学');

    // #88 基础件：入口卡复用 .card-emph 强调边框（2px 主色）
    const border = await entry.evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.borderTopWidth, s.borderTopColor] as const;
    });
    const primary = await page
      .locator('#stats .review-badge')
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(border[0], '入口卡应是强调卡片（2px 边框）').toBe('2px');
    expect(border[1], `入口卡边框应取主色，实际：${border[1]}`).toBe(primary);

    // 重学数量同样给出 ≥44px 的可读数块
    const relearnBox = await relearn.boundingBox();
    expect(relearnBox!.height, `需重学数量块应不小于 44px，实际：${relearnBox!.height}`)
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
    expect(Object.keys(cards ?? {}), '答错后应按复合身份建一张调度卡').toEqual([deckKey(word)]);
    const card = cards![deckKey(word)];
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
    expect(Object.keys(cards ?? {}), '重做答错不该再建一张卡').toEqual([deckKey(word)]);
    expect(dueMs(cards![deckKey(word)]), '重做后该卡仍立即到期').toBeLessThanOrEqual(Date.now());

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
    const before = (await storedCards(page))![deckKey(word)];

    await reloadApp(page);

    const after = (await storedCards(page)) ?? {};
    expect(Object.keys(after), '刷新后应仍有该词的调度卡').toEqual([deckKey(word)]);
    expect(after[deckKey(word)].due, '刷新后到期时间应与刷新前一致').toBe(before.due);
    expect(after[deckKey(word)].state, '刷新后状态应与刷新前一致').toBe(before.state);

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
    expect(Object.keys(cards), '挑战里答错的词也应进入待复习清单').toEqual([deckKey(word)]);
    expect(dueMs(cards[deckKey(word)]), '挑战里的新错词也应立即到期').toBeLessThanOrEqual(Date.now());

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
    expect(Object.keys(cards), '异形词不该再建一条自己的卡').toEqual([deckKey('連れてくる')]);
    expect(typeof cards[deckKey('連れてくる')].due, '重新写入时日期存 epoch 毫秒')
      .toBe('number');
    expect(dueMs(cards[deckKey('連れてくる')]), '答错后归并的卡立即到期').toBeLessThanOrEqual(Date.now());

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

  test('词表里查不到的孤儿卡：不计入数量、不进清单，也不占复习的题位', async ({ page }) => {
    // 旧版本留下的死键（例如词表改动后不再存在的词头）：卡还在，但出不了这道题
    await openApp(page, {
      storage: { [STORAGE.fsrs]: fsrsWith({ ghost: fsrsCard(), 私: fsrsCard() }) },
    });
    await openStats(page);

    await expect(dueBadge(page), '孤儿卡不该计入待复习数量').toHaveText('1');
    await expect(
      page.locator('#stats [data-review-due="ghost"]'),
      '孤儿卡不该出现在待复习清单里',
    ).toHaveCount(0);
    await expect(
      page.locator('#stats [data-act="rev-play"][data-w="ghost"]'),
      '孤儿卡不该有播放按钮',
    ).toHaveCount(0);

    await startReview(page);
    expect(await currentHeadword(page), '复习只出词表里那张到期的卡').toBe('私');
    expect(
      await reviewProgress(page),
      '题目池与徽标同一口径：徽标是 1 就只有 1 题',
    ).toEqual({ done: 0, total: 1 });
  });
});

test.describe('复习答题链路：只练到期的错词', () => {
  test('点「开始复习」只出到期的错词，进度标成「复习 N/M」且没有跳过与不再出现', async ({
    page,
  }) => {
    await openApp(page, {
      storage: { [STORAGE.fsrs]: fsrsWith({ 私: fsrsCard(), 連れてくる: laterCard() }) },
    });
    await openStats(page);
    expect(await dueCount(page), '只有到期的卡计入待复习数量').toBe(1);

    await startReview(page);

    // 复习是统计视图内的模式：导航项仍停在「统计」，没有新增第四个视图
    await expectCurrentView(page, 'stats');
    expect(await currentHeadword(page), '复习第一题应是那张到期的词').toBe('私');
    expect(
      await reviewProgress(page),
      '复习进度应是「复习 0/1」：这一题还没作答',
    ).toEqual({ done: 0, total: 1 });

    await expect(page.locator('[data-act="skip"]'), '复习只允许作答，不该有「跳过」').toHaveCount(
      0,
    );
    await expect(
      page.locator('[data-act="drop"]'),
      '复习只允许作答，不该有「不再出现」',
    ).toHaveCount(0);
    await expect(reviewBackButton(page), '复习页应有「返回统计」').toBeVisible();
  });

  test('复习结算页给出答对/答错数字块与说明（§4.7 ReviewSummary）', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.fsrs]: fsrsWith({ 私: fsrsCard(), 時間: fsrsCard() }) },
    });
    await openStats(page);
    await startReview(page);
    await answerCorrectly(page);
    await nextCard(page);
    // 末条：主按钮应是「查看本次结果」
    await submitAnswer(page, WRONG_READING);
    await expect(
      page.locator('[data-act="next"]'),
      '最后一条判定后主按钮应是「查看本次结果」',
    ).toHaveText(/查看本次结果/);
    await nextCard(page);

    await expect(page.locator('#app h2.head'), '应进入复习结算页').toHaveText('复习完成');
    expect(await reviewDoneNumbers(page), '结算应报答对 1、答错 1').toEqual({
      total: 2,
      ok: 1,
      bad: 1,
    });
    // 数字块：答对 K / 答错 B 两格（不只摘要句）；数字在 b，标签在 span
    await expect(page.locator('#app [data-review-done="ok"] b')).toHaveText('1');
    await expect(page.locator('#app [data-review-done="bad"] b')).toHaveText('1');
    await expect(page.locator('#app [data-review-done="ok"] span')).toHaveText('答对');
    await expect(page.locator('#app [data-review-done="bad"] span')).toHaveText('答错');
    // 说明行：答错的词会很快回到待复习清单
    await expect(
      page.locator('#app [data-review="done-note"]'),
      '结算页应有答错词去向的说明',
    ).toContainText('答错');
    // 「返回统计」仍在
    await expect(reviewBackButton(page), '结算页应有「返回统计」').toBeVisible();
  });

  test('复习答题页与判定页和练习一致：预取录音、读音列表、义项与播放按钮', async ({ page }) => {
    const audioReqs: string[] = [];
    page.on('request', (req) => {
      if (/\/assets\/audio\/\d+\.mp3$/.test(req.url())) audioReqs.push(req.url());
    });
    await openApp(page, { storage: { [STORAGE.fsrs]: fsrsWith({ 私: fsrsCard() }) } });
    const entry = await deckEntry(page, '私');

    await openStats(page);
    await startReview(page);

    // 新题出现时先预取首段录音：复习与练习共用同一条取录音的路径
    const audio = `assets/audio/${entry.r[0][6]}.mp3`;
    await expect
      .poll(() => audioReqs.filter((url) => url.endsWith(audio)).length, {
        message: `复习答题页应预取「私」的录音 ${audio}`,
      })
      .toBeGreaterThan(0);

    await answerCorrectly(page);
    expect(
      (await verdict(page)).readings,
      '判定页应列出该词的全部读音，与练习一致',
    ).toEqual(entry.r.map((r) => r[0]));
    await expect(page.locator('#app .rd-list > li'), '义项条数应与词表一致').toHaveCount(
      entry.r.length,
    );
    await expect(
      page.locator('#app [data-act="play"]'),
      '每条义项都应带词头读音的播放按钮',
    ).toHaveCount(entry.r.length);
    expect(
      (await page.locator('#app .mean').first().innerText()).trim(),
      '义项文本应来自词表，与练习一致',
    ).toBe(entry.r[0][1]);
  });

  test('复习答对：判定页给出下次复习天数，该词 due 推后、待复习数量减一', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.fsrs]: fsrsWith({ 私: fsrsCard() }) } });
    await openStats(page);
    await startReview(page);
    const before = ((await storedCards(page)) ?? {})[deckKey('私')];
    expect(dueMs(before), '预置的卡应已到期').toBeLessThanOrEqual(Date.now());

    await submitAnswer(page, 'わたし');
    expect((await verdict(page)).kind, '「私」应判为答对').toBe('ok');
    const days = await reviewNextDays(page);
    expect(days, `判定页应显示「下次再见约 N 天」，实际 N=${days}`).toBeGreaterThanOrEqual(1);

    const after = ((await storedCards(page)) ?? {})[deckKey('私')];
    expect(dueMs(after), '答对后该卡的 due 应推到将来').toBeGreaterThan(Date.now());
    expect(dueMs(after), '答对后 due 应比原来更晚').toBeGreaterThan(dueMs(before));
    expect(after.reps, `答对后评分次数应增加，实际：${after.reps}`).toBeGreaterThan(
      before.reps,
    );
    expect(after.state, `答对后仍是短期的学习中状态，实际 state=${after.state}`).toBe(
      FSRS_STATE.Learning,
    );

    await nextCard(page);
    await reviewBack(page);
    expect(await dueCount(page), '答对后该词移出待复习清单，数量减一').toBe(0);
    await expect(reviewStartButton(page), '没有待复习词条后入口按钮应禁用').toBeDisabled();
  });

  test('复习答错：调度卡更新、该词仍待复习，数量不因此减少', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.fsrs]: fsrsWith({ 私: fsrsCard() }) } });
    await openStats(page);
    await startReview(page);
    const before = ((await storedCards(page)) ?? {})[deckKey('私')];

    await submitAnswer(page, WRONG_READING);
    expect((await verdict(page)).kind, '「私」应判为答错').toBe('bad');
    expect(await reviewNextDays(page), '答错后也要给出下次复习天数').toBe(1);

    const after = ((await storedCards(page)) ?? {})[deckKey('私')];
    expect(dueMs(after), '答错后该卡的 due 仍是当前时间，因此仍待复习').toBeLessThanOrEqual(
      Date.now(),
    );
    expect(after.reps, `答错后评分次数应增加，实际：${after.reps}`).toBeGreaterThan(before.reps);
    expect(after.state, `答错后仍是短期的学习中状态，实际 state=${after.state}`).toBe(
      FSRS_STATE.Learning,
    );

    await nextCard(page);
    await reviewBack(page);
    expect(await dueCount(page), '答错不该让待复习数量减少').toBe(1);
    await expect(reviewStartButton(page), '仍有待复习词条时按钮可用').toBeEnabled();
  });

  test('复习中切去别的视图再回来，仍停在同一题、进度与判定都不串', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings({ count: 2 }),
        [STORAGE.fsrs]: fsrsWith({ 連れてくる: fsrsCard() }),
      },
    });
    // 先开一轮练习，让练习有自己的当前题：复习的当前题不能跟着练习走
    await startRound(page);
    const practiceWord = await currentHeadword(page);

    await openStats(page);
    await startReview(page);
    expect(await currentHeadword(page), '复习第一题应是那张到期的词').toBe('連れてくる');
    expect(practiceWord, '预置数据下练习与复习的当前题应不同').not.toBe('連れてくる');

    // 切到练习视图再切回统计：复习是统计视图内的模式，回来应还是复习这一题
    await gotoView(page, 'practice');
    expect(await currentHeadword(page), '练习视图仍停在练习的当前题').toBe(practiceWord);
    await gotoView(page, 'stats');
    await expectQuiz(page);
    expect(await currentHeadword(page), '切回来后仍应是复习的当前题').toBe('連れてくる');
    expect(await reviewProgress(page), '切回来后复习进度不变').toEqual({ done: 0, total: 1 });

    // 判定必须针对复习这一题，而不是练习视图里的当前题
    await submitAnswer(page, 'つれてくる');
    expect(
      (await verdict(page)).kind,
      '「連れてくる」的读音应判为答对：判定用的是复习当前题',
    ).toBe('ok');
  });

  test('复习作答照常写累计统计与词条掌握度，结算页给出本次答对/答错数', async ({ page }) => {
    const due = Date.now() - 60_000;
    await openApp(page, {
      storage: { [STORAGE.fsrs]: fsrsWith({ 私: fsrsCard({ due }), 連れてくる: fsrsCard({ due }) }) },
    });
    await openStats(page);
    expect(await dueCount(page), '同一天到期的两张卡都在待复习清单里').toBe(2);

    await startReview(page);
    expect(await currentHeadword(page), '同一个 due 时先考更常用的词').toBe('私');
    expect(await reviewProgress(page), '第一条的进度应是 0/2').toEqual({ done: 0, total: 2 });

    await submitAnswer(page, 'わたし');
    expect((await verdict(page)).kind, '「私」答对应判为答对').toBe('ok');
    await nextCard(page);

    expect(await currentHeadword(page), '第二条应是另一张到期的卡').toBe('連れてくる');
    expect(await reviewProgress(page), '答完一条后进度应是 1/2').toEqual({ done: 1, total: 2 });

    await submitAnswer(page, WRONG_READING);
    expect((await verdict(page)).kind, '「連れてくる」应判为答错').toBe('bad');
    await nextCard(page);

    expect(await reviewDoneNumbers(page), '结算页应给出本次答对 1 条、答错 1 条').toEqual({
      total: 2,
      ok: 1,
      bad: 1,
    });
    expect(
      await storedMastery(page, '私'),
      '复习答对应与练习一样写 ok/last/streak',
    ).toEqual({ ok: 1, bad: 0, last: 'ok', streak: 1 });
    expect(
      await storedMastery(page, '連れてくる'),
      '复习答错应与练习一样写 bad/last 并清零 streak',
    ).toEqual({ ok: 0, bad: 1, last: 'bad', streak: 0 });

    await reviewBack(page);
    expect(await dueCount(page), '答对的词移出清单，答错的词仍待复习').toBe(1);
    const rows = await masteryRows(page);
    expect(
      rows.map((r) => [r.word, r.ok, r.bad, r.last]),
      '统计页的掌握度表格应体现这次复习作答',
    ).toEqual([
      ['私', '1', '0', '答对'],
      ['連れてくる', '0', '1', '答错'],
    ]);
  });

  test('整条链路：练习答错入队→复习答对→due 推后、数量减一→刷新后保持', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.settings]: settings({ count: 1 }), [STORAGE.fsrs]: EMPTY_FSRS },
    });
    await startRound(page);
    const word = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    expect((await verdict(page)).kind, `练习里「${word}」应判为答错`).toBe('bad');

    await openStats(page);
    expect(await dueCount(page), `练习答错「${word}」后待复习数量应为 1`).toBe(1);

    await startReview(page);
    expect(await currentHeadword(page), '复习只考刚答错的那个词').toBe(word);
    await answerCorrectly(page);
    expect(await reviewNextDays(page), '判定页应显示下次复习天数').toBeGreaterThanOrEqual(1);

    const reviewed = ((await storedCards(page)) ?? {})[deckKey(word)];
    expect(dueMs(reviewed), '复习答对后 due 应推到将来').toBeGreaterThan(Date.now());

    await nextCard(page);
    await reviewBack(page);
    expect(await dueCount(page), '复习答对后待复习数量应减一').toBe(0);

    await reloadApp(page);
    await openStats(page);
    expect(await dueCount(page), '刷新后待复习数量应仍为 0').toBe(0);
    const restored = ((await storedCards(page)) ?? {})[deckKey(word)];
    expect(restored.due, '刷新后调度卡的 due 应与复习时一致').toBe(reviewed.due);
    expect(restored.state, '刷新后调度状态应保持不变').toBe(reviewed.state);
    await expect(reviewStartButton(page), '刷新后没有待复习词条，按钮仍禁用').toBeDisabled();
  });

  test('断网下也能完成一次复习，全程不发出外部请求', async ({ page }) => {
    // 只放行本机静态服务器：任何外部请求都被拦下并记账，模拟断网
    const blocked: string[] = [];
    await page.route('**/*', async (route) => {
      const host = new URL(route.request().url()).hostname;
      if (host === '127.0.0.1' || host === 'localhost') {
        await route.continue();
        return;
      }
      blocked.push(route.request().url());
      await route.abort();
    });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));

    await openApp(page, { storage: { [STORAGE.fsrs]: fsrsWith({ 私: fsrsCard() }) } });
    await openStats(page);
    await startReview(page);

    await answerCorrectly(page);
    expect(await reviewNextDays(page), '断网时也应算出下次复习天数').toBeGreaterThanOrEqual(1);
    await nextCard(page);
    expect(await reviewDoneNumbers(page), '断网时复习也能结算').toEqual({
      total: 1,
      ok: 1,
      bad: 0,
    });
    await reviewBack(page);
    expect(await dueCount(page), '断网时答对也让数量减一').toBe(0);

    expect(blocked, '复习全程不应发出任何外部请求').toEqual([]);
    expect(errors, '复习全程不应出现脚本错误').toEqual([]);
  });

  test('英文界面下复习页与结算页用英文文案，不混入中文', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.language]: 'en', [STORAGE.fsrs]: fsrsWith({ 私: fsrsCard() }) },
    });
    await openStats(page);
    await startReview(page);

    expect(await reviewProgress(page), '英文进度应是 Review 0/1').toEqual({ done: 0, total: 1 });
    await expect(reviewBackButton(page), '返回按钮应跟随界面语言').toHaveText('Back to stats');
    expect(cjkStrings(await uiStrings(page, '#app')), '英文复习答题页不该有中日文').toEqual([]);

    await answerCorrectly(page);
    expect(await reviewNextDays(page), '英文判定页也应给出下次复习天数').toBeGreaterThanOrEqual(1);
    expect(cjkStrings(await uiStrings(page, '#app')), '英文判定页不该有中日文').toEqual([]);

    await nextCard(page);
    await expect(page.locator('#app h2.head'), '结算页标题应是英文').toHaveText(
      'Review complete',
    );
    expect(await reviewDoneNumbers(page), '英文结算页也应给出答对/答错数').toEqual({
      total: 1,
      ok: 1,
      bad: 0,
    });
    await reviewBack(page);
    await expect(reviewStartButton(page), '回到统计后入口仍是英文').toHaveText('Start review');
  });
});

test.describe('复习刷新续做', () => {
  /** 会话里带的复习进度；`view` / `rev` 这类旧类型里没有的字段用整体断言的方式给。 */
  type SeededSession = StoredSession & { view?: string };

  test('复习判定页刷新后仍停在判定页，下一题与已答进度都接着走', async ({ page }) => {
    const due = Date.now() - 60_000;
    await openApp(page, {
      storage: { [STORAGE.fsrs]: fsrsWith({ 私: fsrsCard({ due }), 連れてくる: fsrsCard({ due }) }) },
    });
    await openStats(page);
    expect(await dueCount(page), '两张卡都到期').toBe(2);

    await startReview(page);
    expect(await currentHeadword(page), '同一个 due 时先考更常用的词').toBe('私');
    expect(await reviewProgress(page), '第一条的进度应是 0/2').toEqual({ done: 0, total: 2 });

    await submitAnswer(page, 'わたし');
    expect((await verdict(page)).kind, '「私」应判为答对').toBe('ok');
    const days = await reviewNextDays(page);

    await reloadApp(page);

    // 刷新后仍是这场复习的判定页：没退回统计视图，也没从头开始
    await expectCurrentView(page, 'stats');
    await expect(page.locator('#stats'), '刷新后不该退回统计页').toHaveCount(0);
    const restored = await verdict(page);
    expect(restored.kind, '刷新后仍显示「私」判为答对').toBe('ok');
    expect(restored.typed, '刷新后仍显示这次提交的答案').toBe('わたし');
    expect(await currentHeadword(page), '刷新后判定页仍是刚答过的那一题').toBe('私');
    expect(await reviewNextDays(page), '刷新后「下次复习」天数与刷新前一致').toBe(days);

    await nextCard(page);
    expect(await currentHeadword(page), '刷新后接着是第二道复习题').toBe('連れてくる');
    expect(await reviewProgress(page), '已答进度保留：复习 1/2').toEqual({ done: 1, total: 2 });

    await answerCorrectly(page);
    await nextCard(page);
    expect(await reviewDoneNumbers(page), '刷新没丢进度，两条都算进本次复习').toEqual({
      total: 2,
      ok: 2,
      bad: 0,
    });

    await reloadApp(page);
    expect(await reviewDoneNumbers(page), '复习结算页刷新后仍在结算页，数字不变').toEqual({
      total: 2,
      ok: 2,
      bad: 0,
    });

    await reviewBack(page);
    expect(await dueCount(page), '复习结束后徽标按当前调度卡重算').toBe(0);
    await reloadApp(page);
    await expectStats(page);
    expect(await dueCount(page), '刷新后停在统计视图，不残留复习进度').toBe(0);
  });

  test('复习答题页刷新后保持当前题与进度，输入框清空', async ({ page }) => {
    const due = Date.now() - 60_000;
    await openApp(page, {
      storage: { [STORAGE.fsrs]: fsrsWith({ 私: fsrsCard({ due }), 連れてくる: fsrsCard({ due }) }) },
    });
    await openStats(page);
    await startReview(page);
    await answerCorrectly(page);
    await nextCard(page);
    expect(await currentHeadword(page), '第二道复习题应是另一张到期的卡').toBe('連れてくる');
    expect(await reviewProgress(page), '答完一条后进度应是 1/2').toEqual({ done: 1, total: 2 });

    await reloadApp(page);

    await expectCurrentView(page, 'stats');
    await expect(page.locator('#stats'), '刷新后不该退回统计页').toHaveCount(0);
    await expectQuiz(page);
    expect(await currentHeadword(page), '刷新后仍是同一道复习题').toBe('連れてくる');
    expect(await reviewProgress(page), '刷新后进度仍是「复习 1/2」').toEqual({ done: 1, total: 2 });
    expect(await page.locator('#in').inputValue(), '刷新后输入框应是空的').toBe('');

    await answerCorrectly(page);
    await nextCard(page);
    expect(await reviewDoneNumbers(page), '接着答完这一条就结算').toEqual({
      total: 2,
      ok: 2,
      bad: 0,
    });
    await reviewBack(page);
    expect(await dueCount(page), '两条都答对后待复习数量归零').toBe(0);
  });

  test('复习中途切到练习后刷新：恢复练习那一轮，不带出复习进度', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings({ count: 2 }),
        [STORAGE.fsrs]: fsrsWith({ 連れてくる: fsrsCard() }),
      },
    });
    await startRound(page);
    await answerCorrectly(page);
    await nextCard(page);
    const practiceWord = await currentHeadword(page);
    expect(await progress(page), '练习进度应是 1/2').toEqual({ done: 1, total: 2, remaining: 1 });

    await openStats(page);
    await startReview(page);
    expect(await currentHeadword(page), '复习第一题是那张到期卡').toBe('連れてくる');
    await gotoView(page, 'practice');
    expect(await currentHeadword(page), '切回练习仍停在练习的当前题').toBe(practiceWord);

    await reloadApp(page);

    await expectCurrentView(page, 'practice');
    await expectQuiz(page);
    expect(await currentHeadword(page), '刷新后恢复的是练习那一轮的当前题').toBe(practiceWord);
    expect(await progress(page), '刷新后练习进度不变').toEqual({
      done: 1,
      total: 2,
      remaining: 1,
    });
    await expect(
      page.locator('[data-review="progress"]'),
      '不在统计视图时不该恢复复习进度',
    ).toHaveCount(0);

    await gotoView(page, 'stats');
    await expectStats(page);
    expect(await dueCount(page), '复习中断后那张卡仍待复习，徽标照常是 1').toBe(1);
  });

  test('复习中途切到自由挑战后刷新：回到条件表单，不带出复习进度', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.challenge]: challenge({ countOn: true, countN: 5 }),
        [STORAGE.fsrs]: fsrsWith({ 連れてくる: fsrsCard() }),
      },
    });
    await openStats(page);
    await startReview(page);
    expect(await currentHeadword(page), '复习第一题是那张到期卡').toBe('連れてくる');
    await expectChallengeForm(page);

    await reloadApp(page);

    await expectCurrentView(page, 'challenge');
    await expect(page.locator('#ch-opts'), '刷新后回到自由挑战的条件表单').toBeVisible();
    await expect(
      page.locator('[data-review="progress"]'),
      '不在统计视图时不该恢复复习进度',
    ).toHaveCount(0);

    await gotoView(page, 'stats');
    await expectStats(page);
    expect(await dueCount(page), '复习中断后那张卡仍待复习，徽标照常是 1').toBe(1);
  });

  test('会话里的复习词头全都不在词表里时留在统计视图', async ({ page }) => {
    const stale = {
      view: 'stats',
      phase: 'home',
      total: 0,
      firstOk: 0,
      Q: [],
      missed: [],
      last: null,
      lr: null,
      rev: { keys: ['そんな語'], i: 0, ok: 0, bad: 0, total: 1, last: null, lr: null },
      revPhase: 'quiz',
    } as SeededSession;
    await openApp(page, {
      storage: { [STORAGE.session]: stale, [STORAGE.fsrs]: fsrsWith({ 私: fsrsCard() }) },
    });

    await expectStats(page);
    expect(await dueCount(page), '词头无效时不进复习，徽标照常按调度卡算').toBe(1);
    await expect(page.locator('[data-review="progress"]'), '不该进入复习答题页').toHaveCount(0);
  });

  test('判定页记着的词无效时退回该题的答题页，已答进度保留', async ({ page }) => {
    const brokenAnswer = {
      view: 'stats',
      phase: 'home',
      total: 0,
      firstOk: 0,
      Q: [],
      missed: [],
      last: null,
      lr: null,
      rev: {
        keys: ['私', '連れてくる'],
        i: 1,
        ok: 1,
        bad: 0,
        total: 2,
        last: 'そんな語',
        lr: { kind: 'ans', ok: true, typed: 'わたし' },
      },
      revPhase: 'answer',
    } as SeededSession;
    await openApp(page, {
      storage: {
        [STORAGE.session]: brokenAnswer,
        [STORAGE.fsrs]: fsrsWith({ 私: fsrsCard(), 連れてくる: fsrsCard() }),
      },
    });

    await expectQuiz(page);
    await expect(page.locator('#app .verdict'), '没有可用的判定时退回答题页').toHaveCount(0);
    expect(await currentHeadword(page), '退回答题页的是这一题本身').toBe('連れてくる');
    expect(await reviewProgress(page), '已答进度仍然保留').toEqual({ done: 1, total: 2 });
  });
});

test.describe('复习的读屏播报', () => {
  test('待复习数量变化、复习开始与复习结束都进 #live', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.settings]: settings({ count: 1 }), [STORAGE.fsrs]: EMPTY_FSRS },
    });
    // 首次绘制只记基线：还没有待复习词条，不该先播报一个 0
    expect(await liveAnnouncement(page), '刚打开页面时不该播报待复习数量').not.toContain('待复习');

    await startRound(page);
    await submitAnswer(page, WRONG_READING);
    await expect
      .poll(() => liveAnnouncement(page), {
        message: '练习答错建卡后应播报待复习数量变成 1',
        timeout: 5000,
      })
      .toContain('待复习 1 个');
    expect(
      await liveAnnouncement(page),
      '同一次播报里应保留答错的判定文案',
    ).toContain('不对');

    await openStats(page);
    await expect(dueBadge(page), '答错后徽标应为 1').toHaveText('1');
    await startReview(page);
    await expect
      .poll(() => liveAnnouncement(page), { message: '开始复习应播报', timeout: 5000 })
      .toContain('开始复习');

    // 复习答对后这张卡推到将来：判定文案与新的数量合成一次播报，判定反馈不被顶掉
    await answerCorrectly(page);
    await expect
      .poll(() => liveAnnouncement(page), {
        message: '复习答对后应播报判定结果',
        timeout: 5000,
      })
      .toContain('答对了');
    expect(
      await liveAnnouncement(page),
      '同一次播报里还应带上新的待复习数量，而不是只剩数量',
    ).toContain('待复习 0 个');

    await nextCard(page);
    await reviewBack(page);
    await expect
      .poll(() => liveAnnouncement(page), {
        message: '结束复习应播报「复习结束，待复习 0 个」',
        timeout: 5000,
      })
      .toContain('复习结束，待复习 0 个');
    await expect(dueBadge(page), '复习答对后徽标归零').toHaveText('0');
  });
});
