import {$, plain, hira, mmss} from './modules/util.js';
import {BY_WORD, pool, ordered} from './modules/deck.js';
import {view, phase, chPhase, total, Q, cur, lastCard, lastResult, missed,
  firstOk, roundSkip, roundRedo, rev, revPhase, chal, chTimer, ST, statsQuery, statsPage, askClear,
  announcedKey, announcedDue, liveOverride,
  wordRec, inReview, atAnswer, atQuiz, cardShown, resultShown, practiceSubView, isView,
  chDue, chExpired, asCur, addMissed, recordAnswer, resetStats,
  saveSession, restoreSession, write, S, CH, ART} from './modules/state.js';
// 服务层：文案与语言（msg/fmt、外壳文案应用、例句文本）、主题与视觉风格、
// 调度卡（只读查询 + 答错入队/复习评分两个写入口）、录音播放与语音合成。
import {msg, fmt, senseSentence, renderNav, applyLang,
  setLang as setLangText, cycleLang as cycleLangText} from './modules/i18n.js';
import {applyTheme, setTheme, cycleTheme, applyArt, setArt} from './modules/theme.js';
import {dueKeys, dueCount, cardOf, rememberWrong, revJudge} from './modules/fsrs.js';
import {stop, playWord, prefetchWord, say, playSeq} from './modules/audio.js';
// 视图层：练习、统计与挑战三个视图的 HTML 渲染，只读状态/词表/文案/调度卡。
import {homeHTML, quizHTML, answerHTML, doneHTML} from './modules/practice.js';
import {statsHTML, statsListHTML} from './modules/stats.js';
import {chFormHTML, chQuizHTML, chDoneHTML, chTopHTML} from './modules/challenge.js';

// ---- 视图与流程：渲染表、练习/自由挑战/复习的状态机、入口事件与启动。
// 依赖方向：视图 → 文案/主题/调度卡/音频服务层与状态层；不反向。
// 调度卡读写与待复习数量在 modules/fsrs.js：只读查询 dueKeys/dueCount/cardOf，
// 写入口 rememberWrong（答错入队）与 revJudge（复习评分）。

