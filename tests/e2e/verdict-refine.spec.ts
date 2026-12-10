import { test, expect, type Page } from '@playwright/test';
import { openApp, settings, setLanguage, STORAGE, type Art } from './helpers/app';
import {
  currentHeadword, deckEntry, reloadApp, startRound, submitAnswer, verdict, WRONG_READING,
} from './helpers/quiz';
import { CASES, contrast, type Theme, type Scheme } from './helpers/four-theme';
import { overflowAt } from './helpers/layout';

/**
 * 判定页补强（#104 / spec #87）：朱印与文字标签并存、答错多一枚「誤答」标签、
 * ruby 提亮到 AA 对比。断言只落在浏览器可见行为与读屏语义，不读令牌名或实现细节。
 */
type Kind = 'ok' | 'bad' | 'skip';

async function openVerdict(
  page: Page, art: Art, theme: Theme, scheme: Scheme, width = 390, kind: Kind = 'ok',
): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  await page.goto('/index.html', { waitUntil: 'load' });
  await page.evaluate(
    ({ art, theme, set, keys }) => {
      localStorage.clear();
      localStorage.setItem(keys.art, JSON.stringify(art));
      localStorage.setItem(keys.theme, JSON.stringify(theme));
      localStorage.setItem(keys.settings, JSON.stringify(set));
    },
    { art, theme, set: settings({ count: 5 }), keys: {
      art: STORAGE.art, theme: STORAGE.theme, settings: STORAGE.settings,
    } },
  );
  await reloadApp(page);
  await startRound(page);
  if (kind === 'ok') {
    const word = await currentHeadword(page);
    await submitAnswer(page, (await deckEntry(page, word)).a[0]);
  } else if (kind === 'bad') {
    await submitAnswer(page, WRONG_READING);
  } else {
    await page.locator('[data-act="skip"]').click();
    await expect(page.locator('#app .verdict')).toBeVisible();
  }
  expect((await verdict(page)).kind, `应进入 ${kind} 判定页`).toBe(kind);
}

