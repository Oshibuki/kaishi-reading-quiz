import { test, expect, type Page } from '@playwright/test';
import { openApp, langButton, setLanguage, settings, STORAGE } from './helpers/app';
import {
  currentHeadword,
  deckEntry,
  dropCurrent,
  expectDone,
  nextCard,
  startRound,
  submitAnswer,
} from './helpers/quiz';

const WIDTHS = [320, 768, 1440];

/** 页面上任何超出视口右边界的元素：横向溢出会让手机用户左右滑动。 */
async function overflowAt(page: Page): Promise<string[]> {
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

for (const width of WIDTHS) {
  test(`英文模式在 ${width}px 宽度下不横向溢出（首页/答题/答案/结算）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    await setLanguage(page, 'en');

    await expect(langButton(page, 'en'), `语言开关在 ${width}px 下应可见`).toBeInViewport();
    expect(await overflowAt(page), `首页在 ${width}px 下溢出`).toEqual([]);

    await startRound(page);
    expect(await overflowAt(page), `答题页在 ${width}px 下溢出`).toEqual([]);

    const word = await currentHeadword(page);
    await submitAnswer(page, (await deckEntry(page, word)).a[0]);
    expect(await overflowAt(page), `答案页在 ${width}px 下溢出`).toEqual([]);

    // 真实数据里不一定每屏都有超长英文；塞入最坏情况（无空格长串）验证换行规则
    const longText = 'Supercalifragilisticexpialidocious'.repeat(4);
    await page.evaluate((text) => {
      for (const selector of ['.mean', '.note', '.sent-zh', '.readline']) {
        const el = document.querySelector(`#app ${selector}`);
        if (el) el.textContent = text;
      }
      const verdict = document.querySelector('#app .verdict h3');
      if (verdict) verdict.textContent = text;
    }, longText);
    expect(await overflowAt(page), `超长英文在 ${width}px 下溢出`).toEqual([]);

    // 剩下两题直接跳过，走到结算页
    await nextCard(page);
    for (let guard = 0; guard < 4; guard += 1) {
      if ((await page.locator('#qf').count()) === 0) break;
      await dropCurrent(page);
    }
    await expectDone(page);
    expect(await overflowAt(page), `结算页在 ${width}px 下溢出`).toEqual([]);
  });
}
