import { expect, test } from '@playwright/test';
import { openApp, readStored, settings, STORAGE, type Settings, type StoredSession } from './helpers/app';
import { challenge, startChallenge } from './helpers/challenge';
import {
  acceptedReadings,
  answerCorrectly,
  currentHeadword,
  deckWords,
  reloadApp,
  startRound,
  submitAnswer,
  toKatakana,
  verdict,
} from './helpers/quiz';
import { fsrsCard, fsrsWith, startReview } from './helpers/review';
import { openStats } from './helpers/stats';

// 把读音里的一个假名换成同元音的另一行：既保证判错，又让 diff 是单点、能命中类型
const KANA_BY_VOWEL: Record<string, string[]> = {
  a: ['あ', 'か', 'さ', 'た', 'な', 'は', 'ま', 'や', 'ら', 'わ', 'が', 'ざ', 'だ', 'ば', 'ぱ'],
  i: ['い', 'き', 'し', 'ち', 'に', 'ひ', 'み', 'り', 'ぎ', 'じ', 'ぢ', 'び', 'ぴ'],
  u: ['う', 'く', 'す', 'つ', 'ぬ', 'ふ', 'む', 'ゆ', 'る', 'ぐ', 'ず', 'づ', 'ぶ', 'ぷ'],
  e: ['え', 'け', 'せ', 'て', 'ね', 'へ', 'め', 'れ', 'げ', 'ぜ', 'で', 'べ', 'ぺ'],
  o: ['お', 'こ', 'そ', 'と', 'の', 'ほ', 'も', 'よ', 'ろ', 'を', 'ご', 'ぞ', 'ど', 'ぼ', 'ぽ'],
};
const VOWEL_OF: Record<string, string> = Object.fromEntries(
  Object.entries(KANA_BY_VOWEL).flatMap(([vowel, list]) => list.map((kana) => [kana, vowel])),
);

/** 把读音的最后一个可替换假名换成同元音的另一行，并确保结果不在受容读音里。 */
function mutateReading(reading: string, accepted: string[]): string {
  const chars = [...reading];
  for (let i = chars.length - 1; i >= 0; i--) {
    const vowel = VOWEL_OF[chars[i]];
    if (!vowel) continue;
    for (const kana of KANA_BY_VOWEL[vowel]) {
      if (kana === chars[i]) continue;
      const candidate = [...chars.slice(0, i), kana, ...chars.slice(i + 1)].join('');
      if (!accepted.includes(candidate)) return candidate;
    }
  }
  return `${reading}く`;
}

