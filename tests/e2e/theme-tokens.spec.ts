import { test, expect, type Page } from '@playwright/test';
import { openApp, readStored, STORAGE } from './helpers/app';
import { gotoView } from './helpers/nav';
import { reloadApp } from './helpers/quiz';
import { CASES, COLORS, contrast, type Combo, type Theme, type Art } from './helpers/four-theme';

/**
 * 令牌底座的浏览器验收：只看角色令牌落到真实元素上的计算色值，
 * 不读自定义属性名、不断言内部实现。四组合的权威色值来自出稿契约 §3.2。
 */
type VisibleColors = { primary: string; onPrimary: string; soft: string; card: string };

const EXPECTED: Record<Combo, VisibleColors> = {
  'anime-light': {
    primary: 'rgb(204, 49, 103)',
    onPrimary: 'rgb(255, 243, 247)',
    soft: 'rgb(121, 108, 115)',
    card: 'rgb(255, 255, 255)',
  },
  'paper-light': {
    primary: 'rgb(184, 52, 31)',
    onPrimary: 'rgb(255, 255, 255)',
    soft: 'rgb(118, 111, 101)',
    card: 'rgb(255, 255, 255)',
  },
  'anime-dark': {
    primary: 'rgb(240, 98, 156)',
    onPrimary: 'rgb(26, 16, 48)',
    soft: 'rgb(147, 138, 168)',
    card: 'rgb(30, 27, 56)',
  },
  'paper-dark': {
    primary: 'rgb(218, 90, 68)',
    onPrimary: 'rgb(27, 25, 23)',
    soft: 'rgb(146, 139, 127)',
    card: 'rgb(38, 35, 31)',
  },
};

/** 统计视图上四种角色色各自落到的可见元素，读的是浏览器算出的颜色。 */
async function visibleColors(page: Page): Promise<VisibleColors> {
  const badge = page.locator('.review-badge');
  const primary = await badge.evaluate((el) => getComputedStyle(el).backgroundColor);
  const onPrimary = await badge.evaluate((el) => getComputedStyle(el).color);
  const soft = await page
    .locator('#stats .cards .card span')
    .first()
    .evaluate((el) => getComputedStyle(el).color);
  const card = await page
    .locator('#stats-search')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  return { primary, onPrimary, soft, card };
}

async function expectColors(page: Page, combo: Combo): Promise<void> {
  const actual = await visibleColors(page);
  const want = EXPECTED[combo];
  for (const key of Object.keys(want) as (keyof VisibleColors)[]) {
    expect(
      actual[key],
      `${combo} 的 ${key} 期望 ${want[key]}，实际：${actual[key]}`,
    ).toBe(want[key]);
  }
}

/** 预置风格与主题偏好后打开统计视图。 */
async function openOnStats(page: Page, art: Art, theme: Theme | null): Promise<void> {
  const storage = { [STORAGE.art]: art } as Record<string, unknown>;
  if (theme !== null) storage[STORAGE.theme] = theme;
  await openApp(page, { storage });
  await gotoView(page, 'stats');
}

