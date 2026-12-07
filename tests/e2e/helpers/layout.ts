import type { Page } from '@playwright/test';

/** 布局用例统一覆盖的视口宽度：手机、平板、桌面。 */
export const WIDTHS = [320, 768, 1440] as const;

/**
 * 页面上任何超出视口右边界的元素。
 *
 * 横向溢出会让手机用户左右滑动，英文长文案是最容易踩到的情况。
 */
export async function overflowAt(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const offenders: string[] = [];
    if (doc.scrollWidth > doc.clientWidth + 1) {
      offenders.push(`document ${doc.scrollWidth} > ${doc.clientWidth}`);
    }
    const nodes = document.querySelectorAll('#app, #app *, header, header *');
    for (const node of Array.from(nodes)) {
      const el = node as HTMLElement;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.right > doc.clientWidth + 1) {
        offenders.push(
          `${el.tagName.toLowerCase()}.${el.className || '-'} right=${Math.round(rect.right)} width=${Math.round(rect.width)}`,
        );
      }
    }
    return offenders;
  });
}
