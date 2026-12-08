import { expect, type Locator, type Page } from '@playwright/test';
import { readStored, STORAGE } from './app';
import { expectQuiz } from './quiz';
import { expectStats } from './stats';

/**
 * 错词复习的对外契约：
 * - 统计视图最上方是复习入口卡 `[data-review="entry"]`，标题 `#review-title`，
 *   待复习数量徽标 `[data-review="due"]`，入口按钮 `[data-act="review-start"]`
 * - 数量为 0 时按钮禁用并显示空态文案；数量口径只认调度卡里 `due <= 现在` 的条数
 * - 点「开始复习」进入复习答题页：它是统计视图内的模式（导航仍停在「统计」），
 *   只出到期的词条，进度标成 `[data-review="progress"]` 的「复习 N/M」
 * - 判定页在印章下方多一行 `[data-review="next"]`：「下次再见约 N 天」
 * - 「返回统计」是 `[data-act="review-back"]`，结束复习回到统计视图
 * - 调度卡按规范词头存在 `STORAGE.fsrs`（`kaishi-fsrs`）里，日期是 epoch 毫秒
 *
 * 用例只断言这些外部行为，不读页面内部的卡片变量。
 */

/** `kaishi-fsrs` 里的一张调度卡（日期为 epoch 毫秒；读取兼容 ISO 字符串的是页面）。 */
export type StoredCard = {
  due: number | string;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  state: number;
  last_review: number | string | null;
};

export type StoredFsrs = {
  v: number;
  cards: Record<string, StoredCard>;
};

/** 空卡表：还没有任何错词时的调度状态。 */
export const EMPTY_FSRS: StoredFsrs = { v: 1, cards: {} };

/** FSRS 的状态名（与 ts-fsrs 的 `State` 枚举一致），用来读卡时给断言一个可读的名字。 */
export const FSRS_STATE = {
  New: 0,
  Learning: 1,
  Review: 2,
  Relearning: 3,
} as const;

/** 统计视图最上方的复习入口卡。 */
export function reviewEntry(page: Page): Locator {
  return page.locator('#stats [data-review="entry"]');
}

/** 入口卡上的待复习数量徽标。 */
export function dueBadge(page: Page): Locator {
  return page.locator('[data-review="due"]');
}

/** 入口卡上的「开始复习」按钮。 */
export function reviewStartButton(page: Page): Locator {
  return page.locator('[data-act="review-start"]');
}

/** 徽标上显示的待复习数量（读成数字，附带原文）。 */
export async function dueCount(page: Page): Promise<number> {
  const text = (await dueBadge(page).innerText()).trim();
  expect(text, `待复习数量徽标应是数字，实际：${text}`).toMatch(/^\d+$/);
  return Number(text);
}

/** 读取整个调度状态；没有这条键时为 null。 */
export async function storedFsrs(page: Page): Promise<StoredFsrs | null> {
  return readStored<StoredFsrs>(page, STORAGE.fsrs);
}

/** 调度状态里的卡，按词头索引；没有建过卡时为 null。 */
export async function storedCards(page: Page): Promise<Record<string, StoredCard> | null> {
  const state = await storedFsrs(page);
  return state ? state.cards : null;
}

/** 卡上的到期时间读成毫秒（页面写的是数字；旧数据可能是 ISO 字符串）。 */
export function dueMs(card: StoredCard): number {
  const ms = typeof card.due === 'number' ? card.due : Date.parse(String(card.due));
  expect(Number.isFinite(ms), `卡的 due 应能读成时间，实际：${String(card.due)}`).toBe(true);
  return ms;
}

// ---- 预置调度卡

/** 一张合法的调度卡：默认按「学习中（Learning）」的一张新错词，due 已经过去 1 秒。 */
export function fsrsCard(overrides: Partial<StoredCard> = {}): StoredCard {
  const oneDay = 86_400_000;
  return {
    due: Date.now() - 1_000,
    stability: 3,
    difficulty: 5,
    elapsed_days: 1,
    scheduled_days: 0,
    learning_steps: 0,
    reps: 1,
    lapses: 0,
    state: FSRS_STATE.Learning,
    last_review: Date.now() - oneDay,
    ...overrides,
  };
}

