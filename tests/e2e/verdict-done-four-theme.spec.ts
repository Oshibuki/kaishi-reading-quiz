import { test, expect, type Page } from '@playwright/test';
import { openApp, settings, setLanguage, STORAGE, type Art } from './helpers/app';
import {
  currentHeadword, deckEntry, expectDone, nextCard, reloadApp, startRound, submitAnswer,
  verdict, WRONG_READING,
} from './helpers/quiz';
import { endChallenge, expectChallengeDone, startChallenge } from './helpers/challenge';
import { overflowAt } from './helpers/layout';

/**
 * 判定页与结算页四组合迁移的浏览器验收（工单 05）。
 * 断言只落在用户可见行为：朱印有无、读音与义项出现的位置、明朝体词头、
 * 浏览器算出的真实色值与 AA 对比、横向溢出与触控尺寸；不读令牌名或内部实现。
 */
type Combo = 'anime-light' | 'paper-light' | 'anime-dark' | 'paper-dark';
type Theme = 'system' | 'light' | 'dark';
type Scheme = 'light' | 'dark';
type Kind = 'ok' | 'bad' | 'skip';

type Case = { combo: Combo; art: Art; theme: Theme; scheme: Scheme };
const CASES: Case[] = [
  { combo: 'anime-light', art: 'anime', theme: 'light', scheme: 'dark' },
  { combo: 'paper-light', art: 'paper', theme: 'light', scheme: 'light' },
  { combo: 'anime-dark', art: 'anime', theme: 'dark', scheme: 'light' },
  { combo: 'paper-dark', art: 'paper', theme: 'dark', scheme: 'dark' },
];

/** 契约 §3.2 修正后的角色色，断言用浏览器实际算出的 rgb 值。 */
const COLORS: Record<Combo, {
  bg: string; ink: string; soft: string; primary: string; onPrimary: string; outline: string; card: string;
}> = {
  'anime-light': {
    bg: 'rgb(253, 244, 247)', ink: 'rgb(42, 26, 36)', soft: 'rgb(121, 108, 115)',
    primary: 'rgb(204, 49, 103)', onPrimary: 'rgb(255, 243, 247)',
    outline: 'rgb(232, 213, 222)', card: 'rgb(255, 255, 255)',
  },
  'paper-light': {
    bg: 'rgb(250, 247, 240)', ink: 'rgb(26, 26, 26)', soft: 'rgb(118, 111, 101)',
    primary: 'rgb(184, 52, 31)', onPrimary: 'rgb(255, 255, 255)',
    outline: 'rgb(224, 217, 200)', card: 'rgb(255, 255, 255)',
  },
  'anime-dark': {
    bg: 'rgb(20, 18, 43)', ink: 'rgb(242, 236, 250)', soft: 'rgb(147, 138, 168)',
    primary: 'rgb(240, 98, 156)', onPrimary: 'rgb(26, 16, 48)',
    outline: 'rgb(46, 42, 72)', card: 'rgb(30, 27, 56)',
  },
  'paper-dark': {
    bg: 'rgb(27, 25, 23)', ink: 'rgb(242, 237, 228)', soft: 'rgb(146, 139, 127)',
    primary: 'rgb(218, 90, 68)', onPrimary: 'rgb(27, 25, 23)',
    outline: 'rgb(58, 53, 46)', card: 'rgb(38, 35, 31)',
  },
};

