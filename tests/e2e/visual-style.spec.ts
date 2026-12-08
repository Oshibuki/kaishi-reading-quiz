import { test, expect, type Page } from '@playwright/test';
import {
  openApp,
  settings,
  STORAGE,
  readStored,
  setLanguage,
  artButton,
  expectArt,
  readArt,
  readToken,
  toggleArt,
} from './helpers/app';
import { documentOverflow, overflowAt, WIDTHS } from './helpers/layout';
import {
  currentHeadword,
  deckEntry,
  expectQuiz,
  nextCard,
  progress,
  reloadApp,
  startRound,
  submitAnswer,
} from './helpers/quiz';
import { expectCurrentView, gotoView } from './helpers/nav';

/** 与切风格无关的持久化项：切风格只应动 kaishi-art，其余保持原样。 */
const otherState = (page: Page) =>
  page.evaluate((keys) => ({
    settings: localStorage.getItem(keys.settings),
    stats: localStorage.getItem(keys.stats),
    session: localStorage.getItem(keys.session),
    language: localStorage.getItem(keys.language),
  }), STORAGE);

test.describe('视觉风格开关的默认值与持久化', () => {
  test('首次加载默认二次元，开关 aria-pressed=true 且没有持久化偏好', async ({ page }) => {
    await openApp(page);

    expect(await readArt(page), '首次加载应默认二次元皮肤').toBe('anime');
    await expectArt(page, 'anime');

    const text = await artButton(page).innerText();
    expect(text, `开关文案应为「二次元风格」，实际：${text}`).toBe('二次元风格');
    const pressed = await artButton(page).getAttribute('aria-pressed');
    expect(pressed, `默认二次元时 aria-pressed 应为 true，实际：${pressed}`).toBe('true');
    const ariaLabel = await artButton(page).getAttribute('aria-label');
    expect(ariaLabel, `无障碍名称应为「视觉风格开关」，实际：${ariaLabel}`).toBe('视觉风格开关');
    expect(
      await readStored<string>(page, STORAGE.art),
      '首次加载不应凭空写入视觉风格偏好',
    ).toBeNull();
  });

  test('点击开关写入 kaishi-art，刷新后保持纸墨；再切回也保持', async ({ page }) => {
    await openApp(page);

    await toggleArt(page);
    await expectArt(page, 'paper');
    expect(
      await readStored<string>(page, STORAGE.art),
      `点击开关应写入 ${STORAGE.art}`,
    ).toBe('paper');

    await reloadApp(page);
    expect(await readArt(page), '刷新后应保持纸墨皮肤').toBe('paper');
    await expectArt(page, 'paper');

    await toggleArt(page);
    await expectArt(page, 'anime');
    expect(await readStored<string>(page, STORAGE.art), '再切回应写回 anime').toBe('anime');

    await reloadApp(page);
    await expectArt(page, 'anime');
  });

  test('预置纸墨值时首次加载即纸墨，开关 aria-pressed=false', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.art]: 'paper' } });

    expect(await readArt(page), `预置 ${STORAGE.art}=paper 后应直接是纸墨皮肤`).toBe('paper');
    await expectArt(page, 'paper');
    const pressed = await artButton(page).getAttribute('aria-pressed');
    expect(pressed, `纸墨时 aria-pressed 应为 false，实际：${pressed}`).toBe('false');
    await expect(artButton(page), '纸墨时开关文案仍是皮肤名').toHaveText('二次元风格');
  });
});

