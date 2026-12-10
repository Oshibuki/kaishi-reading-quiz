import { test, expect, type Page } from '@playwright/test';
import { openApp, seedV2Part, settings, STORAGE, type StoredSession } from './helpers/app';
import { deckWords, reloadApp } from './helpers/quiz';
import { CASES, COLORS, contrast } from './helpers/four-theme';

/**
 * 练习设置页四组合验收（工单 #90 / spec #87 Story 23/24）。
 * 只读用户可见的计算色值与操作结果；不读令牌名、不读模板字符串。
 */

type SetupColors = {
  barBg: string;
  selBg: string; selInk: string;
  unselBorder: string; unselInk: string;
  cardBorder: string;
  secondaryInk: string; secondaryBorder: string;
  primaryBg: string; primaryInk: string;
};

async function setupColors(page: Page): Promise<SetupColors> {
  return page.evaluate(() => {
    const style = (selector: string, prop: string) => {
      const el = document.querySelector(selector) as HTMLElement | null;
      if (!el) throw new Error(`设置页缺少元素：${selector}`);
      const computed = getComputedStyle(el) as unknown as Record<string, string>;
      return computed[prop];
    };
    return {
      barBg: style('#opts .action-bar', 'backgroundColor'),
      selBg: style('#opts .seg-pill input:checked + span', 'backgroundColor'),
      selInk: style('#opts .seg-pill input:checked + span', 'color'),
      unselBorder: style('#opts .seg-pill input:not(:checked) + span', 'borderTopColor'),
      unselInk: style('#opts .seg-pill input:not(:checked) + span', 'color'),
      cardBorder: style('#app .resume-card', 'borderTopColor'),
      secondaryInk: style('#app .resume-card [data-act="restart"]', 'color'),
      secondaryBorder: style('#app .resume-card [data-act="restart"]', 'borderTopColor'),
      primaryBg: style('#app .resume-card [data-act="resume"]', 'backgroundColor'),
      primaryInk: style('#app .resume-card [data-act="resume"]', 'color'),
    };
  });
}

async function openOnSetup(page: Page, art: 'anime' | 'paper', theme: 'system' | 'light' | 'dark', scheme: 'light' | 'dark') {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  await openApp(page, {
    storage: {
      [STORAGE.settings]: settings({ count: 10 }),
      [STORAGE.art]: art,
      [STORAGE.theme]: theme,
    },
  });
  const [first, second] = await deckWords(page, 2);
  const session: StoredSession = {
    phase: 'home',
    total: 4,
    firstOk: 0,
    Q: [[first, 0], [second, 0]],
    missed: [],
    last: null,
    lr: null,
  };
  await seedV2Part(page, { stats: null, fsrs: null, session });
  await reloadApp(page);
}

test.describe('练习设置页四组合色值与层级', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：选中项实心主色、续玩卡主次分明、对比度达标`, async ({ page }) => {
      await openOnSetup(page, art, theme, scheme);
      const want = COLORS[combo];
      const actual = await setupColors(page);

      expect(actual.barBg, `${combo} 操作栏表面`).toBe(want.card);
      expect(actual.selBg, `${combo} 选中项应实心主色`).toBe(want.primary);
      expect(actual.selInk, `${combo} 选中项文字应取 on-primary`).toBe(want.onPrimary);
      expect(actual.unselBorder, `${combo} 未选中项描边`).toBe(want.soft);
      expect(actual.unselInk, `${combo} 未选中项文字`).toBe(want.ink);
      expect(actual.cardBorder, `${combo} 续玩卡应为 2px 主色边框`).toBe(want.primary);
      expect(actual.secondaryInk, `${combo} 次要按钮文字`).toBe(want.ink);
      expect(actual.secondaryBorder, `${combo} 次要按钮描边`).toBe(want.soft);
      expect(actual.primaryBg, `${combo} 主按钮实心主色`).toBe(want.primary);
      expect(actual.primaryInk, `${combo} 主按钮文字`).toBe(want.onPrimary);

      const pairs: [string, string, string][] = [
        [actual.selInk, actual.selBg, '选中项文字/主色底'],
        [actual.primaryInk, actual.primaryBg, '主按钮文字/主色底'],
        [actual.unselInk, actual.barBg, '未选中项文字/操作栏表面'],
        [actual.secondaryInk, actual.barBg, '次要按钮文字/操作栏表面'],
      ];
      for (const [fg, bg, label] of pairs) {
        const ratio = contrast(fg, bg);
        expect(ratio, `${combo} 的 ${label} 应 ≥4.5:1，实际 ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  test('四种组合的选中色互不相同，切组合确实换了外观', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    // openApp 的铺底脚本在同一页面上只跑一次：首个组合铺底，之后直接改存储再刷新
    await openOnSetup(page, 'anime', 'light', 'light');
    const seen = new Set([(await setupColors(page)).selBg]);
    for (const { combo, art, theme } of CASES.slice(1)) {
      await page.evaluate(
        ([a, t]) => {
          localStorage.setItem('kaishi-art', JSON.stringify(a));
          localStorage.setItem('kaishi-theme', JSON.stringify(t));
        },
        [art, theme] as const,
      );
      await reloadApp(page);
      const { selBg } = await setupColors(page);
      expect(seen.has(selBg), `${combo} 的选中色不应与其他组合重复`).toBe(false);
      seen.add(selBg);
    }
  });
});
