import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  openApp,
  readStored,
  settings,
  STORAGE,
} from './helpers/app';
import { documentOverflow, overflowAt } from './helpers/layout';
import {
  appearanceButton,
  appearanceMenu,
  boxOf,
  expectCurrentView,
  expectSegSelected,
  navBar,
  navItem,
  openAppearance,
  sameRow,
  segOption,
  topRow,
} from './helpers/nav';
import { reloadApp } from './helpers/quiz';
import { CASES, COLORS } from './helpers/four-theme';

/**
 * 导航新形制的验收：两层结构、外观与语言菜单、四组合配色、窄屏累计统计与响应式布局。
 * 断言只落在浏览器算出的可见色值、可读名称、键盘与换行行为上，不读令牌名或内部实现。
 */

type Theme = 'system' | 'light' | 'dark';
type Art = 'anime' | 'paper';

const tallyLine = (page: Page): Locator => page.locator('#tally');

/** 预置风格与主题偏好，在宽屏（1440）打开首页。 */
async function openWide(
  page: Page,
  art: Art,
  theme: Theme,
  scheme: 'light' | 'dark',
): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  await openApp(page, {
    storage: {
      [STORAGE.art]: art,
      [STORAGE.theme]: theme,
      [STORAGE.settings]: settings(),
    },
  });
}

test.describe('四组合下的导航条配色', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：顶栏底色、当前项文字与分隔线取该组合的可见色值`, async ({ page }) => {
      await openWide(page, art, theme, scheme);
      // 顶栏底色、当前项文字、分隔线分别取契约 §3.2 的页面表面、强调色与弱描边。
      // 两层形制里承载底色与分隔线的是整个头部 .top（第二层的 .nav-bar 是它内部的一行）。
      const want = { bg: COLORS[combo].bg, fg: COLORS[combo].primary, line: COLORS[combo].outline };
      const bg = await page.locator('.top').evaluate(
        (el) => getComputedStyle(el).backgroundColor,
      );
      const fg = await navItem(page, 'practice').evaluate((el) => getComputedStyle(el).color);
      const line = await page.locator('.top').evaluate(
        (el) => getComputedStyle(el).borderBottomColor,
      );
      expect(bg, `${combo} 顶栏底色期望 ${want.bg}，实际：${bg}`).toBe(want.bg);
      expect(fg, `${combo} 当前项文字期望 ${want.fg}，实际：${fg}`).toBe(want.fg);
      expect(line, `${combo} 分隔线期望 ${want.line}，实际：${line}`).toBe(want.line);
    });
  }
});

test.describe('分段控件圆角随组合变化', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：外观菜单里的分段选项取该组合的胶囊形状阶`, async ({ page }) => {
      await openWide(page, art, theme, scheme);
      await openAppearance(page);
      // 二次元组合用满圆胶囊，纸墨组合按 ADR-0009 的形状阶收成小圆角
      const want = combo.startsWith('anime') ? '999px' : '4px';
      for (const [name, locator] of [
        ['视觉风格选项', segOption(page, 'art', 'anime')],
        ['主题选项', segOption(page, 'theme', 'system')],
        ['界面语言选项', segOption(page, 'lang', 'zh')],
      ] as const) {
        const actual = await locator.evaluate((el) => getComputedStyle(el).borderTopLeftRadius);
        expect(actual, `${combo} 的${name}圆角期望 ${want}，实际：${actual}`).toBe(want);
      }
    });
  }
});

