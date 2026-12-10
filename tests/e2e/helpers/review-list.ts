import { expect, type Locator, type Page } from '@playwright/test';
import { FSRS_STATE, fsrsCard, type StoredCard } from './review';

/**
 * 待复习清单（分组）的对外契约：
 * - 清单卡在统计视图的复习入口卡下方：`#stats [data-review="list"]`
 * - 四组固定顺序 `New` → `Learning` → `Review` → `Relearning`，每组是一个原生
 *   `<details data-review-group="New">`，标题是 `<summary>`，计数标在
 *   `[data-review-group-count="New"]` 上
 * - 词条行的播放按钮是 `[data-act="rev-play"][data-w="规范词头"]`
 *
 * 用例只断言这些外部行为（分组、计数、折叠、词条），不读页面内部的卡片变量。
 */

/** 四组的稳定标识，顺序就是页面上渲染的顺序。 */
export const REVIEW_GROUPS = ['New', 'Learning', 'Review', 'Relearning'] as const;

export type ReviewGroup = (typeof REVIEW_GROUPS)[number];

/** 中文界面下四组的组名（术语见 GLOSSARY：错词 / 复习 / 待复习清单）。 */
export const GROUP_ZH: Record<ReviewGroup, string> = {
  New: '待复习',
  Learning: '学习中',
  Review: '已稳定',
  Relearning: '需重学',
};

/** 英文界面下四组的组名（沿用 FSRS 的调度状态名）。 */
export const GROUP_EN: Record<ReviewGroup, string> = {
  New: 'New',
  Learning: 'Learning',
  Review: 'Review',
  Relearning: 'Relearning',
};

/** 待复习清单卡。 */
export function reviewList(page: Page): Locator {
  return page.locator('#stats [data-review="list"]');
}

/** 某一组（`<details>`）。 */
export function reviewGroup(page: Page, group: ReviewGroup): Locator {
  return reviewList(page).locator(`[data-review-group="${group}"]`);
}

/** 某一组的标题行（`<summary>`，点击可折叠/展开）。 */
export function reviewGroupSummary(page: Page, group: ReviewGroup): Locator {
  return reviewGroup(page, group).locator('summary');
}

/** 某一组的计数。 */
export function reviewGroupCount(page: Page, group: ReviewGroup): Locator {
  return reviewGroup(page, group).locator(`[data-review-group-count="${group}"]`);
}

/** 清单上四组按渲染顺序的组名。 */
export async function reviewGroupOrder(page: Page): Promise<string[]> {
  return reviewList(page)
    .locator('[data-review-group]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-review-group') ?? ''));
}

/** 某一组里显示的词头（按显示顺序；ruby 的假名与退化括号不计入词头文本）。 */
export async function reviewGroupWords(page: Page, group: ReviewGroup): Promise<string[]> {
  const cells = reviewGroup(page, group).locator('[data-review-word]');
  return cells.evaluateAll((els) =>
    els.map((el) => {
      const clone = el.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('rt, rp').forEach((n) => n.remove());
      return (clone.textContent ?? '').trim();
    }),
  );
}

/**
 * 某一组里某个词条的假名标注（§4.6.3）：词条行用 `<ruby>` 把假名标在汉字上方，
 * 返回该词行内的 `rt` 文本；纯假名词头不加 ruby（重复标注没有意义），此时为 null。
 */
export async function reviewGroupRuby(page: Page, word: string): Promise<string | null> {
  const rt = reviewList(page)
    .locator(`[data-review-word="${word}"] ruby rt`)
    .first();
  return (await rt.count()) === 0 ? null : (await rt.innerText()).trim();
}

/** 某一组里某个词条的播放按钮。 */
export function reviewPlayButton(page: Page, word: string): Locator {
  return reviewList(page).locator(`[data-act="rev-play"][data-w="${word}"]`);
}

/**
 * 清单里某条词头的到期标记（「已到期 N 天」/「已到期」）。
 *
 * 文案只由卡的 `due` 决定：过去一整天以上给出向下取整的天数，不足一天只说已到期。
 */
export function reviewDueLabel(page: Page, word: string): Locator {
  return reviewList(page).locator(`[data-review-due="${word}"]`);
}

/**
 * 造一张调度卡：只有 `state` 与 `due` 参与本工单的断言，其余字段沿用 `fsrsCard` 的基线。
 *
 * `due` 传 epoch 毫秒；`due <= 现在` 就是「到期」，与入口徽标同一口径。
 * `Relearning` 的卡按语义补一次遗忘次数（`lapses`），其余状态没有这个含义。
 */
export function scheduleCard(state: number, due: number): StoredCard {
  return fsrsCard({ state, due, lapses: state === FSRS_STATE.Relearning ? 1 : 0 });
}
