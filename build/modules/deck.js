// 词表访问：轻量索引（DECK_INDEX）、词条分片（SLICE）与全量词表（DECK）的唯一读取处。
// 首屏只用索引：规范词头、按词头索引、筛选与出题顺序都不需要义项；
// 判定页按需加载词条所在分片（每片 250 词，只存义项与英文义项），失败先重试一次再回退
// 全量词表模块；词条对象的义项与英文义项原地补全，引用保持不变。
// 不读偏好、不写共享状态——筛选条件与掌握度查询由调用方传入。
import {DECK_INDEX, DECK_VERSION as INDEX_VERSION, ALIASES} from '../deck-index.js';
import {SLICE_VERSION, SLICE_SIZE, loadSlice} from '../deck-slices/loader.js';

// Entry layout: 索引行 = [词头, 受容读音, 词频, 英文词形或空, 首义项录音键]
// 分片 / 全量词表到达后词条对象补全 r（义项）与 e（英文义项），引用保持不变。
export const DECK_VERSION = INDEX_VERSION;

// 统计与语言的解耦：键用规范词头，别名把已知异形词归并到同一词头。
// ALIASES 由构建从 build/merge.py 注入（唯一来源）；英文卡包原文放在 ew，这里再补一层数据驱动的别名。
export {DECK_INDEX, ALIASES};
export const canon = w => ALIASES[w] || w;

// 按词头索引：复习队列、会话恢复与判定页当前卡都从这里取词条对象，保持引用不变。
export const BY_WORD = new Map(DECK_INDEX.map(([w]) => [w, null]));

// 词头 → 位置：分片按位置与索引一一对齐，判定页据此找到词条所在片。
const POS = new Map(DECK_INDEX.map(([w], i) => [w, i]));
const sliceOf = i => Math.floor(i / SLICE_SIZE);

const KANJI = /[\u3400-\u9fff\uf900-\ufaff]/;

// 词条对象：索引字段先落地（词头、读音、词频、英文词形、首义项录音键），
// r / e 等分片或全量词表到达后原地补全。
export const DECK = DECK_INDEX.map(([w, a, f, ew, key]) => ({w, a, f, ew: ew || undefined, key, r: null, e: null}));
for (const d of DECK) BY_WORD.set(d.w, d);

// ---- 词条分片按需加载：判定页、结算页与回退路径共用，模块只取一次 ----
// 成功一次就复用；失败不缓存（删掉条目），让下一次 ensure 能重试。
const sliceCache = new Map();

function validateSlice(rows, s){
  if (SLICE_VERSION !== DECK_VERSION) {
    // 版本不一致即视为不可用：宁可判定页报错也不拿另一版数据混用
    throw new Error(`词表版本不一致：索引 ${DECK_VERSION} / 分片 ${SLICE_VERSION}`);
  }
  const expect = Math.min(SLICE_SIZE, DECK.length - s * SLICE_SIZE);
  if (rows.length !== expect) {
    throw new Error(`分片条数不一致：第 ${s} 片 ${rows.length} / ${expect}`);
  }
}

function loadSliceRows(s){
  if (!sliceCache.has(s)) {
    const p = loadSlice(s).then(({SLICE: rows}) => { validateSlice(rows, s); return rows; });
    p.catch(() => sliceCache.delete(s));
    sliceCache.set(s, p);
  }
  return sliceCache.get(s);
}

// 分片失败先重试一次，再回退全量词表；全量失败时调用方会再回退分片（见 ensure 两处）
async function loadSliceWithRetry(s){
  try { return await loadSliceRows(s); }
  catch (e) { return await loadSliceRows(s); }
}

// 原地补全：只补还没到的字段，词条对象引用保持不变
//（本轮队列、当前题、判定页当前卡与会话恢复都指着同一批对象）。
function applySlice(s, rows){
  for (let k = 0; k < rows.length; k++) {
    const d = DECK[s * SLICE_SIZE + k];
    if (d && d.r == null) { d.r = rows[k][0]; d.e = rows[k][1]; }
  }
}

