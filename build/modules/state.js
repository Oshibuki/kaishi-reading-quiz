// 共享状态：偏好、累计统计、导航、本轮练习、复习、挑战与纯 UI 状态都只在这里定义一次。
// 只依赖工具层与词表访问层；不碰界面文案、主题渲染、调度卡算法、音频、视图 HTML 与流程。
// 读状态直接引用导出的实时绑定；所有赋值都经 write 下的入口，保证只有一个所有者。
import {LS} from './util.js';
import {canon, BY_WORD, CONTENT_LANGS} from './deck.js';
import {canonKey, deckKey, getPart, setPart, persist, setDeckId} from './deck-storage.js';

// ---- 偏好：语言 / 视觉风格 / 主题 / 出题设置 / 自由挑战条件
// 首次访问按浏览器语言选择：en* 用英文，其余用中文；之后沿用用户的选择
export let LANG = (() => {
  const saved = LS.g('kaishi-lang', null);
  if (saved === 'zh' || saved === 'en') return saved;
  return /^en\b|^en-/i.test(navigator.language || '') ? 'en' : 'zh';
})();
// 内容语言与界面语言正交：界面语言管文案，内容语言管释义语种（spec #79 / ticket #85）。
// 取值按当前练习集构建期声明的 CONTENT_LANGS 校验；没存过选择时跟随界面语言
//（界面语言本身就是受支持的内容语言时），否则落到第一可用语种。
export let CONTENT_LANG = (() => {
  const saved = LS.g('kaishi-content-lang', null);
  if (saved && CONTENT_LANGS.includes(saved)) return saved;
  const uiMatched = LANG === 'en' ? 'en' : 'zh-CN';
  return CONTENT_LANGS.includes(uiMatched) ? uiMatched : (CONTENT_LANGS[0] || 'zh-CN');
})();
// 视觉风格默认开二次元；data-art 只影响表现层，与系统深色偏好正交
export let ART = (() => {
  const saved = LS.g('kaishi-art', null);
  return saved === 'anime' || saved === 'paper' ? saved : 'anime';
})();
// 主题偏好三态：默认跟随系统；与视觉风格正交，两者合成为 data-ui-theme 四值。
export let THEME = (() => {
  const saved = LS.g('kaishi-theme', null);
  return saved === 'system' || saved === 'light' || saved === 'dark' ? saved : 'system';
})();
export let S = Object.assign({kanji:true, maxRead:true, maxLen:true, order:'freq', count:20, auto:true, roma:'wrong'}, LS.g('kaishi-set', {}));

export const CH_KEY = 'kaishi-challenge';
export const CH_TIMES = [60, 180, 300, 600, 900];   // 时长条件可选项（秒）
export const CH_ACCS = [70, 80, 90, 100];           // 正确率条件可选项（百分比）
export const CH_ACC_MIN = 5;                        // 正确率条件的样本下限：少于这么多题不按正确率结束
export const CH_DEF = {countOn:true, countN:20, timeOn:false, timeSec:300, accOn:false, accPct:90};
export let CH = Object.assign({}, CH_DEF, LS.g(CH_KEY, {}));

// ---- 导航状态：view 显式记录当前显示哪个视图，不由 phase 反推。
// 挑战计时在统计视图里到点时，视图仍是 stats，而挑战已经结算（chPhase 已经是 done）。
// 练习与自由挑战各自保留自己的子 phase，切视图只换 view，互不覆盖。
export const VIEWS_LIST = ['practice', 'stats', 'challenge'];
export let view = 'practice';
export let phase = 'home';     // 练习视图内的子页：home / quiz / answer / done
export let chPhase = 'form';   // 自由挑战视图内的子页：form / quiz / answer / done

// ---- 本轮练习状态：total / firstOk 是本轮题数与首次答对；skip、redo 随本轮清零
export let total = 0, Q = [], cur = null, lastCard = null, lastResult = null, missed = [], firstOk = 0;
export let roundSkip = 0, roundRedo = 0;
// 错词「你打的」最近一次原文：结算页错词行要显示用户打错的读音（#92 §4.5）。
// 只记规范词头 → 用户输入原串；跳过与「不再出现」不记（没有打错内容可显示）。
export let missedTyped = Object.create(null);

