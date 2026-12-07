import { test, expect } from '@playwright/test';
import { openApp, readStored, STORAGE } from './helpers/app';

/**
 * 首次访问（localStorage 里没有语言选择）按浏览器语言决定界面语言：
 * `en*` 用英文，其余用中文。
 */
test.describe('浏览器语言 en-US：首屏英文', () => {
  test.use({ locale: 'en-US' });

  test('没有历史选择时按浏览器语言显示英文', async ({ page }) => {
    await openApp(page);

    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { name: 'Reading Practice' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start · 20 questions' })).toBeVisible();
    expect(await readStored(page, STORAGE.language), '未做选择前不应写入语言').toBeNull();
  });
});

test.describe('浏览器语言 en-GB：首屏英文', () => {
  test.use({ locale: 'en-GB' });

  test('en 前缀的非 en-US 语言也用英文', async ({ page }) => {
    await openApp(page);

    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('heading', { name: 'Reading Practice' })).toBeVisible();
  });
});

test.describe('浏览器语言 ja-JP：首屏中文', () => {
  test.use({ locale: 'ja-JP' });

  test('非 en 语言用中文', async ({ page }) => {
    await openApp(page);

    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await expect(page.getByRole('heading', { name: '读音练习' })).toBeVisible();
    await expect(page.getByRole('button', { name: '开始 · 20 题' })).toBeVisible();
  });
});
