import { expect, type Locator, type Page } from '@playwright/test';

/** 本页使用的 localStorage 键（见页面脚本的 LS 辅助函数）。 */
export const STORAGE = {
  settings: 'kaishi-set',
  stats: 'kaishi-stats',
  session: 'kaishi-session',
  language: 'kaishi-lang',
  contentLang: 'kaishi-content-lang',
  art: 'kaishi-art',
  theme: 'kaishi-theme',
  challenge: 'kaishi-challenge',
  fsrs: 'kaishi-fsrs',
  deck: 'kaishi-deck',
} as const;

// ---- 按练习集隔离的新存储（spec #79 / ticket #81）
// 旧键（stats / session / fsrs）只在首次启动且 kaishi-v2 不存在时作为迁移输入，
// 之后只读保留；页面读写都走 kaishi-v2 的 byDeck[练习集ID]。

/** 新存储键：{v:1, byDeck:{<练习集ID>:{stats, fsrs, session}}}。 */
export const V2_KEY = 'kaishi-v2';

/** 默认练习集 ID（Kaishi 1.5k，默认选中）。 */
export const DECK_ID = 'kaishi-1.5k';

/** 真实 eggrolls 练习集里最基础的一套（N5，794 词，构建时生成到 dist/assets/decks/<id>/）。 */
export const N5_DECK_ID = 'eggrolls-n5';

/** 11 个 eggrolls 练习集（按难度曲线：N5 → N4 → N3×3 → N2×3 → N1×3）。 */
export const EGGROLLS_DECK_IDS = [
  'eggrolls-n5',
  'eggrolls-n4',
  'eggrolls-n3-high',
  'eggrolls-n3-mid',
  'eggrolls-n3-low',
  'eggrolls-n2-high',
  'eggrolls-n2-mid',
  'eggrolls-n2-low',
  'eggrolls-n1-high',
  'eggrolls-n1-mid',
  'eggrolls-n1-low',
] as const;

/** 词条复合身份：练习集 ID 与规范词头用 \x1f 连接（页面同一口径）。 */
export const deckKey = (word: string, deckId: string = DECK_ID): string => `${deckId}\x1f${word}`;

/** 复合身份拆出规范词头（用于按词表索引查表与界面显示）。 */
export const wordOf = (key: string, deckId: string = DECK_ID): string =>
  key.startsWith(deckId + '\x1f') ? key.slice(deckId.length + 1) : key.slice(DECK_ID.length + 1);

/** byDeck 里某个练习集的一段存储。 */
export type DeckPart = { stats?: StoredStats | null; fsrs?: StoredFsrs | null; session?: StoredSession | null };

/** kaishi-v2 的整体形状。 */
export type V2State = { v: number; byDeck: Record<string, DeckPart | null> };

/** 读取 kaishi-v2 的整体值；键不存在时为 null。 */
export async function readV2(page: Page): Promise<V2State | null> {
  return readStored<V2State>(page, V2_KEY);
}

/** 顶部练习集选择器（列出默认集与 11 个 eggrolls 练习集）。 */
export function deckSelect(page: Page): Locator {
  return page.locator('[data-deck-select]');
}

/** 顶部内容语言选择器（只列当前练习集声明支持的语种）。 */
export function contentLangSelect(page: Page): Locator {
  return page.locator('[data-content-lang-select]');
}

/** 当前选中的内容语言（读选择器的值）。 */
export async function currentContentLang(page: Page): Promise<string> {
  return (await contentLangSelect(page).inputValue()) || '';
}

/** 内容语言选项值列表（按声明顺序）。 */
export async function contentLangOptions(page: Page): Promise<string[]> {
  return contentLangSelect(page).locator('option').evaluateAll((els) =>
    els.map((el) => (el as HTMLOptionElement).value));
}

