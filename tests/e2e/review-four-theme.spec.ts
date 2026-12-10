import { test, expect, type Page } from '@playwright/test';
import { deckKey, openApp, seedV2Part, settings, STORAGE, type Art } from './helpers/app';
import { gotoView } from './helpers/nav';
import { openStats } from './helpers/stats';
import {
  currentHeadword, deckEntry, deckWords, nextCard, reloadApp, startRound, submitAnswer, WRONG_READING,
} from './helpers/quiz';
import {
  dueCount, fsrsCard, fsrsWith, reviewBack, reviewProgress, startReview, storedCards, dueMs,
} from './helpers/review';
import { overflowAt } from './helpers/layout';
import { CASES, COLORS, contrast, type Theme, type Scheme } from './helpers/four-theme';

/**
 * 复习流程四组合外观的浏览器验收（工单 07）。
 * 复习复用 #04 答题页、#05 判定页/结算页的稿面，本文件只断言用户可见行为：
 * 同一组合下复习各步与练习对应页的真实计算色值/组件一致、差异文案可见、
 * 无横向溢出、关键色对过 AA、触控目标 ≥44px；不读令牌名或内部实现。
 */

/** 预置若干到期调度卡，进入复习答题页。复习不依赖设置里的题数，练习对照页会用 count=1。 */
async function openReview(
  page: Page, art: Art, theme: Theme, scheme: Scheme, width = 390, cards = 2,
): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  await openApp(page, {
    storage: {
      [STORAGE.settings]: settings({ count: 1 }),
      [STORAGE.art]: art,
      [STORAGE.theme]: theme,
    },
  });
  const words = await deckWords(page, cards);
  const seeded = Object.fromEntries(words.map((w) => [w, fsrsCard()]));
  await seedV2Part(page, { stats: null, fsrs: fsrsWith(seeded), session: null });
  await reloadApp(page);
  await openStats(page);
  await startReview(page);
}

/** 读一组真实计算样式；选择器缺失时抛错，避免空断言。 */
async function styleOf(page: Page, selector: string, props: string[], pseudo?: string): Promise<Record<string, string>> {
  const el = page.locator(selector).first();
  await expect(el, `样式对照需要页面上有 ${selector}`).toHaveCount(1);
  return el.evaluate((node, { props, pseudo }) => {
    const s = getComputedStyle(node, pseudo || undefined);
    const out: Record<string, string> = {};
    for (const p of props) out[p] = (s as unknown as Record<string, string>)[p];
    return out;
  }, { props, pseudo });
}

/** 背景立绘是四主题之外最容易漏掉的视觉语言：连 body::before 的真实背景图一起比对。 */
async function bodyStyle(page: Page): Promise<Record<string, string>> {
  return page.locator('body').evaluate((el) => {
    const s = getComputedStyle(el);
    const b = getComputedStyle(el, '::before');
    return { bg: s.backgroundColor, color: s.color, pseudoImage: b.backgroundImage };
  });
}

async function quizLook(page: Page): Promise<Record<string, unknown>> {
  return {
    body: await bodyStyle(page),
    head: await styleOf(page, '.quiz-head', ['backgroundColor', 'color', 'borderRadius', 'fontFamily']),
    field: await styleOf(page, '.ans-field', ['backgroundColor', 'borderTopWidth', 'borderTopColor', 'borderRadius']),
    placeholder: await styleOf(page, '#in', ['color'], '::placeholder'),
    submit: await styleOf(page, '#qf .btn.primary', ['backgroundColor', 'color', 'minHeight']),
    progress: await styleOf(page, '.quiz-progress', ['color', 'fontVariantNumeric']),
    bar: await styleOf(page, '.bar i', ['backgroundColor']),
  };
}

async function verdictLook(page: Page): Promise<Record<string, unknown>> {
  return {
    body: await bodyStyle(page),
    verdict: await styleOf(page, '.verdict', ['borderBottomColor']),
    // 判定结论由题头右上角的朱印独占（#106），复习与练习共用同一份判定页
    seal: await styleOf(page, '.verdict-head .seal', ['backgroundColor', 'color', 'boxShadow']),
    // 答错时差异对比是主信息：两侧文字与标错的字都要跟练习页一致
    diff: await styleOf(page, '.diff-compare .diff-right .verdict-ans-v', ['color', 'fontSize']),
    diffMark: await styleOf(page, '.diff-compare .diff-right mark', ['color', 'borderBottomColor']),
    head: await styleOf(page, '.verdict-head h2.head.sm', ['color', 'fontFamily', 'fontSize']),
    item: await styleOf(page, '.rd-list>li', ['borderTopColor']),
    icon: await styleOf(page, '.rd-list .icon', ['backgroundColor', 'color', 'borderTopColor', 'borderRadius', 'width', 'height']),
    kana: await styleOf(page, '.kana', ['color', 'fontFamily']),
    button: await styleOf(page, '.nav .btn.primary', ['backgroundColor', 'color', 'minHeight']),
  };
}

