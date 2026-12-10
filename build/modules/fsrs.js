// 调度卡（kaishi-v2 的 byDeck[练习集ID].fsrs）：卡 Map 与 FSRS 实例私有持有，只暴露只读查询
// （dueKeys / dueCount / cardOf / allCards）与两个写入口（答错入队 rememberWrong、
// 复习评分 revJudge）。存储键只有 kaishi-v2；不把调度状态散到其他模块。
// 依赖方向：状态层（作答记录与复习状态）与词表层（规范词头与词频），不反向。
//
// 调度器懒加载（ticket 07）：vendor 产物只在首次真正评分时动态导入；首帧后空闲
// 预取，让「答错/复习评分」不必等网络。待复习数量与清单只读本地卡，不触发加载。
import {LS} from './util.js';
import {canon, BY_WORD} from './deck.js';
import {canonKey, deckKey, getPart, isCompositeKey, setPart, persist, wordOf} from './deck-storage.js';
import {cur, rev, recordAnswer, write} from './state.js';

// ---- 错词复习的调度卡：只存卡，复习进度留在会话（都在 kaishi-v2 的按集结构里）
// 形状 {v:1, cards:{规范词头:{due, stability, difficulty, elapsed_days, scheduled_days,
// learning_steps, reps, lapses, state, last_review}}}；日期一律存 epoch 毫秒，读取兼容 ISO 字符串。
// fuzz 关掉：到期天数要可复现，否则同一份数据每次算出不同的 due。
const FS_V = 1;
const asDate = v => { const ms = typeof v === 'number' ? v : Date.parse(String(v)); return Number.isFinite(ms) ? new Date(ms) : null; };
const asNum = v => Number.isFinite(Number(v)) ? Number(v) : 0;
// 读回来的一张卡：没有可用的 due 就是坏数据，整张丢掉，不抛错
function asCard(raw){
  if (!raw || typeof raw !== 'object') return null;
  const due = asDate(raw.due);
  if (!due) return null;
  return {due, stability: asNum(raw.stability), difficulty: asNum(raw.difficulty),
    elapsed_days: asNum(raw.elapsed_days), scheduled_days: asNum(raw.scheduled_days),
    learning_steps: asNum(raw.learning_steps), reps: asNum(raw.reps), lapses: asNum(raw.lapses),
    state: asNum(raw.state), last_review: asDate(raw.last_review) || undefined};
}
const outCard = c => ({due: c.due.getTime(), stability: c.stability, difficulty: c.difficulty,
  elapsed_days: c.elapsed_days || 0, scheduled_days: c.scheduled_days, learning_steps: c.learning_steps,
  reps: c.reps, lapses: c.lapses, state: c.state,
  last_review: c.last_review ? c.last_review.getTime() : null});
// 键一律归一成 (练习集ID, 规范词头) 复合身份：异形词留下的多条旧记录归并到同一张卡，进展更多的那张留下
function loadCards(raw){
  const cards = new Map();
  const src = (raw && typeof raw === 'object' && raw.cards && typeof raw.cards === 'object') ? raw.cards : {};
  for (const key of Object.keys(src)) {
    const card = asCard(src[key]);
    if (!card) continue;
    const k = canonKey(key), prev = cards.get(k);
    if (!prev || card.reps > prev.reps) cards.set(k, card);
  }
  return cards;
}
// 迁移进 byDeck 的旧裸词头键在首次加载时归一成复合身份并写回：之后读写都走复合身份
const rawCards = getPart().fsrs && getPart().fsrs.cards;
let FS = loadCards(getPart().fsrs);
const saveCards = () => { setPart({fsrs: {v: FS_V, cards: Object.fromEntries([...FS].map(([k, c]) => [k, outCard(c)]))}}); persist(); };
if (rawCards && Object.keys(rawCards).some(k => !isCompositeKey(k))) saveCards();

// 切换练习集后重新读取目标集的调度卡：复合身份的 ID 已由 deck-storage 切换。
export function reloadDeckFsrs(){
  const raw = getPart().fsrs;
  FS = loadCards(raw);
  const cards = raw && raw.cards;
  if (cards && Object.keys(cards).some(k => !isCompositeKey(k))) saveCards();
}

