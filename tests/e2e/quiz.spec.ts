import { test, expect } from '@playwright/test';
import { openApp, expectHome, settings, STORAGE, readStored, tally, type StoredSession, type StoredStats } from './helpers/app';
import {
  acceptedReadings,
  correctReadingsLine,
  currentHeadword,
  expectQuiz,
  nextCard,
  progress,
  startRound,
  submitAnswer,
  toKatakana,
  verdict,
} from './helpers/quiz';

test.describe('开始一轮与答对', () => {
  test('从首页开始一轮，进入答题并写入会话进度', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 10 }) } });
    await expectHome(page);

    await startRound(page);

    await expectQuiz(page);
    await expect(page.locator('#in')).toBeFocused();
    await expect(page.locator('h2.head[lang="ja"]')).toHaveText(/\S+/);
    expect(await progress(page)).toEqual({ done: 0, total: 10, remaining: 10 });

    const session = await readStored<StoredSession>(page, STORAGE.session);
    expect(session?.phase).toBe('quiz');
    expect(session?.total).toBe(10);
    expect(session?.Q).toHaveLength(10);
  });

  test('答对后显示释义与该词全部读音，累计统计同步更新', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);

    const word = await currentHeadword(page);
    const readings = await acceptedReadings(page, word);
    await submitAnswer(page, readings[0]);

    const result = await verdict(page);
    expect(result.kind).toBe('ok');
    expect(result.title).toBe('答对了');
    expect(await correctReadingsLine(page)).toContain(readings[0]);
    expect(result.readings).toEqual(expect.arrayContaining(readings));
    await expect(page.locator('.mean').first()).not.toBeEmpty();

    await expect(tally(page)).toHaveText('累计 1 题 · 正确率 100%');
    const stats = await readStored<StoredStats>(page, STORAGE.stats);
    expect(stats).toMatchObject({ n: 1, ok: 1 });
    expect(stats?.w[word], '词条掌握度按规范词头记录答对与最近结果').toEqual({
      ok: 1,
      bad: 0,
      last: 'ok',
      streak: 1,
    });
  });

  test('片假名输入等同于平假名，任一读音都算答对', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);

    const word = await currentHeadword(page);
    const readings = await acceptedReadings(page, word);
    await submitAnswer(page, toKatakana(readings[readings.length - 1]));

    expect((await verdict(page)).kind).toBe('ok');
  });

  test('答对后进入下一题，进度递增', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);

    const first = await currentHeadword(page);
    await submitAnswer(page, (await acceptedReadings(page, first))[0]);
    await nextCard(page);

    await expectQuiz(page);
    expect(await progress(page)).toEqual({ done: 1, total: 10, remaining: 9 });
    expect(await currentHeadword(page)).not.toBe(first);
    await expect(page.locator('#in')).toHaveValue('');
  });
});
