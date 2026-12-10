// 流程控制：练习、复习、自由挑战三个状态机与视图切换，以及渲染调用关系。
// 依赖方向：只调用渲染层（draw）与状态层写入口；不碰视图 HTML。
import {$, hira, mmss, plain, LS} from './util.js';
import {BY_WORD, pool, ordered, ensureWord, ensureWords, prefetchWords,
  activateDeck, allDecks, DECK_SET_ID} from './deck.js';
import {view, phase, chPhase, Q, cur, rev, revPhase, chal, chTimer, total, firstOk, roundSkip,
  roundRedo, missed, inReview, write, S, CH, asCur, addMissed, setMissedTyped, recordAnswer, cardShown,
  practiceSubView, isView, atAnswer, wordRec, chDue, chExpired, resetStats,
  statsPage, restoreSession, lastCard, pauseSaving, resumeSaving, switchDeckState} from './state.js';
import {msg, fmt, senseSentence, applyLang} from './i18n.js';
import {dueKeys, dueCount as dueCountNow, cardOf, rememberWrong, revJudge, reloadDeckFsrs} from './fsrs.js';
import {wordOf} from './deck-storage.js';
import {stop, playWord, playKey, say} from './audio.js';
import {applyArt} from './theme.js';
import {draw, renderStatsList} from './render.js';
import {chLeftTickText} from './challenge.js';

// ---- 错词复习：统计视图内的模式
export function startReview(){
  // dueKeys 给的是复合身份；复习队列与会话里记规范词头，存储身份只在统计与调度卡里用
  const keys = dueKeys().map(wordOf)
    .sort((a, b) => (cardOf(a).due - cardOf(b).due) ||
      (BY_WORD.get(a).f - BY_WORD.get(b).f) || (a < b ? -1 : a > b ? 1 : 0));
  if (!keys.length) return;
  stop();
  write.review({rev: {keys, i: 0, ok: 0, bad: 0, total: keys.length, last: null, lr: null}, revPhase: 'quiz'});
  write.round({cur: asCur(BY_WORD.get(keys[0]))});
  write.ui({liveOverride: msg('reviewStartAnnounce')});
  window.scrollTo(0, 0);
  draw();
  // 后台预取复习队列里接下来两三题的词条分片
  prefetchWords(keys.slice(1, 4));
}

export function revNext(){
  stop();
  const nextI = rev.i + 1;
  if (nextI >= rev.total) { write.review({rev: {...rev, i: nextI, last: null, lr: null}, revPhase: 'done'}); return draw(); }
  write.round({cur: asCur(BY_WORD.get(rev.keys[nextI]))});
  write.review({rev: {...rev, i: nextI, lr: null}, revPhase: 'quiz'});
  draw();
  prefetchWords(rev.keys.slice(nextI + 1, nextI + 4));
}

export function revBack(){
  stop();
  write.review({rev: null, revPhase: null});
  window.scrollTo(0, 0);
  write.ui({liveOverride: fmt('reviewBackAnnounce', {n: dueCountNow()})});
  draw();
}

export async function start(){
  let p = ordered(pool(S), S, wordRec);
  if (!p.length) return;
  if (S.count) p = p.slice(0, S.count);
  const queue = p.map(d => ({d, miss: 0}));
  write.round({Q: queue, total: queue.length, missed: [], firstOk: 0,
    roundSkip: 0, roundRedo: 0, missedTyped: Object.create(null), cur: queue[0]});
  write.nav({phase: 'quiz'}); draw();
  // 后台预取当前题之后两三题的词条分片：判定页出现时不必现等
  prefetchWords(queue.slice(1, 4).map(x => x.d.w));
}

// ---- 事件与数据就绪的互斥：词条补全期间（判定页要等词条分片）不再受理新的作答
let loading = false;
const busy = () => loading;
const release = () => { loading = false; };

