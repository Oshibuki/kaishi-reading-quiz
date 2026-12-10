import { test, expect, type Page } from '@playwright/test';
import {
  SECOND_DECK_ID,
  STORAGE,
  deckKey,
  openApp,
  selectDeck,
  settings,
  setLanguage,
  v2Fsrs,
} from './helpers/app';
import {
  currentHeadword,
  expectDone,
  missedWords,
  nextCard,
  startRound,
  submitAnswer,
  WRONG_READING,
} from './helpers/quiz';
import { openStats } from './helpers/stats';
import { reviewGroupWords, REVIEW_GROUPS } from './helpers/review-list';
import { overflowAt } from './helpers/layout';
import { CASES, COLORS, type Art, type Theme, type Scheme } from './helpers/four-theme';

/**
 * 关系词（关联词 / 反义词）判定页附件的浏览器验收（spec #79 / ticket #84）：
 * eggrolls 样本在判定页义项下方展示关系词附件；关系词只是展示——不进入出题队列、
 * 不影响读音判定、不进待复习清单与调度卡；中英文界面与四主题下都不破坏布局。
 * 默认练习集没有关系词，页面与既有判定用例逐项一致。
 * 所有断言只走页面可见行为、存储对外形状与浏览器算出的真实色值。
 */

/** 预置主题与风格后切到 eggrolls 样本并答到「高校」的判定页。
 *  默认筛选（只含汉字的词）下样本集只有「高校」一个词，题目确定。 */
async function openSampleVerdict(
  page: Page, art: Art, theme: Theme, scheme: Scheme, width = 390,
): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  await openApp(page, {
    storage: {
      [STORAGE.art]: art,
      [STORAGE.theme]: theme,
      [STORAGE.settings]: settings(),
    },
  });
  await selectDeck(page, SECOND_DECK_ID);
  await startRound(page);
  expect(await currentHeadword(page), '样本集默认筛选下应只出「高校」').toBe('高校');
  await submitAnswer(page, WRONG_READING);
}