// ---- 全量词表按需加载：分片失败后的回退路径，模块只取一次 ----
let fullPromise = null;
const loadFull = () => {
  if (!fullPromise) {
    fullPromise = import('../deck.js').then(({DECK: FULL, DECK_VERSION: FULL_VERSION}) => {
      if (FULL_VERSION !== DECK_VERSION) {
        // 版本不一致即视为不可用：宁可判定页报错也不拿另一版数据混用
        throw new Error(`词表版本不一致：索引 ${DECK_VERSION} / 全量 ${FULL_VERSION}`);
      }
      if (FULL.length !== DECK.length) {
        throw new Error(`词表条数不一致：索引 ${DECK.length} / 全量 ${FULL.length}`);
      }
      return FULL;
    });
  }
  return fullPromise;
};
// 全量词表的位置表：ensure 时按词头找到条目并把义项与英文义项复制到索引词条上，
// 词条对象引用保持不变（队列、当前题与判定页当前卡都指着同一批对象）。
const fullPos = new Map();
let FULL_REF = [];
const copyFromFull = w => {
  const i = fullPos.get(w);
  if (i == null) return null;
  const src = FULL_REF[i], d = DECK[i];
  d.r = src.r; d.e = src.e; d.ew = src.ew || d.ew;
  return d;
};
// 全量失败（含版本/条数不一致）时再回退分片：两条路径互为备份，都失败才 reject。
// wordsFromSlices 只在全量不可用时调用一次，不会与外层 ensure 形成循环。
async function fillFromFull(words, wordsFromSlices){
  let FULL;
  try {
    FULL = await loadFull();
  } catch (e) {
    return wordsFromSlices(e);
  }
  fullPos.clear();
  for (let i = 0; i < FULL.length; i++) fullPos.set(FULL[i].w, i);
  FULL_REF = FULL;
  return words.map(copyFromFull).filter(Boolean);
}

// 确保单个词条已补全（判定页当前卡）；词条缺失、分片与全量都失败时 reject
export async function ensureWord(w){
  const i = POS.get(w);
  if (i == null) throw new Error(`词条「${w}」不在词表里`);
  const s = sliceOf(i);
  try {
    const rows = await loadSliceWithRetry(s);
    applySlice(s, rows);
    return DECK[i];
  } catch (e) {
    // 分片取不到（已重试一次）：回退全量词表；全量也失败时再回退分片，
    // 两条路都失败才向上抛，由流程层保留当前页并给出提示
    const retrySlices = async () => {
      const rows = await loadSliceWithRetry(s);
      applySlice(s, rows);
      return DECK[i];
    };
    return (await fillFromFull([w], retrySlices))[0];
  }
}
// 确保一批词条已补全（结算页错词列表、预取当前题之后两三题）
export async function ensureWords(words){
  const indices = [];
  for (const w of words) { const i = POS.get(w); if (i != null) indices.push(i); }
  if (!indices.length) return [];
  const bySlice = new Map();
  for (const i of indices) {
    const s = sliceOf(i);
    if (!bySlice.has(s)) bySlice.set(s, []);
    bySlice.get(s).push(i);
  }
  try {
    const loaded = await Promise.all([...bySlice.keys()].map(loadSliceWithRetry));
    [...bySlice.keys()].forEach((s, idx) => applySlice(s, loaded[idx]));
  } catch (e) {
    // 任一所需分片失败（已各自重试一次）：整批回退全量词表；全量失败再回退分片
    await fillFromFull(words, async () => {
      const bySlice = new Map();
      for (const i of indices) {
        const s = sliceOf(i);
        if (!bySlice.has(s)) bySlice.set(s, []);
        bySlice.get(s).push(i);
      }
      const loaded = await Promise.all([...bySlice.keys()].map(loadSliceWithRetry));
      [...bySlice.keys()].forEach((s, idx) => applySlice(s, loaded[idx]));
    });
  }
  return words.map(w => { const i = POS.get(w); return i == null ? null : DECK[i]; }).filter(Boolean);
}
// 后台预取：不阻塞流程，失败静默（真到判定页时 ensure 会再走一次并抛出）。
// 把当前题之后两三题的片拉齐，答题节奏不被打断；只补还没到的字段。
export const prefetchWords = words => {
  const seen = new Set();
  for (const w of words) {
    const i = POS.get(w);
    if (i == null) continue;
    const s = sliceOf(i);
    if (seen.has(s)) continue;
    seen.add(s);
    loadSliceWithRetry(s).then(rows => applySlice(s, rows)).catch(() => {});
  }
};

// 筛选与出题顺序只依赖索引字段：是否含汉字、读音数、词长与词频
export function pool(settings){
  return DECK.filter(d => (!settings.kanji || KANJI.test(d.w))
    && (!settings.maxRead || d.a.length <= 3)
    && (!settings.maxLen || [...d.w].length <= 4));
}

// 出题顺序：随机，或「优先未答对过的词，再按频率」。轮次练习与自由挑战共用。
// 掌握度查询由状态层传入，词表访问层不持有统计副本。
export function ordered(p, settings, wordRec){
  if (settings.order === 'rand') {
    for (let i = p.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [p[i], p[j]] = [p[j], p[i]]; }
  } else {
    p.sort((a, b) => (wordRec(a.w).ok - wordRec(b.w).ok) || a.f - b.f);
  }
  return p;
}