// 判定页与结算页要显示义项：切子页与渲染之前先等词条补全（异步边界只在这一层）
async function readyForAnswer(){
  if (busy()) return false;
  loading = true;
  try {
    await ensureWord(cur.d.w);
    write.ui({dataError: null});
    return true;
  } catch (e) {
    // 词条分片与全量词表都取不到：保留当前答题页，标记失败供渲染层给出可重试提示
    write.ui({dataError: String(e && e.message || e)});
    return false;
  } finally {
    release();
  }
}

async function readyForDone(words){
  if (busy()) return false;
  loading = true;
  try {
    await ensureWords(words);
    write.ui({dataError: null});
    return true;
  } catch (e) {
    write.ui({dataError: String(e && e.message || e)});
    return false;
  } finally {
    release();
  }
}

export async function judge(ok, typed){
  if (inReview()) {
    if (!(await readyForAnswer())) return draw();
    await revJudge(ok, typed);
    return draw(true);
  }
  if (view === 'challenge') return chJudge(ok, typed);
  if (!(await readyForAnswer())) return draw();
  write.round({lastCard: cur.d, lastResult: {kind:'ans', ok, typed}});
  recordAnswer(cur.d, ok);
  if (ok && !cur.miss) write.round({firstOk: firstOk + 1});
  if (!ok && cur.miss === 0) await rememberWrong(cur.d);
  Q.shift();
  if (!ok) {
    addMissed(cur.d);
    setMissedTyped(cur.d.w, typed);
    cur.miss++;
    if (cur.miss <= 3) { Q.splice(Math.min(3, Q.length), 0, cur); write.round({roundRedo: roundRedo + 1}); }
  }
  write.nav({phase: 'answer'}); draw(true);
}

export async function resolve(kind){
  if (view === 'challenge') return chResolve();
  stop();
  if (kind === 'drop') {
    Q.shift();
    if (!Q.length) {
      if (!(await readyForDone(missed.map(d => d.w)))) return draw();
      write.nav({phase: 'done'});
    } else write.round({cur: Q[0]});
    return draw();
  }
  if (!(await readyForAnswer())) return draw();
  write.round({lastCard: cur.d, lastResult: {kind:'skip'}, roundSkip: roundSkip + 1});
  Q.shift(); addMissed(cur.d); write.nav({phase: 'answer'}); draw(true);
}

export function answer(){
  const raw = $('#in').value.trim();
  if (!raw || busy()) return;
  const v = hira(raw);
  if (!inReview()) {
    if (v === 's' || v === '。') return resolve('skip');
    if (v === 'd') return resolve('drop');
  }
  judge(cur.d.a.some(x => hira(x) === v), raw);
}

export async function next(){
  if (inReview()) return revNext();
  if (view === 'challenge') return chNext();
  stop();
  if (!Q.length) {
    if (!(await readyForDone(missed.map(d => d.w)))) return draw();
    write.nav({phase: 'done'});
  } else { write.nav({phase: 'quiz'}); write.round({cur: Q[0]}); }
  draw();
}

