import { test, expect, type Page } from '@playwright/test';
import {
  N5_DECK_ID,
  STORAGE,
  deckIndex,
  deckKey,
  deckPool,
  deckSliceRows,
  inDrawOrder,
  openApp,
  pickWord,
  seedDeckQuiz,
  selectDeck,
  settings,
  setLanguage,
  v2Fsrs,
  visibleText,
  type DeckIndexRow,
  type DeckSense,
  type DeckSliceRow,
} from './helpers/app';
import {
  currentHeadword,
  dropCurrent,
  expectDone,
  missedWords,
  mutateWordData,
  nextCard,
  startRound,
  submitAnswer,
  WRONG_READING,
} from './helpers/quiz';
import { openStats } from './helpers/stats';
import { reviewGroupWords, REVIEW_GROUPS } from './helpers/review-list';
import { overflowAt } from './helpers/layout';
import { CASES, COLORS } from './helpers/four-theme';

/**
 * 关系词（关联词 / 反义词）判定页附件的浏览器验收（spec #79 / ticket #84）：
 * eggrolls 真实练习集在判定页展示关系词附件；关系词只是展示——不进入出题队列、
 * 不影响读音判定、不进待复习清单与调度卡；中英文界面与四主题下都不破坏布局。
 * 默认练习集没有关系词，页面与既有判定用例逐项一致。
 * 所有断言只走页面可见行为、存储对外形状与浏览器算出的真实色值。
 *
 * 判定页改版（#91）把内嵌的 `.rels` 列表换成独立卡片 `.rel-card`：关联词与反义词
 * 分组列出、每个关系词是一枚带 ruby 的胶囊标签，没有反义词时给一句话。附件仍然
 * 只展示，所以下面关于队列 / 判定 / 调度的断言逐条保持不变。
 *
 * n5 里有 268 个带关系词的词、293 条关系词（154 个只有反义词、96 个只有关联词、
 * 18 个两者都有）。真实集出题看频率与随机，所以用例不写死词头：从分片里按条件
 * 查词（`pickWord`），再用 `seedDeckQuiz` 把那一题钉住。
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
    return { size: cs.fontSize, weight: cs.fontWeight, color: cs.color, primary };
  });
}

const KANJI_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
/** 夹心括号记法：漢字[かんじ]，括号外还有送假名或空格。 */
const SANDWICH_RE = /[\u3400-\u9fff\uf900-\ufaff]+\[[^\[\]]+\]/;

type DeckData = { index: DeckIndexRow[]; rows: DeckSliceRow[]; candidates: DeckIndexRow[] };

/** 读 n5 的索引、分片与当前设置下按出题顺序排好的候选词。 */
async function n5Data(page: Page): Promise<DeckData> {
  const { DECK_INDEX } = await deckIndex(page, N5_DECK_ID);
  const rows = await deckSliceRows(page, N5_DECK_ID);
  return { index: DECK_INDEX, rows, candidates: inDrawOrder(deckPool(DECK_INDEX)) };
}

/** 按条件在候选词里找第一个词（条件作用在首义项上，判定页首释义就是它）。 */
function firstWord(data: DeckData, pick: (sense: DeckSense) => boolean) {
  return pickWord(data.candidates, data.rows, data.index, pick);
}

/** 关系词全是关联词、一个反义词都没有的词（反义词空态才会出现）。 */
function synonymOnly(sense: DeckSense): boolean {
  const rels = sense.relations ?? [];
  return rels.length > 0 && rels.every((r) => r.kind !== 'antonym');
}

/** 关系词全是反义词、一个关联词都没有的词（关联词分组应整组不出现）。 */
function antonymOnly(sense: DeckSense): boolean {
  const rels = sense.relations ?? [];
  return rels.length > 0 && rels.every((r) => r.kind === 'antonym');
}

