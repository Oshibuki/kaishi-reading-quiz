import { expect, type Locator, type Page } from '@playwright/test';

/**
 * 顶部导航的对外契约：
 * - `#nav` 里三个导航项，用 `[data-view="practice|stats|challenge"]` 标名
 * - 当前项带 `aria-current="page"`，其余项没有
 * - 点当前项是 no-op；点别的项切换主内容区，并把内容区滚回顶部
 *
 * 用例只断言这三条外部行为与可见布局，不读页面内部的视图变量。
 */

/** 顶级视图的名字。 */
export type ViewName = 'practice' | 'stats' | 'challenge';

/** 三个视图在两种界面语言下的导航文案。 */
export const NAV_LABELS: Record<ViewName, Record<'zh' | 'en', string>> = {
  practice: { zh: '练习', en: 'Practice' },
  stats: { zh: '统计', en: 'Stats' },
  challenge: { zh: '自由挑战', en: 'Challenge' },
};

export const VIEWS: ViewName[] = ['practice', 'stats', 'challenge'];

/** 导航条本身。 */
export function navBar(page: Page): Locator {
  return page.locator('#nav');
}

/** 某个导航项按钮。 */
export function navItem(page: Page, view: ViewName): Locator {
  return page.locator(`#nav [data-view="${view}"]`);
}

/** 桌面导航第一层：品牌 + 累计统计 + 「外观与语言」按钮。 */
export function topRow(page: Page): Locator {
  return page.locator('#top-row');
}

/** 桌面导航第二层：三个视图标签 + 练习集选择器。 */
export function navRow(page: Page): Locator {
  return page.locator('#nav-row');
}

/** 「外观与语言」按钮：打开菜单的那一枚。 */
export function appearanceButton(page: Page): Locator {
  return page.locator('#appearance-btn');
}

/** 外观与语言菜单（默认收起）。 */
export function appearanceMenu(page: Page): Locator {
  return page.locator('#appearance-menu');
}

/** 菜单里三组的组名。 */
export type SegGroup = 'art' | 'theme' | 'lang';

/** 各组承载委托入口的属性名；选项值挂在同名属性上。 */
export const SEG_HOOK: Record<SegGroup, string> = {
  art: 'data-art-toggle',
  theme: 'data-theme-toggle',
  lang: 'data-lang-toggle',
};

/** 菜单里某一组的某个分段选项。 */
export function segOption(page: Page, group: SegGroup, value: string): Locator {
  return appearanceMenu(page).locator(`[${SEG_HOOK[group]}="${value}"]`);
}

/** 断言某一组选中的是 `value`，且组内只有它被选中（单选）。 */
export async function expectSegSelected(
  page: Page,
  group: SegGroup,
  value: string,
  values: readonly string[],
): Promise<void> {
  await expect(
    segOption(page, group, value),
    `「${group}」组应选中 ${value}`,
  ).toHaveAttribute('aria-checked', 'true');
  for (const other of values.filter((v) => v !== value)) {
    await expect(
      segOption(page, group, other),
      `「${group}」组的 ${other} 不该被选中`,
    ).toHaveAttribute('aria-checked', 'false');
  }
}

/** 打开外观与语言菜单（已展开时是 no-op）。 */
export async function openAppearance(page: Page): Promise<void> {
  await appearanceButton(page).click();
  await expect(appearanceMenu(page), '点「外观与语言」后菜单应展开').toBeVisible();
  await expect(appearanceButton(page), '展开后按钮应标出 aria-expanded').toHaveAttribute(
    'aria-expanded',
    'true',
  );
}

/** 收起外观与语言菜单（已收起时是 no-op）。 */
export async function closeAppearance(page: Page): Promise<void> {
  if (await appearanceMenu(page).isVisible()) {
    await appearanceButton(page).click();
  }
  await expect(appearanceMenu(page), '菜单应收起').toBeHidden();
}

/** 当前带 `aria-current="page"` 的导航项；没有时为 null。 */
export async function currentView(page: Page): Promise<ViewName | null> {
  const marked = page.locator('#nav [aria-current="page"]');
  if ((await marked.count()) === 0) return null;
  return (await marked.first().getAttribute('data-view')) as ViewName | null;
}

/** 断言当前导航项是 `view`，且只有它带 `aria-current="page"`。 */
export async function expectCurrentView(page: Page, view: ViewName): Promise<void> {
  await expect(navItem(page, view), `「${view}」应是当前导航项`).toHaveAttribute(
    'aria-current',
    'page',
  );
  for (const other of VIEWS.filter((name) => name !== view)) {
    await expect(
      navItem(page, other),
      `「${other}」不该被标成当前项`,
    ).not.toHaveAttribute('aria-current', 'page');
  }
}

/** 点导航项切换视图，并等待 `aria-current` 落到目标项上。 */
export async function gotoView(page: Page, view: ViewName): Promise<void> {
  await navItem(page, view).click();
  await expectCurrentView(page, view);
}

/** 三个导航项的文字（按显示顺序）。 */
export async function navLabels(page: Page): Promise<string[]> {
  const texts = await page.locator('#nav [data-view]').allInnerTexts();
  return texts.map((text) => text.trim());
}

/** 断言三个导航项都是 `labels` 里的文案（按显示顺序）。 */
export async function expectNavLabels(
  page: Page,
  lang: 'zh' | 'en',
): Promise<void> {
  expect(await navLabels(page), `导航文案应是 ${lang} 的`).toEqual(
    VIEWS.map((view) => NAV_LABELS[view][lang]),
  );
}

/** 某个元素相对视口的位置与尺寸（取整，便于比较）。 */
export type Box = { top: number; bottom: number; left: number; right: number; width: number; height: number };

/** 读取元素相对视口的包围盒；元素不存在时返回 null。 */
export async function boxOf(locator: Locator): Promise<Box | null> {
  if ((await locator.count()) === 0) return null;
  return locator.first().evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return {
      top: Math.round(rect.top),
      bottom: Math.round(rect.bottom),
      left: Math.round(rect.left),
      right: Math.round(rect.right),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
  });
}

/** 两个包围盒在竖直方向上是否重叠（即是否处在同一行）。 */
export function sameRow(a: Box, b: Box): boolean {
  return a.top < b.bottom && b.top < a.bottom;
}

/** 当前页面滚动位置。 */
export async function scrollY(page: Page): Promise<number> {
  return page.evaluate(() => Math.round(window.scrollY));
}

/**
 * 把页面滚到 `y`；内容不够高时停在最大滚动位置。
 *
 * 因此只断言「确实滚下去了」（`scrollY > 0`），不断言等于 `y`：
 * 用例给的 `y` 可能超出页面可滚范围，钉死等于 `y` 会让断言依赖内容高度。
 */
export async function scrollTo(page: Page, y: number): Promise<void> {
  await page.evaluate((target) => window.scrollTo(0, target), y);
  await expect
    .poll(() => page.evaluate(() => Math.round(window.scrollY)), `页面应滚到 ${y} 附近`)
    .toBeGreaterThan(0);
}

/** 某个导航项的文字是否完整显示（没有被截断）。 */
export async function navItemFitsText(page: Page, view: ViewName): Promise<boolean> {
  return navItem(page, view).evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
}
