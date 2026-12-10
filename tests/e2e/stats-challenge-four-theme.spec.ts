import { test, expect, type Page } from '@playwright/test';
import { deckKey, openApp, seedV2Part, settings, STORAGE, tally, type Art } from './helpers/app';
import { openStats, statValue, statsNumbers } from './helpers/stats';
import { deckWords, reloadApp } from './helpers/quiz';
import { overflowAt } from './helpers/layout';
import { fsrsCard, fsrsWith, reviewBack, reviewEntry, reviewProgress, startReview } from './helpers/review';
import {
  challenge, challengeEntry, challengeForm, challengeNumbers, challengeSubmit,
  expectChallengeDone, expectChallengeForm, remainingTime, secondsOf, startChallenge,
} from './helpers/challenge';
import { CASES, COLORS, contrast, type Theme, type Scheme } from './helpers/four-theme';

/**
 * 统计页与自由挑战页四组合迁移的浏览器验收（工单 06）。
 * 断言只落在用户可见的计算色值、布局与操作路径；不读令牌名或内部实现。
 */

type StatsColors = {
  bodyBg: string; cardBg: string; badgeBg: string; badgeInk: string;
  chartKey: string; chartVal: string; chartTrack: string;
  tableHead: string; tableBody: string; reviewCount: string; searchBorder: string;
};

async function statsColors(page: Page): Promise<StatsColors> {
  return page.evaluate(() => {
    const style = (selector: string) => {
      const el = document.querySelector('#stats ' + selector);
      if (!el) throw new Error(`统计页缺少元素：${selector}`);
      return getComputedStyle(el);
    };
    return {
      bodyBg: getComputedStyle(document.body).backgroundColor,
      cardBg: style('.cards .card').backgroundColor,
      badgeBg: style('[data-review="due"]').backgroundColor,
      badgeInk: style('[data-review="due"]').color,
      chartKey: style('.chart-key').color,
      chartVal: style('.chart-val').color,
      chartTrack: style('.chart-track').backgroundColor,
      tableHead: style('.tbl thead th').color,
      tableBody: style('.tbl tbody th').color,
      reviewCount: style('.review-group-count').backgroundColor,
      searchBorder: style('#stats-search').borderTopColor,
    };
  });
}

async function openOnStats(page: Page, art: Art, theme: Theme, scheme: Scheme, width = 1440): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  await openApp(page, {
    storage: {
      [STORAGE.settings]: settings({ count: 5 }),
      [STORAGE.art]: art,
      [STORAGE.theme]: theme,
      [STORAGE.stats]: {
        v: 2, n: 4, ok: 3,
        w: { '日本語': { ok: 3, bad: 1, last: 'ok', streak: 1 } },
      },
    },
  });
  await openStats(page);
}

