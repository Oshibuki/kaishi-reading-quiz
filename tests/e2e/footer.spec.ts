import { test, expect } from '@playwright/test';
import { githubLink, openApp, setLanguage } from './helpers/app';
import { gotoView, VIEWS } from './helpers/nav';

const REPO_URL = 'https://github.com/Oshibuki/kaishi-reading-quiz';

test.describe('页脚 GitHub 链接', () => {
  test('三个视图都可见，指向仓库根目录并在新标签页打开', async ({ page }) => {
    await openApp(page);

    for (const view of VIEWS) {
      await gotoView(page, view);
      const link = githubLink(page);
      await expect(link, `${view} 视图应能看到仓库链接`).toBeVisible();
      await expect(link).toHaveAttribute('href', REPO_URL);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
  });

  test('链接文案与无障碍名称跟随界面语言', async ({ page }) => {
    await openApp(page);
    const link = githubLink(page);

    await expect(link).toContainText('在 GitHub 上查看源码');
    await expect(link).toHaveAttribute('aria-label', '在 GitHub 上查看源码（在新标签页打开）');

    await setLanguage(page, 'en');
    await expect(link).toContainText('View source on GitHub');
    await expect(link).toHaveAttribute('aria-label', 'View source on GitHub (opens in a new tab)');
  });
});

/**
 * 页脚「相关资源」槽位：留给维护者后续填链接，本次不编造任何链接。
 *
 * 断言只落在结构上：槽位存在、有可读名称、当前为空；以及窄容器下页脚居中纵向排列、
 * 每个链接至少 44px 高（手机可点）。
 */
test.describe('页脚相关资源槽位', () => {
  test('存在空的「相关资源」导航槽位，不编造链接', async ({ page }) => {
    await openApp(page);

    const slot = page.locator('.foot nav[aria-label="相关资源"]');
    await expect(slot, '页脚应有「相关资源」槽位').toHaveCount(1);
    await expect(slot, '槽位当前应是空的，不编造链接').toBeEmpty();
    await expect(
      page.locator('.foot nav a'),
      '槽位里不该凭空出现链接',
    ).toHaveCount(0);
  });

  test('槽位的可读名称跟随界面语言', async ({ page }) => {
    await openApp(page);
    await setLanguage(page, 'en');
    await expect(
      page.locator('.foot nav[aria-label="Related resources"]'),
      '英文界面下槽位名称应换成英文',
    ).toHaveCount(1);
  });

  for (const width of [320, 390] as const) {
    test(`${width}px 页脚居中纵向排列，每个链接不小于 44px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await openApp(page);

      const foot = page.locator('.foot');
      const link = githubLink(page);
      const box = await link.boundingBox();
      expect(box, `${width}px 页脚链接应有包围盒`).not.toBeNull();
      expect(box!.height, `${width}px 页脚链接高度应不小于 44px`).toBeGreaterThanOrEqual(44);
      expect(
        box!.x + box!.width,
        `${width}px 页脚链接不该伸出视口`,
      ).toBeLessThanOrEqual(width);

      // 居中：链接中心与页脚中心对齐（允许 2px 取整误差）
      const footBox = await foot.boundingBox();
      const linkCenter = box!.x + box!.width / 2;
      const footCenter = footBox!.x + footBox!.width / 2;
      expect(
        Math.abs(linkCenter - footCenter),
        `${width}px 页脚链接应居中（链接中心 ${linkCenter}，页脚中心 ${footCenter}）`,
      ).toBeLessThanOrEqual(2);

      // 纵向排列：槽位在链接下方
      const slot = await page.locator('.foot nav[aria-label="相关资源"]').boundingBox();
      if (slot) {
        expect(
          slot.y,
          `${width}px 相关资源槽位应在链接下方（纵向排列）`,
        ).toBeGreaterThanOrEqual(box!.y + box!.height - 1);
      }
    });
  }

  test('宽屏页脚两端对齐：仓库链接在左，相关资源槽位在右', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);

    const link = await githubLink(page).boundingBox();
    const slot = await page.locator('.foot nav[aria-label="相关资源"]').boundingBox();
    const foot = await page.locator('.foot').boundingBox();
    expect(link).not.toBeNull();
    expect(slot).not.toBeNull();
    expect(
      link!.x,
      '宽屏仓库链接应靠左',
    ).toBeLessThan(foot!.x + foot!.width / 2);
    expect(
      slot!.x,
      '宽屏相关资源槽位应靠右',
    ).toBeGreaterThan(foot!.x + foot!.width / 2);
  });
});
