import { expect, type Locator, type Page } from '@playwright/test';

/** 页面上所有交互都通过 data-act 暴露，这里集中一处，避免测试里散落魔法字符串。 */
export const act = (name: string): string => `[data-act="${name}"]`;

export type Progress = { done: number; total: number; remaining: number };

/** 一定不会与任何读音相同的错误输入：答错用例都用它，不用各个 spec 自己写。 */
export const WRONG_READING = 'ちがうよみ';

export type VerdictKind = 'ok' | 'bad' | 'skip';
export type Verdict = {
  kind: VerdictKind;
  /** 朱印的无障碍名称（答对了 / 不对 / 已跳过），判定语义的唯一可访问来源。 */
  title: string;
  /** 朱印上可见的字（正 / 誤 / 跳）。 */
  seal: string;
  typed: string | null;
  readings: string[];
};

const VERDICT_TITLES: Record<string, VerdictKind> = {
  答对了: 'ok',
  不对: 'bad',
  已跳过: 'skip',
  Correct: 'ok',
  'Not quite': 'bad',
  Skipped: 'skip',
};

// ---- 页面状态

/** 处于答题状态（显示输入框）。 */
export async function expectQuiz(page: Page): Promise<void> {
  await expect(page.locator('#qf'), '应处于答题状态').toBeVisible();
  await expect(page.locator('#in')).toBeVisible();
}

/** 结算页可见（中英文界面通用）。 */
export async function expectDone(page: Page): Promise<void> {
  await expect(page.locator('#app h2.head'), '进入结算页时应显示「本轮结束 / Round complete」').toHaveText(
    /本轮结束|Round complete/,
  );
  await expect(page.locator('#app .lede').first()).toContainText(/共\s*\d+\s*题|\d+\s+questions/);
}

/** 答题进度（仅答题状态可用）；中英文界面都支持。 */
export async function progress(page: Page): Promise<Progress> {
  const meta = await page.locator('#app .meta').first().innerText();
  const match =
    meta.match(/已完成\s*(\d+)\s*\/\s*(\d+)，剩余\s*(\d+)/) ??
    meta.match(/(\d+)\s+of\s+(\d+)\s+done,\s*(\d+)\s+left/);
  expect(match, `进度文案不符合预期：${meta}`).not.toBeNull();
  return { done: Number(match![1]), total: Number(match![2]), remaining: Number(match![3]) };
}

/**
 * 当前题目的词头。
 *
 * 判定页的题头是 `<ruby>漢字<rp>(</rp><rt>かな</rt><rp>)</rp></ruby>`：`innerText`
 * 会把假名与退化括号一起读进来，而假名不是词头本身。这里只取 ruby 的基底文字。
 */
export async function currentHeadword(page: Page): Promise<string> {
  return page.locator('#app h2.head').first().evaluate((el) => {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('rt, rp').forEach((n) => n.remove());
    return (clone.textContent ?? '').trim();
  });
}

/** 判定页题头的词头文字（去掉 ruby 的假名与退化括号）。 */
export async function verdictHeadword(page: Page): Promise<string> {
  return page.locator('#app .verdict-head h2.head').first().evaluate((el) => {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('rt, rp').forEach((n) => n.remove());
    return (clone.textContent ?? '').trim();
  });
}

// ---- 导航

/** 点击「开始/再练一轮」并等待进入答题状态。 */
export async function startRound(page: Page): Promise<void> {
  // 设置页里续玩卡也有一个 data-act="start"（放弃并重开），所以优先点操作栏里的开始按钮；
  // 结算页的「再练一轮」不在 #opts 里，退回第一个 data-act="start"。
  const bar = page.locator('#opts .action-bar [data-act="start"]');
  if (await bar.count()) await bar.click();
  else await page.locator('[data-act="start"]').first().click();
  await expectQuiz(page);
}

/** 首页续玩卡上的「继续上一轮」按钮（续玩卡在 #opts 之外）。 */
export function resumeLabel(page: Page): Locator {
  return page.locator(`#app ${act('resume')}`);
}

/** 点「继续上一轮」并等待回到答题状态。 */
export async function resumeRound(page: Page): Promise<void> {
  await resumeLabel(page).click();
  await expectQuiz(page);
}

/** 答题中返回设置页（进度保留在 localStorage）。 */
export async function goHome(page: Page): Promise<void> {
  await page.locator(act('home')).first().click();
  await expect(page.locator('#opts'), '应回到设置页').toBeVisible();
}