// ---- 复习状态：复习不是第四个视图，view 仍是 stats，rev 非空表示正在复习，revPhase 是子页。
export let rev = null;          // {keys, i, ok, bad, total, last, lr}；null 表示不在复习
export let revPhase = null;     // quiz / answer / done；null 表示不在复习

// ---- 挑战运行状态：挑战本身不持久化，只保存条件偏好 CH
export let chal = null, chTimer = 0;

// ---- 累计统计与迁移
// 统计结构：{v:2, n:累计作答, ok:累计答对, w:{规范词头:掌握度}}
// 掌握度 = {ok:累计答对, bad:累计答错, last:最近结果('ok'|'bad'|null), streak:连续答对}
export const STATS_V = 2;
export const newStats = () => ({v: STATS_V, n: 0, ok: 0, w: {}});
export const emptyRec = () => ({ok: 0, bad: 0, last: null, streak: 0});
export const asCount = v => Math.max(0, Math.trunc(Number(v)) || 0);
const asLast = v => (v === 'ok' || v === 'bad') ? v : null;
// 旧记录没有 last/streak（ticket 06 才加），缺省为「未知」与 0；补齐后再次加载就无需改动
function asRecord(val){
  const rec = {ok: asCount(val.ok), bad: asCount(val.bad), last: asLast(val.last), streak: asCount(val.streak)};
  const stale = !('last' in val) || !('streak' in val) || rec.last !== val.last || rec.streak !== val.streak;
  return {rec, stale};
}
// 旧版本把 w[词] 直接存成「答对次数」的数字；迁移时保留这个数字，答错次数记为 0
export function normalizeStats(raw){
  const st = newStats();
  if (!raw || typeof raw !== 'object') return {st, changed: false};
  let changed = raw.v !== STATS_V;
  st.n = asCount(raw.n);
  st.ok = asCount(raw.ok);
  const src = (raw.w && typeof raw.w === 'object') ? raw.w : {};
  for (const key of Object.keys(src)) {
    const val = src[key];
    let rec;
    if (typeof val === 'number') { rec = {ok: asCount(val), bad: 0, last: null, streak: 0}; changed = true; }
    else if (val && typeof val === 'object') {
      const norm = asRecord(val);
      rec = norm.rec;
      if (norm.stale) changed = true;
    } else { changed = true; continue; }
    const k = canonKey(key);
    if (k !== key) changed = true;
    const prev = st.w[k];
    if (prev) {
      // 同一词头出现多条记录（异形词归并）：累计相加；最近结果与连续答对无从判断，按未知处理
      st.w[k] = {ok: prev.ok + rec.ok, bad: prev.bad + rec.bad, last: null, streak: 0};
      changed = true;
    } else {
      st.w[k] = rec;
    }
  }
  return {st, changed};
}
const loadedStats = normalizeStats(getPart().stats);
export let ST = loadedStats.st;
if (loadedStats.changed) { setPart({stats: ST}); persist(); }

// 切换练习集：存储段、累计统计与轮次状态一起换成目标集的那一份。
// 词条身份与 canonKey 都读 deck-storage 的当前 ID，所以必须先切 ID 再读统计。
export function switchDeckState(id, save = true){
  if (save) saveSession(); // 先把当前集的续玩进度落盘（启动时还没恢复会话，不能写）
  setDeckId(id);
  // 内容语言降级：目标集不支持当前内容语言时切到第一可用语种（ADR-0013 的文档记录取舍）
  if (!CONTENT_LANGS.includes(CONTENT_LANG)) write.contentLang(CONTENT_LANGS[0]);
  const normalized = normalizeStats(getPart().stats);
  ST = normalized.st;
  if (normalized.changed) { setPart({stats: ST}); persist(); }
  // 当前轮重置：切换练习集不把一集的题目带进另一集
  total = 0; Q = []; cur = null; lastCard = null; lastResult = null; missed = [];
  firstOk = 0; roundSkip = 0; roundRedo = 0; missedTyped = Object.create(null);
  phase = 'home'; view = 'practice';
  rev = null; revPhase = null;
  chal = null; chTimer = 0; chPhase = 'form';
  statsQuery = ''; statsPage = 1; askClear = false; askRestart = false;
  announcedKey = null; announcedDue = null; liveOverride = null; dataError = null;
  restoreSession();
}