// ---- 自由挑战：连续出题、不设固定轮次；结果进累计统计与掌握度，但不写续玩会话
function chFill(){
  if (!chal) return;
  if (!chal.cq.length) chal.cq = ordered(pool(S), S, wordRec).map(d => ({d, miss:0}));
  write.round({cur: chal.cq[0]});
  // 后台预取挑战队列里接下来两三题的词条分片
  prefetchWords(chal.cq.slice(1, 4).map(x => x.d.w));
}
export function chStart(){
  if (!pool(S).length) return;
  stop();
  const now = Date.now();
  write.chal({chal: {cq: [], total: 0, ok: 0, bad: 0, skip: 0, missed: [], startedAt: now,
          deadline: CH.timeOn ? now + Math.max(1, CH.timeSec) * 1000 : 0, elapsed: 0, reason: null,
          card: null, res: null}});
  chFill(); write.nav({chPhase: 'quiz'}); draw();
  chClearTimer();
  if (chal.deadline) write.chal({chTimer: setInterval(chTick, 500)});
}
function chClearTimer(){ if (chTimer) { clearInterval(chTimer); write.chal({chTimer: 0}); } }
export function chHome(){ write.chal({chal: null}); chClearTimer(); stop(); write.nav({chPhase: 'form'}); }
export function chEndIfExpired(){ if (!chExpired()) return false; chEnd('time'); return true; }
function chTick(){
  if (!chal) return chClearTimer();
  if (chEndIfExpired()) return;
  const el = document.getElementById('ch-time');
  if (el) el.textContent = mmss(chal.deadline - Date.now());
  // 「结束条件：… · 剩余 …」行的剩余部分同样只改文字，不重绘整页（#94）
  const left = document.getElementById('ch-left');
  if (left) left.textContent = chLeftTickText();
}
export async function chEnd(reason){
  if (!chal) return;
  if (!chal.reason) { chal.reason = reason; chal.elapsed = Date.now() - chal.startedAt; }
  chClearTimer();
  if (view === 'challenge') stop();
  // 结算页要显示错词释义：数据就绪后再切子页与渲染（与练习结算页同一异步边界）
  if (!(await readyForDone(chal.missed.map(d => d.w)))) return draw();
  write.nav({chPhase: 'done'});
  if (view === 'challenge') draw();
}
async function chJudge(ok, typed){
  const d = cur.d;
  chal.card = d; chal.res = {kind:'ans', ok, typed};
  chal.total++;
  if (ok) chal.ok++;
  else { chal.bad++; if (!chal.missed.includes(d)) chal.missed.push(d); await rememberWrong(d); }
  recordAnswer(d, ok);
  const due = chDue();
  if (due) return chEnd(due);
  if (!(await readyForAnswer())) return draw();
  write.nav({chPhase: 'answer'}); draw(true);
}
async function chResolve(){
  stop();
  const d = cur.d;
  chal.card = d; chal.res = {kind:'skip'};
  chal.total++; chal.skip++;
  if (!chal.missed.includes(d)) chal.missed.push(d);
  const due = chDue();
  if (due) return chEnd(due);
  if (!(await readyForAnswer())) return draw();
  write.nav({chPhase: 'answer'}); draw(true);
}
export function chNext(){
  stop();
  chal.cq.shift(); chFill();
  chal.card = null; chal.res = null;
  write.nav({chPhase: 'quiz'}); draw();
}

// 自由挑战设置表单（#ch-opts）里的一次性数字读取：禁用输入框仍带着上次的值，
// 空值或非法值退回当前值，不会因为清空输入框就把条件改成 0
function chFormNum(el, min, max, cur){
  if (!el) return cur;
  const v = Math.trunc(Number(el.value));
  return Number.isFinite(v) && el.value !== '' ? Math.min(max, Math.max(min, v)) : cur;
}

// 首页的自由挑战设置：读结束条件 + 共用的词条范围 → 存 localStorage → 重绘
// （开始按钮的可用状态随之变化；词条范围写回 S，与练习设置同一份数据）
export function chReadForm(f){
  return {countOn: f.countOn.checked, countN: chFormNum(f.countN, 1, 999, CH.countN),
          timeOn: f.timeOn.checked, timeSec: chFormNum(f.timeMin, 1, 60, Math.round(CH.timeSec / 60)) * 60,
          accOn: f.accOn.checked, accPct: chFormNum(f.accPct, 1, 100, CH.accPct)};
}

// 词条范围三项来自共用的 scopeCardHTML：只回写这三项，轮次设置（题数/顺序/朗读/罗马字）不动
export function chReadScope(f){
  return {kanji: f.kanji.checked, maxRead: f.maxRead.checked, maxLen: f.maxLen.checked};
}

// 清空只动累计统计与词条掌握度：当前题目、会话进度与设置都不受影响
export function clearStatsNow(){
  resetStats();
  draw();
}

