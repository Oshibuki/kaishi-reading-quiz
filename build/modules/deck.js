// 词表访问：轻量索引（DECK_INDEX）、词条分片（SLICE）与全量词表（DECK）的唯一读取处。
// 首屏只用索引：规范词头、按词头索引、筛选与出题顺序都不需要义项；
// 判定页按需加载词条所在分片（每片 250 词，只存义项与英文义项），失败先重试一次再回退
// 全量词表模块；词条对象的义项与英文义项原地补全，引用保持不变。
// 多练习集（spec #79 / ticket #83）：模块持有「当前练习集」的整份数据上下文，
// 切换时整体替换；导出的 DECK_INDEX / BY_WORD / DECK / DECK_VERSION / ALIASES / AUDIO_NAMESPACE
// 都是 live binding，消费方无需改导入路径。默认集仍静态导入原有索引与分片加载表，
// 首屏请求与字节行为不变；命名集按登记表里的路径动态导入。
import {DECK_INDEX as DEFAULT_INDEX, DECK_VERSION as DEFAULT_VERSION,
  CONTENT_LANGUAGES as DEFAULT_CONTENT_LANGS,
  ALIASES as DEFAULT_ALIASES} from '../deck-index.js';
import {SLICE_VERSION as DEFAULT_SLICE_VERSION, SLICE_SIZE as DEFAULT_SLICE_SIZE,
  loadSlice as DEFAULT_LOAD_SLICE} from '../deck-slices/loader.js';
import {DECKS, DEFAULT_DECK_ID} from '../decks/registry.js';

// 结构化义项（新卡包）转成判定页沿用的旧 8 元组形状，关系词留在词条上作附件，
// 这样练习 / 判定 / 统计 / 复习流程不必各自认识两种形状。
// 带繁体影射的义项在 8 元组后追加第 8/9 项（meaningTC / exampleTranslationTC），
// 既有按 0–7 下标的消费方不受影响，繁体内容语言的选择读追加项。
export const asSense = s => Array.isArray(s) ? s : [
  s.reading || '', s.meaning || '', s.pos || '', s.notes || '',
  s.example || '', s.exampleTranslation || '', s.audioKey || null,
  s.frequency == null ? 99999 : s.frequency,
  s.meaningTC || '', s.exampleTranslationTC || '',
];
const relationsOf = senses => Array.isArray(senses)
  ? senses.map(s => Array.isArray(s) ? [] : (s.relations || [])) : [];

// ---- 当前练习集的数据上下文：所有数据访问入口都读它，不各自持有副本
function makeContext(id, mod, loader){
  const index = mod.DECK_INDEX;
  const version = mod.DECK_VERSION;
  const aliases = mod.ALIASES || {};
  const namespace = mod.AUDIO_NAMESPACE || '';
  const contentLangs = mod.CONTENT_LANGUAGES || DEFAULT_CONTENT_LANGS;
  const byWord = new Map();
  const pos = new Map(index.map(([w], i) => [w, i]));
  const deck = index.map(([w, a, f, ew, key]) => ({w, a, f, ew: ew || undefined, key, r: null, e: null}));
  for (const d of deck) byWord.set(d.w, d);
  const sliceCache = new Map();
  const fullPos = new Map();
  let fullRef = [], fullPromise = null;
  return {id, index, version, aliases, namespace, contentLangs, byWord, pos, deck, sliceCache,
          fullPos, fullRef, get fullPromise(){ return fullPromise; },
          set fullPromise(v){ fullPromise = v; },
          sliceSize: loader.SLICE_SIZE, sliceVersion: loader.SLICE_VERSION,
          loadSlice: loader.loadSlice, fullUrl: null};
}

// 默认集：同步从静态导入建立上下文，首屏不增加任何请求
const defaultLoader = {SLICE_SIZE: DEFAULT_SLICE_SIZE, SLICE_VERSION: DEFAULT_SLICE_VERSION,
  loadSlice: DEFAULT_LOAD_SLICE};