/** 切到目标内容语言并等待选择器同步；已在该语言时不操作。 */
export async function setContentLang(page: Page, lang: string): Promise<void> {
  await contentLangSelect(page).selectOption(lang);
  await expect(contentLangSelect(page)).toHaveValue(lang);
}

/** 当前选中的练习集 ID（读选择器的值）。 */
export async function currentDeck(page: Page): Promise<string> {
  return (await deckSelect(page).inputValue()) || DECK_ID;
}

/** 切换到指定练习集：选择器触发加载该集的词表索引、统计、调度与会话。
 *  等选择器的值真正变成目标集（switchDeck 完成后 renderDeckSelect 同步），
 *  而不是 data-booted——切换前页面已 boot 过，旧标记会立刻满足断言。 */
export async function selectDeck(page: Page, deckId: string): Promise<void> {
  await deckSelect(page).selectOption(deckId);
  await expect(deckSelect(page), '切集后选择器应同步到目标练习集').toHaveValue(deckId);
  await expect(page.locator('html[data-booted="1"]'), '切集后应完成首帧渲染')
    .toHaveAttribute('data-booted', '1');
}

/** 某个练习集的累计统计（kaishi-v2 的 byDeck[<id>].stats）。 */
export async function v2Stats(page: Page, deckId: string = DECK_ID): Promise<StoredStats | null> {
  return (await readV2(page))?.byDeck?.[deckId]?.stats ?? null;
}

/** 某个练习集的续玩会话（kaishi-v2 的 byDeck[<id>].session）。 */
export async function v2Session(page: Page, deckId: string = DECK_ID): Promise<StoredSession | null> {
  return (await readV2(page))?.byDeck?.[deckId]?.session ?? null;
}

/** 某个练习集的调度卡（kaishi-v2 的 byDeck[<id>].fsrs）。 */
export async function v2Fsrs(page: Page, deckId: string = DECK_ID): Promise<StoredFsrs | null> {
  return (await readV2(page))?.byDeck?.[deckId]?.fsrs ?? null;
}

/**
 * 把某一段存储直接写进 kaishi-v2 的默认练习集（测试预置用）。
 *
 * 启动后预置走这里：一次性迁移只在首次启动跑，之后旧键不再被读取。
 */
export async function seedV2Part(
  page: Page, part: DeckPart, deckId: string = DECK_ID,
): Promise<void> {
  await page.evaluate(
    ([key, deckId, partJson]) => {
      const v2 = JSON.parse(localStorage.getItem(key) ?? 'null') as V2State | null;
      const next = v2 ?? { v: 1, byDeck: {} };
      next.byDeck = { ...next.byDeck, [deckId]: JSON.parse(partJson) };
      localStorage.setItem(key, JSON.stringify(next));
    },
    [V2_KEY, deckId, JSON.stringify(part)] as const,
  );
}

/** `kaishi-fsrs` / `kaishi-v2` 里的一张调度卡（日期为 epoch 毫秒；读取兼容 ISO 字符串的是页面）。 */
export type StoredCard = {
  due: number | string;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  state: number;
  last_review: number | string | null;
};

/** `kaishi-fsrs` / `kaishi-v2` 的完整存储值：v + 按词头（或复合身份）索引的卡。 */
export type StoredFsrs = {
  v: number;
  cards: Record<string, StoredCard>;
};

/** 界面语言：中文或英文。 */
export type Language = 'zh' | 'en';

/** 视觉风格：二次元或纸墨。 */
export type Art = 'anime' | 'paper';

/**
 * 「外观与语言」按钮：打开菜单的那一枚（三个开关已合并进菜单）。
 *
 * 语言/风格/主题不再各有一枚循环按钮，测试统一从这里进菜单再选目标值；
 * 需要直接点某个选项的用例用 `segOption`。
 */
export function appearanceButton(page: Page): Locator {
  return page.locator('#appearance-btn');
}

/** 外观与语言菜单。 */
export function appearanceMenu(page: Page): Locator {
  return page.locator('#appearance-menu');
}