// 切到某个顶级视图：离开旧视图时停止朗读与录音，换 view、把内容区滚回顶部，然后重绘。
// 目标视图若会渲染判定页/结算页（练习 answer/done、挑战 answer/done、复习 answer/done），
// 先等全量词表就绪再渲染——与判定/结算同一异步边界。
export async function gotoView(target){
  if (!isView(target) || target === view) return;
  stop();
  if (target === 'challenge') chEndIfExpired();
  write.nav({view: target});
  if (target === 'practice') {
    write.nav({phase: practiceSubView()});
    if (phase === 'quiz') write.round({cur: Q[0]});
  }
  if (target === 'challenge' && chal && chal.cq.length) write.round({cur: chal.cq[0]});
  window.scrollTo(0, 0);
  const needsFull = (target === 'practice' && (phase === 'answer' || phase === 'done')) ||
    (target === 'challenge' && chal && (chPhase === 'answer' || chPhase === 'done')) ||
    (target === 'stats' && (revPhase === 'answer' || revPhase === 'done'));
  if (needsFull) {
    const words = [];
    if (target === 'practice') {
      if (lastCard) words.push(lastCard.w);
      for (const d of missed) words.push(d.w);
    }
    if (target === 'challenge' && chal) {
      if (chal.card) words.push(chal.card.w);
      for (const d of chal.missed) words.push(d.w);
    }
    if (target === 'stats' && rev && rev.last) words.push(rev.last);
    if (!(await readyForDone(words))) return draw();
  }
  draw();
}

// ---- 练习集切换：先加载目标集的索引/分片加载表，再整体换存储段与视图状态，最后重绘。
// 数据加载失败时保留当前集与当前页（提示由 draw 的 dataError 给出），不半途换状态。
export async function switchDeck(id){
  if (id === DECK_SET_ID || !allDecks().some(d => d.id === id)) return;
  stop();
  document.documentElement.dataset.booted = '';
  try {
    await activateDeck(id);
  } catch (e) {
    write.ui({dataError: String(e && e.message || e)});
    document.documentElement.dataset.booted = '1';
    return draw();
  }
  switchDeckState(id);
  reloadDeckFsrs();
  LS.s('kaishi-deck', id);
  applyLang();
  draw();
  document.documentElement.dataset.booted = '1';
}

// ---- 启动：恢复会话 → 语言与风格 → 数据就绪 → 首帧渲染。
// 恢复到判定页/结算页（练习与复习）时这些页要显示义项：先等词条分片再渲染，
// 否则首帧会画在没数据的词条上。异步边界只在这一层，其余渲染仍同步。
export async function boot(){
  try {
    // 偏好里的练习集不是默认集时先异步加载该集索引，再按新集恢复会话
    const savedDeck = LS.g('kaishi-deck', null);
    if (savedDeck && savedDeck !== DECK_SET_ID && allDecks().some(d => d.id === savedDeck)) {
      await activateDeck(savedDeck);
      switchDeckState(savedDeck, false);
      reloadDeckFsrs();
    }
    restoreSession();
    applyLang();
    applyArt();
    const needsFull = (phase === 'answer' || phase === 'done') ||
      (view === 'stats' && (revPhase === 'answer' || revPhase === 'done'));
    if (needsFull) {
      // 异步窗口内不写会话（外部可能已清存储）；绘制完成后才恢复保存入口
      pauseSaving();
      const words = [];
      if (lastCard) words.push(lastCard.w);
      for (const d of missed) words.push(d.w);
      if (view === 'stats' && rev && rev.last) words.push(rev.last);
      try {
        await ensureWords(words);
        write.ui({dataError: null});
        draw();
      } catch (e) {
        write.ui({dataError: String(e && e.message || e)});
        draw();
      } finally {
        resumeSaving();
      }
    } else {
      draw();
    }
  } finally {
    // 每条退出路径（普通首帧、恢复判定/结算页、数据错误提示）都置启动完成标记
    document.documentElement.dataset.booted = '1';
  }
}