test.describe('视觉风格开关的语言同步', () => {
  test('中英文切换后开关文案与无障碍名称同步，风格本身不变', async ({ page }) => {
    await openApp(page);

    await expect(artButton(page), '中文文案').toHaveText('二次元风格');
    await expect(artButton(page), '中文无障碍名称').toHaveAttribute('aria-label', '视觉风格开关');

    await setLanguage(page, 'en');

    const enText = await artButton(page).innerText();
    expect(enText, `英文文案应为 Anime style，实际：${enText}`).toBe('Anime style');
    const enLabel = await artButton(page).getAttribute('aria-label');
    expect(enLabel, `英文无障碍名称应为 Visual style，实际：${enLabel}`).toBe('Visual style');
    await expectArt(page, 'anime');

    await setLanguage(page, 'zh');

    const zhText = await artButton(page).innerText();
    expect(zhText, `切回中文后文案应为「二次元风格」，实际：${zhText}`).toBe('二次元风格');
    await expect(artButton(page), '切回中文后无障碍名称').toHaveAttribute(
      'aria-label',
      '视觉风格开关',
    );
    await expectArt(page, 'anime');
  });

  test('纸墨风格下切语言只改文案与名称，不改 aria-pressed 与已保存偏好', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.art]: 'paper' } });
    await expectArt(page, 'paper');

    await setLanguage(page, 'en');

    const enText = await artButton(page).innerText();
    expect(enText, `纸墨风格下英文文案仍应是皮肤名，实际：${enText}`).toBe('Anime style');
    const pressed = await artButton(page).getAttribute('aria-pressed');
    expect(pressed, `切语言不应改变 aria-pressed，实际：${pressed}`).toBe('false');
    expect(await readStored<string>(page, STORAGE.art), '切语言不应改写已保存的视觉风格').toBe(
      'paper',
    );
    await expectArt(page, 'paper');

    await setLanguage(page, 'zh');
    await expectArt(page, 'paper');
  });
});

test.describe('切换视觉风格不丢当前状态', () => {
  test('答题中切风格：当前视图、当前题、进度与已输入内容都不丢', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 10 }) } });
    await startRound(page);

    const first = await currentHeadword(page);
    await submitAnswer(page, (await deckEntry(page, first)).a[0]);
    await nextCard(page);

    const current = await currentHeadword(page);
    const before = await otherState(page);
    await page.locator('#in').fill('わた');

    await toggleArt(page);

    await expectQuiz(page);
    await expectCurrentView(page, 'practice');
    expect(await currentHeadword(page), '切风格不应换题').toBe(current);
    expect(await progress(page), '切风格不应清答题进度').toEqual({
      done: 1,
      total: 10,
      remaining: 9,
    });
    await expect(page.locator('#in'), '切风格不应清空正在输入的内容').toHaveValue('わた');
    expect(await otherState(page), '切风格不应改写设置、统计、会话与语言').toEqual(before);
    await expectArt(page, 'paper');
  });

  test('判定页切风格仍停在同一题的判定结果', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 10 }) } });
    await startRound(page);

    const word = await currentHeadword(page);
    await submitAnswer(page, (await deckEntry(page, word)).a[0]);
    await expect(page.locator('#app .verdict'), '提交后应显示判定结果').toBeVisible();

    await toggleArt(page);

    await expect(page.locator('#app .verdict'), '切风格后仍应停留在判定页').toBeVisible();
    expect(await currentHeadword(page), '判定页词头应是同一题').toBe(word);
    await expectArt(page, 'paper');
  });

  test('统计视图切风格后仍停在统计视图', async ({ page }) => {
    await openApp(page);
    await gotoView(page, 'stats');

    await toggleArt(page);

    await expectCurrentView(page, 'stats');
    await expectArt(page, 'paper');
  });
});

/** 四种组合都断言同一组角色令牌：键是语义名，值是 CSS 自定义属性名。 */
const TOKENS = {
  bg: '--paper',
  card: '--card',
  text: '--ink',
  primary: '--primary',
  onPrimary: '--on-primary',
  variant: '--surface-variant',
  outline: '--outline',
  error: '--error',
} as const;

type Palette = Record<keyof typeof TOKENS, string>;

/** 读出当前整套令牌，用于比较四种组合与切风格前后的整体还原。 */
async function readPalette(page: Page): Promise<Palette> {
  const palette = {} as Palette;
  for (const [key, cssVar] of Object.entries(TOKENS)) {
    palette[key as keyof Palette] = await readToken(page, cssVar as `--${string}`);
  }
  return palette;
}

/** 逐项断言令牌并带上实际值，失败时能直接看出是哪一项偏了。 */
async function expectPalette(page: Page, expected: Palette): Promise<void> {
  const actual = await readPalette(page);
  for (const key of Object.keys(expected) as (keyof Palette)[]) {
    expect(actual[key], `${TOKENS[key]} 期望 ${expected[key]}，实际：${actual[key]}`).toBe(
      expected[key],
    );
  }
}

/** 二次元 + 系统浅色：纸白背景、莓粉主色、浅粉点缀。 */
const ANIME_LIGHT: Palette = {
  bg: '#F7F3ED',
  card: '#FFFCF7',
  text: '#4A4149',
  primary: '#B0567E',
  onPrimary: '#FFFFFF',
  variant: '#F6E3EA',
  outline: '#A97E93',
  error: '#B0567E',
};