/** 预置风格与主题后开始一轮，提交一种作答进入判定页。同一页可重复调用：每次从干净存储重开。 */
async function openVerdict(
  page: Page, art: Art, theme: Theme, scheme: Scheme, width = 390, kind: Kind = 'ok',
): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  // 先落到 http 源，才能读写 localStorage；随后写干净存储并刷新让页面按新偏好重绘。
  await page.goto('/index.html', { waitUntil: 'load' });
  const set = settings({ count: 5 });
  await page.evaluate(
    ({ art, theme, set }) => {
      localStorage.clear();
      localStorage.setItem('kaishi-art', JSON.stringify(art));
      localStorage.setItem('kaishi-theme', JSON.stringify(theme));
      localStorage.setItem('kaishi-set', JSON.stringify(set));
    },
    { art, theme, set },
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

test.describe('判定页朱印与吉祥物按组合出现', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：纸墨朱印可见，二次元无朱印无吉祥物`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme);
      const seal = page.locator('#app .verdict .seal');
      if (combo.startsWith('paper')) {
        await expect(seal, `${combo} 纸墨判定页应有朱印`).toBeVisible();
        expect(await seal.innerText(), `${combo} 答对应盖「正」印`).toBe('正');
        const style = await seal.evaluate((el) => {
          const s = getComputedStyle(el);
          return { bg: s.backgroundColor, color: s.color };
        });
        const want = COLORS[combo];
        expect(style.bg, `${combo} 朱印底色期望 ${want.primary}，实际：${style.bg}`).toBe(want.primary);
        expect(style.color, `${combo} 朱印字色期望 ${want.onPrimary}，实际：${style.color}`).toBe(want.onPrimary);
      } else {
        await expect(seal, `${combo} 二次元判定页不应有朱印`).toBeHidden();
      }
      await expect(page.locator('#app .mascot'), `${combo} 判定页不应出现吉祥物`).toHaveCount(0);
    });
  }

  test('二次元判定页没有 WebP 背景立绘；纸墨判定页朱印随答错/跳过换字换色', async ({ page }) => {
    await openVerdict(page, 'anime', 'light', 'light');
    const image = await page.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage);
    expect(image, `二次元判定页不应有背景立绘，实际：${image}`).toBe('none');

    await openVerdict(page, 'paper', 'light', 'light', 390, 'bad');
    const badSeal = page.locator('#app .verdict .seal');
    expect(await badSeal.innerText(), '答错应盖「误」印').toBe('误');
    const badStyle = await badSeal.evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, color: s.color };
    });
    expect(badStyle.bg, `答错朱印应为空心，实际底色：${badStyle.bg}`).toBe('rgba(0, 0, 0, 0)');
    expect(badStyle.color, `答错朱印字色期望 ${COLORS['paper-light'].primary}，实际：${badStyle.color}`).toBe(
      COLORS['paper-light'].primary,
    );

    await openVerdict(page, 'paper', 'light', 'light', 390, 'skip');
    const skipSeal = page.locator('#app .verdict .seal');
    expect(await skipSeal.innerText(), '跳过应盖「跳」印').toBe('跳');
    const skipColor = await skipSeal.evaluate((el) => getComputedStyle(el).color);
    expect(skipColor, `跳过朱印字色期望 ${COLORS['paper-light'].soft}，实际：${skipColor}`).toBe(
      COLORS['paper-light'].soft,
    );
  });
});

test.describe('读音与义项只在判定页出现，词头保持明朝体小号', () => {
  test('答题页不泄题，判定页才显示读音与义项', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await openApp(page, { storage: {
      [STORAGE.settings]: settings({ count: 5 }),
      [STORAGE.art]: 'paper',
      [STORAGE.theme]: 'light',
    } });
    await startRound(page);
    const word = await currentHeadword(page);
    const entry = await deckEntry(page, word);
    const quizText = await page.locator('#app').innerText();
    for (const reading of entry.a) {
      expect(quizText.includes(reading), `答题页泄题：出现读音「${reading}」`).toBe(false);
    }
    await expect(page.locator('#app .kana'), '答题页不应有答案读音行').toHaveCount(0);
    await expect(page.locator('#app .rd-list'), '答题页不应有义项列表').toHaveCount(0);
    await expect(page.locator('#app .seal'), '朱印不应出现在答题页').toHaveCount(0);

    await submitAnswer(page, WRONG_READING);
    await expect(page.locator('#app .seal'), '纸墨判定页应出现朱印').toBeVisible();
    await expect(page.locator('#app .rd-list'), '判定页应有义项列表').toBeVisible();
    const kana = await page.locator('#app .kana').allInnerTexts();
    expect(kana.length, `判定页应列出 ${entry.r.length} 条读音，实际 ${kana.length}：${kana.join('/')}`).toBe(
      entry.r.length,
    );
    for (const reading of entry.a) {
      expect(kana.includes(reading), `判定页应显示读音「${reading}」，实际：${kana.join('/')}`).toBe(true);
    }
  });

  test('判定页词头是明朝体且比答题页小', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await openApp(page, { storage: {
      [STORAGE.settings]: settings({ count: 5 }),
      [STORAGE.art]: 'anime',
      [STORAGE.theme]: 'light',
    } });
    await startRound(page);
    const quizHead = page.locator('h2.quiz-head');
    const quizFont = await quizHead.evaluate((el) => getComputedStyle(el).fontFamily);
    const quizSize = parseFloat(await quizHead.evaluate((el) => getComputedStyle(el).fontSize));
    expect(quizFont, `答题页题面应为明朝体，实际：${quizFont}`).toMatch(/Mincho|YuMincho|PMincho|Songti|SimSun|serif/);

    const word = await currentHeadword(page);
    await submitAnswer(page, (await deckEntry(page, word)).a[0]);
    const verdictHead = page.locator('#app .verdict + h2.head.sm[lang="ja"]');
    await expect(verdictHead, '判定页应有小号词头').toBeVisible();
    expect(await verdictHead.innerText(), '判定页词头应与题目一致').toBe(word);
    const verdictFont = await verdictHead.evaluate((el) => getComputedStyle(el).fontFamily);
    const verdictSize = parseFloat(await verdictHead.evaluate((el) => getComputedStyle(el).fontSize));
    expect(verdictFont, `判定页词头应保持明朝体，实际：${verdictFont}`).toMatch(/Mincho|YuMincho|PMincho|Songti|SimSun|serif/);
    expect(verdictSize, `判定页词头应比答题页小，实际判定 ${verdictSize}px、答题 ${quizSize}px`).toBeLessThan(quizSize);
    const bodyFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    expect(bodyFont, `其余文字应为无衬线，实际：${bodyFont}`).toMatch(/PingFang|YaHei|sans-serif/);
  });
});

test.describe('判定页四组合取修正后色值且关键色对过 AA', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：判定页底色、描边、义项与播放键都取组合稿色值`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme);
      const want = COLORS[combo];
      const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(bodyBg, `${combo} 页面底色期望 ${want.bg}，实际：${bodyBg}`).toBe(want.bg);

      const verdictBorder = await page.locator('#app .verdict').evaluate((el) => getComputedStyle(el).borderBottomColor);
      expect(verdictBorder, `${combo} 判定区分隔线期望 ${want.outline}，实际：${verdictBorder}`).toBe(want.outline);

      const itemBorder = await page.locator('#app .rd-list>li').first().evaluate((el) => getComputedStyle(el).borderTopColor);
      expect(itemBorder, `${combo} 义项分隔线期望 ${want.outline}，实际：${itemBorder}`).toBe(want.outline);

      const iconBg = await page.locator('#app .rd-list .icon').first().evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(iconBg, `${combo} 播放键表面期望 ${want.card}，实际：${iconBg}`).toBe(want.card);

      const soft = await page.locator('#app .meta').first().evaluate((el) => getComputedStyle(el).color);
      expect(soft, `${combo} 次要文字期望 ${want.soft}，实际：${soft}`).toBe(want.soft);
    });

    test(`${combo}：次要文字、强调色、反色与正文的对比达到 AA 4.5:1`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme);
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