// ---- 调度器懒加载
// 首次真正评分才 import；失败不缓存失败结果，让下一次评分能重试。
let schedulerPromise = null;
function loadScheduler(){
  if (!schedulerPromise) {
    const p = import('../vendor/fsrs.esm.js').then(m => ({
      FSRS: m.fsrs(m.generatorParameters({enable_fuzz: false})),
      createEmptyCard: m.createEmptyCard,
      Rating: m.Rating,
    }));
    p.catch(() => { if (schedulerPromise === p) schedulerPromise = null; });
    schedulerPromise = p;
  }
  return schedulerPromise;
}
// 首帧后空闲预取：requestIdleCallback 不可用时退回 setTimeout；失败静默，真正评分时再加载。
if (typeof requestIdleCallback === 'function') {
  requestIdleCallback(() => { loadScheduler().catch(() => {}); });
} else {
  setTimeout(() => { loadScheduler().catch(() => {}); }, 0);
}

// 待复习数量的唯一口径：词表里有这个词条、且 due <= 现在 的卡数。
// 统计入口的徽标、待复习清单与复习题目池都从这里取，三者不会各自算出不同的数。
// 词表里查不到的孤儿卡（旧版本留下的异形词键、词表改动后的死键）不计入：
// 清单点不开、复习也出不了这道题，让它们留下只会出现「徽标 > 0 却无题可做」。
// 只读本地卡，不等调度器加载。
export const dueKeys = () => [...FS]
  .filter(([k, c]) => BY_WORD.has(wordOf(k)) && c.due.getTime() <= Date.now())
  .map(([k]) => k);
export const dueCount = () => dueKeys().length;
// 只读查询：一张卡（可能是 undefined）与全部卡（[复合身份, 卡] 快照）；入参兼容规范词头
export const cardOf = key => FS.get(canonKey(key));
export const allCards = () => [...FS];

// 复习清单四分组的状态常量：name、state、label。state 与 vendor 调度器的
// State 枚举一致（构建测试断言），视图层不再直接导入 vendor。
export const RAGroups = [
  ['New', 0, 'reviewGroupNew'],
  ['Learning', 1, 'reviewGroupLearning'],
  ['Review', 2, 'reviewGroupReview'],
  ['Relearning', 3, 'reviewGroupRelearning'],
];

// 答错即入队：新词条建空卡后按 Again 评一次，已有卡只更新它（不新建第二张）。
// 两种情况都把 due 拉回当前时间，这样数量立刻 +1、该词仍待复习。
export async function rememberWrong(d){
  const key = deckKey(canon(d.w)), now = new Date();
  const {FSRS, createEmptyCard, Rating} = await loadScheduler();
  const next = FSRS.next(FS.get(key) || createEmptyCard(now), now, Rating.Again).card;
  next.due = now;
  FS.set(key, next);
  saveCards();
}

// 复习作答：照常写累计统计与词条掌握度（与练习一致），再单独推进这张调度卡。
// 答对保留 FSRS 给的 due；答错把 due 拉回当前，保证该词仍待复习、数量不因此减少。
// 复习状态（rev 的计数与上一次结果）经 write.review 整体替换，保持单一写入口。
export async function revJudge(ok, typed){
  const d = cur.d, key = deckKey(canon(d.w)), now = new Date();
  // rev.last 记规范词头（队列/会话口径），调度卡用复合身份
  write.review({rev: {...rev, last: canon(d.w), lr: {kind: 'ans', ok, typed},
    ok: rev.ok + (ok ? 1 : 0), bad: rev.bad + (ok ? 0 : 1)}, revPhase: 'answer'});
  recordAnswer(d, ok);
  const {FSRS, createEmptyCard, Rating} = await loadScheduler();
  const nextCard = FSRS.next(FS.get(key) || createEmptyCard(now), now, ok ? Rating.Good : Rating.Again).card;
  if (!ok) nextCard.due = now;
  FS.set(key, nextCard);
  saveCards();
}
