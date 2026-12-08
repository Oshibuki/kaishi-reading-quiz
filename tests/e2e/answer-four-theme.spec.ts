import { test, expect, type Page } from '@playwright/test';
import { openApp, settings, STORAGE, type Art } from './helpers/app';
import { currentHeadword, deckEntry, startRound } from './helpers/quiz';
import { startChallenge } from './helpers/challenge';
import { overflowAt } from './helpers/layout';

/**
 * 答题页四组合样板的浏览器验收（工单 04）。
 * 断言只落在用户可见行为：题面文字、字段标签与占位、题面色块/短横线、
 * 计算后的真实色值、字体呈现、触控尺寸与横向溢出；不读令牌名或内部实现。
 */
type Combo = 'anime-light' | 'paper-light' | 'anime-dark' | 'paper-dark';
type Theme = 'system' | 'light' | 'dark';
type Scheme = 'light' | 'dark';

type Case = { combo: Combo; art: Art; theme: Theme; scheme: Scheme };
const CASES: Case[] = [
  { combo: 'anime-light', art: 'anime', theme: 'light', scheme: 'dark' },
  { combo: 'paper-light', art: 'paper', theme: 'light', scheme: 'light' },
  { combo: 'anime-dark', art: 'anime', theme: 'dark', scheme: 'light' },
  { combo: 'paper-dark', art: 'paper', theme: 'dark', scheme: 'dark' },
];

/** 契约 §3.2 修正后的角色色，断言时用实际rgb值，中文消息带实际值。 */
const COLORS: Record<Combo, {
  bg: string; ink: string; soft: string; primary: string; onPrimary: string; outline: string;
  headBlock?: string;
}> = {
  'anime-light': {
    bg: 'rgb(253, 244, 247)', ink: 'rgb(42, 26, 36)', soft: 'rgb(121, 108, 115)',
    primary: 'rgb(204, 49, 103)', onPrimary: 'rgb(255, 243, 247)',
    outline: 'rgb(232, 213, 222)', headBlock: 'rgb(204, 49, 103)',
  },
  'paper-light': {
    bg: 'rgb(250, 247, 240)', ink: 'rgb(26, 26, 26)', soft: 'rgb(118, 111, 101)',
    primary: 'rgb(184, 52, 31)', onPrimary: 'rgb(255, 255, 255)',
    outline: 'rgb(224, 217, 200)',
  },
  'anime-dark': {
    bg: 'rgb(20, 18, 43)', ink: 'rgb(242, 236, 250)', soft: 'rgb(147, 138, 168)',
    primary: 'rgb(240, 98, 156)', onPrimary: 'rgb(26, 16, 48)',
    outline: 'rgb(46, 42, 72)', headBlock: 'rgb(240, 98, 156)',
  },
  'paper-dark': {
    bg: 'rgb(27, 25, 23)', ink: 'rgb(242, 237, 228)', soft: 'rgb(146, 139, 127)',
    primary: 'rgb(218, 90, 68)', onPrimary: 'rgb(27, 25, 23)',
    outline: 'rgb(58, 53, 46)',
  },
};

async function openQuiz(page: Page, art: Art, theme: Theme, scheme: Scheme, width = 390): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  await openApp(page, {
    storage: {
      [STORAGE.settings]: settings({ count: 5 }),
      [STORAGE.art]: art,
      [STORAGE.theme]: theme,
    },
  });
  await startRound(page);
}

