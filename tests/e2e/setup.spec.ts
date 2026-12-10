import { test, expect, type Page } from '@playwright/test';
import { deckSelect, expectHome, openApp, readStored, seedV2Part, setLanguage, settings, STORAGE, type Settings, type StoredSession } from './helpers/app';
import { boxOf } from './helpers/nav';
import { overflowAt } from './helpers/layout';
import { currentHeadword, deckWords, progress, reloadApp, startRound } from './helpers/quiz';
import { uiStrings, cjkStrings } from './helpers/app';

/**
 * 练习设置页改版（工单 #90 / spec #87 Stories 8–10）的浏览器验收。
 * 断言只落在用户可见结构、可见文案与真实操作结果上；不读令牌名、不读模板字符串。
 */

/** 底部操作栏。 */
function actionBar(page: Page) {
  return page.locator('#opts .action-bar');
}

test.describe('练习设置页：标题与底部操作栏', () => {
  test('标题是「开始一轮练习」，操作栏给出摘要与「开始 · N 题」主按钮', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 20, auto: true }) } });
    await expectHome(page);

    await expect(page.getByRole('heading', { name: '开始一轮练习' })).toBeVisible();

    const bar = actionBar(page);
    await expect(bar, '设置页底部应有操作栏').toBeVisible();
    await expect(bar.locator('.bar-sum'), '摘要按当前设置拼出题数、顺序与朗读').toHaveText(
      '20 题 · 未答对优先 · 自动朗读',
    );
    const start = bar.locator('[data-act="start"]');
    await expect(start, '开始按钮应在操作栏里').toHaveText('开始 · 20 题');
    await expect(start, '有可用词时开始按钮可用').toBeEnabled();

    // 点操作栏里的开始按钮确实开始一轮
    await start.click();
    await expect(page.locator('#qf')).toBeVisible();
  });

  test('摘要随设置变化：随机顺序与关闭自动朗读后不再列出朗读', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.settings]: settings({ count: 10, order: 'rand', auto: false }) },
    });
    await expectHome(page);

    await expect(actionBar(page).locator('.bar-sum')).toHaveText('10 题 · 随机');
    await expect(actionBar(page).locator('[data-act="start"]')).toHaveText('开始 · 10 题');
  });
});

test.describe('练习设置页：胶囊分段控件', () => {
  test('出题方式、题数、罗马字三组是分段控件，词条范围与自动朗读仍是复选框', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await expectHome(page);

    const groups = page.locator('#opts .seg-pill[role="radiogroup"]');
    await expect(groups).toHaveCount(3);
    const names = await page.locator('#opts .seg-name').allInnerTexts();
    expect(names).toEqual(['顺序', '题数', '罗马字']);

    // 每组都是原生单选，键盘可操作；选中项实心主色、未选中描边
    for (const group of await groups.all()) {
      const radios = group.locator('input[type="radio"]');
      await expect(radios.first()).toBeAttached();
      const selectedSpan = group.locator('input:checked + span');
      const unselectedSpan = group.locator('input:not(:checked) + span').first();
      await expect(selectedSpan).toBeAttached();
      const [selBg, unselBg] = await Promise.all([
        selectedSpan.evaluate((el) => getComputedStyle(el).backgroundColor),
        unselectedSpan.evaluate((el) => getComputedStyle(el).backgroundColor),
      ]);
      expect(selBg, '选中项应实心主色').not.toBe(unselBg);
      expect(selBg, '选中项不应是透明描边').not.toBe('rgba(0, 0, 0, 0)');
    }

    // 多选项保持复选框，不进分段控件
    await expect(page.locator('#opts input[type="checkbox"]')).toHaveCount(4);
    await expect(page.locator('#opts .seg-pill input[type="checkbox"]')).toHaveCount(0);
  });

  test('点选「10 题」后摘要、开始按钮与 localStorage 同步', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 20 }) } });
    await expectHome(page);

    await page.locator('#opts [name="count"][value="10"] + span').click();
    await expect(actionBar(page).locator('.bar-sum')).toHaveText('10 题 · 未答对优先');
    await expect(actionBar(page).locator('[data-act="start"]')).toHaveText('开始 · 10 题');
    await expect(page.locator('#opts [name="count"][value="10"]')).toBeChecked();

    await expect
      .poll(async () => (await readStored<Settings>(page, STORAGE.settings))?.count)
      .toBe(10);
  });

  test('点「随机」后顺序写回 localStorage，摘要跟着变', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ order: 'freq' }) } });
    await expectHome(page);

    await page.locator('#opts [name="order"][value="rand"] + span').click();
    await expect(actionBar(page).locator('.bar-sum')).toContainText('随机');
    await expect(page.locator('#opts [name="order"][value="rand"]')).toBeChecked();
    await expect
      .poll(async () => (await readStored<Settings>(page, STORAGE.settings))?.order)
      .toBe('rand');
  });
});

