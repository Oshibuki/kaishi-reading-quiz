import { test, expect } from '@playwright/test';
import {
  DECK_ID,
  SECOND_DECK_ID,
  currentDeck,
  deckKey,
  openApp,
  readStored,
  selectDeck,
  settings,
  STORAGE,
  v2Fsrs,
  v2Session,
  v2Stats,
  V2_KEY,
} from './helpers/app';
import {
  act,
  currentHeadword,
  deckEntry,
  expectDone,
  expectQuiz,
  nextCard,
  startRound,
  submitAnswer,
  WRONG_READING,
} from './helpers/quiz';
import { openStats, statValue } from './helpers/stats';
import { trackRequests, settled } from './helpers/request-tracking';

/**
 * 练习集切换的端到端路径（spec #79 / ticket #83）：
 * eggrolls 小样本是真实可选的第二个练习集，复用同一套练习流程；
 * 进度、统计、待复习清单、会话与录音按练习集隔离。
 * 所有断言只走页面可见行为、localStorage 对外形状与网络请求。
 */

async function eggrollsIndex(page: import('@playwright/test').Page) {
  return page.evaluate(async () => {
    const url = new URL('assets/decks/eggrolls-sample/deck-index.js', document.baseURI).href;
    const mod = (await import(url)) as {
      DECK_INDEX: [string, string[], number, string, string | null][];
      DECK_SET_ID: string;
      AUDIO_NAMESPACE: string;
      DECK_VERSION: string;
    };
    return mod;
  });
}

