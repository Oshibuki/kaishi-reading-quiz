import { test, expect } from '@playwright/test';
import { openApp, settings, STORAGE, readStored, tally, type StoredSession, type StoredStats } from './helpers/app';
import {
  acceptedReadings,
  answerCorrectly,
  correctReadingsLine,
  currentHeadword,
  dropCurrent,
  expectDone,
  expectQuiz,
  missedWords,
  nextCard,
  progress,
  startRound,
  submitAnswer,
  verdict,
  WRONG_READING,
} from './helpers/quiz';

test.describe('答错、跳过与不再出现', () => {
  test('答错时显示「不对」、你的答案和正确读音，统计记为未答对', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);

    const word = await currentHeadword(page);
    const readings = await acceptedReadings(page, word);
    await submitAnswer(page, WRONG_READING);

    const result = await verdict(page);
    expect(result.kind).toBe('bad');
    expect(result.title).toBe('不对');
    expect(result.typed).toBe(WRONG_READING);
    for (const reading of readings) {
      expect(await correctReadingsLine(page)).toContain(reading);
    }

    await expect(tally(page)).toHaveText('累计 1 题 · 正确率 0%');
    expect(await readStored<StoredStats>(page, STORAGE.stats)).toMatchObject({ n: 1, ok: 0 });
    expect((await readStored<StoredSession>(page, STORAGE.session))?.missed).toContain(word);
  });

  test('答错的词会在之后几题重做，最多重做 3 次后不再出现', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    await startRound(page);

    const word = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    await nextCard(page);

    // 先答对其它题，错词会被插回队列
    for (let guard = 0; guard < 10 && (await currentHeadword(page)) !== word; guard += 1) {
      await answerCorrectly(page);
      await nextCard(page);
    }

    // 第 2、3、4 次仍然回到同一个词；第 4 次之后再不复现
    for (let attempt = 2; attempt <= 4; attempt += 1) {
      expect(await currentHeadword(page), `第 ${attempt} 次应回到「${word}」`).toBe(word);
      await submitAnswer(page, WRONG_READING);
      if (attempt < 4) await nextCard(page);
    }
    await nextCard(page);

    await expectDone(page);
    expect(await missedWords(page)).toEqual([word]);
    // 4 次答错 + 另外两题答对，共 6 次作答
    expect(await readStored<StoredStats>(page, STORAGE.stats)).toMatchObject({ n: 6, ok: 2 });
  });

  test('跳过（输入 s）会显示答案并记入错词，但不重做', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    await startRound(page);

    const word = await currentHeadword(page);
    const readings = await acceptedReadings(page, word);
    await submitAnswer(page, 's');

    const result = await verdict(page);
    expect(result.kind).toBe('skip');
    expect(result.title).toBe('已跳过');
    expect(result.typed).toBeNull();
    expect(result.readings).toEqual(expect.arrayContaining(readings));

    expect((await readStored<StoredSession>(page, STORAGE.session))?.missed).toContain(word);
    // 跳过不算作答
    await expect(tally(page)).toHaveText('尚未开始');

    await nextCard(page);
    expect(await progress(page)).toEqual({ done: 1, total: 3, remaining: 2 });
    expect(await currentHeadword(page)).not.toBe(word);

    await answerCorrectly(page);
    await nextCard(page);
    await answerCorrectly(page);
    await nextCard(page);

    await expectDone(page);
    expect(await missedWords(page)).toEqual([word]);
  });

  test('点击「跳过」按钮与输入 s 效果一致', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    await startRound(page);

    await page.locator('[data-act="skip"]').click();
    expect((await verdict(page)).kind).toBe('skip');
  });

  test('输入 d 让该词本轮不再出现，且不计入错词', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    await startRound(page);

    const dropped = await currentHeadword(page);
    await dropCurrent(page);

    await expectQuiz(page);
    expect(await currentHeadword(page)).not.toBe(dropped);
    expect(await progress(page)).toEqual({ done: 1, total: 3, remaining: 2 });
    const session = await readStored<StoredSession>(page, STORAGE.session);
    expect(session?.Q.map(([w]) => w)).not.toContain(dropped);
    expect(session?.missed).not.toContain(dropped);

    await answerCorrectly(page);
    await nextCard(page);
    await answerCorrectly(page);
    await nextCard(page);

    await expectDone(page);
    expect(await missedWords(page)).toEqual([]);
    await expect(page.locator('#app .lede').last()).toHaveText('全部首次答对。');
  });
});