test.describe('练习设置页：未完成一轮的续玩卡', () => {
  async function seedUnfinished(page: Page, total: number, remaining: number) {
    const words = await deckWords(page, remaining);
    const session: StoredSession = {
      phase: 'home',
      total,
      firstOk: 0,
      Q: words.map((w) => [w, 0]),
      missed: [],
      last: null,
      lr: null,
    };
    await seedV2Part(page, { stats: null, fsrs: null, session });
    await reloadApp(page);
  }

  test('有未完成一轮时顶部强调卡显示进度，两个按钮主次分明', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 10 }) } });
    await seedUnfinished(page, 10, 2);

    const card = page.locator('#app .resume-card');
    await expect(card, '应出现续玩卡').toBeVisible();
    await expect(card.getByText('有一轮没做完')).toBeVisible();
    await expect(card.getByText('已完成 8 / 10 题')).toBeVisible();
    const restart = card.locator('[data-act="restart"]');
    const resume = card.locator('[data-act="resume"]');
    await expect(restart).toHaveText('放弃并重开');
    await expect(resume).toHaveText('继续上一轮');
    // 次要按钮描边、主按钮实心：两者背景色不同
    const [restartBg, resumeBg] = await Promise.all([
      restart.evaluate((el) => getComputedStyle(el).backgroundColor),
      resume.evaluate((el) => getComputedStyle(el).backgroundColor),
    ]);
    expect(restartBg, '「放弃并重开」应为次要描边样式').not.toBe(resumeBg);
  });

  test('点「继续上一轮」回到未完成的那道题', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 10 }) } });
    const words = await deckWords(page, 2);
    await seedUnfinished(page, 10, 2);

    await page.locator('#app .resume-card [data-act="resume"]').click();
    await expect(page.locator('#qf')).toBeVisible();
    expect(await currentHeadword(page)).toBe(words[0]);
    expect(await progress(page)).toEqual({ done: 8, total: 10, remaining: 2 });
  });

  test('点「放弃并重开」丢弃进度并按当前设置开新一轮', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 10 }) } });
    await seedUnfinished(page, 10, 2);

    await page.locator('#app .resume-card [data-act="restart"]').click();
    // 危险操作先出确认，文案说明进度会丢（DESIGN §4.4 / Story 10）
    const confirm = page.locator('#app .resume-confirm [data-act="restart-confirm"]');
    await expect(confirm, '点放弃后应出现确认').toBeVisible();
    await expect(page.locator('#app .resume-confirm')).toContainText('进度');
    await confirm.click();
    await expect(page.locator('#qf')).toBeVisible();
    // 新轮按设置的题数重新出题，而不是续玩那 2 题
    expect(await progress(page)).toEqual({ done: 0, total: 10, remaining: 10 });
    await expect(page.locator('#app .resume-card'), '开新一轮后不该再有续玩卡').toHaveCount(0);
  });

  test('点「放弃并重开」后取消，进度与续玩卡都还在', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 10 }) } });
    await seedUnfinished(page, 10, 2);

    await page.locator('#app .resume-card [data-act="restart"]').click();
    await expect(page.locator('#app .resume-confirm')).toBeVisible();
    await page.locator('#app .resume-confirm [data-act="restart-cancel"]').click();
    // 取消后回到设置页：进度没丢，续玩卡还在，确认态消失
    await expect(page.locator('#app .resume-confirm')).toHaveCount(0);
    await expect(page.locator('#app .resume-card')).toBeVisible();
    await expect(page.locator('#app .resume-card')).toContainText('已完成 8 / 10 题');
    await expect(page.locator('#qf'), '取消后不该进入答题').toHaveCount(0);
  });

  test('没有未完成一轮时不渲染续玩卡', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await expectHome(page);
    await expect(page.locator('#app .resume-card'), '无会话时不该有续玩卡').toHaveCount(0);
  });
});