test.describe('导航布局与累计统计', () => {
  for (const width of [320, 390, 720, 1440] as const) {
    test(`${width}px 下无横向溢出、三项导航同行、外观按钮在视口内`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: 'light' });
      await openApp(page, { storage: { [STORAGE.settings]: settings() } });

      expect(await documentOverflow(page), `${width}px 页面不该横向溢出`).toBeLessThanOrEqual(1);
      expect(await overflowAt(page), `${width}px 不该有溢出元素`).toEqual([]);

      // 三个视图标签无论宽窄都同行：窄容器在底栏里等分，宽容器在第二层左对齐
      const boxes = await Promise.all(
        (['practice', 'stats', 'challenge'] as const).map((view) => boxOf(navItem(page, view))),
      );
      for (const [index, box] of boxes.entries()) {
        expect(
          sameRow(box!, boxes[0]!),
          `${width}px 导航项应与首项同行，实际 top=${box!.top}（首项 ${boxes[0]!.top}）`,
        ).toBe(true);
        expect(box!.right, `${width}px 导航项不该伸出视口`).toBeLessThanOrEqual(width);
      }

      // 「外观与语言」按钮在两种形制下都可见且在视口内
      const appearance = await boxOf(appearanceButton(page));
      await expect(appearanceButton(page), `${width}px 外观按钮应可见`).toBeVisible();
      expect(
        appearance!.right,
        `${width}px 外观按钮不该伸出视口`,
      ).toBeLessThanOrEqual(width);
      expect(
        appearance!.height,
        `${width}px 外观按钮的点击区域应不小于 44px`,
      ).toBeGreaterThanOrEqual(44);
    });
  }

  test('窄屏隐藏顶部累计统计，宽屏显示在第一层', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 390, height: 900 });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await expect(tallyLine(page), '窄屏应隐藏顶部累计统计').toBeHidden();

    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(tallyLine(page), '宽屏应显示累计统计').toBeVisible();
    expect(
      sameRow((await boxOf(topRow(page)))!, (await boxOf(tallyLine(page)))!),
      '宽屏累计统计应在第一层（品牌与外观按钮那一层）',
    ).toBe(true);
  });

  test('主题、风格与语言选择刷新后保持，语言只改文案不改主题组合', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    const headerBg = () => page.locator('.top').evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    );
    const bgBefore = await headerBg();
    await openAppearance(page);
    await segOption(page, 'theme', 'light').click(); // system -> light
    await openAppearance(page);
    await segOption(page, 'art', 'paper').click(); // anime -> paper
    const bgAfter = await headerBg();
    expect(bgAfter, '切主题与风格后顶栏底色应变化').not.toBe(bgBefore);

    await openAppearance(page);
    await segOption(page, 'lang', 'en').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    const bgAfterLang = await headerBg();
    expect(bgAfterLang, '切语言不该改变主题组合的底色').toBe(bgAfter);

    await reloadApp(page);
    await expect(page.locator('html'), '刷新后风格保持').toHaveAttribute('data-art', 'paper');
    await expect(page.locator('html'), '刷新后语言保持').toHaveAttribute('lang', 'en');
    expect(await readStored<Theme>(page, STORAGE.theme), '刷新后主题键保持 light').toBe('light');

    // 刷新后菜单里的选中态与偏好一致，英文界面下组名也是英文
    await openAppearance(page);
    await expectSegSelected(page, 'art', 'paper', ['anime', 'paper']);
    await expectSegSelected(page, 'theme', 'light', ['system', 'light', 'dark']);
    await expectSegSelected(page, 'lang', 'en', ['zh', 'en']);
    await expect(page.locator('#seg-art-label')).toHaveText('Visual style');
  });
});

/**
 * 外观与语言菜单：一枚按钮打开，里面三组单选分段控件（视觉风格 / 主题 / 界面语言）。
 *
 * 断言只落在用户可见的结果上：菜单开合、选项选中态、点选项后的实际效果与持久化。
 * 委托入口 `data-art-toggle` / `data-theme-toggle` / `data-lang-toggle` 保留在选项上，
 * 值是目标取值（直接选择），不再是「点一下循环到下一态」。
 */
