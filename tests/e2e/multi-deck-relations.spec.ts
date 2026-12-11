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
 * eggrolls 样本在判定页展示关系词附件；关系词只是展示——不进入出题队列、
 * 不影响读音判定、不进待复习清单与调度卡；中英文界面与四主题下都不破坏布局。
 * 默认练习集没有关系词，页面与既有判定用例逐项一致。
 * 所有断言只走页面可见行为、存储对外形状与浏览器算出的真实色值。
 *
 * 判定页改版（#91）把内嵌的 `.rels` 列表换成独立卡片 `.rel-card`：关联词与反义词
 * 分组列出、每个关系词是一枚带 ruby 的胶囊标签，没有反义词时给一句话。附件仍然
 * 只展示，所以下面关于队列 / 判定 / 调度的断言逐条保持不变。
 */

/** 关系词胶囊里「词条」与「释义」两侧的计算样式（词条是 <span lang="ja">，释义是 .rel-mean）。 */
type RelTagStyle = {
  /** 词条字号，如 '20px'。 */
  size: string;
  /** 词条字重，如 '600'。 */
  weight: string;
  /** 词条颜色（浏览器算出的 rgb）。 */
  color: string;
  /** 页面按 var(--primary) 解析出的主色：独立来源，避免拿词条自己的颜色当期望值（那是自证）。 */
  primary: string;
};

