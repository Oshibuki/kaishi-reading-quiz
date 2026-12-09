import type { Page } from '@playwright/test';

/** 站点内请求的相对路径（去掉 origin），按发生顺序收集。 */
export function trackRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (request) => {
    urls.push(new URL(request.url()).pathname);
  });
  return urls;
}

/** 等待网络安静：预取与按需加载都落定后请求清单才完整。 */
export async function settled(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
}