// ---- 纯 UI 状态：搜索词、分页、清空确认与读屏播报缓存
export const STATS_PAGE = 50;   // 长列表默认只渲染一页，1476 条数据也不卡
export let statsQuery = '', statsPage = 1, askClear = false, askRestart = false;
export let announcedKey = null;
// 上一次播报时的待复习数量：null 表示还没播过（首次绘制只记基线，不播报）
export let announcedDue = null;
// 这一次绘制要强制播报的文案（复习开始/结束）：由动作在 draw() 之前设置，draw() 用完即清
export let liveOverride = null;
// 全量词表加载失败（判定页/结算页要等它）：保留当前页并给出可重试提示，成功后清空
export let dataError = null;

// ---- 状态派生查询：只读，不改变任何状态
// 某个词头的掌握度记录（按 (练习集ID, 规范词头) 复合身份归并）
export const wordRec = w => ST.w[deckKey(canon(w))] || emptyRec();
export const inReview = () => view === 'stats' && !!revPhase;
export const atAnswer = () => inReview() ? revPhase === 'answer' : (view === 'challenge' ? chPhase === 'answer' : view === 'practice' && phase === 'answer');
export const atQuiz = () => inReview() ? revPhase === 'quiz' : (view === 'challenge' ? chPhase === 'quiz' : view === 'practice' && phase === 'quiz');
// 判定页要显示的那张卡与那次结果：练习、自由挑战与复习各留一份，切视图互不覆盖
export const cardShown = () => inReview() ? ((rev && rev.last) ? (BY_WORD.get(rev.last) || null) : null) : (view === 'challenge' && chal ? chal.card : lastCard);
export const resultShown = () => inReview() ? (rev ? rev.lr : null) : (view === 'challenge' && chal ? chal.res : lastResult);
// 进入「练习」时按会话状态挑子页：进行中回到当前题，已结算留在结算，否则看设置
export function practiceSubView(){
  if (phase === 'quiz' || phase === 'answer') return Q.length ? 'quiz' : phase === 'answer' ? 'answer' : 'done';
  return phase;   // home / done 原样
}
export const chReady = () => !!(CH.countOn || CH.timeOn || CH.accOn);
export const chAccuracy = () => (chal && chal.total) ? Math.round(chal.ok * 100 / chal.total) : 0;
export const chDue = () => {
  if (CH.countOn && chal.total >= Math.max(1, CH.countN)) return 'count';
  if (chal.deadline && Date.now() >= chal.deadline) return 'time';
  if (CH.accOn && chal.total >= CH_ACC_MIN && chAccuracy() >= CH.accPct) return 'acc';
  return null;
};
export const chExpired = () => !!(chal && !chal.reason && chal.deadline && Date.now() >= chal.deadline);

// 复习的一题：题目对象与练习同形（d = 词条，miss = 本轮第几次作答）；复习没有重做，miss 恒为 0
export const asCur = d => ({d, miss: 0});
export function addMissed(d){ if (!missed.includes(d)) missed.push(d); }
// 答错时记录用户打的原串：结算页错词行的「你打的」；跳过不记（没有打错内容）
export function setMissedTyped(w, typed){ if (typed) missedTyped[canon(w)] = typed; }