/** 夜萌：二次元 + 系统深色，深紫棕底 + 粉彩强调。 */
const ANIME_DARK: Palette = {
  bg: '#2A2230',
  card: '#352B3C',
  text: '#F7EAF0',
  primary: '#F2A6C8',
  onPrimary: '#2A2230',
  variant: '#3E3246',
  outline: '#9B7F93',
  error: '#F2A6C8',
};

/** 纸墨 + 系统浅色：ADR-0006 原色板（纸底、朱印、藏青）。 */
const PAPER_LIGHT: Palette = {
  bg: '#F3EEE2',
  card: '#FBF8F1',
  text: '#1D2433',
  primary: '#2D4A6E',
  onPrimary: '#F3EEE2',
  variant: '#E6DECD',
  outline: '#8C8474',
  error: '#B33B2A',
};

/** 纸墨 + 系统深色：关闭二次元后的原深色。 */
const PAPER_DARK: Palette = {
  bg: '#14171E',
  card: '#1A1E27',
  text: '#E9E4D7',
  primary: '#9CB6D9',
  onPrimary: '#14171E',
  variant: '#2B3240',
  outline: '#8E8778',
  error: '#E8806A',
};

test.describe('四种主题组合的视觉令牌', () => {
  test.describe('系统浅色', () => {
    test.use({ colorScheme: 'light' });

    test('二次元 + 浅色：背景 #F7F3ED、主色 #B0567E、卡片 #FFFCF7、浅粉 #F6E3EA', async ({
      page,
    }) => {
      await openApp(page);
      await expectArt(page, 'anime');

      await expectPalette(page, ANIME_LIGHT);
      // 旧 data-art 色值规则仍留在根元素上（由 08 收口）；body 已改用角色令牌，
      // 因此页面背景取四主题确认稿的底色，而不是旧二次元皮肤底色。
      await expect(page.locator('body'), '四主题下页面背景应取确认稿底色 #FDF4F7，实际背景色见下').toHaveCSS(
        'background-color',
        'rgb(253, 244, 247)',
      );
    });

    test('纸墨 + 浅色：原色板（纸底 #F3EEE2、朱印 #B33B2A）', async ({ page }) => {
      await openApp(page, { storage: { [STORAGE.art]: 'paper' } });
      await expectArt(page, 'paper');

      await expectPalette(page, PAPER_LIGHT);
      await expect(page.locator('body'), '四主题下页面背景应取确认稿底色 #FAF7F0，实际背景色见下').toHaveCSS(
        'background-color',
        'rgb(250, 247, 240)',
      );
    });
  });

  test.describe('系统深色', () => {
    test.use({ colorScheme: 'dark' });

    test('二次元 + 深色：夜萌 #2A2230 + 粉彩强调 #F2A6C8', async ({ page }) => {
      await openApp(page);
      await expectArt(page, 'anime');

      await expectPalette(page, ANIME_DARK);
      await expect(page.locator('body'), '四主题下页面背景应取深色确认稿底色 #14122B，实际背景色见下').toHaveCSS(
        'background-color',
        'rgb(20, 18, 43)',
      );
    });

    test('纸墨 + 深色：回到原深色 #14171E', async ({ page }) => {
      await openApp(page, { storage: { [STORAGE.art]: 'paper' } });
      await expectArt(page, 'paper');

      await expectPalette(page, PAPER_DARK);
      await expect(page.locator('body'), '四主题下页面背景应取深色确认稿底色 #1B1917，实际背景色见下').toHaveCSS(
        'background-color',
        'rgb(27, 25, 23)',
      );
    });

    test('深色下切风格：夜萌与纸墨深色互不污染，来回切换整套还原', async ({ page }) => {
      await openApp(page);
      await expectArt(page, 'anime');
      const night = await readPalette(page);
      expect(night.bg, `夜萌背景期望 #2A2230，实际：${night.bg}`).toBe('#2A2230');

      await toggleArt(page);
      await expectArt(page, 'paper');
      const ink = await readPalette(page);
      expect(ink.bg, `切到纸墨后背景期望 #14171E，实际：${ink.bg}`).toBe('#14171E');
      expect(ink.primary, `切到纸墨后主色期望 #9CB6D9，实际：${ink.primary}`).toBe('#9CB6D9');
      expect(ink.variant, `纸墨深色点缀期望 #2B3240，实际：${ink.variant}`).toBe('#2B3240');
      expect(ink.bg, '纸墨深色不应残留夜萌背景').not.toBe(night.bg);
      expect(ink.primary, '纸墨深色不应残留夜萌粉彩主色').not.toBe(night.primary);

      await toggleArt(page);
      await expectArt(page, 'anime');
      expect(await readPalette(page), '切回二次元应整套还原夜萌令牌').toEqual(night);
    });

    test('手动深浅预留态与视觉风格正交：夜萌在 dark 生效，强制 light 回到浅色', async ({
      page,
    }) => {
      await openApp(page);
      await expectArt(page, 'anime');

      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
      await expectPalette(page, ANIME_DARK);

      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
      await expectPalette(page, ANIME_LIGHT);

      await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));
      await expectPalette(page, ANIME_DARK);
    });
  });
});