test.describe('统计页四组合色值', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：复习入口、条形图与表格取修正后色值`, async ({ page }) => {
      await openOnStats(page, art, theme, scheme);
      const want = COLORS[combo];
      const actual = await statsColors(page);
      const expected: StatsColors = {
        bodyBg: want.bg,
        cardBg: want.card,
        badgeBg: want.primary,
        badgeInk: want.onPrimary,
        chartKey: want.soft,
        chartVal: want.soft,
        chartTrack: want.outline,
        tableHead: want.soft,
        tableBody: want.ink,
        reviewCount: want.outline,
        searchBorder: want.outline,
      };
      for (const key of Object.keys(expected) as (keyof StatsColors)[]) {
        expect(
          actual[key],
          `${combo} 的 ${key} 期望 ${expected[key]}，实际：${actual[key]}`,
        ).toBe(expected[key]);
      }

      const pairs: [string, string, string][] = [
        [actual.chartKey, actual.cardBg, '条形图标签/卡片表面'],
        [actual.chartVal, actual.cardBg, '百分比文字/卡片表面'],
        [actual.tableHead, actual.cardBg, '表头文字/卡片表面'],
        [actual.tableBody, actual.cardBg, '词条文字/卡片表面'],
        [actual.badgeInk, actual.badgeBg, '徽标数字/徽标底色'],
      ];
      for (const [fg, bg, label] of pairs) {
        const ratio = contrast(fg, bg);
        expect(ratio, `${combo} 的 ${label} 应 ≥4.5:1，实际 ${ratio.toFixed(2)}:1（${fg} / ${bg}）`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});

type ChallengeColors = {
  bodyBg: string; legend: string; checkbox: string; numBg: string; numBorder: string;
  disabledBg: string; disabledColor: string; hint: string; doneCardBg: string;
};

async function challengeColors(page: Page): Promise<ChallengeColors> {
  return page.evaluate(() => {
    const form = document.querySelector('#ch-opts');
    const formStyle = (selector: string): CSSStyleDeclaration | null => {
      const el = form?.querySelector(selector);
      return el ? getComputedStyle(el) : null;
    };
    const done = document.querySelector('#ch-done .card');
    return {
      bodyBg: getComputedStyle(document.body).backgroundColor,
      legend: formStyle('legend')?.color ?? '',
      checkbox: formStyle('[name="countOn"]')?.accentColor ?? '',
      numBg: formStyle('input.num')?.backgroundColor ?? '',
      numBorder: formStyle('input.num')?.borderTopColor ?? '',
      // 未勾选的时长输入框：禁用态取灰底 + 弱化文字（#94）
      disabledBg: formStyle('input[name="timeMin"]:disabled')?.backgroundColor ?? '',
      disabledColor: formStyle('input[name="timeMin"]:disabled')?.color ?? '',
      hint: formStyle('.hint')?.color ?? '',
      doneCardBg: done ? getComputedStyle(done).backgroundColor : '',
    };
  });
}

async function openOnChallenge(page: Page, art: Art, theme: Theme, scheme: Scheme, width = 1440): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  await openApp(page, {
    storage: {
      [STORAGE.settings]: settings({ count: 5 }),
      [STORAGE.art]: art,
      [STORAGE.theme]: theme,
      [STORAGE.challenge]: challenge({ countN: 1, timeOn: false }),
    },
  });
  await expectChallengeForm(page);
}

test.describe('自由挑战页四组合色值与背景', () => {
  for (const { combo, art, theme, scheme } of CASES) {
    test(`${combo}：设置、计时文字与结算卡片取修正后色值`, async ({ page }) => {
      await openOnChallenge(page, art, theme, scheme);
      const want = COLORS[combo];
      const before = await challengeColors(page);
      const expected: ChallengeColors = {
        bodyBg: want.bg,
        legend: want.primary,
        checkbox: want.primary,
        numBg: want.card,
        numBorder: want.outline,
        disabledBg: want.bg,
        disabledColor: want.soft,
        hint: want.soft,
        // 结算页的卡片在动手前还不存在，单独在下面断言
        doneCardBg: before.doneCardBg,
      };
      for (const key of ['bodyBg', 'legend', 'checkbox', 'numBg', 'numBorder', 'disabledBg', 'disabledColor', 'hint'] as const) {
        expect(
          before[key],
          `${combo} 的 ${key} 期望 ${expected[key]}，实际：${before[key]}`,
        ).toBe(expected[key]);
      }

      await startChallenge(page);
      const timer = page.locator('#app [data-chal="remaining"]');
      await expect(timer, `${combo} 未设时间条件时不该显示计时器`).toHaveCount(0);
      await challengeSubmit(page, '一定不是读音');
      await expectChallengeDone(page);
      const after = await challengeColors(page);
      expect(
        after.doneCardBg,
        `${combo} 结算卡片表面期望 ${want.card}，实际：${after.doneCardBg}`,
      ).toBe(want.card);
    });
  }

  for (const { combo, art, theme, scheme } of CASES.filter((c) => c.combo.startsWith('anime'))) {
    test(`${combo}：统计与自由挑战页不出现背景立绘`, async ({ page }) => {
      await openOnStats(page, art, theme, scheme);
      const statsImage = await page.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage);
      expect(statsImage, `${combo} 统计页不应有背景立绘，实际：${statsImage}`).toBe('none');

      await openOnChallenge(page, art, theme, scheme);
      const challengeImage = await page.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage);
      expect(challengeImage, `${combo} 自由挑战页不应有背景立绘，实际：${challengeImage}`).toBe('none');
    });
  }
});

test('自由挑战的设置、计时与结束路径保持原有布局', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await openApp(page, {
    storage: {
      [STORAGE.settings]: settings({ count: 5 }),
      [STORAGE.art]: 'anime',
      [STORAGE.theme]: 'light',
      [STORAGE.challenge]: challenge({ countN: 5, timeOn: true, timeSec: 60 }),
    },
  });
  await expectChallengeForm(page);
  await expect(page.locator('#ch-opts label.ch-cond'), '自由挑战仍应有三行结束条件').toHaveCount(3);
  for (const name of ['countOn', 'countN', 'timeOn', 'timeMin', 'accOn', 'accPct'] as const) {
    await expect(challengeForm(page, name), `结束条件控件 ${name} 应仍可见`).toBeVisible();
  }
  await expect(challengeEntry(page), '开始按钮应仍可见').toBeVisible();

  await startChallenge(page);
  await expect(page.locator('#app [data-chal="progress"]'), '答题中仍显示已答进度').toBeVisible();
  await expect(page.locator('#in'), '答题中仍显示输入框').toBeVisible();
  const timer = page.locator('#app [data-chal="remaining"]');
  await expect(timer, '设了时间条件时仍显示剩余时间').toBeVisible();
  const before = secondsOf((await timer.innerText()).trim());
  await expect
    .poll(async () => secondsOf((await timer.innerText()).trim()), {
      message: `剩余时间应从 ${before} 秒继续递减`,
      timeout: 5000,
    })
    .toBeLessThan(before);
  await expect(page.locator('#app [data-act="ch-end"]'), '仍可随时手动结束挑战').toBeVisible();
  await page.locator('#app [data-act="ch-end"]').click();
  await expectChallengeDone(page);
  const nums = await challengeNumbers(page);
  expect(nums.total, `手动结束后的题数应为 0，实际：${nums.total}`).toBe('0');
});

test.describe('累计统计的可见性与复习入口', () => {
  test('窄屏顶栏隐藏累计统计，统计页仍可查；宽屏顶栏仍显示', async ({ page }) => {
    await openOnStats(page, 'anime', 'light', 'light', 390);
    await expect(tally(page), '窄屏顶栏累计统计应隐藏').toBeHidden();
    expect(await statValue(page, 'total'), '统计页仍应显示累计题数').toBe('4');
    expect(await statValue(page, 'correct'), '统计页仍应显示答对题数').toBe('3');
    const nums = await statsNumbers(page);
    expect(nums.accuracy, '统计页仍应显示累计正确率').toBe('75%');

    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(tally(page), '宽屏顶栏累计统计应重新显示').toBeVisible();
    expect(await tally(page).innerText(), '顶栏累计统计应与统计页同源').toContain('4');
  });

  test('复习入口仍可进入复习流程并返回统计', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings({ count: 5 }),
        [STORAGE.art]: 'paper',
        [STORAGE.theme]: 'light',
      },
    });
    const [word] = await deckWords(page, 1);
    await seedV2Part(page, { stats: null, fsrs: fsrsWith({ [deckKey(word)]: fsrsCard() }), session: null });
    await reloadApp(page);
    await openStats(page);
    await expect(reviewEntry(page), '统计页应保留复习入口').toBeVisible();

    await startReview(page);
    expect(await reviewProgress(page), '复习入口应仍能进入复习答题').toEqual({ done: 0, total: 1 });
    await reviewBack(page);
    await expect(reviewEntry(page), '复习结束后应回到统计页').toBeVisible();
  });
});

test.describe('四种宽度无横向溢出', () => {
  for (const width of [320, 390, 720, 1440]) {
    for (const { combo, art, theme, scheme } of CASES) {
      test(`${combo} 在 ${width}px 下统计与自由挑战都不横向溢出`, async ({ page }) => {
        await openOnStats(page, art, theme, scheme, width);
        expect(await overflowAt(page), `${combo} 统计页在 ${width}px 下横向溢出`).toEqual([]);

        await openOnChallenge(page, art, theme, scheme, width);
        expect(await overflowAt(page), `${combo} 自由挑战页在 ${width}px 下横向溢出`).toEqual([]);
      });
    }
  }
});
