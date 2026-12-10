import { test, expect, type Page } from '@playwright/test';
import { openApp, settings, setLanguage, STORAGE, type Art } from './helpers/app';
import {
  currentHeadword, deckEntry, reloadApp, startRound, submitAnswer, verdict, WRONG_READING,
} from './helpers/quiz';
import { CASES, contrast, type Theme, type Scheme } from './helpers/four-theme';
import { overflowAt } from './helpers/layout';

/**
 * 判定页复审（#106 / spec #87）：朱印独占右上角、文字判定标签与「誤答」小标签全部删除、
 * 答错时的差异对比成为判定页主信息、ruby 保持 AA 对比。
 *
 * 断言只落在浏览器可见行为与读屏语义：朱印的字形与 `aria-label`、对比块的两行与
 * `<mark>` 差异、对比度与布局；不读令牌名或实现细节。
 */
type Kind = 'ok' | 'bad' | 'skip';

async function openVerdict(
  page: Page, art: Art, theme: Theme, scheme: Scheme, width = 390, kind: Kind = 'ok',
): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  await page.goto('/index.html', { waitUntil: 'load' });
  await page.evaluate(
    ({ art, theme, set, keys }) => {
      localStorage.clear();
      localStorage.setItem(keys.art, JSON.stringify(art));
      localStorage.setItem(keys.theme, JSON.stringify(theme));
      localStorage.setItem(keys.settings, JSON.stringify(set));
    },
    { art, theme, set: settings({ count: 5 }), keys: {
      art: STORAGE.art, theme: STORAGE.theme, settings: STORAGE.settings,
    } },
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

test.describe('朱印独占判定结论（#106）', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：朱印可见并独占结论，文字标签与誤答标签都已删除`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme);
      const seal = page.locator('#app .verdict .seal');
      await expect(seal, `${combo} 判定页应有朱印`).toBeVisible();
      await expect(seal, `${combo} 答对时朱印写「正」`).toHaveText('正');
      // 朱印不再对读屏隐藏：删掉文字标签后它就是判定语义的唯一来源
      await expect(seal, `${combo} 朱印应是带语义的图形`).toHaveAttribute('role', 'img');
      await expect(seal, `${combo} 朱印应对读屏播报「答对了」`).toHaveAttribute('aria-label', '答对了');
      await expect(page.locator('#app .verdict-tag'), `${combo} 文字判定标签已删除`).toHaveCount(0);
      await expect(page.locator('#app .wrong-tag'), `${combo} 誤答标签已删除`).toHaveCount(0);
      // 结论区里只有一个可读的判定结论，不会重复播报
      await expect(page.locator('#app .verdict [role="img"]'), `${combo} 判定块里只有一枚朱印`).toHaveCount(1);
    });
  }

  test('朱印随判定切换正/誤/跳，无障碍名称同步，答对与跳过都没有誤答标签', async ({ page }) => {
    await openVerdict(page, 'paper', 'light', 'light', 390, 'ok');
    await expect(page.locator('#app .verdict .seal')).toHaveText('正');
    await expect(page.locator('#app .verdict .seal')).toHaveAttribute('aria-label', '答对了');
    await expect(page.locator('#app .wrong-tag'), '答对不应显示誤答').toHaveCount(0);

    await openVerdict(page, 'paper', 'light', 'light', 390, 'bad');
    await expect(page.locator('#app .verdict .seal')).toHaveText('誤');
    await expect(page.locator('#app .verdict .seal')).toHaveAttribute('aria-label', '不对');
    await expect(page.locator('#app .wrong-tag'), '答错也不再有誤答小标签').toHaveCount(0);

    await openVerdict(page, 'paper', 'light', 'light', 390, 'skip');
    await expect(page.locator('#app .verdict .seal'), '跳过时朱印应显示「跳」').toHaveText('跳');
    await expect(page.locator('#app .verdict .seal')).toHaveAttribute('aria-label', '已跳过');
  });

  test('朱印的填充方式区分对错：答对实心、答错与跳过都是描边', async ({ page }) => {
    const style = () => page.locator('#app .verdict .seal').evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, shadow: s.boxShadow };
    });

    await openVerdict(page, 'anime', 'light', 'light', 390, 'ok');
    const ok = await style();
    expect(ok.bg, `答对朱印应实心主色，实际：${ok.bg}`).not.toBe('rgba(0, 0, 0, 0)');
    expect(ok.shadow, `答对朱印不应有内描边，实际：${ok.shadow}`).not.toContain('inset');

    await openVerdict(page, 'anime', 'light', 'light', 390, 'bad');
    const bad = await style();
    expect(bad.bg, `答错朱印应描边不填充，实际：${bad.bg}`).toBe('rgba(0, 0, 0, 0)');
    expect(bad.shadow, `答错朱印应有内描边，实际：${bad.shadow}`).toContain('inset');

    await openVerdict(page, 'anime', 'light', 'light', 390, 'skip');
    const skip = await style();
    expect(skip.bg, `跳过朱印应描边不填充，实际：${skip.bg}`).toBe('rgba(0, 0, 0, 0)');
    expect(skip.shadow, `跳过朱印应有内描边，实际：${skip.shadow}`).toContain('inset');
  });

  test('英文界面朱印文案键：OK / X / – 与无障碍名称同步', async ({ page }) => {
    await openVerdict(page, 'anime', 'light', 'light');
    await setLanguage(page, 'en');
    await expect(page.locator('#app .verdict .seal')).toHaveText('OK');
    await expect(page.locator('#app .verdict .seal')).toHaveAttribute('aria-label', 'Correct');

    await openVerdict(page, 'anime', 'light', 'light', 390, 'bad');
    await setLanguage(page, 'en');
    await expect(page.locator('#app .verdict .seal')).toHaveText('X');
    await expect(page.locator('#app .verdict .seal')).toHaveAttribute('aria-label', 'Not quite');

    await openVerdict(page, 'anime', 'light', 'light', 390, 'skip');
    await setLanguage(page, 'en');
    await expect(page.locator('#app .verdict .seal')).toHaveText('–');
    await expect(page.locator('#app .verdict .seal')).toHaveAttribute('aria-label', 'Skipped');
  });
});

test.describe('差异对比是答错判定页的主信息（#106）', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：答错时两行对比与两侧差异标记都可见`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme, 390, 'bad');
      const block = page.locator('#app .diff-compare');
      await expect(block, `${combo} 答错应有差异对比块`).toBeVisible();
      await expect(block.locator('.diff-row'), `${combo} 对比块正好两行`).toHaveCount(2);

      const mine = block.locator('.diff-mine');
      const right = block.locator('.diff-right');
      await expect(mine.locator('.verdict-ans-l'), `${combo} 第一行标签`).toHaveText('你的答案：');
      await expect(right.locator('.verdict-ans-l'), `${combo} 第二行标签取 correctAnswerLabel`)
        .toHaveText('正确读音：');
      await expect(mine.locator('.verdict-ans-v'), `${combo} 第一行是用户输入`).toHaveText(WRONG_READING);
      await expect(right.locator('.verdict-ans-v'), `${combo} 第二行是正确读音`).not.toBeEmpty();

      // 两行都把差异字标出来，且都保留原字符（不因归一化改写文本）
      expect(
        await mine.locator('mark').count(),
        `${combo} 「你的答案」一侧应标出差异`,
      ).toBeGreaterThan(0);
      expect(
        await right.locator('mark').count(),
        `${combo} 「正确读音」一侧也应标出差异`,
      ).toBeGreaterThan(0);
      expect(
        (await mine.locator('.verdict-ans-v').innerText()).replace(/\s/g, ''),
        `${combo} 标记不应改动用户输入`,
      ).toBe(WRONG_READING);

      // 答错时不再重复渲染旧的整行「正确读音：」
      await expect(
        page.locator('#app .answer-side > .readline').filter({ hasText: /正确读音|Readings/ }),
        `${combo} 答错时旧的整行读音不应再出现`,
      ).toHaveCount(0);
    });
  }

  test('答对与跳过不摆空的对比列，仍显示「你的答案」与整行读音', async ({ page }) => {
    await openVerdict(page, 'paper', 'light', 'light', 390, 'ok');
    await expect(page.locator('#app .diff-compare'), '答对时没有差异可对比').toHaveCount(0);
    await expect(page.locator('#app .verdict-body .verdict-ans'), '答对时仍显示你的答案').toBeVisible();
    await expect(
      page.locator('#app .answer-side > .readline').filter({ hasText: /正确读音|Readings/ }),
      '答对时整行读音仍在',
    ).toBeVisible();

    await openVerdict(page, 'paper', 'light', 'light', 390, 'skip');
    await expect(page.locator('#app .diff-compare'), '跳过时没有差异可对比').toHaveCount(0);
    await expect(
      page.locator('#app .answer-side > .readline').filter({ hasText: /正确读音|Readings/ }),
      '跳过时整行读音仍在',
    ).toBeVisible();
  });
});