test.describe('判定页关系词附件展示（spec #79 / ticket #84）', () => {
  test('真实集判定页展示关系词卡片：分组标题、词头、释义', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ auto: false }) } });
    await selectDeck(page, N5_DECK_ID);
    const data = await n5Data(page);
    const { word, sense } = firstWord(data, synonymOnly);
    const rel = (sense.relations ?? [])[0];
    await seedDeckQuiz(page, N5_DECK_ID, word);
    await submitAnswer(page, WRONG_READING);

    const card = page.locator('#app .rel-card');
    await expect(card, '判定页应显示关系词卡片').toBeVisible();
    await expect(card, '卡片的读屏名称应为「关系词」').toHaveAttribute('aria-label', '关系词');
    await expect(page.locator('#app .rels'), '不应再保留旧的内嵌关系词块').toHaveCount(0);
    await expect(card.locator('.rel-h').first(), '关联词分组应有标题').toHaveText('关联词');
    const tag = card.locator('.rel-tag').first();
    expect(await visibleText(tag.locator('span[lang="ja"]')), '关联词应显示数据里的词头')
      .toBe(rel.headword);
    expect(await visibleText(tag.locator('.rel-mean')), '关联词应显示数据里的释义').toBe(rel.meaning);
    // ruby 的数量由分段决定：整词一个读音是一枚，逐段读音（一[ひと]つ・二[ふた]つ）
    // 是每段一枚。断言「等于带读音的段数」，而不是写死 1。
    const wantRuby = (rel.segments ?? []).filter(
      (seg) => (seg as { reading?: string }).reading).length;
    await expect(tag.locator('ruby'), wantRuby ? '每个带读音的段各一枚 ruby'
      : '无假名的词条不应硬造 ruby').toHaveCount(wantRuby);
  });

  test('胶囊词条突出显示：20px 主色半粗，释义仍是 14px 灰色（#112）', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ auto: false }) } });
    await selectDeck(page, N5_DECK_ID);
    const data = await n5Data(page);
    const { word } = firstWord(data, (s) => (s.relations ?? []).length > 0);
    await seedDeckQuiz(page, N5_DECK_ID, word);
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
    // n5 有 121 条这类 reading（悪[わる]い、お 姉[ねえ]さん）：整串塞进 <rt> 会把
    // 方括号和送假名一起标到词头上。真实集里挑一个本来就带这种关系词的词，
    // 再把这个词的关系词换成三条可控的真实形态：两条夹心括号 + 一条多余括号的脏数据。
    await openApp(page, { storage: { [STORAGE.settings]: settings({ auto: false }) } });
    await selectDeck(page, N5_DECK_ID);
    const data = await n5Data(page);
    // 构建期已把夹心括号解析成逐段读音（segments），数据里不再留方括号；
    // 挑一个本来就有多段读音的关系词作为宿主，再变异成可控形态。
    const { word } = firstWord(data, (s) => (s.relations ?? []).some(
      (r) => (r.segments ?? []).length >= 1
        && (r.segments ?? []).some((seg) => (seg as { reading?: string }).reading
          && (seg as { base?: string }).base !== r.headword)));
    await seedDeckQuiz(page, N5_DECK_ID, word);
    await mutateWordData(
      page, word,
      `entry.r = entry.r.map((s, k) => k === 0 ? { ...s, relations: [
        // 夹心括号：逐段还原后假名只包住汉字，送假名留在外面
        { headword: '悪い', reading: 'わる',
          segments: [{ base: '悪', reading: 'わる' }, { text: 'い' }], meaning: '坏', kind: 'synonym' },
        { headword: 'お 姉さん', reading: 'ねえ',
          segments: [{ text: 'お ' }, { base: '姉', reading: 'ねえ' }, { text: 'さん' }],
          meaning: '姐姐', kind: 'synonym' },
        // 脏数据：括号既没被分段吃干净、reading 也不是干净假名，不能把方括号渲染出来
        { headword: '高い', reading: '高[たか]い[のこり]', meaning: '高', kind: 'synonym' },
      ] } : s);`,
      N5_DECK_ID,
    );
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

  test('长列表词头的单个读音不能整串盖在一个 ruby 上（注音只属于末项）', async ({ page }) => {
    // 真实数据里有 54 条这类关系词：词头是「一・二・三・…・十」这样的列表，
    // 而 reading 只对应其中最后一项（じゅう = 十）。整串包进一个 <ruby> 会让
    // 浏览器把「じゅう」摊在整行汉字上方、还会折行成一上一下两截（用户截图）。
    // 规则：读音只标在它所对应的那个词上，其余部分保持纯文本。
    await openApp(page, { storage: { [STORAGE.settings]: settings({ auto: false }) } });
    await selectDeck(page, N5_DECK_ID);
    const data = await n5Data(page);
    const { word } = firstWord(data, (s) => (s.relations ?? []).some(
      (r) => r.headword.includes('・') && r.reading && !r.reading.includes('[')));
    await seedDeckQuiz(page, N5_DECK_ID, word);
    await mutateWordData(
      page, word,
      `entry.r = entry.r.map((s, k) => k === 0 ? { ...s, relations: [
        { headword: '一・二・三・四・五・六・七・八・九・十', reading: 'じゅう', meaning: '数字1~10的叫法', kind: 'synonym' },
        { headword: '月曜日・火曜日・水曜日・木曜日・金曜日・土曜日・日曜日', reading: 'にちようび', meaning: '星期', kind: 'synonym' },
      ] } : s);`,
      N5_DECK_ID,
    );
    await submitAnswer(page, WRONG_READING);

    const tags = page.locator('#app .rel-card .rel-tag');
    await expect(tags, '两条关联词各是一枚胶囊').toHaveCount(2);

    const rendered = await tags.evaluateAll((els) => els.map((li) => {
      const head = li.querySelector('span[lang="ja"]')!;
      const clone = head.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('rt, rp').forEach((n) => n.remove());
      return {
        text: clone.textContent ?? '',
        rubyCount: head.querySelectorAll('ruby').length,
        rubyText: Array.from(head.querySelectorAll('ruby')).map((r) => {
          const c = r.cloneNode(true) as HTMLElement;
          c.querySelectorAll('rt, rp').forEach((n) => n.remove());
          return c.textContent ?? '';
        }),
        rt: Array.from(head.querySelectorAll('rt')).map((rt) => rt.textContent ?? ''),
      };
    }));

    // 词形一个字符都不能丢
    expect(rendered[0].text, '整串词形应原样显示').toBe('一・二・三・四・五・六・七・八・九・十');
    expect(rendered[1].text, '整串词形应原样显示').toBe('月曜日・火曜日・水曜日・木曜日・金曜日・土曜日・日曜日');

    // 关键断言：ruby 不能包住整个列表——它必须只覆盖读音对应的那一项
    for (const [i, r] of rendered.entries()) {
      expect(r.rt.length, `第 ${i + 1} 枚胶囊最多一枚 rt`).toBeLessThanOrEqual(1);
      if (r.rt.length) {
        expect(r.rubyCount, `第 ${i + 1} 枚胶囊的 ruby 只应覆盖一个词项`).toBe(1);
        const covered = r.rubyText[0];
        expect(
          covered.includes('・'),
          `ruby 不应跨过「・」包住多项，实际包住了：${covered}`,
        ).toBe(false);
      }
    }
    expect(rendered[0].rt, '「…・十」的读音应是「じゅう」').toEqual(['じゅう']);
    expect(rendered[0].rubyText, '「じゅう」应只标在「十」上').toEqual(['十']);
    expect(rendered[1].rt, '「…・日曜日」的读音应是「にちようび」').toEqual(['にちようび']);
    expect(rendered[1].rubyText, '「にちようび」应只标在「日曜日」上').toEqual(['日曜日']);
  });

  test('反义词也用逐段 ruby，且释义不泄漏标记（与关联词同一渲染路径）', async ({ page }) => {
    // 反义词与关联词共用 relRubyHTML（按 kind 只做分组），修复必须对两类同时生效。
    // 真实数据有 1068 条反义词，其中 1013 条带逐段读音、含夹心括号（狭[せば]める）。
    await openApp(page, { storage: { [STORAGE.settings]: settings({ auto: false }) } });
    await selectDeck(page, N5_DECK_ID);
    const data = await n5Data(page);
    const { word } = firstWord(data, (s) => (s.relations ?? []).some(
      (r) => r.kind === 'antonym' && r.segments && r.segments.length));
    await seedDeckQuiz(page, N5_DECK_ID, word);
    await mutateWordData(
      page, word,
      `entry.r = entry.r.map((s, k) => k === 0 ? { ...s, relations: [
        { kind: 'antonym', headword: '以前', reading: 'いぜん',
          segments: [{ base: '以前', reading: 'いぜん' }], meaning: '以前' },
        { kind: 'antonym', headword: '二十人', reading: 'にじゅう',
          // 源数据里这条带 <b> 强调：分段之后只该留下纯文字
          segments: [{ base: '二十', reading: 'にじゅう' }, { text: ' ' },
                     { base: '人', reading: 'にん' }], meaning: '二十人' },
      ] } : s);`,
      N5_DECK_ID,
    );
    await submitAnswer(page, WRONG_READING);

    const card = page.locator('#app .rel-card');
    await expect(card.locator('.rel-h'), '只应有反义词分组').toHaveText(['反义词']);
    const tags = card.locator('.rel-tag');
    await expect(tags, '两条反义词各是一枚胶囊').toHaveCount(2);

    const rendered = await tags.evaluateAll((els) => els.map((li) => {
      const head = li.querySelector('span[lang="ja"]')!;
      const clone = head.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('rt, rp').forEach((n) => n.remove());
      return {
        text: clone.textContent ?? '',
        rubyText: Array.from(head.querySelectorAll('ruby')).map((r) => {
          const c = r.cloneNode(true) as HTMLElement;
          c.querySelectorAll('rt, rp').forEach((n) => n.remove());
          return c.textContent ?? '';
        }),
        rt: Array.from(head.querySelectorAll('rt')).map((rt) => rt.textContent ?? ''),
        html: head.innerHTML,
      };
    }));

    // 单段读音：整词一个 ruby
    expect(rendered[0].text).toBe('以前');
    expect(rendered[0].rt).toEqual(['いぜん']);
    expect(rendered[0].rubyText).toEqual(['以前']);

    // 多段：每段自己的读音，各自一枚 ruby（这正是「二十人 标成 にん」的修复点）
    expect(rendered[1].text).toBe('二十 人');
    expect(rendered[1].rt, '两段读音各归自己').toEqual(['にじゅう', 'にん']);
    expect(rendered[1].rubyText).toEqual(['二十', '人']);

    // 释义里的强调标记不能被当成文字显示出来
    const means = await card.locator('.rel-mean').allTextContents();
    for (const m of means) {
      expect(m, `释义不该出现标记：${m}`).not.toContain('<b>');
      expect(m).not.toContain('</b>');
    }
  });

  test('反义关系词进「反义词」分组，两种类型可区分', async ({ page }) => {
    // 真实集里有 154 个「只有反义词」的词：关联词分组没有内容就不出现，反义词标题必须在
    await openApp(page, { storage: { [STORAGE.settings]: settings({ auto: false }) } });
    await selectDeck(page, N5_DECK_ID);
    const data = await n5Data(page);
    const { word, sense } = firstWord(data, antonymOnly);
    const rel = (sense.relations ?? [])[0];
    await seedDeckQuiz(page, N5_DECK_ID, word);
    await submitAnswer(page, WRONG_READING);
    const card = page.locator('#app .rel-card');
    await expect(card.locator('.rel-h'), '只应有反义词分组标题').toHaveText(['反义词']);
    await expect(card.locator('.rel-empty'), '有反义词时不该显示空态').toHaveCount(0);
    const tag = card.locator('.rel-tag').first();
    expect(await visibleText(tag.locator('span[lang="ja"]')), '反义关系词应显示数据里的词头')
      .toBe(rel.headword);
    expect(await visibleText(tag.locator('.rel-mean')), '反义关系词应显示数据里的释义').toBe(rel.meaning);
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

  test('关系词只展示：答错后待复习清单与调度卡只按词头记，不带关系词', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ auto: false }) } });
    await selectDeck(page, N5_DECK_ID);
    const data = await n5Data(page);
    const { word } = firstWord(data, (s) => (s.relations ?? []).length > 0);
    await seedDeckQuiz(page, N5_DECK_ID, word);
    await submitAnswer(page, WRONG_READING);
    // 展示路径照常，随后验证它没有漏进任何判题 / 调度数据
    await expect(page.locator('#app .rel-tag').first()).toBeVisible();

    await openStats(page);
    // 答错建的卡落在哪个分组由调度状态决定：四组都扫一遍，清单里只应有这个词
    const listed: string[] = [];
    for (const group of REVIEW_GROUPS) listed.push(...(await reviewGroupWords(page, group)));
    expect(listed, `待复习清单只应按词头记「${word}」`).toEqual([word]);

    const cards = await v2Fsrs(page, N5_DECK_ID);
    expect(
      Object.keys(cards!.cards),
      '调度卡只应按复合词头建一张，不含关系词',
    ).toEqual([deckKey(word, N5_DECK_ID)]);
  });

  test('关系词不进入出题队列：整轮题目与结算错词只来自本集词表', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.settings]: settings({ count: 2, auto: false }) },
    });
    await selectDeck(page, N5_DECK_ID);
    const data = await n5Data(page);
    const indexWords = new Set(data.index.map(([w]) => w));
    const relHeadwords = new Set(
      data.rows.flatMap((row) => row[0].flatMap((s) => (s.relations ?? []).map((r) => r.headword))),
    );
    expect(relHeadwords.size, 'n5 应有大量关系词').toBeGreaterThan(50);

    await startRound(page);
    const first = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    await nextCard(page);
    const second = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    await nextCard(page);
    // 答错的词会被重排回队列；用 d（本词本轮不再出现）清空剩余题目
    const atDone = async () =>
      (await page.locator('#app h2.head').filter({ hasText: /本轮结束|Round complete/ }).count()) > 0;
    for (let guard = 0; guard < 8 && !(await atDone()); guard += 1) await dropCurrent(page);
    await expectDone(page);

    // 整轮只出这两题、都来自本集索引；关系词从不作为题目或错词出现
    expect(second, '两题应是数据里排在最前的两个词').toBe(data.candidates[1][0]);
    expect(first, '两题应是数据里排在最前的两个词').toBe(data.candidates[0][0]);
    const missed = await missedWords(page);
    expect(missed, '结算页错词只含本集词头').toEqual([first, second]);
    for (const w of missed) expect(indexWords.has(w), `错词「${w}」应来自本集词表`).toBe(true);
    const listedHeads = new Set(missed);
    for (const rel of relHeadwords) {
      if (!indexWords.has(rel)) continue; // 有些关系词本身就是本集词表中的词，属正常数据
      expect(listedHeads.has(rel), `关系词「${rel}」不应作为错词出现`).toBe(false);
    }
  });

  test('英文界面关系词附件照常展示，标签随界面语言切换', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ auto: false }) } });
    await selectDeck(page, N5_DECK_ID);
    const data = await n5Data(page);
    const { word, sense } = firstWord(data, (s) => (s.relations ?? []).length > 0);
    const rel = (sense.relations ?? [])[0];
    await seedDeckQuiz(page, N5_DECK_ID, word);
    await submitAnswer(page, WRONG_READING);
    await expect(page.locator('#app .rel-card'), '中文界面卡片的读屏名称应为「关系词」')
      .toHaveAttribute('aria-label', '关系词');
    await expect(page.locator('#app .rel-card .rel-h').first(), '中文界面关联词分组标题')
      .toHaveText('关联词');

    await setLanguage(page, 'en');
    await expect(page.locator('#app .rel-card'), '切到英文后卡片应仍在').toBeVisible();
    await expect(page.locator('#app .rel-card'), '英文界面卡片的读屏名称应为 Related')
      .toHaveAttribute('aria-label', 'Related');
    await expect(page.locator('#app .rel-card .rel-tag').first(), '英文界面仍应显示胶囊').toBeVisible();
    expect(
      await visibleText(page.locator('#app .rel-card .rel-tag span[lang="ja"]').first()),
      '英文界面仍应显示关系词词形',
    ).not.toBe('');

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
        // 先按目标主题打开，再读数据挑词并把这一题钉住：主题偏好在整个用例里不变
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: scheme });
        await openApp(page, {
          storage: {
            [STORAGE.art]: art,
            [STORAGE.theme]: theme,
            [STORAGE.settings]: settings({ auto: false }),
          },
        });
        await selectDeck(page, N5_DECK_ID);
        const data = await n5Data(page);
        const { word, sense } = firstWord(data, (s) => (s.relations ?? []).length > 0);
        const rel = (sense.relations ?? [])[0];
        await seedDeckQuiz(page, N5_DECK_ID, word);
        await submitAnswer(page, WRONG_READING);

        const rels = page.locator('#app .rel-card');
        await expect(rels, `${combo} 判定页应显示关系词卡片`).toBeVisible();
        // 只看去掉 rt/rp 之后的可见词形：<rp> 里是给不支持 ruby 的环境准备的退化
        // 括号，逐段 ruby 会让它出现在 textContent 里，但浏览器并不显示它。
        const visible = await rels.locator('.rel-tag span[lang="ja"]').first()
          .evaluate((el) => {
            const clone = el.cloneNode(true) as HTMLElement;
            clone.querySelectorAll('rt, rp').forEach((n) => n.remove());
            return clone.textContent ?? '';
          });
        expect(visible, `${combo} 关系词应作为胶囊标签展示`).toBe(rel.headword);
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