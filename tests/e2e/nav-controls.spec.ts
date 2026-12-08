import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  openApp,
  readStored,
  settings,
  STORAGE,
} from './helpers/app';
import { documentOverflow, overflowAt } from './helpers/layout';
import { boxOf, navBar, navItem, sameRow } from './helpers/nav';
import { reloadApp } from './helpers/quiz';

/**
 * 导航条新形制的验收：三个图标开关、四组合配色、窄屏累计统计与响应式布局。
 * 断言只落在浏览器算出的可见色值、可读名称、键盘与换行行为上，不读令牌名或内部实现。
 */

type Theme = 'system' | 'light' | 'dark';
type Art = 'anime' | 'paper';
type Combo = 'anime-light' | 'paper-light' | 'anime-dark' | 'paper-dark';

const themeButton = (page: Page): Locator => page.locator('[data-theme-toggle]');
const artToggle = (page: Page): Locator => page.locator('[data-art-toggle]');
const langToggle = (page: Page, lang: 'zh' | 'en'): Locator => page.locator(`[data-lang="${lang}"]`);
const tallyLine = (page: Page): Locator => page.locator('#tally');

/** 主题按钮的可读名称随三态变化；这是用户（含读屏）能看到的状态。 */
const THEME_NAME: Record<Theme, string> = {
  system: '主题：跟随系统',
  light: '主题：浅色',
  dark: '主题：深色',
};
const THEME_TITLE: Record<Theme, string> = {
  system: '点击切换到浅色',
  light: '点击切换到深色',
  dark: '点击切换到跟随系统',
};

/** 当前组合在导航条上的可见色值：顶栏底色、当前项文字、分隔线。取自出稿契约 §3.2。 */
const NAV_COLORS: Record<Combo, { bg: string; fg: string; line: string }> = {
  'anime-light': {
    bg: 'rgb(253, 244, 247)',
    fg: 'rgb(204, 49, 103)',
    line: 'rgb(232, 213, 222)',
  },
  'paper-light': {
    bg: 'rgb(250, 247, 240)',
    fg: 'rgb(184, 52, 31)',
    line: 'rgb(224, 217, 200)',
  },
  'anime-dark': {
    bg: 'rgb(20, 18, 43)',
    fg: 'rgb(240, 98, 156)',
    line: 'rgb(46, 42, 72)',
  },
  'paper-dark': {
    bg: 'rgb(27, 25, 23)',
    fg: 'rgb(218, 90, 68)',
    line: 'rgb(58, 53, 46)',
  },
};

/** 预置风格与主题偏好，在宽屏（1440）打开首页。 */
async function openWide(
  page: Page,
  art: Art,
  theme: Theme,
  scheme: 'light' | 'dark',
): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  await openApp(page, {
    storage: {
      [STORAGE.art]: art,
      [STORAGE.theme]: theme,
      [STORAGE.settings]: settings(),
    },
  });
}

test.describe('四组合下的导航条配色', () => {
  const cases: { combo: Combo; art: Art; theme: Theme; scheme: 'light' | 'dark' }[] = [
    { combo: 'anime-light', art: 'anime', theme: 'light', scheme: 'dark' },
    { combo: 'paper-light', art: 'paper', theme: 'light', scheme: 'light' },
    { combo: 'anime-dark', art: 'anime', theme: 'dark', scheme: 'light' },
    { combo: 'paper-dark', art: 'paper', theme: 'dark', scheme: 'dark' },
  ];
  for (const { combo, art, theme, scheme } of cases) {
    test(`${combo}：顶栏底色、当前项文字与分隔线取该组合的可见色值`, async ({ page }) => {
      await openWide(page, art, theme, scheme);
      const want = NAV_COLORS[combo];
      const bg = await navBar(page).evaluate((el) => getComputedStyle(el).backgroundColor);
      const fg = await navItem(page, 'practice').evaluate((el) => getComputedStyle(el).color);
      const line = await page.locator('.top').evaluate(
        (el) => getComputedStyle(el).borderBottomColor,
      );
      expect(bg, `${combo} 顶栏底色期望 ${want.bg}，实际：${bg}`).toBe(want.bg);
      expect(fg, `${combo} 当前项文字期望 ${want.fg}，实际：${fg}`).toBe(want.fg);
      expect(line, `${combo} 分隔线期望 ${want.line}，实际：${line}`).toBe(want.line);
    });
  }
});

