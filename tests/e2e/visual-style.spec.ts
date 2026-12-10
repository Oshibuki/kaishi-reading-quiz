import { test, expect, type Page } from '@playwright/test';
import {
  openApp,
  settings,
  STORAGE,
  readStored,
  setLanguage,
  appearanceButton,
  appearanceMenu,
  openAppearanceMenu,
  segOption,
  expectArt,
  readArt,
  toggleArt,
  v2Session,
  v2Stats,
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
const otherState = async (page: Page) => ({
  settings: await readStored(page, STORAGE.settings),
  stats: await v2Stats(page),
  session: await v2Session(page),
  language: await readStored(page, STORAGE.language),
});

test.describe('视觉风格选项的默认值与持久化', () => {
  test('首次加载默认二次元，菜单里二次元选中且没有持久化偏好', async ({ page }) => {
    await openApp(page);

    expect(await readArt(page), '首次加载应默认二次元皮肤').toBe('anime');
    await expectArt(page, 'anime');

    // 视觉风格组是两枚单选选项，中文文案是「二次元 / 纸墨」
    await expect(segOption(page, 'art', 'anime'), '二次元选项文案').toHaveText('二次元');
    await expect(segOption(page, 'art', 'paper'), '纸墨选项文案').toHaveText('纸墨');
    await expect(
      segOption(page, 'art', 'anime'),
      '默认二次元时该选项应选中',
    ).toHaveAttribute('aria-checked', 'true');
    await expect(
      segOption(page, 'art', 'paper'),
      '默认不该选中纸墨',
    ).toHaveAttribute('aria-checked', 'false');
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

  test('预置纸墨值时首次加载即纸墨，菜单里纸墨选中', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.art]: 'paper' } });

    expect(await readArt(page), `预置 ${STORAGE.art}=paper 后应直接是纸墨皮肤`).toBe('paper');
    await expectArt(page, 'paper');
    await expect(
      segOption(page, 'art', 'paper'),
      '预置纸墨后该选项应选中',
    ).toHaveAttribute('aria-checked', 'true');
    await expect(
      segOption(page, 'art', 'anime'),
      '纸墨时不该选中二次元',
    ).toHaveAttribute('aria-checked', 'false');
  });
});

test.describe('视觉风格选项的语言同步', () => {
  test('中英文切换后组名与选项文案同步，风格本身不变', async ({ page }) => {
    await openApp(page);

    await openAppearanceMenu(page);
    await expect(page.locator('#seg-art-label'), '中文组名').toHaveText('视觉风格');
    await expect(segOption(page, 'art', 'anime'), '中文选项').toHaveText('二次元');
    await expect(segOption(page, 'art', 'paper'), '中文选项').toHaveText('纸墨');

    await setLanguage(page, 'en');

    await openAppearanceMenu(page);
    await expect(page.locator('#seg-art-label'), '英文组名').toHaveText('Visual style');
    await expect(segOption(page, 'art', 'anime'), '英文选项').toHaveText('Anime');
    await expect(segOption(page, 'art', 'paper'), '英文选项').toHaveText('Paper');
    await expectArt(page, 'anime');

    await setLanguage(page, 'zh');

    await openAppearanceMenu(page);
    await expect(page.locator('#seg-art-label'), '切回中文后组名').toHaveText('视觉风格');
    await expect(segOption(page, 'art', 'anime'), '切回中文后选项').toHaveText('二次元');
    await expectArt(page, 'anime');
  });

  test('纸墨风格下切语言只改文案，不改选中态与已保存偏好', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.art]: 'paper' } });
    await expectArt(page, 'paper');

    await setLanguage(page, 'en');

    await openAppearanceMenu(page);
    await expect(segOption(page, 'art', 'paper'), '英文界面下纸墨选项仍应选中').toHaveAttribute(
      'aria-checked',
      'true',
    );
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

/**
 * 主题色元信息跟随四组合：静态外壳给出初始权威色，脚本在合成组合后同步当前底色。
 * 读的是浏览器里的 <meta name="theme-color">，与用户看到的地址栏着色一致。
 */