/** 菜单里某个分段选项：group 是 art / theme / lang，value 是目标取值。 */
export function segOption(page: Page, group: 'art' | 'theme' | 'lang', value: string): Locator {
  const attr = { art: 'data-art-toggle', theme: 'data-theme-toggle', lang: 'data-lang-toggle' }[group];
  return appearanceMenu(page).locator(`[${attr}="${value}"]`);
}

/** 打开菜单；已展开时不重复点（避免又收起）。 */
export async function openAppearanceMenu(page: Page): Promise<void> {
  if (!(await appearanceMenu(page).isVisible())) await appearanceButton(page).click();
  await expect(appearanceMenu(page), '外观与语言菜单应展开').toBeVisible();
}

/** 界面语言选项按钮（中文 / English）。 */
export function langToggle(page: Page): Locator {
  return page.locator('[data-lang-toggle]');
}

/** 切到目标界面语言并等待 `<html lang>` 同步；已是目标语言时不操作（菜单里直接选）。 */
export async function setLanguage(page: Page, lang: Language): Promise<void> {
  const want = lang === 'en' ? 'en' : 'zh-CN';
  if ((await page.locator('html').getAttribute('lang')) !== want) {
    await openAppearanceMenu(page);
    await segOption(page, 'lang', lang).click();
  }
  await expect(page.locator('html'), `切到 ${lang} 后 <html lang> 应同步`).toHaveAttribute('lang', want);
}

/** 视觉风格选项按钮（二次元 / 纸墨）。 */
export function artButton(page: Page): Locator {
  return page.locator('[data-art-toggle="anime"]');
}

/** 当前视觉风格：页面脚本在启动时把偏好同步到 `<html data-art>`。 */
export async function readArt(page: Page): Promise<Art | null> {
  const value = await page.locator('html').getAttribute('data-art');
  return value === 'anime' || value === 'paper' ? value : null;
}

/** 断言当前视觉风格与菜单选中态一致（皮肤属性 + 对应选项 aria-checked）。 */
export async function expectArt(page: Page, art: Art): Promise<void> {
  await expect(page.locator('html'), `当前皮肤应为 ${art}`).toHaveAttribute('data-art', art);
  await openAppearanceMenu(page);
  await expect(
    segOption(page, 'art', art),
    `皮肤为 ${art} 时该选项应选中`,
  ).toHaveAttribute('aria-checked', 'true');
}

/** 通过外观菜单切到另一种皮肤。 */
export async function toggleArt(page: Page): Promise<void> {
  const current = (await page.locator('html').getAttribute('data-art')) === 'paper' ? 'paper' : 'anime';
  const next = current === 'anime' ? 'paper' : 'anime';
  await openAppearanceMenu(page);
  await segOption(page, 'art', next).click();
}

/**
 * 读取文档根元素上某个 CSS 令牌的计算值。
 *
 * 自定义属性跟随皮肤与深浅主题层叠，`getPropertyValue` 会带回前后空格，断言前先 trim。
 * 没有计算值（拼写错误或令牌未定义）时抛错，避免断言空跑。
 */
export async function readToken(page: Page, name: `--${string}`): Promise<string> {
  return page.evaluate((prop) => {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(prop);
    if (!raw.trim()) throw new Error(`readToken: ${prop} 没有计算值`);
    return raw.trim();
  }, name);
}

/**
 * 收集某个容器里的界面文案，跳过日语内容（`[lang="ja"]`）和语言开关本身。
 *
 * 词头、读音、例句都是日语原文，不属于界面文案；语言开关里的「中文」是语言名，
 * 在英文模式下也应保留。根元素不存在时抛错，避免错误选择器静默返回空数组、
 * 让断言空跑。
 */
