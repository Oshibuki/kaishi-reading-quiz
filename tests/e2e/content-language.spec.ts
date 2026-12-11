import { test, expect } from '@playwright/test';
import {
  N5_DECK_ID,
  contentLangSelect,
  currentContentLang,
  contentLangOptions,
  deckIndex,
  deckSliceRows,
  inDrawOrder,
  deckPool,
  openApp,
  pickWord,
  seedDeckQuiz,
  setLanguage,
  selectDeck,
  setContentLang,
  settings,
  STORAGE,
} from './helpers/app';
import {
  currentHeadword,
  startRound,
  submitAnswer,
  WRONG_READING,
} from './helpers/quiz';

/**
 * 内容语言能力声明与降级（spec #79 / ticket #85）：
 * 每个练习集按构建期声明支持简/繁/英中的若干语种，切换只显示支持的语种；
 * 缺失语种降级到第一可用（ADR-0013 的文档记录取舍）；界面语言与内容语言正交。
 * 所有断言只走页面可见行为与选择器状态。
 *
 * eggrolls 集声明简繁两种，用例需要「简繁释义确实不同」的词：从 n5 分片里
 * 按数据查出第一个满足条件的词，预置成当前题目，而不是假设某个词一定被抽到。
 */

/** n5 里第一个简繁释义确实不同的词（判定页要能区分两种内容语言）。 */
async function n5TraditionalDiffWord(page: import('@playwright/test').Page) {
  const { DECK_INDEX } = await deckIndex(page, N5_DECK_ID);
  const rows = await deckSliceRows(page, N5_DECK_ID);
  const candidates = inDrawOrder(deckPool(DECK_INDEX));
  return pickWord(candidates, rows, DECK_INDEX,
    (sense) => !!sense.meaningTC && sense.meaningTC !== sense.meaning);
}

test.describe('内容语言能力声明', () => {
  test('默认集声明英文与简体：选项按声明列出，显式选择后与界面语言解耦', async ({ page }) => {
    await openApp(page);

    expect(await contentLangOptions(page), '默认集应声明英文与简体两种内容语言')
      .toEqual(['en', 'zh-CN']);

    // 显式选中文内容后，切界面语言不应改动内容语言（两者正交）
    await setContentLang(page, 'zh-CN');
    await setLanguage(page, 'en');
    expect(await currentContentLang(page), '界面语言切成英文不应改动内容语言').toBe('zh-CN');

    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 1 }) } });
    await setContentLang(page, 'zh-CN');
    await setLanguage(page, 'en');
    await startRound(page);
    await submitAnswer(page, WRONG_READING);
    // 界面文案是英文，释义是中文内容：两个维度各自独立
    await expect(page.getByRole('heading', { name: 'Reading Practice' })).toBeVisible();
    // 判定结论由朱印承担（#106）：可见字形是 X，读屏名称是英文判定文案
    const seal = page.locator('#app .verdict-head .seal');
    await expect(seal, '英文界面的朱印字形').toHaveText('X');
    await expect(seal, '英文界面的朱印无障碍名称').toHaveAttribute('aria-label', 'Not quite');
    // 差异对比的标签也跟随界面语言（内容语言仍是中文）
    await expect(page.locator('#app .diff-right .verdict-ans-l'), '英文界面的正确读音标签')
      .toHaveText('Correct reading:');
    const headword = await currentHeadword(page);
    const entry = await page.evaluate(async (w) => {
      const url = new URL('assets/deck.js', document.baseURI).href;
      const mod = (await import(url)) as { DECK: { w: string; r: string[][] }[] };
      const hit = mod.DECK.find((d) => d.w === w);
      return hit ? hit.r[0][1] : null;
    }, headword);
    await expect(page.locator('#app .mean').first(), '中文内容语言应显示简体释义')
      .toHaveText(entry);
  });

  test('eggrolls 集声明简繁：判定页显示简体，切繁体显示繁体释义', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 1, auto: false }) } });
    await selectDeck(page, N5_DECK_ID);

    expect(await contentLangOptions(page), 'eggrolls 集应声明简体与繁体，没有英文')
      .toEqual(['zh-CN', 'zh-TW']);
    expect(await currentContentLang(page), '默认内容语言应落在第一可用语种').toBe('zh-CN');

    // 钉住一个「简繁释义不同」的词，判定页才能区分两种内容语言
    const { word, sense } = await n5TraditionalDiffWord(page);
    expect(sense.meaningTC, `「${word}」应有繁体义项`).toBeTruthy();
    expect(sense.meaningTC, `「${word}」的简繁释义应不同`).not.toBe(sense.meaning);
    await seedDeckQuiz(page, N5_DECK_ID, word);
    expect(await currentHeadword(page), '预置后应停留在指定的词').toBe(word);
    await submitAnswer(page, WRONG_READING);

    await expect(page.locator('#app .mean').first(), '简体内容应显示简体释义')
      .toHaveText(sense.meaning);
    await setContentLang(page, 'zh-TW');
    await expect(page.locator('#app .mean').first(), '繁体内容应显示繁体释义')
      .toHaveText(sense.meaningTC!);

    await setContentLang(page, 'zh-CN');
    await expect(page.locator('#app .mean').first(), '切回简体应显示简体释义')
      .toHaveText(sense.meaning);
  });

  test('切到不支持英文的集时英文降级到第一可用，不空白不崩溃', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings({ count: 1, auto: false }),
        [STORAGE.contentLang]: 'en',
      },
    });
    // 默认集上显式选了英文内容
    expect(await currentContentLang(page), '默认集应接受显式英文选择').toBe('en');

    await selectDeck(page, N5_DECK_ID);

    expect(await contentLangOptions(page), 'eggrolls 集不应提供英文选项').not.toContain('en');
    expect(await currentContentLang(page), '英文缺失应降级到第一可用语种（简体）')
      .toBe('zh-CN');

    // 降级后判定页显示的是简体释义（不是空白，也不是英文的 —）
    const { word, sense } = await n5TraditionalDiffWord(page);
    await seedDeckQuiz(page, N5_DECK_ID, word);
    await submitAnswer(page, WRONG_READING);
    await expect(page.locator('#app .mean').first(), '降级后应显示简体释义而不是空白')
      .toHaveText(sense.meaning);
    await expect(page.locator('#app .mean').first(), '降级后不应显示英文缺失占位')
      .not.toHaveText('—');
    await expect(page.locator('#app .sent-zh').first()).not.toHaveText('—');
  });

  test('界面语言中英切换不影响内容语言选择与释义语种', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 1, auto: false }) } });
    await selectDeck(page, N5_DECK_ID);
    const { word, sense } = await n5TraditionalDiffWord(page);
    await seedDeckQuiz(page, N5_DECK_ID, word);
    await setContentLang(page, 'zh-TW');
    await submitAnswer(page, WRONG_READING);

    await setLanguage(page, 'en');
    expect(await currentContentLang(page), '界面切英文不应改动内容语言').toBe('zh-TW');
    await expect(page.locator('#app .mean').first(), '英文界面下繁体内容仍显示繁体释义')
      .toHaveText(sense.meaningTC!);

    await setLanguage(page, 'zh');
    await expect(page.locator('#app .mean').first(), '中文界面下内容语言保持不变')
      .toHaveText(sense.meaningTC!);
  });
});