/** 读第一枚关系词胶囊的词条样式；主色用探针元素单独解析。 */
async function relTagStyle(page: Page): Promise<RelTagStyle> {
  return page.evaluate(() => {
    const tag = document.querySelector<HTMLElement>('#app .rel-tag');
    if (!tag) throw new Error('relTagStyle: 页面上没有 #app .rel-tag');
    const head = tag.querySelector<HTMLElement>('span[lang="ja"]');
    if (!head) throw new Error('relTagStyle: 胶囊里没有词条 span[lang="ja"]');
    const cs = getComputedStyle(head);
    const probe = document.createElement('span');
    probe.style.color = 'var(--primary)';
    tag.appendChild(probe);
    const primary = getComputedStyle(probe).color;
    probe.remove();
    return {
      size: cs.fontSize,
      weight: cs.fontWeight,
      color: cs.color,
      primary,
    };
  });
}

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
  test('样本集判定页展示关系词卡片：分组标题、词头、释义', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await selectDeck(page, SECOND_DECK_ID);
    await startRound(page);
    expect(await currentHeadword(page), '样本集默认筛选下应只出「高校」').toBe('高校');
    await submitAnswer(page, WRONG_READING);

    const card = page.locator('#app .rel-card');
    await expect(card, '判定页应显示关系词卡片').toBeVisible();
    await expect(card, '卡片的读屏名称应为「关系词」').toHaveAttribute('aria-label', '关系词');
    await expect(
      page.locator('#app .rels'),
      '不应再保留旧的内嵌关系词块',
    ).toHaveCount(0);
    await expect(card.locator('.rel-h').first(), '关联词分组应有标题').toHaveText('关联词');
    const tag = card.locator('.rel-tag').first();
    await expect(tag, '关联词应显示「高等学校」').toContainText('高等学校');
    await expect(tag, '关联词应显示释义').toContainText('高级中学');
    // 样本这条关系词的 reading 与词头相同（不是假名），按既有原则诚实纯文本、不标 ruby
    await expect(tag.locator('ruby'), '无假名的词条不应硬造 ruby').toHaveCount(0);
  });

  test('胶囊词条突出显示：20px 主色半粗，释义仍是 14px 灰色（#112）', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await selectDeck(page, SECOND_DECK_ID);
    await startRound(page);
    await submitAnswer(page, WRONG_READING);

    const style = await relTagStyle(page);
    expect(style.size, `词条字号应为副标题级 20px，实际：${style.size}`).toBe('20px');
    expect(style.weight, `词条应为半粗 600，实际：${style.weight}`).toBe('600');
    expect(
      style.color,
      `词条应取主题主色（期望 ${style.primary}，实际 ${style.color}）`,
    ).toBe(style.primary);
    // 释义不动：仍是标签体字号 + 次要文字色，且与词条颜色不同才谈得上层级
    const mean = await page.locator('#app .rel-tag .rel-mean').first().evaluate((el) => {
      const cs = getComputedStyle(el);
      return { size: cs.fontSize, color: cs.color };
    });
    expect(mean.size, `释义应保持标签体 14px，实际：${mean.size}`).toBe('14px');
    expect(
      mean.color,
      `释义应保持灰色次要文字，实际与词条同为 ${style.color}`,
    ).not.toBe(style.color);
  });

  test('胶囊词条的夹心括号假名还原成 ruby：假名只包住汉字，括号不外泄（#112）', async ({ page }) => {
    // 真实集里有 121 条这类 reading（悪[わる]い、お 姉[ねえ]さん）：整串塞进 <rt> 会把
    // 方括号和送假名一起标到词头上。样本分片本来没有这类数据，这里换成真实形态验证渲染。
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await selectDeck(page, SECOND_DECK_ID);
    await page.evaluate(async () => {
      const url = new URL('assets/decks/eggrolls-sample/deck-slices/slice-00.js', document.baseURI).href;
      const mod = (await import(url)) as { SLICE: [unknown, unknown][] };
      mod.SLICE[0][0][0] = {
        ...(mod.SLICE[0][0][0] as Record<string, unknown>),
        relations: [
          { headword: '悪い', reading: '悪[わる]い', meaning: '坏', kind: 'synonym' },
          { headword: 'お姉さん', reading: 'お 姉[ねえ]さん', meaning: '姐姐', kind: 'synonym' },
          // 多余括号是脏数据：没有单一注音可还原，退回纯文本，不把方括号渲染出来
          { headword: '高い', reading: '高[たか]い[のこり]', meaning: '高', kind: 'synonym' },
        ],
      };
    });
    await startRound(page);
    await submitAnswer(page, WRONG_READING);

    const card = page.locator('#app .rel-card');
    const tags = card.locator('.rel-tag');
    await expect(tags, '三个关联词应各是一枚胶囊').toHaveCount(3);

    // 每枚胶囊词条的基础文字（去掉 rt/rp 后的可见词形）与 ruby 里的假名
    const rendered = await tags.evaluateAll((els) =>
      els.map((li) => {
        const head = li.querySelector('span[lang="ja"]')!;
        const clone = head.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('rt, rp').forEach((n) => n.remove());
        return {
          text: clone.textContent ?? '',
          rubyCount: head.querySelectorAll('ruby').length,
          rt: Array.from(head.querySelectorAll('rt')).map((rt) => rt.textContent ?? ''),
          html: head.innerHTML,
        };
      }),
    );
    expect(
      rendered.map((r) => r.text),
      '词形应保持原样（空格与送假名都保留，只去掉括号记法）',
    ).toEqual(['悪い', 'お 姉さん', '高い']);
    expect(rendered[0].rubyCount, '「悪[わる]い」应还原成一枚 ruby').toBe(1);
    expect(rendered[0].rt, '「悪[わる]い」的假名应只有「わる」').toEqual(['わる']);
    expect(rendered[0].html).toBe('<ruby>悪<rp>(</rp><rt>わる</rt><rp>)</rp></ruby>い');
    expect(rendered[1].rt, '「お 姉[ねえ]さん」的假名应只有「ねえ」').toEqual(['ねえ']);
    expect(rendered[1].html).toBe('お <ruby>姉<rp>(</rp><rt>ねえ</rt><rp>)</rp></ruby>さん');
    expect(rendered[2].rubyCount, '多余括号没有单一注音，应退回纯文本').toBe(0);

    // 不把未解析的括号串交给读屏与视觉：卡片全文都不该出现方括号
    await expect(card, '判定页不应出现未解析的括号记法').not.toContainText('[');
    await expect(card).not.toContainText(']');
    const rtTexts = await card.locator('.rel-tag rt').allTextContents();
    expect(rtTexts.length, '两条夹心括号关系词各应有一枚 rt').toBe(2);
    for (const text of rtTexts) {
      expect(text, `rt 里只能是干净假名，实际：${text}`).not.toMatch(/[\[\]]/);
    }
  });

  test('反义关系词进「反义词」分组，两种类型可区分（样本切片变异）', async ({ page }) => {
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
    const card = page.locator('#app .rel-card');
    // 只剩反义词时，关联词分组没有内容就不出现；反义词分组标题必须在，空态消失
    await expect(card.locator('.rel-h'), '只应有反义词分组标题').toHaveText(['反义词']);
    await expect(card.locator('.rel-empty'), '有反义词时不该显示空态').toHaveCount(0);
    const tag = card.locator('.rel-tag').first();
    await expect(tag, '反义关系词应显示词头').toContainText('〜にくい');
    await expect(tag, '反义关系词应显示释义').toContainText('不容易');
  });

  test('默认练习集判定页没有关系词，卡片只显示反义词空态', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 1 }) } });
    await startRound(page);
    await submitAnswer(page, WRONG_READING);
    // 卡片本身常驻（空态也要有话说），但不应有任何关系词标签
    await expect(page.locator('#app .rel-tag'), '默认集义项没有关系词，不应渲染标签').toHaveCount(0);
    await expect(page.locator('#app .rel-empty'), '没有反义词时应给一句话')
      .toHaveText('这个词暂无反义词。');
    await expect(page.locator('#app .rd-list li .mean').first()).toBeVisible();
  });

  test('关系词只展示：答错「高校」后待复习清单与调度卡只按词头记，不带关系词', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await selectDeck(page, SECOND_DECK_ID);
    await startRound(page);
    expect(await currentHeadword(page), '样本集默认筛选下应只出「高校」').toBe('高校');
    await submitAnswer(page, WRONG_READING);
    // 展示路径照常，随后验证它没有漏进任何判题 / 调度数据
    await expect(page.locator('#app .rel-tag').first()).toBeVisible();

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
    await expect(page.locator('#app .rel-card'), '中文界面卡片的读屏名称应为「关系词」')
      .toHaveAttribute('aria-label', '关系词');
    await expect(page.locator('#app .rel-card .rel-h').first(), '中文界面关联词分组标题')
      .toHaveText('关联词');

    await setLanguage(page, 'en');
    await expect(page.locator('#app .rel-card'), '切到英文后卡片应仍在').toBeVisible();
    await expect(page.locator('#app .rel-card'), '英文界面卡片的读屏名称应为 Related')
      .toHaveAttribute('aria-label', 'Related');
    await expect(page.locator('#app .rel-card .rel-tag').first(), '英文界面仍应显示关系词内容')
      .toContainText('高等学校');

    await setLanguage(page, 'zh');
    await expect(page.locator('#app .rel-card'), '切回中文应恢复「关系词」')
      .toHaveAttribute('aria-label', '关系词');
    await expect(page.locator('#app .rel-card .rel-h').first(), '切回中文的关联词分组标题')
      .toHaveText('关联词');
  });
});

