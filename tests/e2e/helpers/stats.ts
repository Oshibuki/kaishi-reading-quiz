import { expect, type Locator, type Page } from '@playwright/test';
import {
  STORAGE,
  deckKey,
  v2Stats,
  type StoredStats,
  type WordStats,
} from './app';
import { gotoView } from './nav';

/**
 * 统计页的对外契约：
 * - 唯一的入口是顶部导航项「统计」（`gotoView(page, 'stats')`），页内没有入口也没有返回按钮
 * - 数字用 `[data-stat="名字"]` 标出名字，测试只按名字读数
 */
export type StatName =
  | 'total'
  | 'correct'
  | 'accuracy'
  | 'round-total'
  | 'round-first-ok'
  | 'round-skip'
  | 'round-redo';

/** 统计页可见。 */
export async function expectStats(page: Page): Promise<void> {
  await expect(page.locator('#stats'), '应进入统计页').toBeVisible();
}

/**
 * 条形图里的一根条：名字（`ok` / `bad`）、当前语言的标签、条宽与百分比文字。
 *
 * 条形图是纯 HTML/CSS，宽度写在条元素的行内样式上，测试只按名字读数。
 */
export type ChartBar = { name: string; label: string; width: string; value: string };

/** 统计页条形图当前显示的各根条（按显示顺序）。 */
export async function chartBars(page: Page): Promise<ChartBar[]> {
  await expect(page.locator('#stats [data-chart="accuracy"]'), '统计页应有正确率条形图').toBeVisible();
  return page.$$eval('#stats [data-chart-bar]', (bars) =>
    bars.map((bar) => {
      const root = bar.closest('[data-chart]') as HTMLElement;
      const name = bar.getAttribute('data-chart-bar') ?? '';
      const label = root.querySelector(`[data-chart-label="${name}"]`)?.textContent ?? '';
      const value = root.querySelector(`[data-chart-value="${name}"]`)?.textContent ?? '';
      return {
        name,
        label: label.trim(),
        width: (bar as HTMLElement).style.width,
        value: value.trim(),
      };
    }),
  );
}

/** 某个数字卡片的元素。 */
export function statValueEl(page: Page, name: StatName): Locator {
  return page.locator(`#stats [data-stat="${name}"]`);
}

/** 读取某个数字卡片上的文字。 */
export async function statValue(page: Page, name: StatName): Promise<string> {
  const el = statValueEl(page, name);
  await expect(el, `统计页应显示 ${name}`).toBeVisible();
  return (await el.innerText()).trim();
}

/** 统计页上的全部数字，一次读齐。 */
export async function statsNumbers(page: Page): Promise<Record<StatName, string>> {
  const names: StatName[] = [
    'total',
    'correct',
    'accuracy',
    'round-total',
    'round-first-ok',
    'round-skip',
    'round-redo',
  ];
  const out = {} as Record<StatName, string>;
  for (const name of names) out[name] = await statValue(page, name);
  return out;
}

/** 点导航项「统计」进入统计视图。 */
export async function openStats(page: Page): Promise<void> {
  await gotoView(page, 'stats');
  await expectStats(page);
}

/** 统计页词条列表里当前显示的词头（按显示顺序）。 */
export async function listWords(page: Page): Promise<string[]> {
  const cells = page.locator('#stats tbody tr th[lang="ja"], #stats tbody tr td[lang="ja"]');
  // 词条列带假名 ruby（§4.6.4）：词头文本不含假名与 <rp> 退化括号
  return cells.evaluateAll((els) =>
    els.map((el) => {
      const clone = el.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('rt, rp').forEach((n) => n.remove());
      return (clone.textContent ?? '').trim();
    }),
  );
}

/** 词条掌握度的四个数字/结果，对应表格里的 `[data-mastery="名字"]`。 */
export type MasteryName = 'ok' | 'bad' | 'last' | 'streak';

/** 掌握度表格里的一行：词头加上四个掌握度单元格的文字。 */
export type MasteryRow = { word: string } & Record<MasteryName, string>;

/**
 * 掌握度表格当前显示的所有行（按显示顺序）。
 *
 * 单元格用 `data-mastery` 标名，测试只按名字读数，不依赖列序。
 */
export async function masteryRows(page: Page): Promise<MasteryRow[]> {
  return page.$$eval('#stats tbody tr', (rows) =>
    rows.map((row) => {
      // 读数时去掉装饰节点（aria-hidden 的 ✓/✗ 图标）：契约是「最近结果」的文字标签
      const cell = (name: string): string => {
        const el = row.querySelector(`[data-mastery="${name}"]`);
        if (!el) return '';
        const clone = el.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
        return (clone.textContent ?? '').trim();
      };
      // 词条单元格带 ruby：词头文本只取假名之外的部分
      const wordEl = row.querySelector('[lang="ja"]');
      let word = '';
      if (wordEl) {
        const clone = wordEl.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('rt, rp').forEach((n) => n.remove());
        word = (clone.textContent ?? '').trim();
      }
      return {
        word,
        ok: cell('ok'),
        bad: cell('bad'),
        last: cell('last'),
        streak: cell('streak'),
      };
    }),
  );
}

/** 掌握度表格的表头文字（按列序）。 */
export async function listHeaders(page: Page): Promise<string[]> {
  const headers = page.locator('#stats thead th');
  return (await headers.allInnerTexts()).map((text) => text.trim());
}

/** 打开清空统计的入口。 */
export function clearStatsButton(page: Page): Locator {
  return page.locator('[data-act="stats-clear"]');
}

/** 二次确认里的「确认清空」。 */
export function clearConfirmButton(page: Page): Locator {
  return page.locator('[data-act="stats-clear-confirm"]');
}

/** 二次确认里的「取消」。 */
export function clearCancelButton(page: Page): Locator {
  return page.locator('[data-act="stats-clear-cancel"]');
}

/** 点开清空统计，等待二次确认出现。 */
export async function askClearStats(page: Page): Promise<void> {
  await clearStatsButton(page).click();
  await expect(clearConfirmButton(page), '清空统计需要二次确认').toBeVisible();
}

/** 点开清空统计并确认。 */
export async function clearStats(page: Page): Promise<void> {
  await askClearStats(page);
  await clearConfirmButton(page).click();
  await expect(clearConfirmButton(page), '确认后确认区应消失').toHaveCount(0);
}

/** 某个词条当前的掌握度，直接读 kaishi-v2 里按复合身份记的那条记录；没有记录时为 undefined。 */
export async function storedMastery(
  page: Page,
  word: string,
): Promise<WordStats | undefined> {
  const stats = await v2Stats(page);
  const rec = stats?.w[deckKey(word)];
  return typeof rec === 'number' ? { ok: rec, bad: 0 } : (rec as WordStats | undefined);
}

/** 统计页的搜索框。 */
export function searchBox(page: Page): Locator {
  return page.locator('#stats-search');
}

/** 在统计页的搜索框里输入（输入即过滤，不需要提交）。 */
export async function searchWords(page: Page, text: string): Promise<void> {
  const box = searchBox(page);
  await expect(box, '统计页应有搜索框').toBeVisible();
  await box.fill(text);
}

/** 翻页按钮。 */
export function pagerButton(page: Page, direction: 'prev' | 'next'): Locator {
  return page.locator(`[data-act="stats-${direction}"]`);
}

/** 页码状态文字（例如「第 1 / 2 页」）。 */
export function pagerStatus(page: Page): Locator {
  return page.locator('#stats-pager-status');
}