export async function uiStrings(page: Page, selector = '#app'): Promise<string[]> {
  return page.evaluate((sel) => {
    const root = document.querySelector(sel);
    if (!root) throw new Error(`uiStrings: 找不到根元素 ${sel}`);
    const out: string[] = [];
    const walk = (node: Node): void => {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) {
          const text = (child.textContent ?? '').replace(/\s+/g, ' ').trim();
          if (text) out.push(text);
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          const el = child as HTMLElement;
          if (el.matches('[lang="ja"], [data-lang-toggle], script, style, kbd')) continue;
          walk(el);
        }
      }
    };
    walk(root);
    return out;
  }, selector);
}

/** 找出文案里的中日文字符（含全角标点）；应该为空。 */
export function cjkStrings(texts: string[]): string[] {
  return texts.filter((text) => /[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff]/.test(text));
}

export type Settings = {
  kanji: boolean;
  maxRead: boolean;
  maxLen: boolean;
  order: 'freq' | 'rand';
  count: number;
  auto: boolean;
  roma: 'off' | 'wrong' | 'always';
};

/**
 * 测试里预置用的基线设置：10 题足够验证流程，跑得也快。
 *
 * `auto: false`：自动朗读会启动录音与语音计时器，对断言没有帮助，
 * 需要验证朗读时才显式打开。
 */
export const BASE_SETTINGS: Settings = {
  kanji: true,
  maxRead: true,
  maxLen: true,
  order: 'freq',
  count: 10,
  auto: false,
  roma: 'wrong',
};

/** 在基线设置上覆盖若干项。 */
export function settings(overrides: Partial<Settings> = {}): Settings {
  return { ...BASE_SETTINGS, ...overrides };
}

/**
 * 单个词条的掌握度：累计答对、累计答错，最近一次结果与连续答对次数。
 *
 * 旧记录只有 `ok`/`bad`，页面加载时会补齐 `last`（未知为 null）与 `streak`（0）。
 */
export type WordStats = {
  ok: number;
  bad: number;
  last?: 'ok' | 'bad' | null;
  streak?: number;
};

/**
 * `kaishi-stats` 的存储契约。
 *
 * `w[词头]` 是 v2 的对象结构；写成数字的是旧版本留下的「答对次数」，页面加载时会自动迁移。
 */
export type StoredStats = {
  v?: number;
  n: number;
  ok: number;
  w: Record<string, number | WordStats>;
};

/**
 * 会话可能经历的页面。挑战的页面（`chquiz`/`chanswer`/`chdone`）不会跨刷新保留：
 * 页面不会在挑战期间写会话，恢复时遇到它们一律回首页。
 */
export type SessionPhase = 'home' | 'quiz' | 'answer' | 'done' | 'stats' | 'chquiz' | 'chanswer' | 'chdone';

/**
 * 复习进度在会话里的形状：只存规范词头与计数，调度卡本身留在 `kaishi-fsrs` 里。
 *
 * `i` 是已答条数（也是当前题的序号），`last` 是当前/上一题词头，`lr` 是那次判定。
 */
export type StoredReview = {
  keys: string[];
  i: number;
  ok: number;
  bad: number;
  total: number;
  last: string | null;
  lr: { kind: 'ans'; ok: boolean; typed: string } | null;
};

export type StoredSession = {
  phase: SessionPhase;
  total: number;
  firstOk: number;
  /** 本轮跳过次数（v2 起记录，旧会话没有这两个字段）。 */
  skip?: number;
  /** 本轮因答错被重排回队列的次数。 */
  redo?: number;
  Q: [string, number][];
  missed: string[];
  last: string | null;
  lr: { kind: 'ans' | 'skip'; ok?: boolean; typed?: string } | null;
  /** 复习进度（v3 起记录）：null 或缺失表示不在复习。 */
  rev?: StoredReview | null;
  /** 复习的子页；null 或缺失表示不在复习。 */
  revPhase?: 'quiz' | 'answer' | 'done' | null;
};

export type StoredState = Record<string, unknown>;

