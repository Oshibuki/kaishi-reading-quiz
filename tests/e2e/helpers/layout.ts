import type { Page } from '@playwright/test';

/** 布局用例统一覆盖的视口宽度：手机、平板、桌面。 */
export const WIDTHS = [320, 768, 1440] as const;

/**
 * 文档级别的横向溢出：页面是否需要左右滑动。
 *
 * 与 `overflowAt` 的区别：统计页的表格是刻意做成容器内横滚的（`.tbl-wrap` 自己有
 * `overflow-x:auto`），单元格会伸到视口右侧，但那不是「页面横向溢出」。
 */
export async function documentOverflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const doc = document.documentElement;
    return doc.scrollWidth - doc.clientWidth;
  });
}

/**
 * 页面上任何超出视口右边界的元素。
 *
 * 横向溢出会让手机用户左右滑动，英文长文案是最容易踩到的情况。
 * 顶部导航与头部也算在内：导航项放不下时应整项折行，而不是把页面撑宽。
 */
export async function overflowAt(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const offenders: string[] = [];
    if (doc.scrollWidth > doc.clientWidth + 1) {
      offenders.push(`document ${doc.scrollWidth} > ${doc.clientWidth}`);
    }
    const nodes = document.querySelectorAll('#app, #app *, header, header *, #nav, #nav *');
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