/** 走到练习结算页：答完两题后从判定页进入结算。 */
async function openDone(
  page: Page, art: Art, theme: Theme, scheme: Scheme, width = 390,
): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  await page.goto('/index.html', { waitUntil: 'load' });
  const set = settings({ count: 2 });
  await page.evaluate(
    ({ art, theme, set }) => {
      localStorage.clear();
      localStorage.setItem('kaishi-art', JSON.stringify(art));
      localStorage.setItem('kaishi-theme', JSON.stringify(theme));
      localStorage.setItem('kaishi-set', JSON.stringify(set));
    },
    { art, theme, set },
  );
  await reloadApp(page);
  await startRound(page);
  for (let i = 0; i < 2; i++) {
    const word = await currentHeadword(page);
    await submitAnswer(page, (await deckEntry(page, word)).a[0]);
    await nextCard(page);
  }
  await expectDone(page);
}

test.describe('结算页四组合共用统计卡令牌', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：练习结算摘要与错词列表取组合稿色值`, async ({ page }) => {
      await openDone(page, art, theme, scheme);
      await expect(page.locator('#app .seal'), '朱印不应出现在结算页').toHaveCount(0);
      const want = COLORS[combo];
      const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(bodyBg, `${combo} 结算页底色期望 ${want.bg}，实际：${bodyBg}`).toBe(want.bg);
      const summary = await page.locator('#app .lede').first().evaluate((el) => getComputedStyle(el).color);
      expect(summary, `${combo} 结算摘要文字期望 ${want.ink}，实际：${summary}`).toBe(want.ink);
    });

    test(`${combo}：挑战结算统计卡背景与圆角按组合规整`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme);
      await startChallenge(page);
      await endChallenge(page);
      await expectChallengeDone(page);
      const want = COLORS[combo];
      const card = page.locator('#ch-done .cards .card').first();
      await expect(card, `${combo} 挑战结算应有统计卡`).toBeVisible();
      const style = await card.evaluate((el) => {
        const s = getComputedStyle(el);
        return { bg: s.backgroundColor, radius: s.borderTopLeftRadius };
      });
      expect(style.bg, `${combo} 统计卡表面期望 ${want.card}，实际：${style.bg}`).toBe(want.card);
      const radius = combo.startsWith('anime') ? '8px' : '4px';
      expect(style.radius, `${combo} 统计卡圆角期望 ${radius}，实际：${style.radius}`).toBe(radius);
    });
  }
});

test.describe('判定与结算四组合切换后刷新保持', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：判定页朱印与色值刷新后不变`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme);
      const read = async () => ({
        bg: await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
        primary: await page.locator('#app .verdict .seal').evaluate((el) => getComputedStyle(el).color),
      });
      const before = await read();
      await reloadApp(page);
      await expect(page.locator('#app .verdict')).toBeVisible();
      const after = await read();
      expect(after, `${combo} 判定页刷新后色值应保持，刷新前 ${JSON.stringify(before)}、后 ${JSON.stringify(after)}`).toEqual(before);
      expect(before.bg, `${combo} 底色期望 ${COLORS[combo].bg}，实际：${before.bg}`).toBe(COLORS[combo].bg);
    });

    test(`${combo}：结算页卡片色值刷新后不变`, async ({ page }) => {
      await openDone(page, art, theme, scheme);
      const read = async () => page.locator('#app .lede').first().evaluate((el) => getComputedStyle(el).color);
      const before = await read();
      await reloadApp(page);
      await expectDone(page);
      expect(await read(), `${combo} 结算页文字色刷新后应保持`).toBe(before);
    });
  }
});