/** 还没到期的卡：明天才该复习，不该进本次复习的题目池。 */
export function laterCard(overrides: Partial<StoredCard> = {}): StoredCard {
  return fsrsCard({ due: Date.now() + 86_400_000, ...overrides });
}

/** `kaishi-fsrs` 的完整存储值：按规范词头给好每张卡。 */
export function fsrsWith(cards: Record<string, StoredCard>): StoredFsrs {
  return { v: 1, cards };
}

// ---- 复习答题链路

/** 复习答题页的进度，读成 `{done, total}`（「复习 N/M」/ `Review {done}/{total}`）。 */
export async function reviewProgress(page: Page): Promise<{ done: number; total: number }> {
  const box = page.locator('[data-review="progress"]');
  await expect(box, '复习答题页应显示复习进度').toBeVisible();
  const text = (await box.innerText()).trim();
  const match =
    text.match(/复习\s*(\d+)\s*\/\s*(\d+)/) ?? text.match(/Review\s+(\d+)\s*\/\s*(\d+)/);
  expect(match, `复习进度文案不符合预期：${text}`).not.toBeNull();
  return { done: Number(match![1]), total: Number(match![2]) };
}

/** 判定页「下次再见约 N 天」里的天数。 */
export async function reviewNextDays(page: Page): Promise<number> {
  const box = page.locator('[data-review="next"]');
  await expect(box, '复习判定页应显示下次再见时间').toBeVisible();
  const text = (await box.innerText()).trim();
  const match =
    text.match(/下次再见约\s*(\d+)\s*天/) ?? text.match(/See you again in about\s*(\d+)\s*days?/);
  expect(match, `下次再见文案不符合预期：${text}`).not.toBeNull();
  return Number(match![1]);
}

/** 点「开始复习」并等待进入复习答题页。 */
export async function startReview(page: Page): Promise<void> {
  await reviewStartButton(page).click();
  await expectQuiz(page);
}

/** 复习页与复习结算页上的「返回统计」。 */
export function reviewBackButton(page: Page): Locator {
  return page.locator('[data-act="review-back"]');
}

/** 结束复习、回到统计视图，等统计页渲染出来。 */
export async function reviewBack(page: Page): Promise<void> {
  await reviewBackButton(page).click();
  await expectStats(page);
}

/**
 * 复习结算页的答对/答错数。契约 §2.5 的摘要只报「答对 K 条，答错 B 条」，不再报总题数；
 * 复习没有跳过，本次总条数就是两者之和，仍由页面可见数字推得，不读会话内部状态。
 */
export async function reviewDoneNumbers(
  page: Page,
): Promise<{ total: number; ok: number; bad: number }> {
  await expect(page.locator('#app h2.head'), '复习结束后应显示复习结算页').toHaveText(
    /复习完成|Review complete/,
  );
  const text = (await page.locator('#app .lede').first().innerText()).trim();
  const match =
    text.match(/答对\s*(\d+)\s*条，答错\s*(\d+)\s*条/) ??
    text.match(/(\d+)\s+correct,\s*(\d+)\s+wrong/);
  expect(match, `复习结算文案不符合预期：${text}`).not.toBeNull();
  const ok = Number(match![1]), bad = Number(match![2]);
  return { total: ok + bad, ok, bad };
}

/**
 * 读屏播报区 `#live` 的当前文案（视觉上隐藏，只给读屏）。
 *
 * 待复习数量的变化、复习开始与复习结束都只改这行文字、不动页面，所以要断言可观察的播报文本。
 * 用 `textContent` 而不是 `innerText`：`.sr-only` 被裁到 1px，`innerText` 会受渲染状态影响。
 */
export async function liveAnnouncement(page: Page): Promise<string> {
  const text = await page.locator('#live').textContent();
  return (text ?? '').trim();
}
