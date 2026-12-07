import { expect, type Locator, type Page } from '@playwright/test';

/** 本页使用的 localStorage 键（见页面脚本的 LS 辅助函数）。 */
export const STORAGE = {
  settings: 'kaishi-set',
  stats: 'kaishi-stats',
  session: 'kaishi-session',
  language: 'kaishi-lang',
} as const;

/** 界面语言：中文或英文。 */
export type Language = 'zh' | 'en';

/** 顶部语言开关里的某个按钮。 */
export function langButton(page: Page, lang: Language): Locator {
  return page.locator(`[data-lang="${lang}"]`);
}

/** 点击语言开关并等待 `<html lang>` 同步为新语言。 */
export async function setLanguage(page: Page, lang: Language): Promise<void> {
  await langButton(page, lang).click();
  await expect(page.locator('html'), `切到 ${lang} 后 <html lang> 应同步`).toHaveAttribute(
    'lang',
    lang === 'en' ? 'en' : 'zh-CN',
  );
}

/**
 * 收集某个容器里的界面文案，跳过日语内容（`[lang="ja"]`）和语言开关本身。
 *
 * 词头、读音、例句都是日语原文，不属于界面文案；语言开关里的「中文」是语言名，
 * 在英文模式下也应保留。
 */
export async function uiStrings(page: Page, selector = '#app'): Promise<string[]> {
  return page.evaluate((sel) => {
    const root = document.querySelector(sel);
    if (!root) return [];
    const out: string[] = [];
    const walk = (node: Node): void => {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) {
          const text = (child.textContent ?? '').replace(/\s+/g, ' ').trim();
          if (text) out.push(text);
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          const el = child as HTMLElement;
          if (el.matches('[lang="ja"], [data-lang], script, style, kbd')) continue;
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
};

/** 在基线设置上覆盖若干项。 */
export function settings(overrides: Partial<Settings> = {}): Settings {
  return { ...BASE_SETTINGS, ...overrides };
}

export type StoredStats = { n: number; ok: number; w: Record<string, number> };

export type StoredSession = {
  phase: 'home' | 'quiz' | 'answer' | 'done';
  total: number;
  firstOk: number;
  Q: [string, number][];
  missed: string[];
  last: string | null;
  lr: { kind: 'ans' | 'skip'; ok?: boolean; typed?: string } | null;
};

export type StoredState = Record<string, unknown>;

export type OpenOptions = {
  /** 页面脚本运行前写入的 localStorage 值（会自动 JSON 序列化），用于固定种子数据。 */
  storage?: StoredState;
  /** 要加载的页面，默认已生成的 index.html。 */
  url?: string;
};

/**
 * 打开生成页并为本次测试准备干净的 localStorage。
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

/** 当前实际出题范围里有多少个词（首页提示里给出的数字）。 */
export async function availableCount(page: Page): Promise<number> {
  const hint = await page.locator('#opts .hint').innerText();
  const match = hint.match(/符合条件\s*(\d+)\s*个词/);
  expect(match, `首页提示应包含可用词数，实际：${hint}`).not.toBeNull();
  return Number(match![1]);
}