test.describe('练习集选择器与 eggrolls 端到端', () => {
  test('顶部选择器列出默认集与 eggrolls 样本，切换后进入对应集', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    const sel = page.locator('[data-deck-select]');
    await expect(sel, '顶部应有练习集选择器').toBeVisible();
    const options = await sel.locator('option').evaluateAll((els) =>
      els.map((el) => (el as HTMLOptionElement).value));
    expect(options, '选择器应列出两个练习集').toEqual([DECK_ID, SECOND_DECK_ID]);
    expect(await currentDeck(page), '默认应选中 kaishi-1.5k').toBe(DECK_ID);

    await selectDeck(page, SECOND_DECK_ID);
    expect(await currentDeck(page), '切换后应选中 eggrolls 样本').toBe(SECOND_DECK_ID);
    const row = await page.locator('#opts').innerText();
    expect(row, '设置页应按 eggrolls 集计算可用词数（默认筛选下 1 个含汉字词）')
      .toContain('符合条件 1 个词');
  });

  test('选中 eggrolls 后出题来自该集，可完成答题→判定→结算', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 1, auto: false }) } });
    await selectDeck(page, SECOND_DECK_ID);

    const index = await eggrollsIndex(page);
    expect(index.DECK_SET_ID, '第二集索引应带练习集 ID').toBe(SECOND_DECK_ID);
    expect(index.AUDIO_NAMESPACE, '第二集索引应带录音命名空间').toBe(SECOND_DECK_ID);
    const words = index.DECK_INDEX.map(([w]) => w);
    expect(words, 'eggrolls 样本应含固定两词').toEqual(['高校', 'なす']);

    await startRound(page);
    const headword = await currentHeadword(page);
    expect(words, '题目应来自 eggrolls 集').toContain(headword);
    // 判定页要显示该集自己的义项（结构化：读音 / 中文义 / 例句 / 词性）
    await submitAnswer(page, WRONG_READING);
    await settled(page);
    await expect(page.locator('#app .rd-list li').first(), '判定页应显示义项').toBeVisible();
    await expect(page.locator('#app .rd-list li .mean').first()).toContainText(headword === '高校' ? '高中' : '茄子');
    // 例句搬到独立区（#91）：义项区只留读音 / 词性 / 义项数
    await expect(page.locator('#app .examples .sent').first()).toContainText('を使う');
    // 关系词（关联词 / 反义词）只在判定页作附件展示，不参与出题与判题
    if (headword === '高校') {
      await expect(page.locator('#app .rel-card'), '判定页应显示关系词卡片').toBeVisible();
      await expect(page.locator('#app .rel-card .rel-tag').first()).toContainText('高等学校');
    }
    const entry = await page.evaluate(async (w: string) => {
      const url = new URL('assets/decks/eggrolls-sample/deck.js', document.baseURI).href;
      const mod = (await import(url)) as { DECK: { w: string; a: string[] }[] };
      return mod.DECK.find((d) => d.w === w)!;
    }, headword);
    expect(entry, '判定页词条应来自第二集全量词表').toBeTruthy();

    // 答错会把词重排回队列；用 d 不再出现来结束这一轮（drop 后直接结算）
    await nextCard(page);
    await page.locator('#in').fill('d');
    await page.locator('#in').press('Enter');
    await expectDone(page);
    expect(await page.locator('#app .lede').first().innerText()).toContain('共 1 题');
  });

  test('eggrolls 答题、判定、结算与刷新恢复都正常', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 2, auto: false }) } });
    await selectDeck(page, SECOND_DECK_ID);
    await startRound(page);
    const first = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    await settled(page);
    await expect(page.locator('#app .verdict')).toBeVisible();

    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('html[data-booted="1"]'), '刷新后应恢复判定页')
      .toHaveAttribute('data-booted', '1');
    expect(await currentDeck(page), '刷新后仍应选中 eggrolls 集').toBe(SECOND_DECK_ID);
    expect(await currentHeadword(page), '刷新后应恢复刚答过的题').toBe(first);
    await expect(page.locator('#app .verdict')).toBeVisible();

    await nextCard(page);
    await expectQuiz(page);
  });

  test('eggrolls 录音按本集命名空间请求，不与默认集串音', async ({ page }) => {
    const urls = trackRequests(page);
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 1, auto: false }) } });
    await selectDeck(page, SECOND_DECK_ID);
    await startRound(page);
    const headword = await currentHeadword(page);
    const index = await eggrollsIndex(page);
    const row = index.DECK_INDEX.find(([w]) => w === headword)!;
    const key = row[4]!;
    expect(key, '第二集索引的录音键应带命名空间').toContain(SECOND_DECK_ID + '/');
    await settled(page);
    // 答题页预取的是本集命名空间下的录音，不是默认集的 assets/audio/
    const audio = urls.filter((u) => u.includes('/audio/'));
    expect(audio.some((u) => u.includes(`/assets/decks/${SECOND_DECK_ID}/audio/`)),
      `应请求本集命名空间的录音，实际：${audio.join(', ')}`).toBe(true);
    expect(audio.some((u) => u.includes('/assets/audio/') && !u.includes('/decks/')),
      '不应请求默认集平铺目录下的录音').toBe(false);
  });

  test('跨集切换不混进度：统计、待复习清单与会话按集隔离', async ({ page }) => {
    await openApp(page, {
      storage: {
        [STORAGE.settings]: settings({ count: 1, auto: false }),
        [V2_KEY]: {
          v: 1,
          byDeck: {
            [DECK_ID]: {
              stats: { v: 2, n: 8, ok: 3, w: { [deckKey('私')]: { ok: 3, bad: 5, last: 'ok', streak: 1 } } },
              fsrs: { v: 1, cards: { [deckKey('私')]: {
                due: Date.now(), stability: 0, difficulty: 0, elapsed_days: 0, scheduled_days: 0,
                learning_steps: 0, reps: 1, lapses: 0, state: 1, last_review: null,
              } } },
              session: { phase: 'home', total: 0, firstOk: 0, Q: [], missed: [], last: null, lr: null },
            },
          },
        },
      },
    });

    await openStats(page);
    expect(await statValue(page, 'total'), '默认集统计应显示预置的 8').toBe('8');
    await expect(page.locator('[data-review-group="Learning"] [data-review-due="私"]'))
      .toHaveCount(1);

    await selectDeck(page, SECOND_DECK_ID);
    await openStats(page);
    expect(await statValue(page, 'total'), 'eggrolls 集不应显示默认集的统计').toBe('0');
    await expect(page.locator('[data-review="entry"] [data-review="due"]')).toHaveText('0');

    // 在本集答错一题：调度卡写进本集，默认集的卡与统计不变
    await page.locator('[data-view="practice"]').click();
    await startRound(page);
    await submitAnswer(page, WRONG_READING);
    await settled(page);

    const second = await v2Fsrs(page, SECOND_DECK_ID);
    expect(second && Object.keys(second.cards).length, 'eggrolls 集应新建调度卡').toBeTruthy();
    const defaultFsrs = await v2Fsrs(page, DECK_ID);
    expect(Object.keys(defaultFsrs!.cards), '默认集调度卡不应被写入').toEqual([deckKey('私')]);
    const defaultStats = await v2Stats(page, DECK_ID);
    expect(defaultStats!.n, '默认集统计不应被写入').toBe(8);
    const defaultSession = await v2Session(page, DECK_ID);
    expect(defaultSession!.total, '默认集会话不应被本集作答覆盖').toBe(0);
  });
});
