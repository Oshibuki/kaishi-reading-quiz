import { test, expect } from '@playwright/test';
import { openApp, expectHome, seedV2Part, settings, STORAGE, v2Session, v2Stats, type StoredSession } from './helpers/app';
import {
  acceptedReadings,
  answerCorrectly,
  currentHeadword,
  deckWords,
  expectDone,
  expectQuiz,
  goHome,
  missedWords,
  nextCard,
  progress,
  reloadApp,
  resumeLabel,
  resumeRound,
  startRound,
  submitAnswer,
  toKatakana,
  verdict,
  WRONG_READING,
} from './helpers/quiz';

test.describe('结算与继续上一轮', () => {
  test('完成一轮后结算：题数、首次答对、错词列表与下一步入口', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    await startRound(page);

    await answerCorrectly(page);
    await nextCard(page);

    const wrongWord = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    await nextCard(page);

    // 错词会被插回队列；把剩下的题做完（有上限，避免死循环）
    for (let guard = 0; guard < 10 && (await page.locator('#qf').count()) > 0; guard += 1) {
      await answerCorrectly(page);
      await nextCard(page);
    }

    await expectDone(page);
    await expect(page.locator('#app .lede').first()).toHaveText('共 3 题，首次答对 2 题。');
    expect(await missedWords(page)).toEqual([wrongWord]);
    await expect(page.getByRole('button', { name: '再练一轮' })).toBeVisible();
    await expect(page.getByRole('button', { name: '返回设置' })).toBeVisible();
    // 结算页改版（#92）：首次答对率进度条带文字说明，四个数字块带 data-done 标名
    const rate = page.locator('#app .done-rate[role="img"]');
    await expect(rate, '应有首次答对率进度条').toBeVisible();
    await expect(rate, '进度条应带文字说明，不只靠颜色').toHaveAttribute('aria-label', '首次答对率 67%');
    await expect(page.locator('#app .done-rate-text')).toHaveText('首次答对率 67%');
    await expect(page.locator('#app .done-num[data-done="total"] b')).toHaveText('3');
    await expect(page.locator('#app .done-num[data-done="first-ok"] b')).toHaveText('2');
    await expect(page.locator('#app .done-num[data-done="skip"] b')).toHaveText('0');
    await expect(page.locator('#app .done-num[data-done="redo"] b')).toHaveText('1');
    await expect(page.locator('#app .done-missed-title')).toHaveText('需要再看的词 · 1 个');
    await expect(page.locator('#app .done-missed-note')).toHaveText('例句链接会在新标签页打开。');
    await expect(page.locator('#app .done-row .nade').first()).toHaveText('更多例句 ↗');
    await expect(page.locator('#app .done-row .done-typed').first()).toContainText('你打的：');

    await page.getByRole('button', { name: '再练一轮' }).click();
    await expectQuiz(page);
    expect(await progress(page)).toEqual({ done: 0, total: 3, remaining: 3 });
  });

  test('返回设置保留进度，点「继续上一轮」回到刚才那道题', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);

    await answerCorrectly(page);
    await nextCard(page);
    const pausedAt = await currentHeadword(page);

    await goHome(page);
    await expectHome(page);
    await expect(page.locator('#app .resume-card'), '应出现续玩卡').toBeVisible();
    await expect(page.locator('#app .resume-progress')).toHaveText('已完成 1 / 10 题');
    await expect(resumeLabel(page)).toHaveText('继续上一轮');

    await resumeRound(page);
    await expectQuiz(page);
    expect(await currentHeadword(page)).toBe(pausedAt);
    expect(await progress(page)).toEqual({ done: 1, total: 10, remaining: 9 });
  });

  test('刷新页面后回到原来的题目', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);

    await answerCorrectly(page);
    await nextCard(page);
    const expected = await currentHeadword(page);

    await reloadApp(page);

    await expectQuiz(page);
    expect(await currentHeadword(page)).toBe(expected);
    expect(await progress(page)).toEqual({ done: 1, total: 10, remaining: 9 });
  });

  test('预置会话（localStorage）时首页直接提供继续上一轮', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const [first, second] = await deckWords(page, 2);

    // 用户答题中途点「返回设置」后的会话形状
    const session: StoredSession = {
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
    await seedV2Part(page, { stats: null, fsrs: null, session: session });
    await reloadApp(page);

    await expectHome(page);
    await expect(page.locator('#app .resume-card'), '应出现续玩卡').toBeVisible();
    await expect(page.locator('#app .resume-progress')).toHaveText('已完成 2 / 4 题');
    await expect(resumeLabel(page)).toHaveText('继续上一轮');

    await resumeRound(page);
    await expectQuiz(page);
    expect(await currentHeadword(page)).toBe(first);
    expect(await progress(page)).toEqual({ done: 2, total: 4, remaining: 2 });
  });

  test('键盘：回车提交、答案视图回车进入下一题、输入 s 跳过', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);

    const word = await currentHeadword(page);
    const reading = (await acceptedReadings(page, word))[0];
    await page.locator('#in').fill(toKatakana(reading));
    await page.keyboard.press('Enter');
    expect((await verdict(page)).kind).toBe('ok');

    // 答案视图里没有输入框，回车仍然进入下一题
    await page.keyboard.press('Enter');
    await expectQuiz(page);
    expect(await progress(page)).toEqual({ done: 1, total: 10, remaining: 9 });

    await page.locator('#in').fill('s');
    await page.keyboard.press('Enter');
    expect((await verdict(page)).kind).toBe('skip');
  });

  test('一轮开始时的会话数据来自页面内嵌词表，不依赖真实用户历史', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);

    const session = await v2Session(page);
    expect(session?.Q).toHaveLength(10);
    expect(session?.Q.every(([w]) => typeof w === 'string' && w.length > 0)).toBe(true);
    expect(session?.missed).toEqual([]);
    expect(await v2Stats(page), '作答前累计统计还没写过').toBeNull();
  });
});
