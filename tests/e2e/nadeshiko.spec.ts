import { expect, test, type Page } from '@playwright/test';
import { openApp, setLanguage, settings, STORAGE } from './helpers/app';
import {
  acceptedReadings,
  answerCorrectly,
  currentHeadword,
  deckWords,
  expectDone,
  nextCard,
  reloadApp,
  startRound,
  submitAnswer,
  WRONG_READING,
} from './helpers/quiz';
import { startChallenge } from './helpers/challenge';
import { fsrsCard, fsrsWith, startReview } from './helpers/review';
import { openStats } from './helpers/stats';

const NADE = 'https://nadeshiko.co/';

/** 拦截 Nadeshiko 的真实请求，返回桩页；只验证打开的 URL 与复用，不发外网请求。 */
async function stubNadeshiko(page: Page): Promise<void> {
  await page.context().route(`${NADE}**`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>stub</title><h1>stub</h1>' }),
  );
}

const nade = (page: Page) => page.locator('#app .nade');
const nadeUrl = (lang: 'zh' | 'en', word: string) => `${NADE}${lang}/search/${encodeURIComponent(word)}`;

test.describe('Nadeshiko 例句深链', () => {
  test('练习判定页按词头生成链接，答对也显示', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);
    const word = await currentHeadword(page);
    const readings = await acceptedReadings(page, word);
    await submitAnswer(page, readings[0]);

    const link = nade(page);
    await expect(link, '答对时也应显示例句链接').toBeVisible();
    await expect(link).toHaveAttribute('href', nadeUrl('zh', word));
    await expect(link).toHaveAttribute('aria-label', `在 Nadeshiko 查看「${word}」的例句（在新标签页打开）`);
    await expect(link).toHaveText('在 Nadeshiko 看更多例句');
    await expect(page.locator('#app .nade-note'), '应告知每次都会新开标签页').toHaveText(
      '每次会在新标签打开，建议用完关闭。',
    );
    const inSenses = await page.evaluate(() => {
      const senses = document.querySelector('#app .answer-senses');
      const a = document.querySelector('#app .nade');
      return !!(senses && a && senses.contains(a));
    });
    expect(inSenses, '例句入口应位于右栏义项区').toBe(true);
  });

  test('答错时同样显示，英文界面换成 /en/ 前缀', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await setLanguage(page, 'en');
    await startRound(page);
    const word = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);

    await expect(nade(page)).toHaveAttribute('href', nadeUrl('en', word));
    await expect(nade(page)).toHaveText('More examples on Nadeshiko');
    await expect(page.locator('#app .nade-note')).toHaveText(
      'Opens in a new tab each time — close it when you are done.',
    );
  });

  test('每次点击都在新标签页打开', async ({ page }) => {
    await stubNadeshiko(page);
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startRound(page);
    const word = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    const link = nade(page);

    const firstPopup = page.waitForEvent('popup');
    await link.click();
    const popup1 = await firstPopup;
    await expect
      .poll(() => popup1.url(), { message: '第一次点击应打开该词的 Nadeshiko 搜索页' })
      .toBe(nadeUrl('zh', word));

    const secondPopup = page.waitForEvent('popup');
    await link.click();
    const popup2 = await secondPopup;
    await expect
      .poll(() => popup2.url(), { message: '第二次点击应再次打开新标签页' })
      .toBe(nadeUrl('zh', word));
    expect(popup2, '每次点击都是独立的新标签页').not.toBe(popup1);
  });

  test('复习判定页也有链接', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    const [word] = await deckWords(page, 1);
    await page.evaluate(
      ([key, value]) => localStorage.setItem(key, JSON.stringify(value)),
      [STORAGE.fsrs, fsrsWith({ [word]: fsrsCard() })] as const,
    );
    await reloadApp(page);
    await openStats(page);
    await startReview(page);
    await submitAnswer(page, WRONG_READING);

    await expect(nade(page)).toHaveAttribute('href', nadeUrl('zh', word));
  });

  test('自由挑战判定页不显示链接', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });
    await startChallenge(page);
    await submitAnswer(page, WRONG_READING);

    await expect(page.locator('#app .verdict')).toBeVisible();
    await expect(nade(page), '挑战判定页不应出现例句链接').toHaveCount(0);
  });

  test('练习结算的每个错词行都有链接', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 3 }) } });
    await startRound(page);
    await answerCorrectly(page);
    await nextCard(page);

    const wrongWord = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    await nextCard(page);
    for (let guard = 0; guard < 10 && (await page.locator('#qf').count()) > 0; guard += 1) {
      await answerCorrectly(page);
      await nextCard(page);
    }

    await expectDone(page);
    const links = page.locator('#app .missed .nade');
    await expect(links, '错词行应有例句链接').toHaveCount(1);
    await expect(links.first()).toHaveAttribute('href', nadeUrl('zh', wrongWord));
    await expect(links.first()).toHaveText('更多例句');
  });
});
