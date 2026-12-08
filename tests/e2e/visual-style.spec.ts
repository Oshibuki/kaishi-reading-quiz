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
  toggleArt,
} from './helpers/app';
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
