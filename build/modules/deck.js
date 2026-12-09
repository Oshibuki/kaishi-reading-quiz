// 词表访问：轻量索引（DECK_INDEX）与全量词表（DECK）的唯一读取处。
// 首屏只用索引：规范词头、按词头索引、筛选与出题顺序都不需要义项；
// 判定页与回退路径按需 import 全量词表模块，词条对象的义项与英文义项原地补全。
// 不读偏好、不写共享状态——筛选条件与掌握度查询由调用方传入。
import {DECK_INDEX, DECK_VERSION as INDEX_VERSION, ALIASES} from '../deck-index.js';

// Entry layout: 索引行 = [词头, 受容读音, 词频, 英文词形或空, 首义项录音键]
// 全量词表到达后词条对象补全 r（义项）与 e（英文义项），引用保持不变。
export const DECK_VERSION = INDEX_VERSION;

// 统计与语言的解耦：键用规范词头，别名把已知异形词归并到同一词头。
// ALIASES 由构建从 build/merge.py 注入（唯一来源）；英文卡包原文放在 ew，这里再补一层数据驱动的别名。
export {DECK_INDEX, ALIASES};
export const canon = w => ALIASES[w] || w;

// 按词头索引：复习队列、会话恢复与判定页当前卡都从这里取词条对象，保持引用不变。
export const BY_WORD = new Map(DECK_INDEX.map(([w]) => [w, null]));
export const byWord = w => BY_WORD.get(w) || null;

const KANJI = /[\u3400-\u9fff\uf900-\ufaff]/;

// 词条对象：索引字段先落地（词头、读音、词频、英文词形、首义项录音键），
// r / e 等全量词表到达后由 loadFull 原地补全。
export const DECK = DECK_INDEX.map(([w, a, f, ew, key]) => ({w, a, f, ew: ew || undefined, key, r: null, e: null}));
for (const d of DECK) BY_WORD.set(d.w, d);

// ---- 全量词表按需加载：判定页、结算页与回退路径共用，模块只取一次 ----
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
const copyFromFull = w => {
  const i = fullPos.get(w);
  if (i == null) return null;
  const src = FULL_REF[i], d = DECK[i];
  d.r = src.r; d.e = src.e; d.ew = src.ew || d.ew;
  return d;
};
let FULL_REF = [];

// 确保单个词条已补全（判定页当前卡）；词条缺失或全量失败时 reject
export const ensureWord = w => loadFull().then(FULL => {
  fullPos.clear();
  for (let i = 0; i < FULL.length; i++) fullPos.set(FULL[i].w, i);
  FULL_REF = FULL;
  return copyFromFull(w);
});
// 确保一批词条已补全（结算页错词列表、预取当前题之后两三题）
export const ensureWords = words => loadFull().then(FULL => {
  fullPos.clear();
  for (let i = 0; i < FULL.length; i++) fullPos.set(FULL[i].w, i);
  FULL_REF = FULL;
  return words.map(copyFromFull).filter(Boolean);
});
// 后台预取：不阻塞流程，失败静默（真到判定页时 ensureWord 会再走一次并抛出）
export const prefetchWords = words => { loadFull().catch(() => {}); };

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
