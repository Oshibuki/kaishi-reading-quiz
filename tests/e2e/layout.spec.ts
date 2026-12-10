import { test, expect } from '@playwright/test';
import { appearanceButton, githubLink, openApp, setLanguage, settings, STORAGE } from './helpers/app';
import { overflowAt, WIDTHS } from './helpers/layout';
import {
  currentHeadword,
  deckEntry,
  dropCurrent,
  expectDone,
  nextCard,
  startRound,
  submitAnswer,
} from './helpers/quiz';

for (const width of WIDTHS) {
  test(`英文模式在 ${width}px 宽度下不横向溢出（首页/答题/答案/结算）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    await setLanguage(page, 'en');

    await expect(appearanceButton(page), `外观与语言按钮在 ${width}px 下应可见`).toBeInViewport();
    await expect(githubLink(page), `页脚链接在 ${width}px 下应可见`).toBeVisible();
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
      const verdict = document.querySelector('#app .verdict-ans-v');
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