export type OpenOptions = {
  /** 页面脚本运行前写入的 localStorage 值（会自动 JSON 序列化），用于固定种子数据。 */
  storage?: StoredState;
  /** 要加载的页面，默认 dist/ 的 index.html。 */
  url?: string;
};

/**
 * 打开 dist/ 站点并为本次测试准备干净的 localStorage。
 *
 * 每个测试都用新的浏览器上下文，不带任何真实用户数据；需要初始状态时通过
 * `storage` 预置，页面脚本会在首次渲染前读到这些值。只铺底一次，刷新页面后
 * 保留页面自己写下的进度。
 */
export async function openApp(page: Page, options: OpenOptions = {}): Promise<Page> {
  const { storage = {}, url = '/index.html' } = options;
  const entries = Object.entries(storage);
  await page.addInitScript((pairs: [string, unknown][]) => {
    const seeded = '__kaishi_test_seeded__';
    if (sessionStorage.getItem(seeded)) return;
    sessionStorage.setItem(seeded, '1');
    localStorage.clear();
    for (const [key, value] of pairs) localStorage.setItem(key, JSON.stringify(value));
  }, entries);

  const response = await page.goto(url, { waitUntil: 'load' });
  expect(response?.status(), `打开 ${url} 失败：${response?.status()}`).toBe(200);
  await expect(page.locator('#app'), '页面脚本应已渲染出内容').not.toBeEmpty();
  // 启动完成标记在 boot() 首帧渲染后置位：恢复判定/结算页时不会停在「有内容但仍在恢复」的中间态
  await expect(page.locator('html[data-booted="1"]'), 'boot() 应已完成首次渲染')
    .toHaveAttribute('data-booted', '1');
  return page;
}

/** 读取页面写入 localStorage 的值。 */
export async function readStored<T>(page: Page, key: string): Promise<T | null> {
  return page.evaluate((k) => {
    const raw = localStorage.getItem(k);
    return raw == null ? null : JSON.parse(raw);
  }, key) as Promise<T | null>;
}

/** 首页（设置页）可见。 */
export async function expectHome(page: Page): Promise<void> {
  await expect(page.locator('#opts'), '首页设置表单应可见').toBeVisible();
  // 有未完成一轮时续玩卡里也有一个 data-act="start"（放弃并重开），所以开始按钮限定在操作栏里
  await expect(page.locator('#opts .action-bar [data-act="start"]'), '首页应有开始按钮').toBeVisible();
}

/** 首页上的选项控件。 */
export function setting(page: Page, name: keyof Settings, value?: string): Locator {
  const selector = value === undefined ? `[name="${name}"]` : `[name="${name}"][value="${value}"]`;
  return page.locator(`#opts ${selector}`);
}

/** 顶部累计统计那一行。 */
export function tally(page: Page): Locator {
  return page.locator('#tally');
}

/** 页脚的 GitHub 仓库链接。 */
export function githubLink(page: Page): Locator {
  return page.locator('#gh-link');
}

/** 当前实际出题范围里有多少个词（首页提示里给出的数字）。 */
export async function availableCount(page: Page): Promise<number> {
  // 设置页有两处 .hint（范围卡与罗马字说明），可用词数在范围卡那一处
  const hint = await page.locator('#opts .hint').first().innerText();
  const match = hint.match(/符合条件\s*(\d+)\s*个词/);
  expect(match, `首页提示应包含可用词数，实际：${hint}`).not.toBeNull();
  return Number(match![1]);
}

// ---- 练习集数据夹具：读构建产物里的索引 / 分片，按数据挑词，不写死具体词。
//
// 真实练习集有几百到两千多词，出题取决于筛选、词频排序与随机，用例不能假设
// 某个具体词一定出现。这里的做法是：先从产物里查出「符合条件的那一个词」，
// 再把这一词预置成当前题目（`seedDeckQuiz`）；期望值来自数据，断言的是页面行为。

/** 索引行：`[规范词头, 受容读音, 词频, 英文词形, 首义项录音键]`。 */
export type DeckIndexRow = [string, string[], number, string, string | null];