/** 从 rgb(...) 取亮度，按 WCAG 2.1 算对比比；只依赖页面实际算出的颜色。 */
function lum(rgb: string): number {
  const m = rgb.match(/\d+/g);
  if (!m || m.length < 3) throw new Error(`无法解析颜色：${rgb}`);
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(+m[0]) + 0.7152 * lin(+m[1]) + 0.0722 * lin(+m[2]);
}
function contrast(a: string, b: string): number {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

test.describe('答题页题面不泄题与字段分工', () => {
  test('题面只给词头，页面不出现这道题的读音答案', async ({ page }) => {
    await openQuiz(page, 'anime', 'light', 'dark');
    const word = await currentHeadword(page);
    const entry = await deckEntry(page, word);
    const visible = await page.locator('#app').innerText();
    for (const reading of entry.a) {
      expect(
        visible.includes(reading),
        `题面泄题：页面出现了「${word}」的读音「${reading}」，实际页面文字：${visible}`,
      ).toBe(false);
    }
    await expect(page.locator('#app .kana'), '答题页不应有答案读音行').toHaveCount(0);
    expect(await page.locator('h2.quiz-head').innerText(), '题面应只有词头').toBe(word);
  });

  test('输入框上方是「读音」标签，框内占位是「平假名或片假名」，两处不重复', async ({ page }) => {
    await openQuiz(page, 'paper', 'light', 'light');
    const label = page.locator('#app label[for="in"]');
    await expect(label, '输入框上方应有可见的字段标签').toBeVisible();
    await expect(label, `字段标签应为「读音」，实际：${await label.innerText()}`).toHaveText('读音');
    await expect(page.locator('#in'), '输入框占位应说明填写格式').toHaveAttribute(
      'placeholder',
      '平假名或片假名',
    );
    const labelBox = await label.boundingBox();
    const inputBox = await page.locator('#in').boundingBox();
    expect(
      labelBox && inputBox && labelBox.y + labelBox.height <= inputBox.y + 1,
      `字段标签应在输入框上方，实际标签底 ${labelBox?.y}、输入框顶 ${inputBox?.y}`,
    ).toBeTruthy();
  });

  test('二次元主题答题页不渲染吉祥物；自由挑战答题页也没有背景立绘', async ({ page }) => {
    await openQuiz(page, 'anime', 'light', 'light');
    await expect(page.locator('#app .mascot'), '二次元答题页不应出现吉祥物').toHaveCount(0);

    await startChallenge(page);
    await expect(page.locator('#app .mascot'), '二次元挑战答题页不应出现吉祥物').toHaveCount(0);
    const image = await page.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage);
    expect(image, `二次元答题页不应有背景立绘，实际：${image}`).toBe('none');
  });
});