let ctx = makeContext(DEFAULT_DECK_ID,
  {DECK_INDEX: DEFAULT_INDEX, DECK_VERSION: DEFAULT_VERSION,
   CONTENT_LANGUAGES: DEFAULT_CONTENT_LANGS,
   ALIASES: DEFAULT_ALIASES}, defaultLoader);
ctx.fullUrl = '../deck.js';

// live binding：切换练习集后整体替换，消费方看到的始终是选中集的数据
export let DECK_INDEX = ctx.index;
export let DECK_VERSION = ctx.version;
export let ALIASES = ctx.aliases;
export let DECK_SET_ID = ctx.id;
export let AUDIO_NAMESPACE = ctx.namespace;
export let CONTENT_LANGS = ctx.contentLangs;
export let BY_WORD = ctx.byWord;
export let DECK = ctx.deck;

export const canon = w => ctx.aliases[w] || w;

// 按登记表里的路径加载另一集：先取索引与分片加载表，再整体换掉上下文
export async function activateDeck(id){
  if (id === ctx.id) return;
  const entry = DECKS.find(d => d.id === id);
  if (!entry) throw new Error(`未知练习集：${id}`);
  const [mod, loader] = await Promise.all([import(entry.indexUrl), import(entry.loaderUrl)]);
  const next = makeContext(id, mod, loader);
  next.fullUrl = entry.fullUrl;
  // 校验索引版本与分片加载表版本一致，跨集数据不混用
  if (next.version !== next.sliceVersion) {
    throw new Error(`词表版本不一致：索引 ${next.version} / 分片 ${next.sliceVersion}`);
  }
  ctx = next;
  DECK_INDEX = ctx.index; DECK_VERSION = ctx.version; ALIASES = ctx.aliases;
  DECK_SET_ID = ctx.id; AUDIO_NAMESPACE = ctx.namespace; CONTENT_LANGS = ctx.contentLangs;
  BY_WORD = ctx.byWord; DECK = ctx.deck;
}
export const deckEntryOf = id => DECKS.find(d => d.id === id) || null;
export const allDecks = () => DECKS.slice();

// ---- 词条分片按需加载：判定页、结算页与回退路径共用，模块只取一次 ----
// 成功一次就复用；失败不缓存（删掉条目），让下一次 ensure 能重试。
function validateSlice(rows, s){
  if (ctx.sliceVersion !== ctx.version) {
    throw new Error(`词表版本不一致：索引 ${ctx.version} / 分片 ${ctx.sliceVersion}`);
  }
  const expect = Math.min(ctx.sliceSize, ctx.deck.length - s * ctx.sliceSize);
  if (rows.length !== expect) {
    throw new Error(`分片条数不一致：第 ${s} 片 ${rows.length} / ${expect}`);
  }
}

function loadSliceRows(s){
  if (!ctx.sliceCache.has(s)) {
    const p = ctx.loadSlice(s).then(({SLICE: rows}) => { validateSlice(rows, s); return rows; });
    p.catch(() => ctx.sliceCache.delete(s));
    ctx.sliceCache.set(s, p);
  }
  return ctx.sliceCache.get(s);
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
    const d = ctx.deck[s * ctx.sliceSize + k];
    if (d && d.r == null) {
      d.r = rows[k][0].map(asSense);
      d.e = rows[k][1];
      d.relations = relationsOf(rows[k][0]);
    }
  }
}