test.describe('判定页关系词附件展示（spec #79 / ticket #84）', () => {
  test('样本集判定页在义项下方展示关系词：类型标签、词头、释义', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await selectDeck(page, SECOND_DECK_ID);
    await startRound(page);
    expect(await currentHeadword(page), '样本集默认筛选下应只出「高校」').toBe('高校');
    await submitAnswer(page, WRONG_READING);

    const senses = page.locator('#app .answer-senses .rd-list');
    const rels = page.locator('#app .rels');
    await expect(rels, '判定页应显示关系词附件').toBeVisible();
    // 附件在义项列表之下：与例句并列的附加信息，不是义项本身
    const s = await senses.boundingBox();
    const r = await rels.boundingBox();
    expect(
      s && r && r.y >= s.y + s.height - 1,
      '关系词附件应在义项列表下方，实际：义项盒 y=0 高=0，附件盒 y=0 高=0',
    ).toBe(true);
    await expect(page.locator('#app .rels > p.meta'), '附件标题应为「关系词」').toHaveText('关系词');
    const li = rels.locator('li').first();
    await expect(li, '关系词条目应标注关联类型').toContainText('关联词');
    await expect(li, '关联词应显示「高等学校」').toContainText('高等学校');
    await expect(li, '关联词应显示释义').toContainText('高级中学');
  });

  test('反义关系词同样按类型标注（样本切片变异，浏览器验收两种类型都可区分）', async ({ page }) => {
    // 样本数据只有关联词；判定页加载分片前把首义项的关系词换成反义，
    // 验证类型标签跟着 kind 走（同一文档内页面与测试拿的是同一份分片模块实例）
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await selectDeck(page, SECOND_DECK_ID);
    await page.evaluate(async () => {
      const url = new URL('assets/decks/eggrolls-sample/deck-slices/slice-00.js', document.baseURI).href;
      const mod = (await import(url)) as { SLICE: [unknown, unknown][] };
      mod.SLICE[0][0][0] = {
        ...(mod.SLICE[0][0][0] as Record<string, unknown>),
        relations: [{ headword: '〜にくい', reading: '〜にくい', meaning: '不容易', kind: 'antonym' }],
      };
    });
    await startRound(page);
    await submitAnswer(page, WRONG_READING);
    const li = page.locator('#app .rels li').first();
    await expect(li, '反义关系词应标注「反义词」').toContainText('反义词');
    await expect(li, '反义关系词应显示词头').toContainText('〜にくい');
    await expect(li, '反义关系词应显示释义').toContainText('不容易');
  });

  test('默认练习集判定页没有关系词附件，页面与既有判定用例一致', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 1 }) } });
    await startRound(page);
    await submitAnswer(page, WRONG_READING);
    await expect(page.locator('#app .rels'), '默认集义项没有关系词，不应渲染附件').toHaveCount(0);
    await expect(page.locator('#app .rd-list li .mean').first()).toBeVisible();
  });

  test('关系词只展示：答错「高校」后待复习清单与调度卡只按词头记，不带关系词', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await selectDeck(page, SECOND_DECK_ID);
    await startRound(page);
    expect(await currentHeadword(page), '样本集默认筛选下应只出「高校」').toBe('高校');
    await submitAnswer(page, WRONG_READING);
    // 展示路径照常，随后验证它没有漏进任何判题 / 调度数据
    await expect(page.locator('#app .rels')).toBeVisible();

    await openStats(page);
    // 答错建的卡落在哪个分组由调度状态决定：四组都扫一遍，清单里只应有「高校」
    const listed: string[] = [];
    for (const group of REVIEW_GROUPS) listed.push(...(await reviewGroupWords(page, group)));
    expect(listed, '待复习清单只应按词头记「高校」').toEqual(['高校']);
    const listText = await page.locator('#stats [data-review="list"]').innerText();
    expect(listText, '待复习清单不应出现关系词「高等学校」').not.toContain('高等学校');

    const cards = await v2Fsrs(page, SECOND_DECK_ID);
    expect(
      Object.keys(cards!.cards),
      '调度卡只应按复合词头建一张，不含关系词',
    ).toEqual([deckKey('高校', SECOND_DECK_ID)]);
  });

  test('关系词不进入出题队列：整轮题目与结算错词只来自本集词表', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 2, kanji: false }) } });
    await selectDeck(page, SECOND_DECK_ID);
    await startRound(page);
    expect(await currentHeadword(page), '按频率应先出「高校」').toBe('高校');
    await submitAnswer(page, WRONG_READING);
    await nextCard(page);
    expect(await currentHeadword(page), '重排后应出「なす」').toBe('なす');
    await submitAnswer(page, WRONG_READING);
    await nextCard(page);
    expect(await currentHeadword(page), '重排后应回到「高校」').toBe('高校');
    await submitAnswer(page, 'こうこう');
    await nextCard(page);
    expect(await currentHeadword(page), '最后一题应是「なす」').toBe('なす');
    await submitAnswer(page, 'なす');
    await nextCard(page);
    await expectDone(page);

    const missed = await missedWords(page);
    expect(missed, '结算页错词只含本集词头').toEqual(['高校', 'なす']);
    const doneText = await page.locator('#app').innerText();
    expect(doneText, '结算页不应出现关系词「高等学校」').not.toContain('高等学校');
  });

  test('英文界面关系词附件照常展示，标签随界面语言切换', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await selectDeck(page, SECOND_DECK_ID);
    await startRound(page);
    await submitAnswer(page, WRONG_READING);
    await expect(page.locator('#app .rels > p.meta'), '中文界面附件标题应为「关系词」')
      .toHaveText('关系词');

    await setLanguage(page, 'en');
    await expect(page.locator('#app .rels'), '切到英文后附件应仍在').toBeVisible();
    await expect(page.locator('#app .rels > p.meta'), '英文界面附件标题应为 Related')
      .toHaveText('Related');
    await expect(page.locator('#app .rels li').first(), '英文界面仍应显示关系词内容')
      .toContainText('高等学校');

    await setLanguage(page, 'zh');
    await expect(page.locator('#app .rels > p.meta'), '切回中文应恢复「关系词」')
      .toHaveText('关系词');
  });
});

test.describe('四主题下关系词附件不破坏布局', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    for (const width of [320, 390]) {
      test(`${combo} 在 ${width}px：附件可见、取角色层描边色、无横向溢出`, async ({ page }) => {
        await openSampleVerdict(page, art, theme, scheme, width);
        const rels = page.locator('#app .rels');
        await expect(rels, `${combo} 判定页应显示关系词附件`).toBeVisible();
        await expect(
          rels.locator('li').first(),
          `${combo} 关系词条目应标注关联类型`,
        ).toContainText('关联词');
        const border = await rels.evaluate((el) => getComputedStyle(el).borderTopColor);
        expect(border, `${combo} 附件分隔线应取角色层弱描边，实际：${border}`).toBe(
          COLORS[combo].outline,
        );
        expect(await overflowAt(page), `${combo} 判定页不应横向溢出`).toEqual([]);
      });
    }
  }
});