test.describe('ruby 提亮与对比度（#104 保持）', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：ruby 字号约汉字 40%，计算色在其实际背景上达到 AA 4.5:1`, async ({ page }) => {
      await openVerdict(page, art, theme, scheme);
      const measure = await page.evaluate(() => {
        const rt = document.querySelector('#app .verdict-head rt') as HTMLElement | null;
        if (!rt) return null;
        const cs = (el: Element) => getComputedStyle(el);
        const head = rt.closest('.quiz-head') as HTMLElement;
        const blockBg = cs(head).backgroundColor;
        const verdictBg = cs(document.querySelector('#app .verdict')!).backgroundColor;
        const transparent = (c: string) => c === 'rgba(0, 0, 0, 0)' || c === 'transparent';
        return {
          fg: cs(rt).color,
          bg: transparent(blockBg) ? verdictBg : blockBg,
          base: parseFloat(cs(rt.closest('ruby')!).fontSize),
          rt: parseFloat(cs(rt).fontSize),
          rp: document.querySelectorAll('#app .verdict-head rp').length,
        };
      });
      expect(measure, `${combo} 判定页应有 ruby 假名标注`).not.toBeNull();
      const ratio = measure!.rt / measure!.base;
      expect(ratio, `${combo} rt 字号应约汉字 40%，实际 ${measure!.rt}/${measure!.base}px`).toBeGreaterThan(0.35);
      expect(ratio, `${combo} rt 字号应约汉字 40%，实际 ${measure!.rt}/${measure!.base}px`).toBeLessThan(0.45);
      expect(measure!.rp, `${combo} ruby 应保留 <rp> 退化括号`).toBe(2);
      const cr = contrast(measure!.fg, measure!.bg);
      expect(cr, `${combo} ruby ${measure!.fg} 在 ${measure!.bg} 上应 ≥4.5:1，实际 ${cr.toFixed(2)}:1`)
        .toBeGreaterThanOrEqual(4.5);
    });
  }
});

test.describe('朱印独占后布局不破版（#106）', () => {
  for (const width of [320, 390, 1440]) {
    test(`${width}px：判定页朱印与差异对比都可见且无横向溢出`, async ({ page }) => {
      await openVerdict(page, 'paper', 'light', 'light', width, 'bad');
      await expect(page.locator('#app .verdict .seal')).toBeVisible();
      await expect(page.locator('#app .verdict .seal')).toHaveText('誤');
      await expect(page.locator('#app .diff-compare')).toBeVisible();
      await expect(page.locator('#app .diff-compare .diff-row')).toHaveCount(2);
      await expect(page.locator('#app .verdict-tag')).toHaveCount(0);
      await expect(page.locator('#app .wrong-tag')).toHaveCount(0);
      expect(await overflowAt(page), `${width}px 判定页不应横向溢出`).toEqual([]);
    });
  }
});