test.describe('练习设置页：底部操作栏布局与空态', () => {
  test('操作栏贴视口底、开始按钮在其中，320/390/1440 都不横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 20 }) } });
    await expectHome(page);

    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const bar = await boxOf(actionBar(page));
    const start = await boxOf(actionBar(page).locator('[data-act="start"]'));
    expect(bar, '操作栏应在视口底').not.toBeNull();
    expect(
      Math.abs(bar!.bottom - 900),
      '滚动到底后操作栏底边应贴视口底',
    ).toBeLessThanOrEqual(2);
    expect(start, '开始按钮应在操作栏内').not.toBeNull();
    expect(start!.left).toBeGreaterThanOrEqual(bar!.left);
    expect(start!.right).toBeLessThanOrEqual(bar!.right);

    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await overflowAt(page), `${width}px 设置页不该横向溢出`).toEqual([]);
    }
  });

  test('可用词为 0 时开始按钮禁用并提示放宽筛选', async ({ page }) => {
    // 拦截词表模块返回空表：模拟「没有符合条件的词」，验证禁用与提示逻辑
    await page.route('**/assets/deck-index.js', async (route) => {
      await route.fulfill({
        contentType: 'application/javascript',
        body: 'export const DECK_VERSION="test";\nexport const CONTENT_LANGUAGES=["en","zh-CN"];\nexport const ALIASES={};\nexport const DECK_INDEX=[];\n',
      });
    });
    await page.route('**/assets/deck.js', async (route) => {
      await route.fulfill({
        contentType: 'application/javascript',
        body: 'export const DECK_VERSION="test";\nexport const CONTENT_LANGUAGES=["en","zh-CN"];\nexport const ALIASES={};\nexport const DECK=[];\n',
      });
    });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await expectHome(page);

    await expect(page.locator('#opts .hint').first()).toContainText('符合条件 0 个词');
    await expect(actionBar(page).locator('[data-act="start"]'), '0 词时开始按钮应禁用').toBeDisabled();
  });
});


test.describe('练习设置页：英文文案与练习集选择器位置', () => {
  test('英文模式下标题、续玩卡、摘要与按钮全是英文', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 20, auto: true }) } });
    await setLanguage(page, 'en');
    await expectHome(page);

    await expect(page.getByRole('heading', { name: 'Start a round' })).toBeVisible();
    await expect(actionBar(page).locator('.bar-sum')).toHaveText('20 questions · Least-answered first · Auto-read');
    await expect(actionBar(page).locator('[data-act="start"]')).toHaveText('Start · 20 questions');

    const texts = await uiStrings(page, '#app');
    expect(cjkStrings(texts), `英文设置页不应出现中文：${JSON.stringify(texts)}`).toEqual([]);
  });

  test('练习集选择器只在导航第二层，设置页标题行不再有它', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await setLanguage(page, 'en');
    await expectHome(page);

    // 选择器在外壳导航第二层，可达
    await expect(deckSelect(page), '导航第二层应有练习集选择器').toBeVisible();

    // 标题行是 h2「开始一轮练习」，其所在的标题区块里没有练习集选择器
    const title = page.locator('#app #setup-title');
    await expect(title).toBeVisible();
    const titleBox = await title.evaluate((el) => {
      const row = el.parentElement;
      return row ? row.querySelector('[data-deck-select]') : null;
    });
    expect(titleBox, '设置页标题行不该再放练习集选择器').toBeNull();
  });
});

test.describe('练习设置页：桌面两列对齐', () => {
  test('宽屏两张卡片顶端对齐且等高，不平齐会让版式看起来错位', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    const cards = page.locator('#opts .opt-card');
    await expect(cards, '设置页应有两张选项卡片').toHaveCount(2);

    const boxes = await Promise.all([boxOf(cards.nth(0)), boxOf(cards.nth(1))]);
    expect(boxes[0]!.top, '两张卡片顶端应对齐，不该上下错开').toBe(boxes[1]!.top);
    expect(boxes[0]!.bottom, '两张卡片底端应对齐（等高）').toBe(boxes[1]!.bottom);
  });

  test('窄屏退回单列时两张卡片仍是上下排列、各自独立', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    const cards = page.locator('#opts .opt-card');
    const boxes = await Promise.all([boxOf(cards.nth(0)), boxOf(cards.nth(1))]);
    expect(boxes[1]!.top, '单列时第二张应在第一张下方').toBeGreaterThanOrEqual(boxes[0]!.bottom);
  });
});