/** 刷新页面并等待应用重新渲染。 */
export async function reloadApp(page: Page): Promise<void> {
  await page.reload({ waitUntil: 'load' });
  await expect(page.locator('#app')).not.toBeEmpty();
}

// ---- 答题

/** 在输入框答题并确认进入了答案视图。 */
export async function submitAnswer(page: Page, text: string): Promise<void> {
  await page.locator('#in').fill(text);
  await page.locator('#in').press('Enter');
  await expect(page.locator('#app .verdict'), '提交后应显示判定结果').toBeVisible();
}

/** 输入 d：本词本轮不再出现，直接进入下一题（不显示判定视图）。 */
export async function dropCurrent(page: Page): Promise<void> {
  await page.locator('#in').fill('d');
  await page.locator('#in').press('Enter');
  await expect(page.locator('#app .verdict'), '不再出现时不应显示判定视图').toHaveCount(0);
}

/** 从答案视图进入下一题。 */
export async function nextCard(page: Page): Promise<void> {
  await page.locator(act('next')).click();
}

/** 答对当前题：读出当前词头的读音并提交，返回该词头。 */
export async function answerCorrectly(page: Page): Promise<string> {
  const word = await currentHeadword(page);
  const readings = await acceptedReadings(page, word);
  await submitAnswer(page, readings[0]);
  expect((await verdict(page)).kind, `「${word}」应判为答对`).toBe('ok');
  return word;
}

// ---- 读取结果

/**
 * 读取答案视图的判定结果。
 *
 * 判定结论由题头右上角的朱印独占（#106 复审删掉了文字标签）：印章的可见字是
 * 正/誤/跳，语义写在 `role="img"` 的 `aria-label` 上，所以这里读无障碍名称。
 */
export async function verdict(page: Page): Promise<Verdict> {
  const box = page.locator('#app .verdict');
  await expect(box).toBeVisible();
  const seal = box.locator('.verdict-head .seal');
  await expect(seal, '判定页应有朱印').toHaveCount(1);
  const title = ((await seal.getAttribute('aria-label')) ?? '').trim();
  const kind = VERDICT_TITLES[title];
  expect(kind, `未知的判定文案：${title}`).toBeDefined();

  const typedLine = page.locator('#app .readline').filter({ hasText: /你的答案|Your answer/ });
  const typed = (await typedLine.count())
    ? (await typedLine.innerText()).replace(/^(你的答案：|Your answer:)\s*/, '').trim()
    : null;
  const readings = await page.locator('#app .kana').allInnerTexts();
  const sealText = ((await seal.innerText()) ?? '').trim();
  return { kind, title, seal: sealText, typed, readings: readings.map((r) => r.trim()) };
}

/** 答案视图里「正确读音」那一行的全文（中英文界面通用）。 */
export async function correctReadingsLine(page: Page): Promise<string> {
  return page.locator('#app .readline').filter({ hasText: /正确读音|Readings/ }).innerText();
}

/** 结算页「需要再看的词」里的词头，按显示顺序。 */
export async function missedWords(page: Page): Promise<string[]> {
  const items = page.locator('#app .done-missed-list .done-row');
  const words: string[] = [];
  for (const item of await items.all()) {
    words.push((await item.locator('.done-head').evaluate((el) => {
      const clone = el.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('rt, rp').forEach((n) => n.remove());
      return (clone.textContent ?? '').trim();
    })).trim());
  }
  return words;
}

// ---- 数据夹具

/** 构建管线附加在词条上的英文义项。 */
export type DeckEnglishSense = {
  reading: string;
  meaning: string;
  notes: string;
  sentence: string;
  sentenceMeaning: string;
};

export type DeckEntryFull = {
  w: string;
  a: string[];
  r: [string, string, string, string, string, string, number | null, number][];
  ew?: string;
  e?: DeckEnglishSense[];
};

/**
 * 读取牌组数据（DECK）。
 *
 * 这是页面的数据夹具，不是被测行为：要做「答对」的用例必须知道正确答案。
 * 词表由 `dist/assets/deck.js` 以 ES 模块提供，页面从同一 URL 导入，
 * 所以这里 `import()` 拿到的是同一个模块实例——改它等于改页面正在用的数据。
 */
