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
