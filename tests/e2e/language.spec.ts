import { test, expect, type Page } from '@playwright/test';
import {
  openApp,
  langToggle,
  setLanguage,
  uiStrings,
  cjkStrings,
  tally,
  settings,
  readStored,
  STORAGE,
} from './helpers/app';
import {
  currentHeadword,
  deckEntry,
  dropCurrent,
  expectDone,
  expectQuiz,
  missedWords,
  nextCard,
  progress,
  reloadApp,
  startRound,
  submitAnswer,
  verdict,
  WRONG_READING,
} from './helpers/quiz';

test.describe('语言开关', () => {
  test('语言区只有一枚图标按钮，中/A 显示当前语言且点击循环切换', async ({ page }) => {
    await openApp(page);
    const button = page.locator('[data-lang-toggle]');

    await expect(button, '导航语言区应只有一枚按钮').toHaveCount(1);
    await expect(page.locator('[data-lang]'), '不应再有「中 / A」两态分段按钮').toHaveCount(0);
    await expect(button, '中文态可见字形应为「中」').toHaveText('中');
    await expect(button, '不应保留两态按钮的 aria-pressed').not.toHaveAttribute('aria-pressed');
    const glyphSize = await button.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(glyphSize, `字形应与图标一致（18–20px），实际：${glyphSize}px`).toBeGreaterThanOrEqual(18);
    expect(glyphSize, `字形应小到与图标一致（18–20px），实际：${glyphSize}px`).toBeLessThanOrEqual(20);
    await expect(button, '中文态可读名称应说明当前语言').toHaveAttribute('aria-label', '界面语言：中文');
    await expect(button, '中文态提示应说明点击动作').toHaveAttribute('title', '点击切换到英文');
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');

    await button.click();

    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(button, '英文态可见字形应为「A」').toHaveText('A');
    await expect(button, '英文态可读名称应用英文说明当前语言').toHaveAttribute(
      'aria-label',
      'Interface language: English',
    );
    await expect(button, '英文态提示应用英文说明点击动作').toHaveAttribute(
      'title',
      'Click to switch to Chinese',
    );
    await expect(page.getByRole('heading', { name: 'Reading Practice' })).toBeVisible();
    await expect(page).toHaveTitle('Kaishi Reading Practice');

    await button.click();

    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await expect(button, '再次点击应回到中文字形').toHaveText('中');
    await expect(page.getByRole('heading', { name: '读音练习' })).toBeVisible();
    await expect(page).toHaveTitle('Kaishi 读音练习');
  });

  test('英文模式下首页、设置、提示、页脚与累计行全部英文', async ({ page }) => {
    await openApp(page);
    await setLanguage(page, 'en');

    const texts = [
      ...(await uiStrings(page, '#app')),
      ...(await uiStrings(page, '#tally')),
      ...(await uiStrings(page, '#sub')),
      ...(await uiStrings(page, '#title')),
      ...(await uiStrings(page, '.foot')),
    ];
    expect(cjkStrings(texts), `英文模式下不应出现中文界面文案：${JSON.stringify(texts)}`).toEqual([]);

    await expect(page.getByLabel(/Only words that contain kanji/)).toBeChecked();
    await expect(page.getByLabel(/At most 3 readings/)).toBeChecked();
    await expect(page.getByLabel(/Of at most 4 characters/)).toBeChecked();
    await expect(page.getByLabel(/Read the readings and example sentences aloud/)).toBeChecked();
    await expect(page.getByRole('button', { name: 'Start · 20 questions' })).toBeEnabled();
    await expect(tally(page)).toHaveText('Not started');
  });

  test('英文模式下答题页全部英文，词头与读音仍是日语原文', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 10 }) } });
    await startRound(page);
    const headword = await currentHeadword(page);

    await setLanguage(page, 'en');

    await expectQuiz(page);
    expect(await currentHeadword(page), '词头应保持日语原文').toBe(headword);
    await expect(page.locator('#app h2.head')).toHaveAttribute('lang', 'ja');
    expect(await progress(page)).toEqual({ done: 0, total: 10, remaining: 10 });
    await expect(page.getByRole('button', { name: 'Submit' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Skip (type s)' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back to settings (progress is kept)' })).toBeVisible();
    await expect(page.locator('#in')).toHaveAttribute('aria-label', 'Reading');

    const texts = await uiStrings(page, '#app');
    expect(cjkStrings(texts), `答题页不应出现中文界面文案：${JSON.stringify(texts)}`).toEqual([]);
  });

  test('英文模式答案页用牌组里的英文释义与例句译文，词头、读音、例句保持日语', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await setLanguage(page, 'en');
    await startRound(page);

    const word = await currentHeadword(page);
    const entry = await deckEntry(page, word);
    const english = entry.e![0];
    expect(english.meaning, '真实牌组应带有英文释义').toBeTruthy();

    await submitAnswer(page, entry.a[0]);

    expect((await verdict(page)).kind).toBe('ok');
    expect((await verdict(page)).title).toBe('Correct');

    await expect(page.locator('#app .mean').first(), '释义应来自牌组的英文字段').toHaveText(english.meaning);
    await expect(page.locator('#app .kana').first(), '读音保持日语原文').toHaveAttribute('lang', 'ja');
    await expect(page.locator('#app .sent').first(), '例句保持日语原文').toHaveAttribute('lang', 'ja');
    await expect(page.locator('#app .sent-zh').first()).toHaveText(english.sentenceMeaning);
    await expect(page.locator('#app .readline .meta').first(), '释义条数应使用英文单复数').toHaveText(
      entry.r.length === 1 ? '1 sense' : `${entry.r.length} senses`,
    );

    const texts = await uiStrings(page, '#app');
    expect(cjkStrings(texts), `答案页不应出现中文界面文案：${JSON.stringify(texts)}`).toEqual([]);
  });

  test('缺少英文内容时显示占位符 —，不回退中文', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await setLanguage(page, 'en');
    await startRound(page);

    const word = await currentHeadword(page);
    const entry = await deckEntry(page, word);
    // 模拟「该词条没有英文数据」：清掉它的英文义项后再作答
    await page.evaluate(async (w) => {
      const { DECK } = (await import(new URL('assets/deck.js', document.baseURI).href)) as {
        DECK: { w: string; e: unknown[] }[];
      };
      DECK.find((d) => d.w === w)!.e = [];
    }, word);

    await submitAnswer(page, entry.a[0]);

    await expect(page.locator('#app .mean').first(), '缺少英文释义时应显示占位符').toHaveText('—');
    await expect(page.locator('#app .note').first(), '缺少英文备注时应显示占位符').toHaveText('—');
    await expect(page.locator('#app .sent-zh').first(), '缺少例句译文时应显示占位符').toHaveText('—');

    const texts = await uiStrings(page, '#app');
    expect(cjkStrings(texts), `缺少英文时不应回退中文：${JSON.stringify(texts)}`).toEqual([]);
  });

  test('英文模式词头优先用英文牌组的词形，中文模式用中文词形', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);
    const word = await currentHeadword(page);
    // 用一个既不等于中文词形、也不像日语的标记，区分「读了 ew」与「读了 w」。
    // 答题页读的是轻量索引词条（modules/deck.js 的 DECK），变异就落在这里。
    await page.evaluate(async (w) => {
      const { DECK } = (await import(new URL('assets/modules/deck.js', document.baseURI).href)) as {
        DECK: { w: string; ew?: string }[];
      };
      DECK.find((d) => d.w === w)!.ew = 'EW-MARKER';
    }, word);

    await setLanguage(page, 'en');
    await expectQuiz(page);
    await expect(page.locator('#app h2.head').first(), '英文模式应显示英文牌组的词形').toHaveText(
      'EW-MARKER',
    );

    await setLanguage(page, 'zh');
    await expect(page.locator('#app h2.head').first(), '中文模式应显示中文词形').toHaveText(word);
  });

  test('英文模式例句用英文牌组的例句，中文模式用中文原句', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);
    const word = await currentHeadword(page);
    const entry = await deckEntry(page, word);
    expect(entry.e?.length, '真实牌组应带有英文义项').toBeTruthy();

    await page.evaluate(async (w) => {
      const { DECK } = (await import(new URL('assets/deck.js', document.baseURI).href)) as {
        DECK: {
          w: string;
          r: unknown[][];
          e?: { sentence: string }[];
        }[];
      };
      const found = DECK.find((d) => d.w === w)!;
      found.r[0][4] = '中文原句マーカー';
      found.e![0].sentence = '英文例句マーカー';
    }, word);

    await submitAnswer(page, entry.a[0]);
    await expect(page.locator('#app .sent').first(), '中文模式应显示中文原句').toHaveText(
      '中文原句マーカー',
    );

    await setLanguage(page, 'en');
    await expect(page.locator('#app .sent').first(), '英文模式应显示英文牌组的例句').toHaveText(
      '英文例句マーカー',
    );
  });

  test('英文模式结算页全部英文，错词释义用英文', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    await setLanguage(page, 'en');
    await startRound(page);

    const wrongWord = await currentHeadword(page);
    const english = (await deckEntry(page, wrongWord)).e![0];
    await submitAnswer(page, WRONG_READING);
    await nextCard(page);
    for (let guard = 0; guard < 3 && (await page.locator('#qf').count()) > 0; guard += 1) {
      await dropCurrent(page);
    }

    await expectDone(page);
    await expect(page.locator('#app .lede').first()).toHaveText('3 questions, 0 correct on the first try.');
    await expect(page.locator('#app .sum-h')).toHaveText('Words to review');
    expect(await missedWords(page)).toEqual([wrongWord]);
    await expect(page.locator('#app .missed .meta').first(), '错词的释义应来自英文字段').toHaveText(
      english.meaning,
    );
    await expect(page.getByRole('button', { name: 'Practice again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back to settings' })).toBeVisible();
    await expect(tally(page)).toHaveText('1 answered · 0% correct');

    const texts = await uiStrings(page, '#app');
    expect(cjkStrings(texts), `结算页不应出现中文界面文案：${JSON.stringify(texts)}`).toEqual([]);
  });
});

