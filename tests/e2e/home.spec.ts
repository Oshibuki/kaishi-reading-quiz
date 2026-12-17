import { test, expect } from '@playwright/test';
import { openApp, expectHome, settings, setting, STORAGE, tally } from './helpers/app';
import { answerCorrectly, expectDone, nextCard, startRound } from './helpers/quiz';
import { gotoView } from './helpers/nav';

test.describe('中文首页（设置）', () => {
  test('默认设置与题量可见，开始按钮显示将出 20 题', async ({ page }) => {
    await openApp(page);

    await expectHome(page);
    await expect(page.getByRole('heading', { name: '读音练习' })).toBeVisible();

    await expect(page.getByLabel(/只含汉字的词/)).toBeChecked();
    await expect(page.getByLabel(/读音不超过 3 个/)).toBeChecked();
    await expect(page.getByLabel(/词长不超过 4 个字/)).toBeChecked();
    await expect(page.getByLabel(/答完自动朗读/)).toBeChecked();

    await expect(setting(page, 'order', 'freq')).toBeChecked();
    await expect(setting(page, 'count', '20')).toBeChecked();

    await expect(page.getByRole('button', { name: '开始 · 20 题' })).toBeEnabled();
    await expect(tally(page)).toHaveText('尚未开始');
  });

  test('预置 localStorage 的设置会被采用，并显示可开始题数', async ({ page }) => {
    await openApp(page, {
      storage: { [STORAGE.settings]: settings({ kanji: false, maxRead: false, maxLen: false, order: 'rand', count: 10 }) },
    });

    await expectHome(page);
    await expect(page.getByLabel(/只含汉字的词/)).not.toBeChecked();
    await expect(setting(page, 'order', 'rand')).toBeChecked();
    await expect(setting(page, 'count', '10')).toBeChecked();
    await expect(page.getByRole('button', { name: '开始 · 10 题' })).toBeEnabled();
  });

  test('修改题量会写回 localStorage 并保留其他设置', async ({ page }) => {
    await openApp(page);

    await setting(page, 'count', '10').check();
    await expect(page.getByRole('button', { name: '开始 · 10 题' })).toBeEnabled();

    const saved = await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key) ?? 'null'),
      STORAGE.settings,
    );
    expect(saved).toMatchObject({ count: 10, order: 'freq', kanji: true });
  });

  test('首页有「怎么练」三步说明与快捷键提示', async ({ page }) => {
    await openApp(page);

    // 怎么练默认收起：入口是 summary，展开了正文才可见（DESIGN §4.1）
    const how = page.locator('.how');
    await expect(how.locator('summary'), '怎么练应有可点的收起入口').toBeVisible();
    await expect(how.locator('.how-body'), '默认收起时正文不该可见').toBeHidden();

    await how.locator('summary').click();
    const steps = page.locator('.how-steps li');
    await expect(steps).toHaveCount(3);
    await expect(steps.nth(0)).toContainText('平假名、片假名都行');
    await expect(steps.nth(1)).toContainText('任一读音答对就算通过');
    await expect(steps.nth(2)).toContainText('全部读音、释义和例句');

    const tip = page.locator('.how .hint');
    await expect(tip).toContainText('跳过');
    await expect(tip).toContainText('进度会自动保存');
    await expect(tip.locator('kbd').nth(0), '跳过键提示应为日文输入法可直接打出的全角 ｓ').toHaveText('ｓ');
    await expect(tip.locator('kbd').nth(1), '不再出现键提示应为日文输入法可直接打出的全角 ｄ').toHaveText('ｄ');
  });

  test('引导卡只出现在练习设置页，不进入答题、判定、结算与自由挑战', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 1 }) } });

    await expect(page.locator('.how')).toHaveCount(1);

    await startRound(page);
    await expect(page.locator('.how')).toHaveCount(0);

    await answerCorrectly(page);
    await expect(page.locator('.how')).toHaveCount(0);

    await nextCard(page);
    await expectDone(page);
    await expect(page.locator('.how')).toHaveCount(0);

    await gotoView(page, 'challenge');
    await expect(page.locator('.how')).toHaveCount(0);
  });
});