/** 关系词（关联词 / 反义词），只在判定页作附件展示。 */
export type DeckRelation = {
  headword: string;
  reading: string;
  meaning: string;
  kind: 'synonym' | 'antonym';
};

/** 结构化义项（eggrolls 卡包口径），关系词挂在 `relations` 上。 */
export type DeckSense = {
  reading: string;
  meaning: string;
  meaningTC?: string;
  pos?: string;
  example?: string;
  exampleTranslation?: string;
  exampleTranslationTC?: string;
  audioKey?: string | null;
  relations?: DeckRelation[];
};

/** 分片行：`[义项数组, 英文义项]`。 */
export type DeckSliceRow = [DeckSense[], unknown];

/** 某个练习集的轻量索引（与页面走同一条动态 import，拿到同一个模块实例）。 */
export async function deckIndex(
  page: Page, deckId: string = N5_DECK_ID,
): Promise<{ DECK_INDEX: DeckIndexRow[]; DECK_SET_ID: string; AUDIO_NAMESPACE: string }> {
  return page.evaluate(async (id) => {
    const url = new URL(`assets/decks/${id}/deck-index.js`, document.baseURI).href;
    return (await import(url)) as {
      DECK_INDEX: DeckIndexRow[];
      DECK_SET_ID: string;
      AUDIO_NAMESPACE: string;
    };
  }, deckId);
}

/** 某个练习集的词条分片，按分片号摊平：第 i 行对应索引第 i 个词。 */
export async function deckSliceRows(
  page: Page, deckId: string = N5_DECK_ID,
): Promise<DeckSliceRow[]> {
  return page.evaluate(async (id) => {
    const url = new URL(`assets/decks/${id}/deck-slices/loader.js`, document.baseURI).href;
    const loader = (await import(url)) as {
      loadSlice: (i: number) => Promise<{ SLICE: unknown[][] }>;
      SLICE_COUNT: number;
      SLICE_SIZE: number;
    };
    const out: unknown[][] = [];
    for (let i = 0; i < loader.SLICE_COUNT; i += 1) {
      const { SLICE } = await loader.loadSlice(i);
      SLICE.forEach((row, k) => { out[i * loader.SLICE_SIZE + k] = row; });
    }
    return out as DeckSliceRow[];
  }, deckId);
}

/** 与 `build/modules/deck.js` 的 `pool()` 同口径：含汉字 / 受容读音数 / 词长。 */
const KANJI = /[\u3400-\u9fff\uf900-\ufaff]/;

export type DeckPoolOptions = { kanji?: boolean; maxRead?: boolean; maxLen?: boolean };

/** 按页面同一套筛选口径从索引里挑词；保留索引顺序。 */
export function deckPool(index: DeckIndexRow[], opts: DeckPoolOptions = {}): DeckIndexRow[] {
  const { kanji = true, maxRead = true, maxLen = true } = opts;
  return index.filter(([w, a]) => (!kanji || KANJI.test(w))
    && (!maxRead || a.length <= 3)
    && (!maxLen || [...w].length <= 4));
}

/**
 * 按出题顺序（掌握度全为 0 的那一支：未答对优先，再按词频）排好的候选词。
 *
 * 页面用 `order: 'freq'` 时，全新用户的第一题就是这个序列的第一个词；
 * 排序稳定，同频词保持索引顺序。
 */
export function inDrawOrder(words: DeckIndexRow[]): DeckIndexRow[] {
  return words
    .map((row, i) => ({ row, i }))
    .sort((a, b) => (a.row[2] - b.row[2]) || (a.i - b.i))
    .map(({ row }) => row);
}

/** 练习集里某个词的索引位置（找不到时抛错，避免用例静默空跑）。 */
export function indexOfWord(index: DeckIndexRow[], word: string): number {
  const i = index.findIndex(([w]) => w === word);
  if (i < 0) throw new Error(`练习集索引里找不到「${word}」`);
  return i;
}