test.describe('视觉风格开关的窄屏布局', () => {
  for (const width of WIDTHS) {
    test(`${width}px 下开关按钮不横向溢出`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openApp(page);

      const check = async (label: string): Promise<void> => {
        await expect(artButton(page), `${label} 在 ${width}px 下应可见`).toBeVisible();
        const box = await artButton(page).boundingBox();
        expect(box, `${label} 在 ${width}px 下应有包围盒`).not.toBeNull();
        const right = Math.round(box!.x + box!.width);
        expect(
          right,
          `${label} 在 ${width}px 下右边界应不超出视口，实际：${right}`,
        ).toBeLessThanOrEqual(width);
        expect(
          await documentOverflow(page),
          `${label} 在 ${width}px 下页面不应横向溢出`,
        ).toBe(0);
        expect(await overflowAt(page), `${label} 在 ${width}px 下有溢出元素`).toEqual([]);
      };

      await check('二次元中文');
      await toggleArt(page);
      await expectArt(page, 'paper');
      await check('纸墨中文');
      await setLanguage(page, 'en');
      await check('纸墨英文');
      await toggleArt(page);
      await expectArt(page, 'anime');
      await check('二次元英文');
    });
  }
});

test.describe('吉祥物在四主题答题页的呈现', () => {
  test('设置页保留待机姿态，答题页不出吉祥物，判定页仍按结果切换姿态', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });

    const mascot = page.locator('.mascot');
    await expect(mascot.first(), '设置页应有吉祥物').toBeVisible();
    expect(await mascot.first().getAttribute('class'), '设置页应为待机姿态').toContain('mascot--idle');

    await startRound(page);
    // 四主题答题页按确认稿不出现吉祥物；判定页的朱印/姿态由后续工单收口。
    await expect(page.locator('.prompt > .mascot'), '答题页词头上方不应再有吉祥物').toHaveCount(0);

    const word = await currentHeadword(page);
    await submitAnswer(page, (await deckEntry(page, word)).a[0]);
    const verdictMascot = page.locator('.verdict > .mascot');
    await expect(verdictMascot, '判定页应有吉祥物').toBeVisible();
    expect(await verdictMascot.getAttribute('class'), '答对应为 ok 姿态').toContain('mascot--ok');
  });

  test('答错与跳过分别显示 bad / skip 姿态', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    await startRound(page);

    await submitAnswer(page, '間違い答案');
    const verdictMascot = page.locator('.verdict > .mascot');
    expect(await verdictMascot.getAttribute('class'), '答错应为 bad 姿态').toContain('mascot--bad');

    await nextCard(page);
    await page.locator('[data-act="skip"]').click();
    expect(await verdictMascot.getAttribute('class'), '跳过应为 skip 姿态').toContain('mascot--skip');
  });

  test('切回纸墨皮肤后吉祥物完全隐藏，切回二次元恢复', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    const mascot = page.locator('.mascot');
    await expect(mascot.first(), '二次元皮肤下设置页吉祥物应可见').toBeVisible();

    await toggleArt(page);
    await expectArt(page, 'paper');
    await expect(mascot.first(), '纸墨皮肤下吉祥物应隐藏').toBeHidden();

    await toggleArt(page);
    await expectArt(page, 'anime');
    await expect(mascot.first(), '切回二次元后吉祥物应恢复').toBeVisible();
  });
});