async function doneLook(page: Page): Promise<Record<string, unknown>> {
  return {
    body: await bodyStyle(page),
    title: await styleOf(page, '#app h2.head.sm', ['color', 'fontFamily']),
    lede: await styleOf(page, '#app .lede', ['color', 'fontFamily']),
    button: await styleOf(page, '.nav .btn.primary', ['backgroundColor', 'color', 'minHeight']),
  };
}

/** 在同一页里从复习退出来开一轮练习，得到同组合下对应原流程页的外观。 */
async function practiceQuiz(page: Page): Promise<void> {
  await reviewBack(page);
  await gotoView(page, 'practice');
  await startRound(page);
}

test.describe('复习各步复用答题/判定/结算外观，四组合一致', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：复习答题页与练习答题页组件与色值一致`, async ({ page }) => {
      await openReview(page, art, theme, scheme);
      const review = await quizLook(page);
      await practiceQuiz(page);
      const practice = await quizLook(page);
      expect(review, `${combo} 复习答题页应与练习答题页一致，复习 ${JSON.stringify(review)}、练习 ${JSON.stringify(practice)}`).toEqual(practice);
    });

    test(`${combo}：复习判定页与练习判定页组件与色值一致`, async ({ page }) => {
      await openReview(page, art, theme, scheme);
      await submitAnswer(page, WRONG_READING);
      const review = await verdictLook(page);
      await practiceQuiz(page);
      await submitAnswer(page, WRONG_READING);
      const practice = await verdictLook(page);
      expect(review, `${combo} 复习判定页应与练习判定页一致，复习 ${JSON.stringify(review)}、练习 ${JSON.stringify(practice)}`).toEqual(practice);
    });

    test(`${combo}：复习结算页与练习结算页组件与色值一致`, async ({ page }) => {
      await openReview(page, art, theme, scheme, 390, 1);
      await submitAnswer(page, WRONG_READING);
      await nextCard(page);
      const review = await doneLook(page);
      await practiceQuiz(page);
      // 练习里答错会把词重新排回队列，因此这里答对才能落到结算页做外观对照。
      const practiceWord = await currentHeadword(page);
      await submitAnswer(page, (await deckEntry(page, practiceWord)).a[0]);
      await nextCard(page);
      const practice = await doneLook(page);
      expect(review, `${combo} 复习结算页应与练习结算页一致，复习 ${JSON.stringify(review)}、练习 ${JSON.stringify(practice)}`).toEqual(practice);
    });
  }
});

test.describe('复习差异文案按契约 §2.5 可见且不改外观', () => {
  test('答题只保留返回统计；判定朱印下写下次再见约 N 天，末条改查看本次结果；结算题与摘要按新文案', async ({ page }) => {
    await openReview(page, 'paper-light', 'light', 'light', 390, 2);

    const progressText = (await page.locator('[data-review="progress"]').innerText()).trim();
    expect(progressText, `复习进度应写「复习 0/2」，实际：${progressText}`).toMatch(/^复习\s*0\s*\/\s*2$/);
    expect(progressText.includes('第'), `复习进度不应写「第几题」，实际：${progressText}`).toBe(false);
    await expect(page.locator('[data-act="skip"]'), '复习答题页不提供跳过').toHaveCount(0);
    await expect(page.locator('[data-act="drop"]'), '复习答题页不提供不再出现').toHaveCount(0);
    await expect(page.locator('[data-act="home"]'), '复习答题页不提供返回首页').toHaveCount(0);
    await expect(page.locator('[data-act="review-back"]'), '复习答题页只保留返回统计').toBeVisible();

    const first = await currentHeadword(page);
    await submitAnswer(page, (await deckEntry(page, first)).a[0]);
    const nextText = (await page.locator('[data-review="next"]').innerText()).trim();
    expect(nextText, `朱印下应写「下次再见约 N 天」，实际：${nextText}`).toMatch(/^下次再见约\s*\d+\s*天$/);
    await expect(page.locator('[data-act="next"]'), '非末条仍应是下一题').toContainText('下一题');
    await expect(page.locator('[data-act="review-back"]'), '复习判定页保留返回统计').toBeVisible();

    await nextCard(page);
    const second = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    await expect(page.locator('[data-act="next"]'), '末条按钮应改为「查看本次结果」').toContainText('查看本次结果');

    await nextCard(page);
    const title = (await page.locator('#app h2.head').innerText()).trim();
    expect(title, `复习结算标题应为「复习完成」，实际：${title}`).toBe('复习完成');
    const lede = (await page.locator('#app .lede').first().innerText()).trim();
    expect(lede, `结算摘要应只报本次答对/答错条数，实际：${lede}`).toMatch(/答对\s*1\s*条，答错\s*1\s*条/);
    expect(lede.includes('本次复习'), `摘要不应再报总题数，实际：${lede}`).toBe(false);
    await expect(page.locator('#app .missed'), '复习结算不列错词回顾').toHaveCount(0);
    await expect(page.locator('[data-act="review-back"]'), '复习结算按钮为返回统计').toBeVisible();
  });

  test('四组合下差异文案都可见，且没有吉祥物或错词回顾混进复习页', async ({ page }) => {
    for (const { combo, art, theme, scheme } of CASES) {
      await openReview(page, art, theme, scheme, 390, 1);
      await expect(page.locator('[data-review="progress"]'), `${combo} 应显示复习进度`).toBeVisible();
      await expect(page.locator('.mascot'), `${combo} 复习答题页不应有吉祥物`).toHaveCount(0);
      await submitAnswer(page, WRONG_READING);
      await expect(page.locator('[data-review="next"]'), `${combo} 复习判定页应显示下次再见文案`).toBeVisible();
      await expect(page.locator('[data-act="next"]'), `${combo} 末条按钮应为查看本次结果`).toContainText('查看本次结果');
      await nextCard(page);
      await expect(page.locator('#app h2.head'), `${combo} 结算标题应为复习完成`).toHaveText('复习完成');
      await expect(page.locator('#app .missed'), `${combo} 复习结算不应列错词回顾`).toHaveCount(0);
      await reviewBack(page);
      // 回到统计后重新进复习，下一组合从干净的调度卡开始。
      await page.evaluate(() => localStorage.removeItem('kaishi-session'));
      await reloadApp(page);
    }
  });

  test('文案改动不影响复习调度：答对推后 due 且待复习数减一', async ({ page }) => {
    await openReview(page, 'anime-light', 'light', 'light', 390, 1);
    const word = await currentHeadword(page);
    const before = (await storedCards(page))![deckKey(word)];
    await submitAnswer(page, (await deckEntry(page, word)).a[0]);
    const after = (await storedCards(page))![deckKey(word)];
    expect(dueMs(after), `答对后 due 应推后，原 ${dueMs(before)}、现 ${dueMs(after)}`).toBeGreaterThan(dueMs(before));
    await nextCard(page);
    await reviewBack(page);
    expect(await dueCount(page), '答对后待复习徽标应减到 0').toBe(0);
  });
});

test.describe('复习四组合关键色对比度与进度数字特性', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：复习答题页关键色对过 AA 4.5:1`, async ({ page }) => {
      await openReview(page, art, theme, scheme);
      const body = await bodyStyle(page);
      const soft = await styleOf(page, '.quiz-progress', ['color']);
      const bar = await styleOf(page, '.bar i', ['backgroundColor']);
      const submit = await styleOf(page, '#qf .btn.primary', ['color']);
      const pairs: [string, string, string][] = [
        [soft.color, body.bg, '次要文字/底色'],
        [bar.backgroundColor, body.bg, '强调色/底色'],
        [submit.color, bar.backgroundColor, '反色文字/强调色'],
        [body.color, body.bg, '正文/底色'],
      ];
      for (const [fg, bg, label] of pairs) {
        const ratio = contrast(fg, bg);
        expect(ratio, `${combo} 复习的 ${label} 应 ≥4.5:1，实际 ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
      }
      const want = COLORS[combo];
      expect(body.bg, `${combo} 复习页面底色期望 ${want.bg}，实际：${body.bg}`).toBe(want.bg);
    });
  }
});

test.describe('复习四种宽度无横向溢出且触控达标', () => {
  for (const width of [320, 390, 720, 1440]) {
    for (const { combo, art, theme, scheme } of CASES) {
      test(`${combo} 在 ${width}px 下复习三步无横向溢出且触控目标 ≥44px`, async ({ page }) => {
        await openReview(page, art, theme, scheme, width, 1);
        expect(await overflowAt(page), `${combo} 复习答题页在 ${width}px 下横向溢出`).toEqual([]);
        for (const selector of ['#in', '#qf .btn.primary', '.keys .link']) {
          const box = await page.locator(selector).first().boundingBox();
          expect(box && box.height >= 44, `${combo} 的 ${selector} 触控目标应 ≥44px，实际：${box?.height ?? '缺失'}`).toBeTruthy();
        }

        await submitAnswer(page, WRONG_READING);
        expect(await overflowAt(page), `${combo} 复习判定页在 ${width}px 下横向溢出`).toEqual([]);
        for (const selector of ['.rd-list .icon', '.nav .btn.primary', '.nav .btn']) {
          const box = await page.locator(selector).first().boundingBox();
          expect(box && box.height >= 44, `${combo} 判定页 ${selector} 触控目标应 ≥44px，实际：${box?.height ?? '缺失'}`).toBeTruthy();
        }

        await nextCard(page);
        expect(await overflowAt(page), `${combo} 复习结算页在 ${width}px 下横向溢出`).toEqual([]);
        const doneButton = await page.locator('.nav .btn.primary').first().boundingBox();
        expect(doneButton && doneButton.height >= 44, `${combo} 结算按钮触控目标应 ≥44px，实际：${doneButton?.height ?? '缺失'}`).toBeTruthy();
      });
    }
  }
});
