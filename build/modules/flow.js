// 流程控制：练习、复习、自由挑战三个状态机与视图切换，以及渲染调用关系。
// 依赖方向：只调用渲染层（draw）与状态层写入口；不碰视图 HTML。
import {$, hira, mmss, plain} from './util.js';
import {BY_WORD, pool, ordered} from './deck.js';
import {view, phase, chPhase, Q, cur, rev, chal, chTimer, total, firstOk, roundSkip,
  roundRedo, missed, inReview, write, S, CH, asCur, addMissed, recordAnswer, cardShown,
  practiceSubView, isView, atAnswer, wordRec, chDue, chExpired, resetStats,
  statsPage} from './state.js';
import {msg, fmt, senseSentence} from './i18n.js';
import {dueKeys, dueCount as dueCountNow, cardOf, rememberWrong, revJudge} from './fsrs.js';
import {stop, playWord, say} from './audio.js';
import {draw, renderStatsList} from './render.js';

// ---- 错词复习：统计视图内的模式
export function startReview(){
  const keys = dueKeys()
    .sort((a, b) => (cardOf(a).due - cardOf(b).due) ||
      (BY_WORD.get(a).f - BY_WORD.get(b).f) || (a < b ? -1 : a > b ? 1 : 0));
  if (!keys.length) return;
  stop();
  write.review({rev: {keys, i: 0, ok: 0, bad: 0, total: keys.length, last: null, lr: null}, revPhase: 'quiz'});
  write.round({cur: asCur(BY_WORD.get(keys[0]))});
  write.ui({liveOverride: msg('reviewStartAnnounce')});
  window.scrollTo(0, 0);
  draw();
}

export function revNext(){
  stop();
  const nextI = rev.i + 1;
  if (nextI >= rev.total) { write.review({rev: {...rev, i: nextI, last: null, lr: null}, revPhase: 'done'}); return draw(); }
  write.round({cur: asCur(BY_WORD.get(rev.keys[nextI]))});
  write.review({rev: {...rev, i: nextI, lr: null}, revPhase: 'quiz'});
  draw();
}

export function revBack(){
  stop();
  write.review({rev: null, revPhase: null});
  window.scrollTo(0, 0);
  write.ui({liveOverride: fmt('reviewBackAnnounce', {n: dueCountNow()})});
  draw();
}

export function start(){
  let p = ordered(pool(S), S, wordRec);
  if (!p.length) return;
  if (S.count) p = p.slice(0, S.count);
  const queue = p.map(d => ({d, miss: 0}));
  write.round({Q: queue, total: queue.length, missed: [], firstOk: 0,
    roundSkip: 0, roundRedo: 0, cur: queue[0]});
  write.nav({phase: 'quiz'}); draw();
}

export async function judge(ok, typed){
  if (inReview()) { await revJudge(ok, typed); return draw(true); }
  if (view === 'challenge') return chJudge(ok, typed);
  write.round({lastCard: cur.d, lastResult: {kind:'ans', ok, typed}});
  recordAnswer(cur.d, ok);
  if (ok && !cur.miss) write.round({firstOk: firstOk + 1});
  if (!ok && cur.miss === 0) await rememberWrong(cur.d);
  Q.shift();
  if (!ok) {
    addMissed(cur.d);
    cur.miss++;
    if (cur.miss <= 3) { Q.splice(Math.min(3, Q.length), 0, cur); write.round({roundRedo: roundRedo + 1}); }
  }
  write.nav({phase: 'answer'}); draw(true);
}

export function resolve(kind){
  if (view === 'challenge') return chResolve();
  stop();
  if (kind === 'drop') { Q.shift(); if (!Q.length) write.nav({phase: 'done'}); else write.round({cur: Q[0]}); return draw(); }
  write.round({lastCard: cur.d, lastResult: {kind:'skip'}, roundSkip: roundSkip + 1});
  Q.shift(); addMissed(cur.d); write.nav({phase: 'answer'}); draw(true);
}

export function answer(){
  const raw = $('#in').value.trim();
  if (!raw) return;
  const v = hira(raw);
  if (!inReview()) {
    if (v === 's' || v === '。') return resolve('skip');
    if (v === 'd') return resolve('drop');
  }
  judge(cur.d.a.some(x => hira(x) === v), raw);
}

export function next(){
  if (inReview()) return revNext();
  if (view === 'challenge') return chNext();
  stop();
  if (!Q.length) write.nav({phase: 'done'}); else { write.nav({phase: 'quiz'}); write.round({cur: Q[0]}); }
  draw();
}

// ---- 自由挑战：连续出题、不设固定轮次；结果进累计统计与掌握度，但不写续玩会话
function chFill(){
  if (!chal) return;
  if (!chal.cq.length) chal.cq = ordered(pool(S), S, wordRec).map(d => ({d, miss:0}));
  write.round({cur: chal.cq[0]});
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
}
export function chEnd(reason){
  if (!chal) return;
  if (!chal.reason) { chal.reason = reason; chal.elapsed = Date.now() - chal.startedAt; }
  chClearTimer();
  if (view === 'challenge') stop();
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
  write.nav({chPhase: 'answer'}); draw(true);
}
function chResolve(){
  stop();
  const d = cur.d;
  chal.card = d; chal.res = {kind:'skip'};
  chal.total++; chal.skip++;
  if (!chal.missed.includes(d)) chal.missed.push(d);
  const due = chDue();
  if (due) return chEnd(due);
  write.nav({chPhase: 'answer'}); draw(true);
}
export function chNext(){
  stop();
  chal.cq.shift(); chFill();
  chal.card = null; chal.res = null;
  write.nav({chPhase: 'quiz'}); draw();
}

// 首页的自由挑战设置：读表单 → 存 localStorage → 重绘（开始按钮的可用状态随之变化）
export function chReadForm(f){
  const num = (v, min, max, d) => Math.min(max, Math.max(min, Math.trunc(Number(v)) || d));
  return {countOn: f.countOn.checked, countN: num(f.countN.value, 1, 999, 20),
          timeOn: f.timeOn.checked, timeSec: num(f.timeSec.value, 1, 3600, 300),
          accOn: f.accOn.checked, accPct: num(f.accPct.value, 1, 100, 90)};
}

// 清空只动累计统计与词条掌握度：当前题目、会话进度与设置都不受影响
export function clearStatsNow(){
  resetStats();
  draw();
}

// 切到某个顶级视图：离开旧视图时停止朗读与录音，换 view、把内容区滚回顶部，然后重绘
export function gotoView(target){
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
  draw();
}

// ---- 事件路由：入口把 data-act / 表单事件转到这里，每个动作只出现一次
export function onAct(a, b){
  const k = +b.dataset.k;
  if (a === 'start') start();
  else if (a === 'ch-start') chStart();
  else if (a === 'ch-end') chEnd('manual');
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
    const d = BY_WORD.get(b.dataset.w);
    if (!d) return;
    stop();
    const r = d.r[0];
    playWord(r).then(ok => { if (!ok) say(plain(r[0])); });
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
