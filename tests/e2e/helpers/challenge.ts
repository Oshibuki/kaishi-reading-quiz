import { expect, type Locator, type Page } from '@playwright/test';
import { acceptedReadings, currentHeadword, WRONG_READING } from './quiz';
import { gotoView } from './nav';

/**
 * 自由挑战的对外契约：
 * - 自由挑战是顶级视图之一，条件是 `#ch-opts` 表单，开始按钮是 `[data-act="ch-start"]`
 * - 答题中 `[data-chal="progress"]` 给出本次已答题数与答对数，
 *   设了时间条件时 `[data-chal="remaining"]` 给出剩余时间（mm:ss）
 * - 结算页是 `#ch-done`，数字用 `[data-chal="名字"]` 标出，测试只按名字读数
 * - 结束条件设置存在 `STORAGE.challenge`（见 helpers/app）
 */

export type ChallengeSettings = {
  /** 题数条件：答满 countN 题结束。 */
  countOn: boolean;
  countN: number;
  /** 时间条件：从开始计时，到达 timeSec 秒结束。 */
  timeOn: boolean;
  timeSec: number;
  /** 正确率条件：本次挑战正确率达到 accPct 结束。 */
  accOn: boolean;
  accPct: number;
};

/** 测试里预置用的基线条件：只按题数结束，避免依赖真实时间。 */
export const BASE_CHALLENGE: ChallengeSettings = {
  countOn: true,
  countN: 5,
  timeOn: false,
  timeSec: 300,
  accOn: false,
  accPct: 90,
};

/** 在基线条件上覆盖若干项。 */
export function challenge(overrides: Partial<ChallengeSettings> = {}): ChallengeSettings {
  return { ...BASE_CHALLENGE, ...overrides };
}

/** 自由挑战视图里的开始按钮。 */
export function challengeEntry(page: Page): Locator {
  return page.locator('#ch-opts [data-act="ch-start"]');
}

/** 自由挑战条件表单里的某个控件。 */
export function challengeForm(page: Page, name: keyof ChallengeSettings | 'timeMin'): Locator {
  return page.locator(`#ch-opts [name="${name}"]`);
}

/** 切到「自由挑战」视图，断言结束条件表单与开始按钮都在。 */
export async function expectChallengeForm(page: Page): Promise<void> {
  await gotoView(page, 'challenge');
  await expect(page.locator('#ch-opts'), '自由挑战视图应有结束条件设置表单').toBeVisible();
  await expect(challengeEntry(page), '自由挑战视图应有开始按钮').toBeVisible();
}

/** 切到「自由挑战」视图并开始挑战，等待进入连续答题。 */
export async function startChallenge(page: Page): Promise<void> {
  await gotoView(page, 'challenge');
  await challengeEntry(page).click();
  await expectChallengeQuiz(page);
}

/** 处于自由挑战答题状态。 */
export async function expectChallengeQuiz(page: Page): Promise<void> {
  await expect(page.locator('#app [data-chal="progress"]'), '应进入自由挑战答题状态').toBeVisible();
  await expect(page.locator('#in'), '挑战答题应显示输入框').toBeVisible();
}

/** 处于自由挑战结算页。 */
export async function expectChallengeDone(page: Page): Promise<void> {
  await expect(page.locator('#ch-done'), '应显示自由挑战结算页').toBeVisible();
}

export type ChallengeProgress = { answered: number; correct: number };

/** 挑战中的进度（已答几题、答对几题）；中英文界面都支持。 */
export async function challengeProgress(page: Page): Promise<ChallengeProgress> {
  const text = await page.locator('#app [data-chal="progress"]').innerText();
  const match =
    text.match(/已答\s*(\d+)\s*题[^\d]*(\d+)\s*题/) ??
    text.match(/Answered\s*(\d+)[^\d]*correct\s*(\d+)/i);
  expect(match, `挑战进度文案不符合预期：${text}`).not.toBeNull();
  return { answered: Number(match![1]), correct: Number(match![2]) };
}

export type ChallengeNumbers = {
  total: string;
  ok: string;
  bad: string;
  skip: string;
  accuracy: string;
  elapsed: string;
};

/** 结算页上的本次挑战统计，一次读齐。 */
export async function challengeNumbers(page: Page): Promise<ChallengeNumbers> {
  const read = async (name: string): Promise<string> => {
    const el = page.locator(`#ch-done [data-chal="${name}"]`);
    await expect(el, `结算页应显示 ${name}`).toBeVisible();
    return (await el.innerText()).trim();
  };
  return {
    total: await read('total'),
    ok: await read('ok'),
    bad: await read('bad'),
    skip: await read('skip'),
    accuracy: await read('accuracy'),
    elapsed: await read('elapsed'),
  };
}

/** 结算页上的结束原因。 */
export async function challengeReason(page: Page): Promise<string> {
  const el = page.locator('#ch-done [data-chal="reason"]');
  await expect(el, '结算页应说明结束原因').toBeVisible();
  return (await el.innerText()).trim();
}

/** 计时器上显示的剩余时间（mm:ss）。 */
export async function remainingTime(page: Page): Promise<string> {
  const el = page.locator('#app [data-chal="remaining"]');
  await expect(el, '设了时间条件时应显示剩余时间').toBeVisible();
  return (await el.innerText()).trim();
}

/** 把 mm:ss 读成秒。 */
export function secondsOf(text: string): number {
  const match = text.match(/(\d+):(\d{2})/);
  expect(match, `时间文案不符合 mm:ss：${text}`).not.toBeNull();
  return Number(match![1]) * 60 + Number(match![2]);
}

/** 在挑战里提交一次答案；不要求出现判定视图（最后一题会自动结算）。 */
export async function challengeSubmit(page: Page, text: string): Promise<void> {
  await page.locator('#in').fill(text);
  await page.locator('#in').press('Enter');
}

/** 在挑战里答对当前题，返回该词头。 */
export async function challengeAnswerCorrectly(page: Page): Promise<string> {
  const word = await currentHeadword(page);
  const readings = await acceptedReadings(page, word);
  await challengeSubmit(page, readings[0]);
  return word;
}

/** 在挑战里答错当前题，返回该词头。 */
export async function challengeAnswerWrong(page: Page): Promise<string> {
  const word = await currentHeadword(page);
  await challengeSubmit(page, WRONG_READING);
  return word;
}

/** 在答题或答案视图里点「结束挑战」，等待结算页。 */
export async function endChallenge(page: Page): Promise<void> {
  await page.locator('#app [data-act="ch-end"]').first().click();
  await expectChallengeDone(page);
}