test.describe('外观与语言菜单', () => {
  test('按钮默认收起菜单，点开后三组各就当前偏好选中一项', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    await expect(appearanceMenu(page), '默认应收起').toBeHidden();
    await expect(appearanceButton(page), '收起时 aria-expanded 应为 false').toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await openAppearance(page);

    // 三组的组名都在
    await expect(page.locator('#seg-art-label')).toHaveText('视觉风格');
    await expect(page.locator('#seg-theme-label')).toHaveText('主题');
    await expect(page.locator('#seg-lang-label')).toHaveText('界面语言');

    // 默认：二次元 / 跟随系统 / 中文
    await expectSegSelected(page, 'art', 'anime', ['anime', 'paper']);
    await expectSegSelected(page, 'theme', 'system', ['system', 'light', 'dark']);
    await expectSegSelected(page, 'lang', 'zh', ['zh', 'en']);

    // 每组选项都是 ≥44px 高的可点击目标
    for (const group of ['art', 'theme', 'lang'] as const) {
      const values = group === 'art' ? ['anime', 'paper']
        : group === 'theme' ? ['system', 'light', 'dark'] : ['zh', 'en'];
      for (const value of values) {
        const box = await boxOf(segOption(page, group, value));
        expect(box!.height, `「${group}」的 ${value} 选项应不小于 44px`).toBeGreaterThanOrEqual(44);
      }
    }
  });

  test('主题直接选「深色」即生效并持久化，不必记住循环顺序', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await openAppearance(page);

    // 一步选到深色：不经过「浅色」这个中间态
    await segOption(page, 'theme', 'dark').click();
    await expect(page.locator('html'), '选深色后应立刻变深色组合').toHaveAttribute(
      'data-art',
      'anime',
    );
    await expect
      .poll(() => page.evaluate(() => document.body.getAttribute('data-ui-theme')))
      .toBe('anime-dark');
    expect(await readStored<Theme>(page, STORAGE.theme), '深色应持久化').toBe('dark');
    await expect(appearanceMenu(page), '选完一项后菜单应收起').toBeHidden();

    // 再选浅色：同样一步到位
    await openAppearance(page);
    await expectSegSelected(page, 'theme', 'dark', ['system', 'light', 'dark']);
    await segOption(page, 'theme', 'light').click();
    await expect
      .poll(() => page.evaluate(() => document.body.getAttribute('data-ui-theme')))
      .toBe('anime-light');
    expect(await readStored<Theme>(page, STORAGE.theme), '浅色应持久化').toBe('light');
  });

  test('视觉风格直接选「纸墨」，选中态与令牌一起换', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await openAppearance(page);

    await segOption(page, 'art', 'paper').click();
    await expect(page.locator('html'), '选纸墨后 data-art 应同步').toHaveAttribute(
      'data-art',
      'paper',
    );
    expect(await readStored<string>(page, STORAGE.art), '纸墨应持久化').toBe('paper');

    await openAppearance(page);
    await expectSegSelected(page, 'art', 'paper', ['anime', 'paper']);

    await segOption(page, 'art', 'anime').click();
    await expect(page.locator('html')).toHaveAttribute('data-art', 'anime');
    expect(await readStored<string>(page, STORAGE.art), '切回应写回 anime').toBe('anime');
  });

  test('界面语言直接选 English，菜单文案与整页文案一起换成英文', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await openAppearance(page);

    await segOption(page, 'lang', 'en').click();
    await expect(page.locator('html'), '选 English 后 <html lang> 应同步').toHaveAttribute(
      'lang',
      'en',
    );
    await expect(page.getByRole('heading', { name: 'Reading Practice' })).toBeVisible();

    // 菜单再打开时组名与选项都是英文，且 English 选中
    await openAppearance(page);
    await expect(page.locator('#seg-art-label')).toHaveText('Visual style');
    await expect(page.locator('#seg-theme-label')).toHaveText('Theme');
    await expect(page.locator('#seg-lang-label')).toHaveText('Interface language');
    await expectSegSelected(page, 'lang', 'en', ['zh', 'en']);
    await expect(appearanceButton(page), '按钮名也应是英文').toHaveText('Appearance and language');

    // 切回中文
    await segOption(page, 'lang', 'zh').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await expect(page.getByRole('heading', { name: '读音练习' })).toBeVisible();
  });

  test('三组选项都能用键盘选中，Esc 收起菜单', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await openAppearance(page);

    await segOption(page, 'theme', 'dark').focus();
    await page.keyboard.press('Enter');
    await expect
      .poll(() => page.evaluate(() => document.body.getAttribute('data-ui-theme')))
      .toBe('anime-dark');

    await openAppearance(page);
    await segOption(page, 'lang', 'en').focus();
    await page.keyboard.press('Space');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    await openAppearance(page);
    await page.keyboard.press('Escape');
    await expect(appearanceMenu(page), 'Esc 应收起菜单').toBeHidden();
    await expect(appearanceButton(page)).toHaveAttribute('aria-expanded', 'false');
  });

  test('菜单按钮的可读名称说明当前主题态，并随语言与主题更新', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    // 视觉上按钮只写「外观与语言」，可读名称额外说明当前主题
    await expect(appearanceButton(page)).toHaveText('外观与语言');
    await expect(appearanceButton(page), '中文可读名称应带当前主题').toHaveAttribute(
      'aria-label',
      '外观与语言，当前主题：跟随系统',
    );

    // 换主题：名称里的主题态跟着变，不必重新打开菜单才更新
    await openAppearance(page);
    await segOption(page, 'theme', 'dark').click();
    await expect(appearanceButton(page), '换主题后可读名称应同步').toHaveAttribute(
      'aria-label',
      '外观与语言，当前主题：深色',
    );

    // 换语言：名称整体换成英文
    await openAppearance(page);
    await segOption(page, 'lang', 'en').click();
    await expect(appearanceButton(page)).toHaveText('Appearance and language');
    await expect(appearanceButton(page), '英文可读名称应带当前主题').toHaveAttribute(
      'aria-label',
      'Appearance and language, current theme: Dark',
    );
    // 菜单容器自身也有可读名称：它不在按钮内部，光更新按钮文字不会带它一起换语言
    await openAppearance(page);
    await expect(appearanceMenu(page), '英文下菜单自身的可读名称也应是英文').toHaveAttribute(
      'aria-label',
      'Appearance and language',
    );
  });

  test('点菜单外部收起菜单，且不误触其它控件', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await openAppearance(page);

    await page.locator('#title').click();
    await expect(appearanceMenu(page), '点外部应收起菜单').toBeHidden();
    await expectCurrentView(page, 'practice');
  });

  test('窄容器下菜单仍可打开，选项不横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await openAppearance(page);

    const box = await boxOf(appearanceMenu(page));
    expect(box!.left, '菜单不该伸出视口左侧').toBeGreaterThanOrEqual(0);
    expect(box!.right, '菜单不该伸出视口右侧').toBeLessThanOrEqual(320);
    expect(await overflowAt(page), '菜单打开时不该横向溢出').toEqual([]);

    await segOption(page, 'art', 'paper').click();
    await expect(page.locator('html')).toHaveAttribute('data-art', 'paper');
  });
});

test.describe('导航结构行为不变', () => {
  test('点当前项 no-op，且切换视图不产生 hash 路由', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const beforeHash = await page.evaluate(() => location.hash);

    await navItem(page, 'practice').click();
    await expect(navItem(page, 'practice'), '点当前项仍是当前项').toHaveAttribute('aria-current', 'page');
    expect(await page.evaluate(() => location.hash), '点当前项不该改 hash').toBe(beforeHash);

    await navItem(page, 'stats').click();
    await expect(navItem(page, 'stats')).toHaveAttribute('aria-current', 'page');
    expect(await page.evaluate(() => location.hash), '切视图不该引入 hash 路由').toBe(beforeHash);
  });
});