// ---- 全量词表按需加载：分片失败后的回退路径，模块只取一次 ----
const loadFull = () => {
  if (!ctx.fullPromise) {
    const url = ctx.fullUrl;
    ctx.fullPromise = import(url).then(({DECK: FULL, DECK_VERSION: FULL_VERSION}) => {
      if (FULL_VERSION !== ctx.version) {
        throw new Error(`词表版本不一致：索引 ${ctx.version} / 全量 ${FULL_VERSION}`);
      }
      if (FULL.length !== ctx.deck.length) {
        throw new Error(`词表条数不一致：索引 ${ctx.deck.length} / 全量 ${FULL.length}`);
      }
      return FULL;
    });
  }
  return ctx.fullPromise;
};
// 全量词表的位置表：ensure 时按词头找到条目并把义项与英文义项复制到索引词条上，
// 词条对象引用保持不变（队列、当前题与判定页当前卡都指着同一批对象）。
const copyFromFull = w => {
  const i = ctx.fullPos.get(w);
  if (i == null) return null;
  const src = ctx.fullRef[i], d = ctx.deck[i];
  d.r = src.r.map(asSense); d.e = src.e; d.ew = src.ew || d.ew;
  d.relations = relationsOf(src.r);
  return d;
};
// 全量失败（含版本/条数不一致）时再回退分片：两条路径互为备份，都失败才 reject。
// wordsFromSlices 只在全量不可用时调用一次，不会与外层 ensure 形成循环。
async function fillFromFull(words, wordsFromSlices){
  let FULL;
  try { FULL = await loadFull(); }
  catch (e) { return wordsFromSlices(e); }
  ctx.fullPos.clear();
  for (let i = 0; i < FULL.length; i++) ctx.fullPos.set(FULL[i].w, i);
  ctx.fullRef = FULL;
  return words.map(copyFromFull).filter(Boolean);
}

// 确保单个词条已补全（判定页当前卡）；词条缺失、分片与全量都失败时 reject
export async function ensureWord(w){
  const i = ctx.pos.get(w);
  if (i == null) throw new Error(`词条「${w}」不在词表里`);
  const s = Math.floor(i / ctx.sliceSize);
  try {
    const rows = await loadSliceWithRetry(s);
    applySlice(s, rows);
    return ctx.deck[i];
  } catch (e) {
    const retrySlices = async () => {
      const rows = await loadSliceWithRetry(s);
      applySlice(s, rows);
      return ctx.deck[i];
    };
    return (await fillFromFull([w], retrySlices))[0];
  }
}
// 确保一批词条已补全（结算页错词列表、预取当前题之后两三题）
export async function ensureWords(words){
  const indices = [];
  for (const w of words) { const i = ctx.pos.get(w); if (i != null) indices.push(i); }
  if (!indices.length) return [];
  const bySlice = () => {
    const m = new Map();
    for (const i of indices) {
      const s = Math.floor(i / ctx.sliceSize);
      if (!m.has(s)) m.set(s, []);
      m.get(s).push(i);
    }
    return m;
  };
  try {
    const groups = bySlice();
    const loaded = await Promise.all([...groups.keys()].map(loadSliceWithRetry));
    [...groups.keys()].forEach((s, idx) => applySlice(s, loaded[idx]));
  } catch (e) {
    await fillFromFull(words, async () => {
      const groups = bySlice();
      const loaded = await Promise.all([...groups.keys()].map(loadSliceWithRetry));
      [...groups.keys()].forEach((s, idx) => applySlice(s, loaded[idx]));
    });
  }
  return words.map(w => { const i = ctx.pos.get(w); return i == null ? null : ctx.deck[i]; }).filter(Boolean);
}
// 后台预取：不阻塞流程，失败静默（真到判定页时 ensure 会再走一次并抛出）。
// 把当前题之后两三题的片拉齐，答题节奏不被打断；只补还没到的字段。
export const prefetchWords = words => {
  const seen = new Set();
  for (const w of words) {
    const i = ctx.pos.get(w);
    if (i == null) continue;
    const s = Math.floor(i / ctx.sliceSize);
    if (seen.has(s)) continue;
    seen.add(s);
    loadSliceWithRetry(s).then(rows => applySlice(s, rows)).catch(() => {});
  }
};

const KANJI = /[\u3400-\u9fff\uf900-\ufaff]/;

// 筛选与出题顺序只依赖索引字段：是否含汉字、读音数、词长与词频
export function pool(settings){
  return ctx.deck.filter(d => (!settings.kanji || KANJI.test(d.w))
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
