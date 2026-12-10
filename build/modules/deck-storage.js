// 按练习集隔离的存储（spec #79 / ticket #81/#83）：词条身份为 (练习集ID, 规范词头)，
// 累计统计、FSRS 调度卡与续玩会话都包进 kaishi-v2 的 byDeck[练习集ID]。
// 首次启动且新键不存在时，把旧裸词头键（kaishi-stats / kaishi-fsrs / kaishi-session）
// 一次性迁移进默认练习集；旧键保留只读不删，迁移失败吞掉异常、不影响启动。
// 偏好键（语言 / 风格 / 主题 / 设置 / 挑战条件）仍全局，不进 byDeck。
// 本模块是存储键的唯一所有者：状态层与调度卡层都从这里读写，不各自拼键。
// 切换练习集时 setDeckId 把「当前段」指向目标 byDeck 段，读写自动落到新集。
import {LS} from './util.js';
import {canon, DECK_SET_ID} from './deck.js';

export let DECK_ID = DECK_SET_ID;   // 当前练习集（默认 kaishi-1.5k）
export const V2_KEY = 'kaishi-v2';
const SEP = '\x1f';                 // 练习集 ID 与规范词头的分隔符：不会出现在词头里

// 复合身份：稳定且无碰撞；同一词头在两个练习集里各学各的
export const deckKey = canonWord => DECK_ID + SEP + canonWord;
// 存储键归一成复合身份：已是复合身份的原样保留（迁移来的旧裸键才包一层）
export const canonKey = key => (typeof key === 'string' && key.startsWith(DECK_ID + SEP)) ? key : deckKey(canon(key));
// 复合身份拆出规范词头：按词表索引查表与界面显示用
export const wordOf = key => key.startsWith(DECK_ID + SEP) ? key.slice(DECK_ID.length + SEP.length) : key;
// 是否已是复合身份（迁移来的旧裸词头键不是，读取时归一）
export const isCompositeKey = key => typeof key === 'string' && key.startsWith(DECK_ID + SEP);

const V2_V = 1;
// byDeck 里每个练习集的一段：stats / fsrs / session 三段各自的旧键形状
const emptyPart = () => ({stats: null, fsrs: null, session: null});
const emptyV2 = () => ({v: V2_V, byDeck: {['kaishi-1.5k']: emptyPart()}});

// ---- 一次性迁移：只在首次启动且新键不存在时跑
function migrate(){
  if (LS.g(V2_KEY, null)) return;
  try {
    const v2 = emptyV2();
    const part = v2.byDeck['kaishi-1.5k'];
    part.stats = LS.g('kaishi-stats', null);
    part.fsrs = LS.g('kaishi-fsrs', null);
    part.session = LS.g('kaishi-session', null);
    LS.s(V2_KEY, v2);
  } catch (e) {
    // 迁移失败不影响启动：宁可这次用全新结构，也不要让页面起不来
  }
}
migrate();

// ---- 读写入口：内存里持有一份 v2，各段由所有者整体替换后再落盘
let V2 = LS.g(V2_KEY, null);
if (!V2 || typeof V2 !== 'object' || !V2.byDeck || typeof V2.byDeck !== 'object') V2 = emptyV2();
if (!V2.byDeck['kaishi-1.5k']) V2.byDeck['kaishi-1.5k'] = emptyPart();
const part = () => {
  if (!V2.byDeck[DECK_ID]) V2.byDeck[DECK_ID] = emptyPart();
  return V2.byDeck[DECK_ID];
};

// 切换当前练习集：后续 getPart/setPart/persist 都落到新集的一段
export function setDeckId(id){
  if (!id || id === DECK_ID) return;
  DECK_ID = id;
  part();
}

export const getPart = part;
export const setPart = patch => Object.assign(part(), patch);
export const persist = () => {
  try { LS.s(V2_KEY, V2); } catch (e) { /* 写入失败（如配额）不阻断当次操作 */ }
};