test.describe('判定页纠错反馈', () => {
  test('答错时标出差异、给出错误类型，并显示罗马字', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ roma: 'wrong' }) } });
    await startRound(page);

    const word = await currentHeadword(page);
    const readings = await acceptedReadings(page, word);
    await submitAnswer(page, mutateReading(readings[0], readings));

    expect((await verdict(page)).kind, `「${word}」应判为答错`).toBe('bad');
    const fix = page.locator('#app .fix');
    await expect(fix, '答错时应出现「错在哪」').toBeVisible();
    await expect(fix.locator('mark'), '应标出差异假名').not.toHaveCount(0);
    await expect(fix.locator('.fix-type'), '应给出错误类型').toContainText(/长音|清音|浊音|半浊音|拗音|促音/);
    await expect(page.locator('#app .roma-line'), '默认答错时显示罗马字').toContainText('罗马字');
  });

  test('答对不显示「错在哪」，默认也不显示罗马字', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ roma: 'wrong' }) } });
    await startRound(page);

    await answerCorrectly(page);
    await expect(page.locator('#app .fix')).toHaveCount(0);
    await expect(page.locator('#app .roma-line')).toHaveCount(0);
  });

  test('关闭罗马字：答错也不显示', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ roma: 'off' }) } });
    await startRound(page);

    const word = await currentHeadword(page);
    const readings = await acceptedReadings(page, word);
    await submitAnswer(page, mutateReading(readings[0], readings));

    expect((await verdict(page)).kind).toBe('bad');
    await expect(page.locator('#app .fix')).toBeVisible();
    await expect(page.locator('#app .roma-line')).toHaveCount(0);
  });

  test('总是显示罗马字：答对也显示', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ roma: 'always' }) } });
    await startRound(page);

    await answerCorrectly(page);
    await expect(page.locator('#app .fix')).toHaveCount(0);
    await expect(page.locator('#app .roma-line'), 'always 时答对也显示罗马字').toContainText('罗马字');
  });

  test('片假名输入也能定位差异，原答案保留片假名', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ roma: 'wrong' }) } });
    await startRound(page);

    const word = await currentHeadword(page);
    const readings = await acceptedReadings(page, word);
    const wrong = toKatakana(mutateReading(readings[0], readings));
    await submitAnswer(page, wrong);

    const result = await verdict(page);
    expect(result.kind).toBe('bad');
    expect(result.typed, '原「你的答案」应保留片假名').toBe(wrong);
    await expect(page.locator('#app .fix mark')).not.toHaveCount(0);
  });

  test('跳过不显示「错在哪」，默认也不显示罗马字', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ roma: 'wrong' }) } });
    await startRound(page);

    await submitAnswer(page, 's');
    expect((await verdict(page)).kind).toBe('skip');
    await expect(page.locator('#app .fix')).toHaveCount(0);
    await expect(page.locator('#app .roma-line')).toHaveCount(0);
  });

  test('设置页三态：默认只在答错时，切换后持久化', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ roma: 'wrong' }) } });

    await expect(
      page.locator('#opts [name="roma"][value="wrong"]'),
      '默认应选「只在答错时」',
    ).toBeChecked();
    await page.locator('#opts [name="roma"][value="always"]').check();
    await expect
      .poll(async () => (await readStored<Settings>(page, STORAGE.settings))?.roma)
      .toBe('always');

    await reloadApp(page);
    await expect(
      page.locator('#opts [name="roma"][value="always"]'),
      '刷新后应保持「总是显示」',
    ).toBeChecked();
  });

  test('自由挑战不显示「错在哪」', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.settings]: settings({ roma: 'wrong' }), [STORAGE.challenge]: challenge() },
    });
    await startChallenge(page);

    const word = await currentHeadword(page);
    const readings = await acceptedReadings(page, word);
    await submitAnswer(page, mutateReading(readings[0], readings));

    expect((await verdict(page)).kind).toBe('bad');
    await expect(page.locator('#app .fix')).toHaveCount(0);
    await expect(page.locator('#app .roma-line')).toHaveCount(0);
  });

  test('复习判定页不显示「错在哪」', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const [word] = await deckWords(page, 1);
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, JSON.stringify(value)),
      [STORAGE.fsrs, fsrsWith({ [word]: fsrsCard() })] as const,
    );
    await reloadApp(page);
    await openStats(page);
    await startReview(page);

    const readings = await acceptedReadings(page, word);
    await submitAnswer(page, mutateReading(readings[0], readings));

    expect((await verdict(page)).kind).toBe('bad');
    await expect(page.locator('#app .fix')).toHaveCount(0);
    await expect(page.locator('#app .roma-line')).toHaveCount(0);
  });

  test('差异无法归入单一规则时只标位置，不给错误类型', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ roma: 'off' }) } });
    await startRound(page);

    const word = await currentHeadword(page);
    const readings = await acceptedReadings(page, word);
    // 多打两个假名：LCS 只匹配原读音，剩余片段两侧长度不等，归不进任何单一规则
    const wrong = `${readings[0]}ぱぴ`;
    expect(readings, '多打两个假名后不应恰好命中受容读音').not.toContain(wrong);
    await submitAnswer(page, wrong);

    expect((await verdict(page)).kind).toBe('bad');
    const fix = page.locator('#app .fix');
    await expect(fix, '仍应出现「错在哪」并标出差异').toBeVisible();
    await expect(fix.locator('mark'), '应标出差异假名').not.toHaveCount(0);
    await expect(fix.locator('.fix-type'), '无法归类时不应硬猜错误类型').toHaveCount(0);
  });

  test('1920×1080 首屏内渲染 2 义项词的主要内容和下一题按钮', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const word = await page.evaluate(async () => {
      const mod = await import(new URL('assets/deck.js', document.baseURI).href);
      const entry = mod.DECK.find(
        (d) => /[\u3400-\u9fff]/.test(d.w) && d.a.length <= 3 && [...d.w].length <= 4 && d.r.length >= 2,
      );
      return entry.w as string;
    });
    const readings = await acceptedReadings(page, word);
    const session: StoredSession = {
      phase: 'quiz', total: 1, firstOk: 0, Q: [[word, 0]], missed: [], last: null, lr: null,
    };
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, JSON.stringify(value)),
      [STORAGE.session, session] as const,
    );
    await reloadApp(page);
    await submitAnswer(page, mutateReading(readings[0], readings));

    const box = await page.evaluate(() => {
      const nav = document.querySelector('#app .answer > .nav')?.getBoundingClientRect();
      const list = document.querySelector('#app .answer .rd-list')?.getBoundingClientRect();
      const side = document.querySelector('#app .answer-side')?.getBoundingClientRect();
      return {
        innerHeight: window.innerHeight,
        navBottom: nav ? Math.round(nav.bottom) : null,
        listBottom: list ? Math.round(list.bottom) : null,
        sideWidth: side ? Math.round(side.width) : null,
        listWidth: list ? Math.round(list.width) : null,
      };
    });
    expect(box.navBottom, `下一题按钮应在首屏内：${JSON.stringify(box)}`).not.toBeNull();
    expect(box.listBottom, `义项列表应在首屏内：${JSON.stringify(box)}`).not.toBeNull();
    expect(box.navBottom!, `下一题按钮应在首屏内：${JSON.stringify(box)}`).toBeLessThanOrEqual(box.innerHeight);
    expect(box.listBottom!, `义项列表应在首屏内：${JSON.stringify(box)}`).toBeLessThanOrEqual(box.innerHeight);
    expect(box.sideWidth, `应能测到左栏宽度：${JSON.stringify(box)}`).not.toBeNull();
    expect(box.sideWidth!, `判定/词头/纠错所在左栏应占据大部分空间：${JSON.stringify(box)}`).toBeGreaterThan(
      box.listWidth!,
    );
  });
});