/**
 * 在候选词里找第一个「首义项」满足 `pick` 的词，返回词头、分片行与首义项。
 *
 * 只看首义项，是因为判定页 `#app .mean` 的第一个元素就是首义项；要断言
 * 「第一个释义」的用例必须让条件落在首义项上。候选词按出题顺序遍历，
 * 所以拿到的是当前设置下最可能被抽到的那个词。找不到时直接抛错。
 */
export function pickWord(
  candidates: DeckIndexRow[],
  rows: DeckSliceRow[],
  index: DeckIndexRow[],
  pick: (sense: DeckSense) => boolean,
): { word: string; row: DeckSliceRow; sense: DeckSense } {
  const posOf = new Map(index.map(([w], i) => [w, i]));
  for (const [word] of candidates) {
    const i = posOf.get(word);
    if (i == null) continue;
    const row = rows[i];
    const sense = row && row[0] && row[0][0];
    if (sense && pick(sense)) return { word, row, sense };
  }
  throw new Error(`pickWord: 在 ${candidates.length} 个候选词里找不到符合条件的词`);
}

/** 某个词在练习集里的首义项（断言判定页释义 / 例句的来源）。 */
export async function deckSense(
  page: Page, deckId: string, word: string,
): Promise<DeckSense> {
  const { DECK_INDEX } = await deckIndex(page, deckId);
  const rows = await deckSliceRows(page, deckId);
  const row = rows[indexOfWord(DECK_INDEX, word)];
  if (!row || !row[0].length) throw new Error(`「${word}」没有义项`);
  return row[0][0];
}

/**
 * 把某个练习集的一轮「只有这一题」的会话预置成当前状态，刷新后停在答题页。
 *
 * 真实练习集有几百词，出题看频率与随机；需要「确定某词在判定页」的用例
 * （关系词卡片、简繁释义等）用这个把那一题钉住，而不是去猜出题顺序。
 * 同时写入 `kaishi-deck`：页面启动先激活该集，再恢复该集的会话。
 */
export async function seedDeckQuiz(page: Page, deckId: string, word: string): Promise<void> {
  await page.evaluate(
    ([v2Key, deckKeyName, id, w]) => {
      const v2 = (JSON.parse(localStorage.getItem(v2Key) ?? 'null') ?? { v: 1, byDeck: {} }) as {
        v: number;
        byDeck: Record<string, Record<string, unknown>>;
      };
      v2.byDeck = {
        ...v2.byDeck,
        [id]: {
          ...(v2.byDeck[id] ?? {}),
          session: {
            phase: 'quiz', total: 1, firstOk: 0, Q: [[w, 0]], missed: [], last: null, lr: null,
          },
        },
      };
      localStorage.setItem(v2Key, JSON.stringify(v2));
      localStorage.setItem(deckKeyName, JSON.stringify(id));
    },
    [V2_KEY, STORAGE.deck, deckId, word] as const,
  );
  await page.reload({ waitUntil: 'load' });
  await expect(page.locator('html[data-booted="1"]'), '预置会话后应完成首帧渲染')
    .toHaveAttribute('data-booted', '1');
}

/**
 * 元素**可见词形**：去掉 `rt`（假名）与 `rp`（不支持 ruby 时的退化括号）后的文本。
 *
 * `toContainText` 读的是 `textContent`，会把 `<rp>(</rp><rt>じゅう</rt><rp>)</rp>`
 * 里的括号和假名一起算进去。逐段 ruby 之后 `<rp>` 从一处变成多处，拿 textContent
 * 断言词头会误判成「多了括号」。浏览器不显示 rp，所以要按可见文本断言。
 */
export async function visibleText(locator: Locator): Promise<string> {
  return locator.evaluate((el) => {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('rt, rp').forEach((n) => n.remove());
    return clone.textContent ?? '';
  });
}
