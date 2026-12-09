import { expect, type Locator, type Page } from '@playwright/test';

/** 本页使用的 localStorage 键（见页面脚本的 LS 辅助函数）。 */
export const STORAGE = {
  settings: 'kaishi-set',
  stats: 'kaishi-stats',
  session: 'kaishi-session',
  language: 'kaishi-lang',
  art: 'kaishi-art',
  theme: 'kaishi-theme',
  challenge: 'kaishi-challenge',
  fsrs: 'kaishi-fsrs',
} as const;

/** 界面语言：中文或英文。 */
export type Language = 'zh' | 'en';

/** 视觉风格：二次元或纸墨。 */
export type Art = 'anime' | 'paper';

/** 顶部语言开关：单枚循环按钮，可见字形是当前界面语言。 */
export function langToggle(page: Page): Locator {
  return page.locator('[data-lang-toggle]');
}

/** 切到目标界面语言并等待 `<html lang>` 同步；已是目标语言时不点击（按钮是循环开关）。 */
export async function setLanguage(page: Page, lang: Language): Promise<void> {
  const want = lang === 'en' ? 'en' : 'zh-CN';
  if ((await page.locator('html').getAttribute('lang')) !== want) {
    await langToggle(page).click();
  }
  await expect(page.locator('html'), `切到 ${lang} 后 <html lang> 应同步`).toHaveAttribute('lang', want);
}

/** 顶部工具条里的视觉风格开关按钮。 */
export function artButton(page: Page): Locator {
  return page.locator('[data-art-toggle]');
}

/** 当前视觉风格：页面脚本在启动时把偏好同步到 `<html data-art>`。 */
export async function readArt(page: Page): Promise<Art | null> {
  const value = await page.locator('html').getAttribute('data-art');
  return value === 'anime' || value === 'paper' ? value : null;
}

/** 断言当前视觉风格与开关状态一致（皮肤属性 + aria-pressed）。 */
export async function expectArt(page: Page, art: Art): Promise<void> {
  await expect(page.locator('html'), `当前皮肤应为 ${art}`).toHaveAttribute('data-art', art);
  await expect(
    artButton(page),
    `皮肤为 ${art} 时开关 aria-pressed 应为 ${art === 'anime'}`,
  ).toHaveAttribute('aria-pressed', String(art === 'anime'));
}

/** 点击视觉风格开关，切到另一种皮肤。 */
export async function toggleArt(page: Page): Promise<void> {
  await artButton(page).click();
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
  await expect(page.locator('[data-act="start"]'), '首页应有开始按钮').toBeVisible();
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
  const hint = await page.locator('#opts .hint').innerText();
  const match = hint.match(/符合条件\s*(\d+)\s*个词/);
  expect(match, `首页提示应包含可用词数，实际：${hint}`).not.toBeNull();
  return Number(match![1]);
}
