import { expect, type Locator, type Page } from '@playwright/test';
import { readStored, STORAGE } from './app';

/**
 * 错词复习的对外契约（#37 首次答错建卡）：
 * - 统计视图最上方是复习入口卡 `[data-review="entry"]`，标题 `#review-title`，
 *   待复习数量徽标 `[data-review="due"]`，入口按钮 `[data-act="review-start"]`
 * - 数量为 0 时按钮禁用并显示空态文案；数量口径只认调度卡里 `due <= 现在` 的条数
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