// ---- 事件路由：入口把 data-act / 表单事件转到这里，每个动作只出现一次
export function onAct(a, b){
  const k = +b.dataset.k;
  if (a === 'start') start();
  else if (a === 'restart') { write.ui({askRestart: true}); draw(); }
  else if (a === 'restart-confirm') { write.ui({askRestart: false}); start(); }
  else if (a === 'restart-cancel') { write.ui({askRestart: false}); draw(); }
  else if (a === 'ch-start') chStart();
  else if (a === 'ch-end') chEnd('manual');
  // 结算页三操作（#94）：再来一次直接重开（ch-start）；返回设置清掉本局回条件表单；
  // 查看统计只切视图——挑战保持已结算状态，切回来仍是结算页（与导航切视图同一契约）
  else if (a === 'ch-setup') { chHome(); draw(); }
  else if (a === 'ch-stats') { write.nav({view: 'stats'}); window.scrollTo(0, 0); draw(); }
  else if (a === 'home') {
    if (view === 'challenge') { chHome(); write.nav({view: 'practice'}); }
    write.nav({phase: 'home'});
    window.scrollTo(0, 0);
    draw();
  }
  else if (a === 'stats-clear') { write.ui({askClear: true}); draw(); }
  else if (a === 'stats-clear-cancel') { write.ui({askClear: false}); draw(); }
  else if (a === 'stats-clear-confirm') clearStatsNow();
  else if (a === 'stats-prev') { write.ui({statsPage: Math.max(1, statsPage - 1)}); renderStatsList(); }
  else if (a === 'stats-next') { write.ui({statsPage: statsPage + 1}); renderStatsList(); }
  else if (a === 'resume') { write.round({cur: Q[0]}); write.nav({phase: 'quiz'}); draw(); }
  else if (a === 'review-start') startReview();
  else if (a === 'review-back') revBack();
  else if (a === 'rev-play') {
    // 待复习清单只用索引字段：首义项录音键 d.key，无录音时退回朗读首个受容读音
    const d = BY_WORD.get(b.dataset.w);
    if (!d) return;
    stop();
    playKey(d.key).then(ok => { if (!ok) say(plain(d.a[0])); });
  }
  else if (a === 'done-play') {
    // 结算页错词行的播放按钮：读首义项录音键，无录音退回朗读首个受容读音（与 rev-play 同径）
    const d = BY_WORD.get(b.dataset.w);
    if (!d) return;
    stop();
    playKey(d.key).then(ok => { if (!ok) say(plain(d.a[0])); });
  }
  else if (a === 'skip') resolve('skip');
  else if (a === 'drop') resolve('drop');
  else if (a === 'next') next();
  else if (a === 'play') { stop(); const r = cardShown().r[k]; playWord(r).then(ok => { if (!ok) say(plain(r[0])); }); }
  else if (a === 'say') { stop(); say(plain(senseSentence(cardShown(), k))); }
}

export function onSubmitQuiz(){
  answer();
}

export function onStatsSearch(v){
  write.ui({statsQuery: v, statsPage: 1}); renderStatsList();
}

export function onChallengeForm(f){
  write.challenge(chReadForm(f));
  // 词条范围与练习设置共用一份 S（#94）：改哪边都写回同一份，只动范围三项
  write.settings({...S, ...chReadScope(f)});
  return draw();
}

export function onSettingsForm(f){
  write.settings({kanji: f.kanji.checked, maxRead: f.maxRead.checked, maxLen: f.maxLen.checked,
       order: f.order.value, count: +f.count.value, auto: f.auto.checked, roma: f.roma.value});
  draw();
}

export function onKeydown(e){
  if (view === 'challenge' && chEndIfExpired()) { e.preventDefault(); return; }
  if (atAnswer() && e.key === 'Enter' && !e.isComposing && !e.repeat) { e.preventDefault(); next(); }
}

export function onVisible(){
  if (!document.hidden) chEndIfExpired();
}
