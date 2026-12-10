import { test, expect } from '@playwright/test';
import { openApp, tally } from './helpers/app';

test.describe('页面基线', () => {
  test('加载站点：标题与累计行正常，无脚本错误，不请求站外资源', async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const externalRequests: string[] = [];

    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('request', (request) => {
      if (!request.url().startsWith('http://127.0.0.1:')) externalRequests.push(request.url());
    });

    await openApp(page);

    await expect(page).toHaveTitle('Kaishi 读音练习');
    await expect(tally(page)).toHaveText('尚未开始');
    await expect(page.locator('.how > summary'), '怎么练应有收起入口').toBeVisible();
    await page.locator('.how > summary').click();
    await expect(page.locator('#app')).toContainText('看到日语汉字词，输入它的读音');

    expect(pageErrors, '页面不应抛出未捕获的脚本错误').toEqual([]);
    expect(consoleErrors, '页面不应往控制台打印错误').toEqual([]);
    expect(externalRequests, '站点资源都在本地 dist/ 里，不应请求站外资源').toEqual([]);
  });

  test('同一条命令可重复运行：连续两次加载得到同样的初始界面', async ({ page }) => {
    await openApp(page);
    const firstText = await page.locator('#opts').innerText();

    await openApp(page);
    const secondText = await page.locator('#opts').innerText();

    expect(secondText).toBe(firstText);
  });
});