test.describe('答题题面按风格呈现且取修正后色值', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：题面色块/短横线与页面底色都取确认稿色值`, async ({ page }) => {
      await openQuiz(page, art, theme, scheme);
      const want = COLORS[combo];
      const head = page.locator('h2.quiz-head');
      const style = await head.evaluate((el) => {
        const s = getComputedStyle(el);
        return { bg: s.backgroundColor, color: s.color, after: getComputedStyle(el, '::after').content };
      });
      const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(bodyBg, `${combo} 页面底色期望 ${want.bg}，实际：${bodyBg}`).toBe(want.bg);

      if (combo.startsWith('anime')) {
        expect(style.bg, `${combo} 题面应落在实色块 ${want.headBlock}，实际：${style.bg}`).toBe(want.headBlock);
        expect(style.color, `${combo} 题面反色字期望 ${want.onPrimary}，实际：${style.color}`).toBe(want.onPrimary);
        expect(style.after, `${combo} 二次元题面不应有短横线，实际：${style.after}`).toBe('none');
      } else {
        expect(style.bg, `${combo} 纸墨题面应落在底色上，实际：${style.bg}`).toBe('rgba(0, 0, 0, 0)');
        expect(style.color, `${combo} 纸墨题面文字期望 ${want.ink}，实际：${style.color}`).toBe(want.ink);
        const rule = await head.evaluate((el) => {
          const s = getComputedStyle(el, '::after');
          return { width: s.width, height: s.height, bg: s.backgroundColor };
        });
        expect(
          rule,
          `${combo} 题面下应有 220×2 的 ${want.primary} 短横线，实际：${JSON.stringify(rule)}`,
        ).toEqual({ width: '220px', height: '2px', bg: want.primary });
      }
    });
  }

  test('题面用明朝体、其余文字用无衬线体、进度数字等宽', async ({ page }) => {
    await openQuiz(page, 'anime', 'light', 'light');
    const headFont = await page.locator('h2.quiz-head').evaluate((el) => getComputedStyle(el).fontFamily);
    const bodyFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    const progress = await page.locator('#app .quiz-progress').evaluate((el) => getComputedStyle(el).fontVariantNumeric);
    expect(headFont, `题面应为明朝体，实际字体：${headFont}`).toMatch(/Mincho|YuMincho|PMincho|Songti|SimSun|Serif|serif/);
    expect(bodyFont, `其余文字应为无衬线中文字体，实际字体：${bodyFont}`).toMatch(/PingFang|YaHei|sans-serif/);
    expect(progress, `进度数字应等宽，实际：${progress}`).toContain('tabular-nums');
  });
});

test.describe('答题页输入、触控与对比度', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：输入框描边、占位色与触控目标符合组合稿`, async ({ page }) => {
      await openQuiz(page, art, theme, scheme, 390);
      const want = COLORS[combo];
      // 答题页会自动聚焦输入框；聚焦态描边按 M3 变主色，这里断言静止态的组合稿描边。
      await page.locator('#in').evaluate((el: HTMLElement) => el.blur());
      const field = await page.locator('#qf .ans-field').evaluate((el) => {
        const s = getComputedStyle(el);
        return { width: s.borderTopWidth, color: s.borderTopColor };
      });
      if (combo.startsWith('anime')) {
        expect(field, `${combo} 输入框应为 2px ${want.primary} 强调描边，实际：${JSON.stringify(field)}`).toEqual({
          width: '2px', color: want.primary,
        });
      } else {
        expect(field, `${combo} 输入框应为 1px ${want.outline} 弱描边，实际：${JSON.stringify(field)}`).toEqual({
          width: '1px', color: want.outline,
        });
      }
      const placeholder = await page.locator('#in').evaluate((el) => getComputedStyle(el, '::placeholder').color);
      expect(placeholder, `${combo} 占位文字期望 ${want.soft}，实际：${placeholder}`).toBe(want.soft);

      for (const selector of ['#in', '#qf .btn.primary', '.keys .link']) {
        const box = await page.locator(selector).first().boundingBox();
        expect(
          box && box.height >= 44,
          `${combo} 的 ${selector} 触控目标应 ≥44px，实际：${box?.height ?? '缺失'}`,
        ).toBeTruthy();
      }
    });

    test(`${combo}：次要文字、强调色与反色文字的对比达到 AA 4.5:1`, async ({ page }) => {
      await openQuiz(page, art, theme, scheme);
      const want = COLORS[combo];
      const pairs: [string, string, string][] = [
        [want.soft, want.bg, '次要文字/底色'],
        [want.primary, want.bg, '强调色/底色'],
        [want.onPrimary, want.primary, '反色文字/强调色'],
        [want.ink, want.bg, '正文/底色'],
      ];
      for (const [fg, bg, label] of pairs) {
        const ratio = contrast(fg, bg);
        expect(ratio, `${combo} 的 ${label} 应 ≥4.5:1，实际 ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});

test.describe('四组合共用布局且不横向溢出', () => {
  const expectedControls = ['#app .bar', '#app .quiz-progress', '#app .prompt', 'h2.quiz-head',
    '#app label[for="in"]', '#qf .ans-field', '#in', '#qf .btn.primary', '.keys .link'];
  for (const width of [320, 390, 720, 1440]) {
    for (const { combo, art, theme, scheme } of [CASES[0], CASES[3]]) {
      test(`${combo} 在 ${width}px 下答题页无横向溢出且组件齐全`, async ({ page }) => {
        await openQuiz(page, art, theme, scheme, width);
        expect(await overflowAt(page), `${combo} 答题页在 ${width}px 下横向溢出`).toEqual([]);
        for (const selector of expectedControls) {
          await expect(page.locator(selector).first(), `${combo} 在 ${width}px 下应有 ${selector}`).toBeVisible();
        }
      });
    }
  }
});