test.describe('四组合角色色落在页面元素上', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：强调、前景、次要文字与卡片表面都取修正后色值`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await openOnStats(page, art, theme);
      await expectColors(page, combo);
    });
  }

  test('四种组合的强调色互不相同，切组合确实换了外观', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    const seen = new Set<string>();
    await openOnStats(page, 'anime', 'light');
    for (const { art, theme } of CASES) {
      // openApp 的 initScript 每页只铺一次底；同页多次切换要直接改 localStorage 后刷新。
      await page.evaluate(
        ({ art, theme, artKey, themeKey }) => {
          localStorage.setItem(artKey, JSON.stringify(art));
          localStorage.setItem(themeKey, JSON.stringify(theme));
        },
        { art, theme, artKey: STORAGE.art, themeKey: STORAGE.theme },
      );
      await reloadApp(page);
      await gotoView(page, 'stats');
      seen.add((await visibleColors(page)).primary);
    }
    expect(seen.size, `四组合应给出四种不同强调色，实际：${[...seen].join(' / ')}`).toBe(4);
  });
});

test.describe('主题偏好持久化', () => {
  test('手动固定深色刷新后保持，style 与语言键不受影响', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openOnStats(page, 'paper', 'dark');
    await expectColors(page, 'paper-dark');

    const before = await page.evaluate(
      (keys) => ({
        art: localStorage.getItem(keys.art),
        lang: localStorage.getItem(keys.lang),
      }),
      { art: STORAGE.art, lang: STORAGE.language },
    );
    await reloadApp(page);
    await expectColors(page, 'paper-dark');
    expect(
      await readStored<Theme>(page, STORAGE.theme),
      '刷新后主题偏好应保持 dark',
    ).toBe('dark');
    expect(
      await page.evaluate(
        (keys) => ({
          art: localStorage.getItem(keys.art),
          lang: localStorage.getItem(keys.lang),
        }),
        { art: STORAGE.art, lang: STORAGE.language },
      ),
      '主题持久化不应改写视觉风格与语言键',
    ).toEqual(before);
  });

  test('首次加载默认跟随系统且不凭空写入主题偏好', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openOnStats(page, 'anime', null);
    await expectColors(page, 'anime-light');
    expect(
      await readStored<Theme>(page, STORAGE.theme),
      '未设置过主题时不应写入 kaishi-theme',
    ).toBeNull();
  });

  test('预置主题偏好直接生效，写回同值刷新不变', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openOnStats(page, 'anime', 'light');
    await expectColors(page, 'anime-light');
    await reloadApp(page);
    await expectColors(page, 'anime-light');
  });
});

test.describe('跟随系统深浅偏好', () => {
  test('system 态随系统从浅变深，不刷新也换色', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openOnStats(page, 'anime', 'system');
    await expectColors(page, 'anime-light');

    await page.emulateMedia({ colorScheme: 'dark' });
    await expect
      .poll(async () => (await visibleColors(page)).primary, {
        message: '系统转深后强调色应变为深色二次元色',
      })
      .toBe(EXPECTED['anime-dark'].primary);
    await expectColors(page, 'anime-dark');
  });

  test('system 态随系统从深变浅，纸墨同样跟随', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openOnStats(page, 'paper', 'system');
    await expectColors(page, 'paper-dark');

    await page.emulateMedia({ colorScheme: 'light' });
    await expect
      .poll(async () => (await visibleColors(page)).soft, {
        message: '系统转浅后次要文字应变为浅色纸墨色',
      })
      .toBe(EXPECTED['paper-light'].soft);
    await expectColors(page, 'paper-light');
  });

  test('手动固定后系统再变，页面不跟着变', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openOnStats(page, 'anime', 'dark');
    await expectColors(page, 'anime-dark');

    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('.review-badge'), '手动固定后系统转深不应换色').toHaveCSS(
      'background-color',
      EXPECTED['anime-dark'].primary,
    );
    await expectColors(page, 'anime-dark');
  });
});

/** 按钮与描边落在真实元素上：次按钮边框、主按钮底色/文字色。 */
async function buttonColors(page: Page): Promise<{ outline: string; primary: string; onPrimary: string }> {
  const outline = await page.locator('#stats [data-act="stats-clear"]').evaluate(
    (el) => getComputedStyle(el).borderTopColor,
  );
  const main = page.locator('#stats .btn.primary').first();
  const primary = await main.evaluate((el) => getComputedStyle(el).backgroundColor);
  const onPrimary = await main.evaluate((el) => getComputedStyle(el).color);
  return { outline, primary, onPrimary };
}

test.describe('按钮与描边随主题组合变化', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：次按钮描边取该组合描边色，主按钮文字过 AA`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await openOnStats(page, art, theme);
      const want = COLORS[combo];
      const actual = await buttonColors(page);
      expect(
        actual.outline,
        `${combo} 次按钮描边期望弱化前景 ${want.soft}，实际：${actual.outline}`,
      ).toBe(want.soft);
      const borderRatio = contrast(actual.outline, want.bg);
      expect(
        borderRatio,
        `${combo} 次按钮描边/底色应 ≥3.2:1（ADR-0006），实际 ${borderRatio.toFixed(2)}:1（${actual.outline} / ${want.bg}）`,
      ).toBeGreaterThanOrEqual(3.2);
      expect(
        actual.primary,
        `${combo} 主按钮底色期望 ${want.primary}，实际：${actual.primary}`,
      ).toBe(want.primary);
      expect(
        actual.onPrimary,
        `${combo} 主按钮文字期望 ${want.onPrimary}，实际：${actual.onPrimary}`,
      ).toBe(want.onPrimary);
      const ratio = contrast(actual.onPrimary, actual.primary);
      expect(
        ratio,
        `${combo} 主按钮文字/底色应 ≥4.5:1，实际 ${ratio.toFixed(2)}:1（${actual.onPrimary} / ${actual.primary}）`,
      ).toBeGreaterThanOrEqual(4.5);

      await page.locator('#stats [data-act="stats-clear"]').click();
      const errorBorder = await page
        .locator('#stats .confirm')
        .evaluate((el) => getComputedStyle(el).borderTopColor);
      expect(
        errorBorder,
        `${combo} 确认框描边期望跟随强调色 ${want.primary}，实际：${errorBorder}`,
      ).toBe(want.primary);
    });
  }

  test('四组合的次按钮描边互不相同', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    const seen = new Set<string>();
    await openOnStats(page, 'anime', 'light');
    for (const { art, theme } of CASES) {
      // openApp 的 initScript 每页只铺一次底；同页多次切换要直接改 localStorage 后刷新。
      await page.evaluate(
        ({ art, theme, artKey, themeKey }) => {
          localStorage.setItem(artKey, JSON.stringify(art));
          localStorage.setItem(themeKey, JSON.stringify(theme));
        },
        { art, theme, artKey: STORAGE.art, themeKey: STORAGE.theme },
      );
      await reloadApp(page);
      await gotoView(page, 'stats');
      seen.add((await buttonColors(page)).outline);
    }
    expect(seen.size, `四组合应给出四种不同描边色，实际：${[...seen].join(' / ')}`).toBe(4);
  });
});