test.describe('朱印与文字判定标签并存（#104）', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：朱印与判定标签同时可见，朱印不重复朗读`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme);
      const seal = page.locator('#app .verdict .seal');
      await expect(seal, `${combo} 判定页应恢复朱印`).toBeVisible();
      await expect(seal, `${combo} 朱印写「正」`).toHaveText('正');
      await expect(seal, `${combo} 朱印应对读屏隐藏，判定语义由标签承担`).toHaveAttribute('aria-hidden', 'true');
      await expect(page.locator('#app .verdict .verdict-tag'), `${combo} 文字标签仍须可见`).toBeVisible();
    });
  }

  test('朱印随判定切换正/誤/跳，答对时没有誤答标签', async ({ page }) => {
    await openVerdict(page, 'paper', 'light', 'light', 390, 'ok');
    await expect(page.locator('#app .verdict .seal')).toHaveText('正');
    await expect(page.locator('#app .wrong-tag'), '答对不应显示誤答').toHaveCount(0);

    await openVerdict(page, 'paper', 'light', 'light', 390, 'bad');
    await expect(page.locator('#app .verdict .seal')).toHaveText('誤');

    await openVerdict(page, 'paper', 'light', 'light', 390, 'skip');
    await expect(page.locator('#app .verdict .seal'), '跳过时朱印应显示「跳」').toHaveText('跳');
  });

  test('答错时在「你的答案」旁多显示一枚誤答标签，答对与跳过都不显示', async ({ page }) => {
    await openVerdict(page, 'anime', 'light', 'light', 390, 'bad');
    const wrong = page.locator('#app .wrong-tag');
    await expect(wrong, '答错应显示誤答标签').toBeVisible();
    await expect(wrong, '誤答标签文案').toHaveText('誤答');
    await expect(page.locator('#app .verdict-ans'), '原有「你的答案」行必须保留').toBeVisible();
    expect(await page.locator('#app .verdict-ans-v mark').count(), '「你的答案」的标错 diff 必须保留').toBeGreaterThan(0);
    const style = await wrong.evaluate((el) => {
      const s = getComputedStyle(el);
      return { border: s.borderTopWidth, padding: s.paddingLeft, color: s.color };
    });
    expect(parseFloat(style.border), '誤答应是一枚有描边的小标签，而不是裸文字').toBeGreaterThan(0);
    expect(parseFloat(style.padding), '誤答标签应有内边距').toBeGreaterThan(0);
    // 标签与「你的答案」在同一判定块里相邻出现
    const inVerdict = await page.locator('#app .verdict .wrong-tag').count();
    expect(inVerdict, '誤答标签应位于判定块内、你的答案行附近').toBe(1);

    await openVerdict(page, 'anime', 'light', 'light', 390, 'ok');
    await expect(page.locator('#app .wrong-tag'), '答对不应出现誤答').toHaveCount(0);
    await openVerdict(page, 'anime', 'light', 'light', 390, 'skip');
    await expect(page.locator('#app .wrong-tag'), '跳过不应出现誤答').toHaveCount(0);
  });

  test('英文界面恢复朱印文案键与誤答标签文案', async ({ page }) => {
    await openVerdict(page, 'anime', 'light', 'light');
    await setLanguage(page, 'en');
    await expect(page.locator('#app .verdict .seal')).toHaveText('OK');
    await openVerdict(page, 'anime', 'light', 'light', 390, 'bad');
    await setLanguage(page, 'en');
    await expect(page.locator('#app .verdict .seal')).toHaveText('X');
  });
});

test.describe('ruby 提亮与对比度（#104）', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：ruby 字号约汉字 40%，计算色在其实际背景上达到 AA 4.5:1`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme);
      const measure = await page.evaluate(() => {
        const rt = document.querySelector('#app .verdict-head rt') as HTMLElement | null;
        if (!rt) return null;
        const cs = (el: Element) => getComputedStyle(el);
        const head = rt.closest('.quiz-head') as HTMLElement;
        const blockBg = cs(head).backgroundColor;
        const verdictBg = cs(document.querySelector('#app .verdict')!).backgroundColor;
        const transparent = (c: string) => c === 'rgba(0, 0, 0, 0)' || c === 'transparent';
        return {
          fg: cs(rt).color,
          bg: transparent(blockBg) ? verdictBg : blockBg,
          base: parseFloat(cs(rt.closest('ruby')!).fontSize),
          rt: parseFloat(cs(rt).fontSize),
          rp: document.querySelectorAll('#app .verdict-head rp').length,
        };
      });
      expect(measure, `${combo} 判定页应有 ruby 假名标注`).not.toBeNull();
      const ratio = measure!.rt / measure!.base;
      expect(ratio, `${combo} rt 字号应约汉字 40%，实际 ${measure!.rt}/${measure!.base}px`).toBeGreaterThan(0.35);
      expect(ratio, `${combo} rt 字号应约汉字 40%，实际 ${measure!.rt}/${measure!.base}px`).toBeLessThan(0.45);
      expect(measure!.rp, `${combo} ruby 应保留 <rp> 退化括号`).toBe(2);
      const cr = contrast(measure!.fg, measure!.bg);
      expect(cr, `${combo} ruby ${measure!.fg} 在 ${measure!.bg} 上应 ≥4.5:1，实际 ${cr.toFixed(2)}:1`)
        .toBeGreaterThanOrEqual(4.5);
    });
  }
});

test.describe('朱印回归后布局不破版（#104）', () => {
  for (const width of [320, 390, 1440]) {
    test(`${width}px：判定页朱印与标签并存且无横向溢出`, async ({ page }) => {
      await openVerdict(page, 'paper', 'light', 'light', width, 'bad');
      await expect(page.locator('#app .verdict .seal')).toBeVisible();
      await expect(page.locator('#app .verdict .verdict-tag')).toBeVisible();
      await expect(page.locator('#app .wrong-tag')).toBeVisible();
      expect(await overflowAt(page), `${width}px 判定页不应横向溢出`).toEqual([]);
    });
  }
});