test.describe('三个图标开关的可读名称与键盘操作', () => {
  test('每个图标开关都有 aria-label 与 title，且触控目标不小于 44px', async ({ page }) => {
    await openWide(page, 'anime', 'system', 'light');
    for (const [name, control] of [
      ['主题', themeButton(page)],
      ['风格', artToggle(page)],
      ['语言中文', langToggle(page, 'zh')],
      ['语言英文', langToggle(page, 'en')],
    ] as const) {
      const label = await control.getAttribute('aria-label');
      const title = await control.getAttribute('title');
      expect(label, `${name}图标应有 aria-label，实际：${label}`).toBeTruthy();
      expect(title, `${name}图标应有 title，实际：${title}`).toBeTruthy();
      const box = await boxOf(control);
      expect(box!.height, `${name}图标高度应不小于 44px，实际：${box!.height}`).toBeGreaterThanOrEqual(44);
      expect(box!.width, `${name}图标宽度应不小于 44px，实际：${box!.width}`).toBeGreaterThanOrEqual(44);
    }
  });

  test('主题开关在跟随系统 / 浅色 / 深色间循环，名称随之更新', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const button = themeButton(page);
    await expect(button, '默认应跟随系统').toHaveAttribute('aria-label', THEME_NAME.system);

    await button.click();
    await expect(button, '首次点击转到浅色').toHaveAttribute('aria-label', THEME_NAME.light);
    await expect(button).toHaveAttribute('title', THEME_TITLE.light);
    expect(await readStored<Theme>(page, STORAGE.theme), '浅色应持久化').toBe('light');

    await button.click();
    await expect(button, '再次点击转到深色').toHaveAttribute('aria-label', THEME_NAME.dark);
    expect(await readStored<Theme>(page, STORAGE.theme), '深色应持久化').toBe('dark');

    await button.click();
    await expect(button, '第三次点击回到跟随系统').toHaveAttribute('aria-label', THEME_NAME.system);
    expect(await readStored<Theme>(page, STORAGE.theme), '回到 system 应持久化').toBe('system');
  });

  test('三个开关都能用键盘（Tab 聚焦、回车或空格激活）切换', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    await themeButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(themeButton(page), '回车应切换主题').toHaveAttribute('aria-label', THEME_NAME.light);

    await artToggle(page).focus();
    await page.keyboard.press('Space');
    await expect(page.locator('html'), '空格应切换风格').toHaveAttribute('data-art', 'paper');

    await langToggle(page, 'en').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('html'), '回车应切换语言').toHaveAttribute('lang', 'en');
  });

  test('主题与风格切换刷新后保持，语言只改文案不改主题组合', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    const bgBefore = await navBar(page).evaluate((el) => getComputedStyle(el).backgroundColor);
    await themeButton(page).click(); // system -> light
    await artToggle(page).click(); // anime -> paper
    const bgAfter = await navBar(page).evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bgAfter, '切主题与风格后顶栏底色应变化').not.toBe(bgBefore);

    await langToggle(page, 'en').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    const bgAfterLang = await navBar(page).evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bgAfterLang, '切语言不该改变主题组合的底色').toBe(bgAfter);

    await reloadApp(page);
    // 语言偏好也一起刷新恢复，所以主题按钮的可读名称应是英文
    await expect(themeButton(page), '刷新后主题偏好保持').toHaveAttribute('aria-label', 'Theme: Light');
    await expect(page.locator('html'), '刷新后风格保持').toHaveAttribute('data-art', 'paper');
    await expect(page.locator('html'), '刷新后语言保持').toHaveAttribute('lang', 'en');
    expect(await readStored<Theme>(page, STORAGE.theme), '刷新后主题键保持 light').toBe('light');
  });
});

test.describe('导航布局与累计统计', () => {
  for (const width of [320, 390, 720, 1440] as const) {
    test(`${width}px 下无横向溢出、三项导航始终单行且三个开关都在视口内`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: 'light' });
      await openApp(page, { storage: { [STORAGE.settings]: settings() } });

      expect(await documentOverflow(page), `${width}px 页面不该横向溢出`).toBeLessThanOrEqual(1);
      expect(await overflowAt(page), `${width}px 不该有溢出元素`).toEqual([]);

      const boxes = await Promise.all(
        (['practice', 'stats', 'challenge'] as const).map((view) => boxOf(navItem(page, view))),
      );
      for (const [index, box] of boxes.entries()) {
        expect(
          sameRow(box!, boxes[0]!),
          `${width}px 导航项应与首项同行，实际 top=${box!.top}（首项 ${boxes[0]!.top}）`,
        ).toBe(true);
        expect(box!.right, `${width}px 导航项不该伸出视口`).toBeLessThanOrEqual(width);
      }
      for (const control of [themeButton(page), artToggle(page), langToggle(page, 'en')]) {
        const box = await boxOf(control);
        expect(box!.right, `${width}px 开关不该伸出视口`).toBeLessThanOrEqual(width);
      }
    });
  }

  test('窄屏隐藏顶部累计统计，宽屏仍与导航同行显示', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 390, height: 900 });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await expect(tallyLine(page), '窄屏应隐藏顶部累计统计').toBeHidden();

    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(tallyLine(page), '宽屏应显示累计统计').toBeVisible();
    expect(
      sameRow((await boxOf(navBar(page)))!, (await boxOf(tallyLine(page)))!),
      '宽屏累计统计应与导航条同行',
    ).toBe(true);
  });
});

test.describe('导航结构行为不变', () => {
  test('点当前项 no-op，且切换视图不产生 hash 路由', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const beforeHash = await page.evaluate(() => location.hash);

    await navItem(page, 'practice').click();
    await expect(navItem(page, 'practice'), '点当前项仍是当前项').toHaveAttribute('aria-current', 'page');
    expect(await page.evaluate(() => location.hash), '点当前项不该改 hash').toBe(beforeHash);

    await navItem(page, 'stats').click();
    await expect(navItem(page, 'stats')).toHaveAttribute('aria-current', 'page');
    expect(await page.evaluate(() => location.hash), '切视图不该引入 hash 路由').toBe(beforeHash);
  });
});