async function readDeck(page: Page): Promise<DeckEntryFull[]> {
  const deck = await page.evaluate(async () => {
    const url = new URL('assets/deck.js', document.baseURI).href;
    const mod = (await import(url)) as { DECK: DeckEntryFull[] };
    return mod.DECK;
  });
  expect(deck.length, '页面应能取到词表数据').toBeGreaterThan(0);
  return deck;
}

/** 某个词条的完整数据（含英文义项），用来断言英文内容确实来自牌组。 */
export async function deckEntry(page: Page, word: string): Promise<DeckEntryFull> {
  const entry = (await readDeck(page)).find((d) => d.w === word);
  expect(entry, `牌组数据里应能找到词条「${word}」`).toBeDefined();
  return entry!;
}

/**
 * 变异某个词条的数据（测试夹具手术，不是被测行为）。
 *
 * 词条数据现在按分片提供：页面可能读分片模块、全量词表模块或页面自己持有的
 * 词条对象（prefetch 已补全的那份）。三处都改，无论走哪条加载路径变异都生效。
 * `body` 是一段以 `entry` 为参数的 JS 语句（浏览器里 new Function 执行）。
 *
 * `deckId` 指定要变异的练习集（默认是默认集）：传入命名集时改成该集自己的
 * 索引 / 分片 / 全量词表模块，页面读到的仍是同一份模块实例。
 */
export async function mutateWordData(
  page: Page, word: string, body: string, deckId?: string,
): Promise<void> {
  await page.evaluate(
    async ([w, body, id]) => {
      const base = id ? `assets/decks/${id}` : 'assets';
      const indexUrl = new URL(`${base}/deck-index.js`, document.baseURI).href;
      const { DECK_INDEX } = (await import(indexUrl)) as { DECK_INDEX: [string][] };
      const i = DECK_INDEX.findIndex(([head]) => head === w);
      if (i < 0) throw new Error(`mutateWordData: 索引里找不到词条「${w}」`);
      // 分片按位置与索引一一对齐：第 i 个词在第 floor(i/250) 片的第 i%250 行
      const sliceUrl = new URL(
        `${base}/deck-slices/slice-${String(Math.floor(i / 250)).padStart(2, '0')}.js`,
        document.baseURI,
      ).href;
      const { SLICE } = (await import(sliceUrl)) as { SLICE: unknown[] };
      const fullUrl = new URL(`${base}/deck.js`, document.baseURI).href;
      const { DECK: FULL } = (await import(fullUrl)) as { DECK: unknown[] };
      const liveUrl = new URL('assets/modules/deck.js', document.baseURI).href;
      const { DECK: LIVE } = (await import(liveUrl)) as { DECK: unknown[] };
      const mutate = new Function('entry', body) as (entry: unknown) => void;
      // 分片行是 [义项, 英文义项] 数组：用访问器对象包一层，让同一段变异语句三处通用
      const row = SLICE[i % 250] as [unknown, unknown];
      const sliceView = { get r() { return row[0]; }, set r(v) { row[0] = v; },
        get e() { return row[1]; }, set e(v) { row[1] = v; } };
      mutate(sliceView);
      mutate(FULL[i]);
      // 页面词条对象未补全时 r 是 null：对它跑变异会抛错，跳过（分片已带上变异）。
      // 命名集里模块导出的 DECK 只有在切到该集后才指向它，长度不符时跳过。
      const live = (LIVE as { r?: unknown }[])[i];
      if (live && live.r != null) mutate(live);
    },
    [word, body, deckId ?? null] as const,
  );
}

/** 该词条的全部可用读音。 */
export async function acceptedReadings(page: Page, word: string): Promise<string[]> {
  const entry = (await readDeck(page)).find((d) => d.w === word);
  expect(entry, `牌组数据里应能找到词条「${word}」`).toBeDefined();
  expect(entry!.a.length, `词条「${word}」应有读音`).toBeGreaterThan(0);
  return entry!.a;
}

/** 词表里前若干个含汉字的词头。 */
export async function deckWords(page: Page, count: number): Promise<string[]> {
  const kanji = (await readDeck(page)).filter((d) => /[\u3400-\u9fff\uf900-\ufaff]/.test(d.w));
  expect(kanji.length, `词表里应至少有 ${count} 个含汉字的词条`).toBeGreaterThanOrEqual(count);
  return kanji.slice(0, count).map((d) => d.w);
}

/** 平假名读音转成片假名，用来验证两种假名等价。 */
export function toKatakana(reading: string): string {
  return reading.replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 96));
}