// ---- 错词复习：统计视图内的模式
function startReview(){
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

function revNext(){
  stop();
  const nextI = rev.i + 1;
  if (nextI >= rev.total) { write.review({rev: {...rev, i: nextI, last: null, lr: null}, revPhase: 'done'}); return draw(); }
  write.round({cur: asCur(BY_WORD.get(rev.keys[nextI]))});
  write.review({rev: {...rev, i: nextI, lr: null}, revPhase: 'quiz'});
  draw();
}

function revBack(){
  stop();
  write.review({rev: null, revPhase: null});
  window.scrollTo(0, 0);
  write.ui({liveOverride: fmt('reviewBackAnnounce', {n: dueCount()})});
  draw();
}

function start(){
  let p = ordered(pool(S), S, wordRec);
  if (!p.length) return;
  if (S.count) p = p.slice(0, S.count);
  const queue = p.map(d => ({d, miss: 0}));
  write.round({Q: queue, total: queue.length, missed: [], firstOk: 0,
    roundSkip: 0, roundRedo: 0, cur: queue[0]});
  write.nav({phase: 'quiz'}); draw();
}

function judge(ok, typed){
  if (inReview()) { revJudge(ok, typed); return draw(true); }
  if (view === 'challenge') return chJudge(ok, typed);
  write.round({lastCard: cur.d, lastResult: {kind:'ans', ok, typed}});
  recordAnswer(cur.d, ok);
  if (ok && !cur.miss) write.round({firstOk: firstOk + 1});
  if (!ok && cur.miss === 0) rememberWrong(cur.d);
  Q.shift();
  if (!ok) {
    addMissed(cur.d);
    cur.miss++;
    if (cur.miss <= 3) { Q.splice(Math.min(3, Q.length), 0, cur); write.round({roundRedo: roundRedo + 1}); }
  }
  write.nav({phase: 'answer'}); draw(true);
}

function resolve(kind){
  if (view === 'challenge') return chResolve();
  stop();
  if (kind === 'drop') { Q.shift(); if (!Q.length) write.nav({phase: 'done'}); else write.round({cur: Q[0]}); return draw(); }
  write.round({lastCard: cur.d, lastResult: {kind:'skip'}, roundSkip: roundSkip + 1});
  Q.shift(); addMissed(cur.d); write.nav({phase: 'answer'}); draw(true);
}

function answer(){
  const raw = $('#in').value.trim();
  if (!raw) return;
  const v = hira(raw);
  if (!inReview()) {
    if (v === 's' || v === '。') return resolve('skip');
    if (v === 'd') return resolve('drop');
  }
  judge(cur.d.a.some(x => hira(x) === v), raw);
}

function next(){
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
function chStart(){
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
function chHome(){ write.chal({chal: null}); chClearTimer(); stop(); write.nav({chPhase: 'form'}); }
function chEndIfExpired(){ if (!chExpired()) return false; chEnd('time'); return true; }
function chTick(){
  if (!chal) return chClearTimer();
  if (chEndIfExpired()) return;
  const el = document.getElementById('ch-time');
  if (el) el.textContent = mmss(chal.deadline - Date.now());
}
function chEnd(reason){
  if (!chal) return;
  if (!chal.reason) { chal.reason = reason; chal.elapsed = Date.now() - chal.startedAt; }
  chClearTimer();
  if (view === 'challenge') stop();
  write.nav({chPhase: 'done'});
  if (view === 'challenge') draw();
}
function chJudge(ok, typed){
  const d = cur.d;
  chal.card = d; chal.res = {kind:'ans', ok, typed};
  chal.total++;
  if (ok) chal.ok++;
  else { chal.bad++; if (!chal.missed.includes(d)) chal.missed.push(d); rememberWrong(d); }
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
function chNext(){
  stop();
  chal.cq.shift(); chFill();
  chal.card = null; chal.res = null;
  write.nav({chPhase: 'quiz'}); draw();
}

// 首页的自由挑战设置：读表单 → 存 localStorage → 重绘（开始按钮的可用状态随之变化）
function chReadForm(f){
  const num = (v, min, max, d) => Math.min(max, Math.max(min, Math.trunc(Number(v)) || d));
  return {countOn: f.countOn.checked, countN: num(f.countN.value, 1, 999, 20),
          timeOn: f.timeOn.checked, timeSec: num(f.timeSec.value, 1, 3600, 300),
          accOn: f.accOn.checked, accPct: num(f.accPct.value, 1, 100, 90)};
}

// 清空只动累计统计与词条掌握度：当前题目、会话进度与设置都不受影响
function clearStatsNow(){
  resetStats();
  draw();
}

// 切到某个顶级视图：离开旧视图时停止朗读与录音，换 view、把内容区滚回顶部，然后重绘
function gotoView(target){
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

// 页面渲染表：视图 + 子页 → 视图函数；练习与挑战的答案页共用一个
const PRACTICE_PAGES = {home: homeHTML, quiz: quizHTML, answer: answerHTML, done: doneHTML};
const CHALLENGE_PAGES = {quiz: chQuizHTML, answer: () => answerHTML(chTopHTML()), done: chDoneHTML};

// 复习是统计视图内的模式：它的三个子页就是练习的答题页/判定页/结算页（用 inReview() 分支改文案与按钮），
// 所以直接查 PRACTICE_PAGES——复习的 revPhase 只可能是 quiz / answer / done，三键都在表里
function pageHTML(){
  if (view === 'stats') {
    const revPage = inReview() ? PRACTICE_PAGES[revPhase] : null;
    return revPage ? revPage() : statsHTML();
  }
  if (view === 'challenge') {
    if (chPhase === 'form') return chFormHTML(pool(S).length);
    return CHALLENGE_PAGES[chPhase]();
  }
  return (PRACTICE_PAGES[phase] || homeHTML)();
}

// 读屏播报：只报当前视图的判定结果、待复习数量的变化与视图切换，避免整块 main 重绘都进 live region
function liveResult(){
  if (inReview()) {
    if (revPhase === 'done') return fmt('reviewDoneSummary', {n: rev.total, k: rev.ok, b: rev.bad});
    if (revPhase !== 'answer' || !rev || !rev.lr) return '';
  } else if (view === 'stats') return '';
  else if (view === 'challenge') {
    if (chPhase !== 'answer' || !chal || !chal.res) return '';
  } else if (phase === 'done') {
    return fmt('doneSummary', {n: total, k: firstOk});
  } else if (phase !== 'answer') return '';
  const res = resultShown(), card = cardShown();
  if (!res) return '';
  const verdict = res.kind === 'skip' ? msg('verdictSkip') : res.ok ? msg('verdictOk') : msg('verdictBad');
  return card ? verdict + '：' + card.a.join('、') : verdict;
}

function liveText(result = liveResult()){
  if (result) return result;
  if (inReview()) return msg('reviewTitle');
  if (view === 'stats') return msg('statsTitle');
  if (view === 'challenge' && chPhase === 'done') return msg('chDoneTitle');
  return '';
}

function syncReviewCur(){
  if (!inReview() || revPhase !== 'quiz') return;
  const d = BY_WORD.get(rev.keys[rev.i]);
  if (d) write.round({cur: asCur(d)});
}

function draw(play){
  syncReviewCur();
  const app = $('#app');
  app.innerHTML = pageHTML();
  $('#tally').textContent = ST.n ? fmt('tally', {n: ST.n, p: Math.round(ST.ok * 100 / ST.n)}) : msg('tallyNone');
  const key = view + ':' + (view === 'challenge' ? chPhase : inReview() ? 'review-' + revPhase : phase);
  const due = dueCount();
  const result = liveResult();
  let text = liveText(result), forced = false;
  if (liveOverride) { text = liveOverride; forced = true; }
  else if (announcedDue !== null && due !== announcedDue) {
    const changed = fmt('reviewDueChanged', {n: due});
    text = result ? result + msg('reviewDueJoin') + changed : changed;
    forced = true;
  }
  const live = $('#live');
  if (live && text && (forced || play || key !== announcedKey)) live.textContent = text;
  write.ui({announcedKey: key, liveOverride: null, announcedDue: due});
  renderNav();
  if (atQuiz()) { $('#in').focus(); prefetchWord(cur && cur.d); }
  if (!(chal && view === 'challenge')) saveSession();
  if (S.auto && play && atAnswer() && cardShown()) playSeq(cardShown());
}

const renderStatsList = () => { const box = $('#stats-list'); if (box) box.innerHTML = statsListHTML(); };

// ---- events
document.addEventListener('click', e => {
  if (view === 'challenge' && chEndIfExpired()) return;
  const tb = e.target.closest('[data-theme-toggle]');
  if (tb) return cycleTheme();
  const lb = e.target.closest('[data-lang-toggle]');
  if (lb) {
    cycleLangText();
    applyArt();
    const typed = $('#in') ? $('#in').value : null;
    draw();
    const live = $('#live');
    if (live && live.textContent) live.textContent = liveText();
    if (typed) { const i = $('#in'); if (i) { i.value = typed; i.focus(); } }
    return;
  }
  const ab = e.target.closest('[data-art-toggle]');
  if (ab) return setArt(ART === 'anime' ? 'paper' : 'anime');
  const vb = e.target.closest('[data-view]');
  if (vb) return gotoView(vb.dataset.view);
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const a = b.dataset.act, k = +b.dataset.k;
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
});
document.addEventListener('submit', e => {
  if (e.target.id === 'qf') {
    e.preventDefault();
    if (view === 'challenge' && chEndIfExpired()) return;
    answer();
  }
  else e.preventDefault();
});
document.addEventListener('input', e => {
  if (view === 'challenge' && chEndIfExpired()) return;
  if (e.target.id !== 'stats-search') return;
  write.ui({statsQuery: e.target.value, statsPage: 1}); renderStatsList();
});
document.addEventListener('change', e => {
  const f = e.target.form;
  if (!f) return;
  if (f.id === 'ch-opts') {
    write.challenge(chReadForm(f));
    return draw();
  }
  if (f.id !== 'opts') return;
  write.settings({kanji: f.kanji.checked, maxRead: f.maxRead.checked, maxLen: f.maxLen.checked,
       order: f.order.value, count: +f.count.value, auto: f.auto.checked, roma: f.roma.value});
  draw();
});
document.addEventListener('keydown', e => {
  if (view === 'challenge' && chEndIfExpired()) { e.preventDefault(); return; }
  if (atAnswer() && e.key === 'Enter' && !e.isComposing && !e.repeat) { e.preventDefault(); next(); }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) chEndIfExpired(); });
restoreSession();
applyLang();
applyArt();
draw();
