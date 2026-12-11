import { test, expect } from '@playwright/test';
import {
  visibleText,
  DECK_ID,
  EGGROLLS_DECK_IDS,
  N5_DECK_ID,
  availableCount,
  currentDeck,
  deckIndex,
  deckKey,
  deckPool,
  deckSense,
  inDrawOrder,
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
  currentHeadword,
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
 * 真实 eggrolls 练习集是可选的其他集，复用同一套练习流程；
 * 进度、统计、待复习清单、会话与录音按练习集隔离。
 * 所有断言只走页面可见行为、localStorage 对外形状与网络请求。
 *
 * 真实集有几百个词，出题取决于筛选与词频，所以期望值全部从该集产物里算：
 * 索引里的词表、与页面同口径的筛选与出题顺序，不写死某个具体词。
 */

/** n5 在当前设置下的词池（含汉字 / 读音数 / 词长）。 */
async function n5Pool(page: import('@playwright/test').Page) {
  const { DECK_INDEX } = await deckIndex(page, N5_DECK_ID);
  return { index: DECK_INDEX, pool: inDrawOrder(deckPool(DECK_INDEX)) };
}

test.describe('练习集选择器与 eggrolls 端到端', () => {
  test('顶部选择器列出默认集与 11 个 eggrolls 练习集，切换后进入对应集', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings() } });

    const sel = page.locator('[data-deck-select]');
    await expect(sel, '顶部应有练习集选择器').toBeVisible();
    const options = await sel.locator('option').evaluateAll((els) =>
      els.map((el) => (el as HTMLOptionElement).value));
    expect(options.length, '选择器应列出默认集与 11 个 eggrolls 练习集')
      .toBe(EGGROLLS_DECK_IDS.length + 1);
    // 顺序必须是难度曲线 N5→N1，不能只比集合：排序错误（例如按 ID 字母序变成
    // n1-high…n5）会让「循序渐进」这个设计目标落空，而集合比较恰好掩盖它。
    expect(options, '选择器顺序应是 N5→N1 的难度曲线')
      .toEqual([DECK_ID, ...EGGROLLS_DECK_IDS]);
    expect(options[0], '默认集应排在第一位').toBe(DECK_ID);
    expect(await currentDeck(page), '默认应选中 kaishi-1.5k').toBe(DECK_ID);

    await selectDeck(page, N5_DECK_ID);
    expect(await currentDeck(page), '切换后应选中 eggrolls N5').toBe(N5_DECK_ID);
    // 可用词数按该集自己的索引与当前筛选算：与从产物里数出来的一致，不写死具体数字
    const { pool } = await n5Pool(page);
    expect(await availableCount(page), `设置页应按 n5 索引计算可用词数（${pool.length} 个）`)
      .toBe(pool.length);
  });

  test('选中 eggrolls 后出题来自该集，可完成答题→判定→结算', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 1, auto: false }) } });
    await selectDeck(page, N5_DECK_ID);

    const { index, pool } = await n5Pool(page);
    const mod = await deckIndex(page, N5_DECK_ID);
    expect(mod.DECK_SET_ID, '命名集索引应带练习集 ID').toBe(N5_DECK_ID);
    expect(mod.AUDIO_NAMESPACE, '命名集索引应带录音命名空间').toBe(N5_DECK_ID);
    expect(pool.length, 'n5 应有足够大的可选词池').toBeGreaterThan(100);

    await startRound(page);
    const headword = await currentHeadword(page);
    expect(index.map(([w]) => w), '题目应来自 n5 索引词表').toContain(headword);
    // 频率优先、全新用户：第一题就是数据里排在最前的那个词
    expect(headword, '按词频排序的第一题应与数据一致').toBe(pool[0][0]);

    // 判定页要显示该集自己的义项（结构化：读音 / 中文义 / 例句 / 词性）
    const sense = await deckSense(page, N5_DECK_ID, headword);
    await submitAnswer(page, WRONG_READING);
    await settled(page);
    await expect(page.locator('#app .rd-list li').first(), '判定页应显示义项').toBeVisible();
    await expect(page.locator('#app .rd-list li .mean').first(), '判定页释义应来自 n5 分片')
      .toHaveText(sense.meaning);
    await expect(page.locator('#app .rd-list li .kana').first(), '读音应来自 n5 分片')
      .toHaveText(sense.reading);
    // 例句搬到独立区（#91）：义项区只留读音 / 词性 / 义项数
    await expect(page.locator('#app .examples .sent').first(), '例句应来自 n5 分片')
      .toHaveText(sense.example!);
    await expect(page.locator('#app .examples .sent').first()).toHaveAttribute('lang', 'ja');
    // 关系词（关联词 / 反义词）只在判定页作附件展示，不参与出题与判题
    if ((sense.relations ?? []).length) {
      await expect(page.locator('#app .rel-card'), '有关系的词判定页应显示关系词卡片')
        .toBeVisible();
      await expect(page.locator('#app .rel-card .rel-tag').first(), '关系词应来自 n5 分片')
        .toBeVisible();
      expect(
        await visibleText(page.locator('#app .rel-tag span[lang="ja"]').first()),
        '关系词词形应来自 n5 分片',
      ).not.toBe('');
    }

    // 答错会把词重排回队列；用 d 不再出现来结束这一轮（drop 后直接结算）
    await nextCard(page);
    await page.locator('#in').fill('d');
    await page.locator('#in').press('Enter');
    await expectDone(page);
    expect(await page.locator('#app .lede').first().innerText()).toContain('共 1 题');
  });

  test('eggrolls 答题、判定、结算与刷新恢复都正常', async ({ page }) => {
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 2, auto: false }) } });
    await selectDeck(page, N5_DECK_ID);
    await startRound(page);
    const first = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    await settled(page);
    await expect(page.locator('#app .verdict')).toBeVisible();

    await page.reload({ waitUntil: 'load' });
    await expect(page.locator('html[data-booted="1"]'), '刷新后应恢复判定页')
      .toHaveAttribute('data-booted', '1');
    expect(await currentDeck(page), '刷新后仍应选中 eggrolls 集').toBe(N5_DECK_ID);
    expect(await currentHeadword(page), '刷新后应恢复刚答过的题').toBe(first);
    await expect(page.locator('#app .verdict')).toBeVisible();

    await nextCard(page);
    await expectQuiz(page);
  });

  test('eggrolls 录音按本集命名空间请求，不与默认集串音', async ({ page }) => {
    const urls = trackRequests(page);
    await openApp(page, { storage: { [STORAGE.settings]: settings({ count: 1, auto: false }) } });
    await selectDeck(page, N5_DECK_ID);
    await startRound(page);
    const headword = await currentHeadword(page);
    const { DECK_INDEX } = await deckIndex(page, N5_DECK_ID);
    const row = DECK_INDEX.find(([w]) => w === headword)!;
    const key = row[4]!;
    expect(key, '命名集索引的录音键应带命名空间').toContain(N5_DECK_ID + '/');
    await settled(page);
    // 答题页预取的是本集命名空间下的录音，不是默认集的 assets/audio/
    const audio = urls.filter((u) => u.includes('/audio/'));
    expect(audio.some((u) => u.includes(`/assets/decks/${N5_DECK_ID}/audio/`)),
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

    await selectDeck(page, N5_DECK_ID);
    await openStats(page);
    expect(await statValue(page, 'total'), 'eggrolls 集不应显示默认集的统计').toBe('0');
    await expect(page.locator('[data-review="entry"] [data-review="due"]')).toHaveText('0');

    // 在本集答错一题：调度卡写进本集，默认集的卡与统计不变
    await page.locator('[data-view="practice"]').click();
    await startRound(page);
    const headword = await currentHeadword(page);
    await submitAnswer(page, WRONG_READING);
    await settled(page);

    const second = await v2Fsrs(page, N5_DECK_ID);
    expect(second && Object.keys(second.cards).length, 'eggrolls 集应新建调度卡').toBeTruthy();
    expect(Object.keys(second!.cards), '本集调度卡应按本集复合身份记录')
      .toEqual([deckKey(headword, N5_DECK_ID)]);
    const defaultFsrs = await v2Fsrs(page, DECK_ID);
    expect(Object.keys(defaultFsrs!.cards), '默认集调度卡不应被写入').toEqual([deckKey('私')]);
    const defaultStats = await v2Stats(page, DECK_ID);
    expect(defaultStats!.n, '默认集统计不应被写入').toBe(8);
    const defaultSession = await v2Session(page, DECK_ID);
    expect(defaultSession!.total, '默认集会话不应被本集作答覆盖').toBe(0);
  });
});