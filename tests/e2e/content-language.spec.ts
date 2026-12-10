import { test, expect } from '@playwright/test';
import {
  openApp,
  setLanguage,
  selectDeck,
  contentLangSelect,
  setContentLang,
  currentContentLang,
  contentLangOptions,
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
 */

const SAMPLE = 'eggrolls-sample';

/** 把样本集第 0 片的首词繁体释义换成标记（测试夹具手术，区分简繁两种释义）。
 *  经构建期加载表变异：与页面 deck.js 走的是同一份分片模块。 */
async function markTraditionalMeaning(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate(async () => {
    const loaderUrl = new URL(
      'assets/decks/eggrolls-sample/deck-slices/loader.js', document.baseURI).href;
    const loader = (await import(loaderUrl)) as {
      loadSlice: (i: number) => Promise<{ SLICE: unknown[][] }>;
    };
    const { SLICE } = await loader.loadSlice(0);
    // 分片行是 [义项数组, 英文义项]：义项数组的第 0 项才是首义项对象
    (SLICE[0][0][0] as Record<string, unknown>).meaningTC = 'TC-MARKER';
  });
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

  test('eggrolls 样本声明简繁：判定页显示简体，切繁体显示繁体释义', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 1, auto: false }) } });
    await selectDeck(page, SAMPLE);

    expect(await contentLangOptions(page), '样本集应声明简体与繁体，没有英文')
      .toEqual(['zh-CN', 'zh-TW']);
    expect(await currentContentLang(page), '默认内容语言应落在第一可用语种').toBe('zh-CN');

    await markTraditionalMeaning(page);
    await startRound(page);
    const headword = await currentHeadword(page);
    expect(headword, '题目应来自样本集').toBeTruthy();

    await submitAnswer(page, WRONG_READING);
    await expect(page.locator('#app .mean').first(), '简体内容应显示简体释义').toHaveText('高中');

    await setContentLang(page, 'zh-TW');
    await expect(page.locator('#app .mean').first(), '繁体内容应显示繁体释义').toHaveText(
      'TC-MARKER',
    );

    await setContentLang(page, 'zh-CN');
    await expect(page.locator('#app .mean').first(), '切回简体应显示简体释义').toHaveText('高中');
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

    await selectDeck(page, SAMPLE);

    expect(await contentLangOptions(page), '样本集不应提供英文选项').not.toContain('en');
    expect(await currentContentLang(page), '英文缺失应降级到第一可用语种（简体）')
      .toBe('zh-CN');

    await startRound(page);
    await submitAnswer(page, WRONG_READING);
    await expect(page.locator('#app .mean').first(), '降级后应显示简体释义而不是空白')
      .toHaveText('高中');
    await expect(page.locator('#app .sent-zh').first()).not.toHaveText('—');
  });

  test('界面语言中英切换不影响内容语言选择与释义语种', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 1, auto: false }) } });
    await selectDeck(page, SAMPLE);
    await markTraditionalMeaning(page);
    await setContentLang(page, 'zh-TW');

    await setLanguage(page, 'en');
    expect(await currentContentLang(page), '界面切英文不应改动内容语言').toBe('zh-TW');
    await startRound(page);
    await submitAnswer(page, WRONG_READING);
    await expect(page.locator('#app .mean').first(), '英文界面下繁体内容仍显示繁体释义')
      .toHaveText('TC-MARKER');

    await setLanguage(page, 'zh');
    await expect(page.locator('#app .mean').first(), '中文界面下内容语言保持不变').toHaveText(
      'TC-MARKER',
    );
  });
});