test.describe('theme-color 元信息跟随四组合', () => {
  const CASES = [
    { art: 'anime', theme: 'light', scheme: 'dark', color: '#FDF4F7' },
    { art: 'paper', theme: 'light', scheme: 'light', color: '#FAF7F0' },
    { art: 'anime', theme: 'dark', scheme: 'light', color: '#14122B' },
    { art: 'paper', theme: 'dark', scheme: 'dark', color: '#1B1917' },
  ] as const;
  const meta = (page: Page) => page.locator('meta[name="theme-color"]');

  for (const c of CASES) {
    test(`${c.art}-${c.theme}：theme-color 为该组合底色 ${c.color}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: c.scheme });
      await openApp(page, { storage: { [STORAGE.art]: c.art, [STORAGE.theme]: c.theme } });
      await expect(meta(page), `${c.art}-${c.theme} 的主题色元信息`).toHaveAttribute(
        'content',
        c.color,
      );
    });
  }

  test('不刷新切换风格与主题时 theme-color 同步更新', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openApp(page, { storage: { [STORAGE.art]: 'anime', [STORAGE.theme]: 'system' } });

    await expect(meta(page), '浅色二次元初始底色').toHaveAttribute('content', '#FDF4F7');
    await toggleArt(page);
    await expect(meta(page), '切到浅色纸墨应换底色').toHaveAttribute('content', '#FAF7F0');
    // 菜单里直接选主题，不必按循环顺序点
    await openAppearanceMenu(page);
    await segOption(page, 'theme', 'light').click();
    await expect(meta(page), '手动浅色仍是浅色纸墨底色').toHaveAttribute('content', '#FAF7F0');
    await openAppearanceMenu(page);
    await segOption(page, 'theme', 'dark').click();
    await expect(meta(page), '切到深色纸墨应换底色').toHaveAttribute('content', '#1B1917');
  });
});

test.describe('外观菜单的窄屏布局', () => {
  for (const width of WIDTHS) {
    test(`${width}px 下菜单与选项不横向溢出`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openApp(page);

      const check = async (label: string): Promise<void> => {
        await openAppearanceMenu(page);
        // 外观按钮本身（打开菜单的那一枚）始终在视口内
        const btn = await appearanceButton(page).boundingBox();
        expect(btn, `${label} 在 ${width}px 下外观按钮应有包围盒`).not.toBeNull();
        expect(
          Math.round(btn!.x + btn!.width),
          `${label} 在 ${width}px 下外观按钮右边界应不超出视口`,
        ).toBeLessThanOrEqual(width);
        // 菜单与里面每个选项也都在视口内
        for (const [name, locator] of [
          ['菜单', appearanceMenu(page)],
          ['视觉风格选项', segOption(page, 'art', 'anime')],
          ['主题选项', segOption(page, 'theme', 'system')],
          ['语言选项', segOption(page, 'lang', 'zh')],
        ] as const) {
          const box = await locator.boundingBox();
          expect(box, `${label} 在 ${width}px 下${name}应有包围盒`).not.toBeNull();
          expect(
            Math.round(box!.x),
            `${label} 在 ${width}px 下${name}不该伸出视口左侧`,
          ).toBeGreaterThanOrEqual(0);
          expect(
            Math.round(box!.x + box!.width),
            `${label} 在 ${width}px 下${name}右边界应不超出视口`,
          ).toBeLessThanOrEqual(width);
        }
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

test.describe('吉祥物已删净，判定页由朱印独占反馈结果', () => {
  test('两种风格下设置页都不再出现吉祥物，判定反馈由朱印承担', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });

    await expect(page.locator('.mascot'), '二次元设置页不应有吉祥物').toHaveCount(0);
    await toggleArt(page);
    await expectArt(page, 'paper');
    await expect(page.locator('.mascot'), '纸墨设置页不应有吉祥物').toHaveCount(0);

    await startRound(page);
    await expect(page.locator('.mascot'), '答题页不应有吉祥物').toHaveCount(0);

    const word = await currentHeadword(page);
    await submitAnswer(page, (await deckEntry(page, word)).a[0]);
    await expect(page.locator('.mascot'), '判定页不应有吉祥物').toHaveCount(0);
    // #106 复审：文字标签删除，朱印既是视觉结论也是唯一的可访问结论
    const seal = page.locator('.verdict-head .seal');
    await expect(seal, '纸墨判定页应有朱印').toBeVisible();
    await expect(seal, '答对时朱印可见字是「正」').toHaveText('正');
    await expect(seal, '朱印的读屏名称是判定文案').toHaveAttribute('aria-label', '答对了');
    await expect(seal, '朱印是带语义的图形').toHaveAttribute('role', 'img');
    await expect(page.locator('.verdict-tag'), '文字判定标签已删除').toHaveCount(0);
  });

  test('纸墨判定页答错与跳过分别写「誤」「跳」并换无障碍名称', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.settings]: settings({ count: 3 }), [STORAGE.art]: 'paper' },
    });
    await startRound(page);

    await submitAnswer(page, '間違い答案');
    const badSeal = page.locator('.verdict-head .seal');
    await expect(badSeal, '答错朱印应带 .bad').toHaveClass(/seal bad/);
    await expect(badSeal, '答错朱印可见字是「誤」').toHaveText('誤');
    await expect(badSeal, '答错朱印的读屏名称是「不对」').toHaveAttribute('aria-label', '不对');

    await nextCard(page);
    await page.locator('[data-act="skip"]').click();
    const skipSeal = page.locator('.verdict-head .seal');
    await expect(skipSeal, '跳过朱印应带 .skip').toHaveClass(/seal skip/);
    await expect(skipSeal, '跳过朱印可见字是「跳」').toHaveText('跳');
    await expect(skipSeal, '跳过朱印的读屏名称是「已跳过」').toHaveAttribute('aria-label', '已跳过');
    await expect(page.locator('.wrong-tag'), '誤答标签已删除').toHaveCount(0);
  });
});