// 一次作答计入累计统计与词条掌握度；轮次练习与自由挑战共用
export function recordAnswer(d, ok){
  ST.n++;
  // 只有答对/答错进入 mastery；跳过与「不再出现」不写掌握度，也不动 last/streak
  const key = deckKey(canon(d.w)), rec = ST.w[key] || (ST.w[key] = emptyRec());
  if (ok) { ST.ok++; rec.ok++; rec.streak++; rec.last = 'ok'; }
  else { rec.bad++; rec.streak = 0; rec.last = 'bad'; }
  setPart({stats: ST}); persist();
}
// 清空只动累计统计与词条掌握度：当前题目、会话进度与设置都不受影响
export function resetStats(){
  ST = newStats();
  setPart({stats: ST}); persist();
  askClear = false;
  statsQuery = ''; statsPage = 1;
}

// ---- 会话保存与恢复：只记词头与计数，调度卡本身仍在按集存储的 fsrs 段里，不在会话里重复存。
// 启动（boot）走到异步数据等待前先关掉保存：那一小段窗口里外部可能已经清掉存储
// （测试的清空+刷新），晚到的保存会把旧进度又写回去。同步启动与启动后的照常保存。
let savingEnabled = true;
export const pauseSaving = () => { savingEnabled = false; };
export const resumeSaving = () => { savingEnabled = true; };
export function saveSession(){
  if (!savingEnabled) return;
  setPart({session: {view, phase, total, firstOk, skip: roundSkip, redo: roundRedo,
    Q: Q.map(x => [x.d.w, x.miss]), missed: missed.map(d => d.w), typed: {...missedTyped},
    last: lastCard ? lastCard.w : null, lr: lastResult,
    rev: rev && {keys: rev.keys.slice(), i: rev.i, ok: rev.ok, bad: rev.bad, total: rev.total, last: rev.last, lr: rev.lr},
    revPhase}});
  persist();
}
// 刷新后能恢复的练习子页。自由挑战不持久化，挑战的子页一个都不在其中
const RESTORABLE_PHASES = ['home', 'quiz', 'answer', 'done'];
export const isView = v => VIEWS_LIST.includes(v);

// 复习的子页：与练习同名的三页，判定页另存那次结果
const isRevPhase = p => p === 'quiz' || p === 'answer' || p === 'done';
const asRevLr = v => (v && typeof v === 'object' && v.kind === 'ans' && typeof v.ok === 'boolean' &&
  typeof v.typed === 'string') ? {kind: 'ans', ok: v.ok, typed: v.typed} : null;

// 复习的刷新续做：只有仍在统计视图、形状合法、词头过滤后非空时才回到复习。
// 判定页要靠 last 才能渲染那一题；last 无效就没有判定可显示，退回该题的答题页（都答完了就看结算）。
function restoreReview(s){
  if (view !== 'stats' || !isRevPhase(s.revPhase)) return;
  const raw = s.rev;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.keys)) return;
  const keys = raw.keys.map(k => canon(String(k))).filter(k => BY_WORD.has(k));
  if (!keys.length) return;
  const total = keys.length, i = Math.min(asCount(raw.i), total);
  const last = (typeof raw.last === 'string' && BY_WORD.has(canon(raw.last))) ? canon(raw.last) : null;
  const lr = asRevLr(raw.lr);
  let p = s.revPhase;
  if (p === 'answer' && (!last || !lr)) p = i < total ? 'quiz' : 'done';
  if (p !== 'done' && i >= total) p = 'done';
  rev = {keys, i, ok: Math.min(asCount(raw.ok), total), bad: Math.min(asCount(raw.bad), total), total,
    last: p === 'done' ? null : last, lr: p === 'answer' ? lr : null};
  revPhase = p;
}