const stored = (page: Page) =>
  page.evaluate((keys) => ({
    settings: localStorage.getItem(keys.settings),
    stats: localStorage.getItem(keys.stats),
    session: localStorage.getItem(keys.session),
  }), STORAGE);

test.describe('切换语言不影响正在进行的状态', () => {
  test('切换语言保留当前题目、已输入内容、进度、会话与统计', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 10 }) } });
    await startRound(page);

    const first = await currentHeadword(page);
    const reading = (await deckEntry(page, first)).a[0];
    await submitAnswer(page, reading);
    await nextCard(page);

    const current = await currentHeadword(page);
    const before = await stored(page);
    await page.locator('#in').fill('わた');

    await setLanguage(page, 'en');

    await expectQuiz(page);
    expect(await currentHeadword(page), '切换语言不应换题').toBe(current);
    expect(await progress(page)).toEqual({ done: 1, total: 10, remaining: 9 });
    await expect(page.locator('#in'), '切换语言不应清空正在输入的内容').toHaveValue('わた');
    expect(await stored(page), '切换语言不应改写设置、统计与会话').toEqual(before);

    await setLanguage(page, 'zh');

    expect(await currentHeadword(page)).toBe(current);
    expect(await stored(page)).toEqual(before);
  });

  test('切换语言不会重新触发朗读，答案视图仍显示同一题的判定', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { spoken: number; played: number };
      w.spoken = 0;
      w.played = 0;
      const speak = window.speechSynthesis.speak.bind(window.speechSynthesis);
      window.speechSynthesis.speak = (u: SpeechSynthesisUtterance) => {
        w.spoken += 1;
        return speak(u);
      };
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
        w.played += 1;
        return play.call(this);
      };
    });

    await openApp(page, { storage: { [STORAGE.settings]: settings({ auto: false }) } });
    await startRound(page);
    const word = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    expect((await verdict(page)).kind).toBe('bad');

    const before = await page.evaluate(() => {
      const w = window as unknown as { spoken: number; played: number };
      return { spoken: w.spoken, played: w.played };
    });

    await setLanguage(page, 'en');
    await page.waitForTimeout(400);

    const after = await page.evaluate(() => {
      const w = window as unknown as { spoken: number; played: number };
      return { spoken: w.spoken, played: w.played };
    });
    expect(after, '切换语言不应开始新的朗读').toEqual(before);

    const result = await verdict(page);
    expect(result.kind, '答案视图应仍是同一题的判定').toBe('bad');
    expect(await currentHeadword(page), '答案视图的词头应是同一题').toBe(word);
  });
});

test.describe('语言选择的记忆', () => {
  test('选择会写入 localStorage，刷新后保持英文', async ({ page }) => {
    await openApp(page);
    await setLanguage(page, 'en');
    expect(await readStored<string>(page, STORAGE.language)).toBe('en');

    await reloadApp(page);

    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { name: 'Reading Practice' })).toBeVisible();
    await expect(langToggle(page), '刷新后字形应仍是英文态的「A」').toHaveText('A');
    await expect(langToggle(page), '刷新后可读名称应是英文').toHaveAttribute(
      'aria-label',
      'Interface language: English',
    );
  });

  test('预置英文后再切回中文，刷新后保持中文', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.language]: 'en' } });
    await expect(page.getByRole('heading', { name: 'Reading Practice' })).toBeVisible();

    await setLanguage(page, 'zh');
    await reloadApp(page);

    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await expect(page.getByRole('heading', { name: '读音练习' })).toBeVisible();
  });
});

test.describe('测试辅助函数', () => {
  test('uiStrings 对不存在的根选择器抛错，而不是静默返回空数组', async ({ page }) => {
    await openApp(page);
    await expect(uiStrings(page, '#missing-root')).rejects.toThrow(/找不到根元素/);
  });
});