test.describe('判定与结算在四种宽度下无横向溢出且触控达标', () => {
  for (const width of [320, 390, 720, 1440]) {
    for (const { combo, art, theme, scheme } of CASES) {
      test(`${combo} 在 ${width}px 下判定页无横向溢出且触控目标 ≥44px`, async ({ page }) => {
        await openVerdict(page, art, theme, scheme, width);
        expect(await overflowAt(page), `${combo} 判定页在 ${width}px 下横向溢出`).toEqual([]);
        await expect(page.locator('#app .verdict h3').first(), `${combo} 判定页应有判定文案`).toBeVisible();
        for (const selector of ['#app .rd-list .icon', '#app .nav .btn.primary']) {
          const box = await page.locator(selector).first().boundingBox();
          expect(
            box && box.height >= 44,
            `${combo} 的 ${selector} 触控目标应 ≥44px，实际：${box?.height ?? '缺失'}`,
          ).toBeTruthy();
        }
      });
    }
  }

  for (const width of [320, 1440]) {
    for (const { combo, art, theme, scheme } of CASES) {
      test(`${combo} 在 ${width}px 下结算页无横向溢出`, async ({ page }) => {
        await openDone(page, art, theme, scheme, width);
        expect(await overflowAt(page), `${combo} 结算页在 ${width}px 下横向溢出`).toEqual([]);
      });
    }
  }
});

test.describe('判定文案沿用语言切换语义', () => {
  test('切到英文再切回中文，判定文案与朱印同步且不换主题组合', async ({ page }) => {
    await openVerdict(page, 'paper', 'light', 'light');
    await expect(page.locator('#app .verdict h3')).toHaveText('答对了');
    expect(await page.locator('#app .verdict .seal').innerText(), '中文应盖「正」印').toBe('正');

    await setLanguage(page, 'en');
    await expect(page.locator('#app .verdict h3')).toHaveText('Correct');
    expect(await page.locator('#app .verdict .seal').innerText(), '英文应盖「OK」印').toBe('OK');
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg, '切语言不应改变主题组合，底色仍为浅色纸墨').toBe(COLORS['paper-light'].bg);

    await setLanguage(page, 'zh');
    await expect(page.locator('#app .verdict h3')).toHaveText('答对了');
    expect(await page.locator('#app .verdict .seal').innerText(), '切回中文应恢复「正」印').toBe('正');
  });
});