export function restoreSession(){
  const s = getPart().session;
  if (!s) return;
  const find = w => BY_WORD.get(w);
  if (Array.isArray(s.Q)) {
    Q = s.Q.map(([w, m]) => ({d: find(w), miss: m})).filter(x => x.d);
  } else {
    Q = [];
  }
  missed = (s.missed || []).map(find).filter(Boolean);
  total = s.total || Q.length; firstOk = s.firstOk || 0;
  roundSkip = s.skip || 0; roundRedo = s.redo || 0;
  missedTyped = Object.assign(Object.create(null), (s.typed && typeof s.typed === 'object') ? s.typed : {});
  lastCard = s.last ? (find(s.last) || null) : null; lastResult = s.lr || null;
  cur = Q[0] || null;
  const known = RESTORABLE_PHASES.includes(s.phase);
  phase = known ? s.phase : 'home';
  if (phase === 'answer' && !lastCard) phase = Q.length ? 'quiz' : 'done';
  if (phase === 'quiz' && !Q.length) phase = 'done';
  // 视图：新会话显式存了 view；旧会话只有 phase，按 phase 迁移（旧统计页 → 统计视图，
  // 挑战的子页不持久化，连同「从挑战返回」一起丢弃）
  if (isView(s.view)) view = s.view;
  else view = s.phase === 'stats' ? 'stats' : 'practice';
  if (view === 'challenge') chPhase = 'form';
  // 连练习子页都不认识的会话没有内容可恢复（例如旧版的 chdone）：回练习视图
  if (!known && s.phase !== 'stats') view = 'practice';
  // 复习是统计视图内的模式：视图不在统计时它的进度不恢复（复习本身没结束，只是人走开了）
  restoreReview(s);
}

// ---- 唯一的写入口：跨模块赋值都从这里走，避免条目各自持有状态副本
export const write = {
  lang(v){ LANG = v; LS.s('kaishi-lang', v);
    // 内容语言还没被用户显式选择过时跟随界面语言（默认集旧行为：内容随界面走）；
    // 显式选过之后就与界面语言解耦，各自独立切换
    if (!LS.g('kaishi-content-lang', null)) {
      const uiMatched = v === 'en' ? 'en' : 'zh-CN';
      if (CONTENT_LANGS.includes(uiMatched)) CONTENT_LANG = uiMatched;
    }
  },
  // 内容语言只接受当前练习集声明支持的语种；等于当前值也照写（显式选择的标记要落盘，
  // 否则界面语言切换时会把内容语言又拖走）
  contentLang(v){
    if (v && CONTENT_LANGS.includes(v)) {
      CONTENT_LANG = v; LS.s('kaishi-content-lang', v);
    }
  },
  art(v){ ART = v; LS.s('kaishi-art', v); },
  theme(v){ THEME = v; LS.s('kaishi-theme', v); },
  settings(v){ S = v; LS.s('kaishi-set', v); },
  challenge(v){ CH = v; LS.s(CH_KEY, v); },
  nav(patch){
    if ('view' in patch) view = patch.view;
    if ('phase' in patch) phase = patch.phase;
    if ('chPhase' in patch) chPhase = patch.chPhase;
  },
  round(patch){
    const field = {
      total: v => total = v, Q: v => Q = v, cur: v => cur = v,
      lastCard: v => lastCard = v, lastResult: v => lastResult = v, missed: v => missed = v,
      firstOk: v => firstOk = v, roundSkip: v => roundSkip = v, roundRedo: v => roundRedo = v,
      missedTyped: v => missedTyped = v
    };
    for (const k in field) if (k in patch) field[k](patch[k]);
  },
  review(patch){
    if ('rev' in patch) rev = patch.rev;
    if ('revPhase' in patch) revPhase = patch.revPhase;
  },
  chal(patch){
    if ('chal' in patch) chal = patch.chal;
    if ('chTimer' in patch) chTimer = patch.chTimer;
  },
  ui(patch){
    if ('statsQuery' in patch) statsQuery = patch.statsQuery;
    if ('statsPage' in patch) statsPage = patch.statsPage;
    if ('askClear' in patch) askClear = patch.askClear;
    if ('askRestart' in patch) askRestart = patch.askRestart;
    if ('announcedKey' in patch) announcedKey = patch.announcedKey;
    if ('announcedDue' in patch) announcedDue = patch.announcedDue;
    if ('liveOverride' in patch) liveOverride = patch.liveOverride;
    if ('dataError' in patch) dataError = patch.dataError;
  }
};