test.describe('四主题下关系词附件不破坏布局', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    for (const width of [320, 390]) {
      test(`${combo} 在 ${width}px：附件可见、取角色层描边色、无横向溢出`, async ({ page }) => {
        await openSampleVerdict(page, art, theme, scheme, width);
        const rels = page.locator('#app .rel-card');
        await expect(rels, `${combo} 判定页应显示关系词卡片`).toBeVisible();
        await expect(
          rels.locator('.rel-tag').first(),
          `${combo} 关系词应作为胶囊标签展示`,
        ).toContainText('高等学校');
        const border = await rels.evaluate((el) => getComputedStyle(el).borderTopColor);
        expect(border, `${combo} 附件分隔线应取角色层弱描边，实际：${border}`).toBe(
          COLORS[combo].outline,
        );
        // #112：词条突出显示取主色，四组合下各是自己的强调色（不是写死的粉/红）
        const head = await rels
          .locator('.rel-tag span[lang="ja"]')
          .first()
          .evaluate((el) => getComputedStyle(el).color);
        expect(head, `${combo} 词条应取该组合的主色，实际：${head}`).toBe(COLORS[combo].primary);
        expect(await overflowAt(page), `${combo} 判定页不应横向溢出`).toEqual([]);
      });
    }
  }
});
