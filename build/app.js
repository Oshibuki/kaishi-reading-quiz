import {State} from './vendor/fsrs.esm.js';
import {$, esc, plain, hira, mmss} from './modules/util.js';
import {toRomaji, diffOps, diffSegments, diffSides, errType, closestReading} from './modules/kana.js';
import {canon, BY_WORD, pool, ordered} from './modules/deck.js';
import {LANG, ART, THEME, S, CH, view, phase, chPhase, total, Q, cur, lastCard, lastResult, missed,
  firstOk, roundSkip, roundRedo, rev, revPhase, chal, chTimer, ST, statsQuery, statsPage, askClear,
  announcedKey, announcedDue, liveOverride, CH_TIMES, CH_ACCS, STATS_PAGE,
  wordRec, inReview, atAnswer, atQuiz, cardShown, resultShown, practiceSubView, isView,
  chReady, chAccuracy, chDue, chExpired, asCur, addMissed, recordAnswer, resetStats,
  saveSession, restoreSession, write} from './modules/state.js';
// 服务层：文案与语言（msg/fmt/countText、英文义项对齐、外壳文案应用）、主题与视觉风格、
// 调度卡（只读查询 + 答错入队/复习评分两个写入口）、录音播放与语音合成。
import {msg, fmt, countText, DASH, senseEn, headText, senseSentence, renderNav, applyLang,
  setLang as setLangText, cycleLang as cycleLangText} from './modules/i18n.js';
import {applyTheme, setTheme, cycleTheme, applyArt, setArt} from './modules/theme.js';
import {dueKeys, dueCount, cardOf, allCards, rememberWrong, revJudge} from './modules/fsrs.js';
import {stop, playWord, prefetchWord, say, playSeq, noJaVoice} from './modules/audio.js';
// State 供待复习清单的四组状态名使用（清单分组在视图层）。

// ---- 视图与流程：渲染表、练习/自由挑战/复习的状态机、入口事件与启动。
// 依赖方向：视图 → 文案/主题/调度卡/音频服务层与状态层；不反向。
// 调度卡读写与待复习数量在 modules/fsrs.js：只读查询 dueKeys/dueCount/cardOf/allCards，
// 写入口 rememberWrong（答错入队）与 revJudge（复习评分）。

// ---- 错词复习：统计视图内的模式
// 题目池只取当前到期的卡（与 dueCount 同一口径）：答对按 Good 推后，答错按 Again 拉回当前。
// 到期快照按 due 升序，同 due 按词频：先考最早该复习的词，同一天的先考更常用的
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

// 复习作答：照常写累计统计与词条掌握度（与练习一致），再单独推进这张调度卡。
// 答对保留 FSRS 给的 due；答错把 due 拉回当前，保证该词仍待复习、数量不因此减少。
// 「下次复习：X 天后」：按天向上取整、至少 1 天，只是展示口径，不改卡上的真实 due
function reviewDays(){
  const card = rev && rev.last ? cardOf(canon(rev.last)) : null;
  if (!card) return 1;
  return Math.max(1, Math.ceil((card.due.getTime() - Date.now()) / 86400000));
}

function revNext(){
  stop();
  const nextI = rev.i + 1;
  if (nextI >= rev.total) { write.review({rev: {...rev, i: nextI, last: null, lr: null}, revPhase: 'done'}); return draw(); }
  write.round({cur: asCur(BY_WORD.get(rev.keys[nextI]))});
  write.review({rev: {...rev, i: nextI, lr: null}, revPhase: 'quiz'});
  draw();
}

// 结束复习回统计：清空复习状态后重绘，入口徽标按当前 kaishi-fsrs 重算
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
  // 复习是统计视图内的模式，作答走自己的判定：不碰本轮队列、错词回顾与首次答对计数
  if (inReview()) { revJudge(ok, typed); return draw(true); }
  if (view === 'challenge') return chJudge(ok, typed);
  write.round({lastCard: cur.d, lastResult: {kind:'ans', ok, typed}});
  recordAnswer(cur.d, ok);
  if (ok && !cur.miss) write.round({firstOk: firstOk + 1});
  // 本词本轮第一次作答就答错：建卡入队。同一轮重做（miss > 0）不再触发，卡里不会多出一条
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
  // 自由挑战没有「不再出现」：队列是连续的，跳过即可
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
  // 复习只允许作答：跳过与「不再出现」是轮次练习的概念，复习里按普通答案判断
  if (!inReview()) {
    if (v === 's' || v === '。') return resolve('skip');
    if (v === 'd') return resolve('drop');
  }
  // any one of the headword's readings passes the question
  judge(cur.d.a.some(x => hira(x) === v), raw);
}

function next(){
  if (inReview()) return revNext();
  if (view === 'challenge') return chNext();
  stop();
  if (!Q.length) write.nav({phase: 'done'}); else { write.nav({phase: 'quiz'}); write.round({cur: Q[0]}); }
  draw();
}

// 录音播放、预取与语音合成在 modules/audio.js（stop / playWord / say / prefetchWord / playSeq）。

// ---- 自由挑战：连续出题、不设固定轮次；结果进累计统计与掌握度，但不写续玩会话
function chConditionsText(){
  const parts = [];
  if (CH.countOn) parts.push(fmt('chCondCount', {n: Math.max(1, CH.countN)}));
  if (CH.timeOn) parts.push(fmt('chCondTime', {t: mmss(Math.max(1, CH.timeSec) * 1000)}));
  if (CH.accOn) parts.push(fmt('chCondAcc', {p: CH.accPct}));
  return parts.join(' / ');
}

// 复用首页的词条筛选与出题顺序：筛完的池子空了就按当前掌握度重新排一轮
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
// 离开挑战：清掉挑战状态，自由挑战视图回到条件表单
function chHome(){ write.chal({chal: null}); chClearTimer(); stop(); write.nav({chPhase: 'form'}); }
// 时间已到：先结算挑战，返回 true 表示这次页面事件不必再往下处理
function chEndIfExpired(){ if (!chExpired()) return false; chEnd('time'); return true; }
// 时间到：即使没有任何交互，计时刷新或下一次页面事件也会结束挑战并显示结算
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
  // 人不在自由挑战视图（例如停在统计或练习）时到点：只把挑战结算好，
  // 别停掉当前页面正在进行的朗读，等用户切回来时直接看到结算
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
function chReasonText(){
  const r = chal.reason;
  if (r === 'count') return fmt('chReasonCount', {n: Math.max(1, CH.countN)});
  if (r === 'time') return msg('chReasonTime');
  if (r === 'acc') return fmt('chReasonAcc', {p: CH.accPct});
  return msg('chReasonManual');
}
// 首页的自由挑战设置：读表单 → 存 localStorage → 重绘（开始按钮的可用状态随之变化）
function chReadForm(f){
  const num = (v, min, max, d) => Math.min(max, Math.max(min, Math.trunc(Number(v)) || d));
  return {countOn: f.countOn.checked, countN: num(f.countN.value, 1, 999, 20),
          timeOn: f.timeOn.checked, timeSec: num(f.timeSec.value, 1, 3600, 300),
          accOn: f.accOn.checked, accPct: num(f.accPct.value, 1, 100, 90)};
}

// ---- views
function homeHTML(){
  const n = pool(S).length, n2 = Math.min(n, S.count || n);
  const radio = (name, val, text) => `<label><input type="radio" name="${name}" value="${val}"${String(S[name]) === String(val) ? ' checked' : ''}>${text}</label>`;
  return `<section class="card how" aria-labelledby="how-title">
  <h2 class="how-h" id="how-title">${msg('howTitle')}</h2>
  <ol class="how-steps">
    <li>${msg('howStep1')}</li>
    <li>${msg('howStep2')}</li>
    <li>${msg('howStep3')}</li>
  </ol>
  <p class="hint">${fmt('howTip', {s:'<kbd>s</kbd>', d:'<kbd>d</kbd>'})}</p>
</section>
<form id="opts">
  <fieldset>
    <legend>${msg('scopeLegend')}</legend>
    <label><input type="checkbox" name="kanji"${S.kanji ? ' checked' : ''}>${msg('scopeKanji')}</label>
    <label><input type="checkbox" name="maxRead"${S.maxRead ? ' checked' : ''}>${msg('scopeRead')}</label>
    <label><input type="checkbox" name="maxLen"${S.maxLen ? ' checked' : ''}>${msg('scopeLen')}</label>
    <p class="hint">${fmt('scopeHint', {n})}</p>
  </fieldset>
  <fieldset>
    <legend>${msg('setupLegend')}</legend>
    <div class="seg">${radio('order','freq',msg('orderFreq'))}${radio('order','rand',msg('orderRand'))}</div>
    <div class="seg">${radio('count','10',fmt('countUnit',{n:10}))}${radio('count','20',fmt('countUnit',{n:20}))}${radio('count','50',fmt('countUnit',{n:50}))}${radio('count','0',msg('countAll'))}</div>
    <label><input type="checkbox" name="auto"${S.auto ? ' checked' : ''}>${msg('autoLabel')}</label>
    ${noJaVoice() ? `<p class="hint" data-tts-hint>${msg('ttsVoiceHint')}</p>` : ''}
    <p class="seg-label">${msg('romaLabel')}</p>
    <div class="seg" role="radiogroup" aria-label="${msg('romaLabel')}">${radio('roma','off',msg('romaOff'))}${radio('roma','wrong',msg('romaWrong'))}${radio('roma','always',msg('romaAlways'))}</div>
    <p class="hint">${msg('romaHint')}</p>
  </fieldset>
  ${Q.length ? `<div class="nav"><button class="btn primary big" type="button" data-act="resume">${fmt('resume', {done: total - Q.length, total})}</button><button class="btn big" type="button" data-act="start"${n ? '' : ' disabled'}>${fmt('restartNew', {n: n2})}</button></div>` : `<button class="btn primary big" type="button" data-act="start"${n ? '' : ' disabled'}>${fmt('start', {n: n2})}</button>`}
</form>`;
}

// 分钟标签：英文 1 分钟用单数，中文只有一份文案
const chMinText = sec => countText('chMinuteOne', 'chMinutes', Math.round(sec / 60));

// 自由挑战视图的条件表单：三行结束条件，至少勾一项（且出题池非空）才能开始
function chFormHTML(available){
  const mins = CH_TIMES.map(s => `<option value="${s}"${CH.timeSec === s ? ' selected' : ''}>${chMinText(s)}</option>`).join('');
  const accs = CH_ACCS.map(p => `<option value="${p}"${CH.accPct === p ? ' selected' : ''}>${p}%</option>`).join('');
  const canStart = chReady() && available > 0;
  return `<form id="ch-opts" class="chal">
  <fieldset>
    <legend>${msg('chLegend')}</legend>
    <p class="hint">${msg('chLede')}</p>
    <label class="ch-cond"><input type="checkbox" name="countOn"${CH.countOn ? ' checked' : ''}><span>${msg('chCountOn')}</span><input class="num" type="number" name="countN" min="1" max="999" inputmode="numeric" value="${Math.max(1, CH.countN)}" aria-label="${msg('chCountOn')}"><span>${msg('chCountEnd')}</span></label>
    <label class="ch-cond"><input type="checkbox" name="timeOn"${CH.timeOn ? ' checked' : ''}><span>${msg('chTimeOn')}</span><select name="timeSec" aria-label="${msg('chTimeOn')}">${mins}</select><span>${msg('chTimeEnd')}</span></label>
    <label class="ch-cond"><input type="checkbox" name="accOn"${CH.accOn ? ' checked' : ''}><span>${msg('chAccOn')}</span><select name="accPct" aria-label="${msg('chAccOn')}">${accs}</select><span>${msg('chAccEnd')}</span></label>
    ${chReady() ? '' : `<p class="hint" id="ch-need">${msg('chNeed')}</p>`}
    <div class="nav"><button class="btn primary big" type="button" data-act="ch-start"${canStart ? '' : ' disabled'}>${msg('chStart')}</button></div>
  </fieldset>
</form>`;
}

// 挑战答题页与答案页共用的顶部：进度、剩余时间、生效的结束条件
function chTopHTML(){
  const left = chal.deadline
    ? `<p class="meta">${msg('chRemaining')} <span class="ch-time" id="ch-time" data-chal="remaining">${mmss(chal.deadline - Date.now())}</span></p>`
    : '';
  return `<p class="meta quiz-progress" data-chal="progress">${fmt('chProgress', {n: chal.total, k: chal.ok})}</p>
${left}
<p class="hint" data-chal="conditions">${fmt('chConditions', {list: chConditionsText()})}</p>`;
}

/** 练习与挑战答题共用的读音字段：标签、输入框与提交按钮，避免两处 markup 各自漂移。 */
function answerFieldsHTML(){
  return `<label class="ans-label" for="in">${msg('readingLabel')}</label>
<form id="qf" class="ans" autocomplete="off">
  <span class="ans-field"><input id="in" lang="ja" aria-label="${msg('readingLabel')}" placeholder="${msg('readingPlaceholder')}" autocapitalize="off" autocomplete="off" spellcheck="false" enterkeyhint="done"></span>
  <button class="btn primary" type="submit">${msg('submit')}</button>
</form>`;
}

function chQuizHTML(){
  return `${chTopHTML()}
<p class="prompt">${msg('quizPrompt')}</p>
<h2 class="head quiz-head" lang="ja">${headText(cur.d)}</h2>
${answerFieldsHTML()}
<p class="keys"><button class="link" type="button" data-act="skip">${msg('skip')}</button><button class="link" type="button" data-act="ch-end">${msg('chEnd')}</button></p>`;
}

// 挑战结算：本次统计 + 需要再看的词；数字用 data-chal 标名，与语言无关
function chDoneHTML(){
  const en = LANG === 'en', gap = en ? ' · ' : '　';
  const acc = chal.total ? chAccuracy() + '%' : DASH;
  const card = (k, v, label) => `<li class="card"><b data-chal="${k}">${v}</b><span>${label}</span></li>`;
  const list = chal.missed.map(d => {
    const meaning = en ? ((senseEn(d, 0) || {}).meaning || DASH) : d.r[0][1];
    return `<li><span lang="ja">${headText(d)}</span>${gap}<span lang="ja">${d.a.join('・')}</span>${gap}<span class="meta">${meaning}</span></li>`;
  }).join('');
  return `<section id="ch-done">
  <h2 class="head sm">${msg('chDoneTitle')}</h2>
  <p class="lede" data-chal="reason">${chReasonText()}</p>
  <ul class="cards">${card('total', chal.total, msg('chDoneTotal'))}${card('ok', chal.ok, msg('chDoneOk'))}${card('bad', chal.bad, msg('chDoneBad'))}${card('skip', chal.skip, msg('chDoneSkip'))}${card('accuracy', acc, msg('chDoneAcc'))}${card('elapsed', mmss(chal.elapsed), msg('chDoneElapsed'))}</ul>
  ${chal.missed.length ? `<h3 class="sum-h">${msg('reviewHeading')}</h3><ol class="missed">${list}</ol>` : ''}
  <div class="nav"><button class="btn primary" type="button" data-act="ch-start">${msg('chAgain')}</button><button class="btn" type="button" data-act="home">${msg('backToSettings')}</button></div>
</section>`;
}

function quizHTML(){
  const rv = inReview();
  const done = rv ? rev.i : total - Q.length;
  const n = rv ? rev.total : total;
  const pct = Math.round(done * 100 / n);
  // 复习进度标成「复习 N/M」：复习没有「第几题」的轮次感，只有本次要复习多少条
  const meta = rv
    ? `<p class="meta quiz-progress" data-review="progress">${fmt('reviewProgress', {done, total: n})}</p>`
    : `<p class="meta quiz-progress">${fmt('progress', {done, total, left: Q.length})}</p>`;
  // 复习只允许作答：不给跳过与「不再出现」，返回按钮结束复习回统计
  const keys = rv
    ? `<p class="keys"><button class="link" type="button" data-act="review-back">${msg('reviewBack')}</button></p>`
    : `<p class="keys"><button class="link" type="button" data-act="skip">${msg('skip')}</button><button class="link" type="button" data-act="drop">${msg('drop')}</button><button class="link" type="button" data-act="home">${msg('backHome')}</button></p>`;
  return `<div class="bar"><i style="width:${pct}%"></i></div>
${meta}
<p class="prompt">${msg('quizPrompt')}</p>
<h2 class="head quiz-head" lang="ja">${headText(cur.d)}</h2>
${answerFieldsHTML()}
${keys}`;
}

// 英文义项对齐（senseEn）、词头与例句的语言选择（headText/senseSentence）与占位符 DASH 在 modules/i18n.js。

// ---- 判定页纠错反馈：罗马字转写、差异分段与错误类型判定都在 modules/kana.js。
// 编辑距离与 LCS：kana 串都很短，O(n*m) 足够；只用来挑最接近的受容读音与标差异
// 「错在哪」句子构造依赖界面文案，留在视图层；纯函数判定已搬到 modules/kana.js。
function typeSentence(type, seg){
  const name = msg('err' + type[0].toUpperCase() + type.slice(1));
  const kana = seg.right || seg.left;
  const key = !seg.right ? 'errExtra' : !seg.left ? 'errMissing' : 'errExpect';
  return fmt(key, { type: name, kana: `<span lang="ja">${esc(kana)}</span>` });
}
// 罗马字行：① 只做轮次练习；off 一律不显示，wrong 只在答错时显示，always 都显示
function romaLineHTML(){
  if (view !== 'practice' || phase !== 'answer' || S.roma === 'off') return '';
  const L = resultShown(), d = cardShown();
  if (!L || !d) return '';
  if (S.roma === 'wrong' && !(L.kind === 'ans' && !L.ok)) return '';
  const best = closestReading(L.typed, d);
  if (!best.raw) return '';
  return `<p class="readline roma-line">${fmt('fixRoma', { roma: `<b>${esc(toRomaji(best.raw))}</b>` })}</p>`;
}
// 两行对照的图标：铅笔=你打的，对勾=应为；文字标签只给读屏
const ICO_PENCIL = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
const ICO_CHECK = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m20 6-11 11-5-5"/></svg>';
// 「错在哪」块：只做轮次练习的答错判定；差异片段超过 2 处时不硬猜类型
function fixHTML(){
  if (view !== 'practice' || phase !== 'answer') return '';
  const L = resultShown(), d = cardShown();
  if (!L || L.kind !== 'ans' || L.ok || !d) return '';
  const typed = hira(L.typed || '');
  if (!typed) return '';
  const best = closestReading(L.typed, d);
  if (!best.raw || best.dist === 0) return '';
  const ops = diffOps(typed, best.h);
  const segs = diffSegments(ops);
  const sides = diffSides(ops);
  const types = [];
  if (segs.length <= 2) {
    for (const seg of segs) {
      const t = errType(seg.left, seg.right, seg.before);
      if (t !== 'generic' && !types.some(x => x.type === t)) types.push({ type: t, seg });
      if (types.length >= 2) break;
    }
  }
  const typeLine = types.map(x => typeSentence(x.type, x.seg)).join('；');
  return `<section class="fix" aria-labelledby="fix-title">
  <h4 id="fix-title">${msg('fixTitle')}</h4>
  <p class="fix-line fix-typed"><span class="fix-ico" aria-hidden="true">${ICO_PENCIL}</span><span class="sr-only">${msg('fixTyped')}</span><span lang="ja">${sides.left}</span></p>
  <p class="fix-line fix-should"><span class="fix-ico" aria-hidden="true">${ICO_CHECK}</span><span class="sr-only">${msg('fixShould')}</span><span lang="ja">${sides.right}</span></p>
  ${typeLine ? `<p class="fix-type">${typeLine}</p>` : ''}
</section>`;
}

// ---- Nadeshiko 深链：把词头送到日语例句库；只做导航，不参与判定与统计
// 每次点击都在新标签页打开（同名 target 复用跨浏览器不可靠，已放弃），故保留 noopener 防反向导航
const nadeUrl = w => `https://nadeshiko.co/${LANG === 'en' ? 'en' : 'zh'}/search/${encodeURIComponent(w)}`;
function nadeHTML(d, short){
  const label = fmt('nadeLabel', { word: d.w });
  return `<a class="link nade" href="${esc(nadeUrl(d.w))}" target="_blank" rel="noopener noreferrer" aria-label="${esc(label)}" title="${esc(msg('nadeNote'))}">${msg(short ? 'nadeLinkShort' : 'nadeLink')}</a>`;
}
// 判定页把入口放在右栏义项上方；挑战有计时/计数，判定页空间紧，不接
function nadeBlockHTML(d){
  if (!(view === 'practice' || inReview())) return '';
  return `<div class="nade-block"><p class="nade-hint">${msg('nadeHint')}</p>${nadeHTML(d)}<p class="nade-note">${msg('nadeNote')}</p></div>`;
}

function answerHTML(){
  const d = cardShown(), L = resultShown(), en = LANG === 'en';
  const cls = L.kind === 'skip' ? 'skip' : L.ok ? '' : 'bad';
  const seal = L.kind === 'skip' ? msg('sealSkip') : L.ok ? msg('sealOk') : msg('sealBad');
  const title = L.kind === 'skip' ? msg('verdictSkip') : L.ok ? msg('verdictOk') : msg('verdictBad');
  const you = L.kind === 'skip' ? '' : `<p class="readline verdict-ans"><span class="verdict-ans-l">${msg('yourAnswerLabel')}</span><span class="verdict-ans-v" lang="ja">${esc(L.typed)}</span></p>`;
  const rows = d.r.map((r, k) => {
    const e = en ? senseEn(d, k) : null;
    const mean = en ? ((e && e.meaning) || DASH) : r[1];
    // 英文牌组不带词性，英文模式不显示中文词性，也不拿中文顶替
    const pos = en ? '' : r[2];
    // 缺少英文备注时显示占位符，不回退中文备注
    const notes = en ? ((e && e.notes) || DASH) : r[3];
    const sentenceMeaning = en ? ((e && e.sentenceMeaning) || DASH) : r[5];
    // 例句：英文模式用英文牌组的例句，缺失时显示占位符（仍是「这一条义项有例句」的位置）
    const hasSentence = en ? !!((e && e.sentence) || r[4]) : !!r[4];
    const sentence = en ? ((e && e.sentence) || DASH) : r[4];
    return `<li>
  <div class="row"><span class="kana" lang="ja">${r[0]}</span><button class="icon" type="button" data-act="play" data-k="${k}" aria-label="${msg('playReading')}">▶</button></div>
  <p class="mean">${mean}</p>
  ${pos ? `<p class="meta">${pos}</p>` : ''}
  ${notes ? `<p class="note">${notes}</p>` : ''}
  ${hasSentence ? `<p class="sent" lang="ja">${sentence}</p><p class="sent-zh">${sentenceMeaning}</p><button class="link" type="button" data-act="say" data-k="${k}">${msg('readSentence')}</button>` : ''}
</li>`;
  }).join('');
  const gap = en ? ' ' : '　';
  // 挑战里没有「本轮第几题」的概念：下一题永远存在，另外随时可以结束挑战
  const inChallenge = view === 'challenge';
  const inRev = inReview();
  // 复习判定页在印章下方多一行：这张卡的新 due 折算成天数，让人知道下次什么时候再见到它
  const nextLine = inRev
    ? `<p class="meta" data-review="next">${countText('reviewNextOne', 'reviewNext', reviewDays())}</p>`
    : '';
  // 复习没有轮次队列：还有题就继续，最后一条改成看本次复习的结算
  const revLast = inRev && rev.i + 1 >= rev.total;
  const nav = inChallenge
    ? `<div class="nav"><button class="btn primary" type="button" data-act="next">${msg('next')}<kbd>Enter</kbd></button><button class="btn" type="button" data-act="ch-end">${msg('chEnd')}</button></div>`
    : inRev
      ? `<div class="nav"><button class="btn primary" type="button" data-act="next">${revLast ? msg('reviewSeeResults') : msg('next')}<kbd>Enter</kbd></button><button class="btn" type="button" data-act="review-back">${msg('reviewBack')}</button></div>`
      : `<div class="nav"><button class="btn primary" type="button" data-act="next">${Q.length ? msg('next') : msg('seeResults')}<kbd>Enter</kbd></button></div>`;
  return `<section class="answer">
  ${inChallenge ? `<div class="answer-top">${chTopHTML()}</div>` : ''}
  <div class="answer-side">
    <div class="verdict ${cls}"><span class="seal" role="img" aria-label="${esc(title)}">${seal}</span><div>${you}${nextLine}</div></div>
    <h2 class="head sm quiz-head" lang="ja">${headText(d)}</h2>
    <p class="readline">${msg('readingsLabel')}<span lang="ja">${d.a.join('　')}</span>${gap}<span class="meta">${countText('senseOne', 'senseCount', d.r.length)}</span></p>
    ${romaLineHTML()}
    ${fixHTML()}
  </div>
  <div class="answer-senses">
    ${nadeBlockHTML(d)}
    <ol class="rd-list">${rows}</ol>
  </div>
  ${nav}
</section>`;
}

function doneHTML(){
  const en = LANG === 'en', gap = en ? ' · ' : '　';
  const meaning = d => en ? ((senseEn(d, 0) || {}).meaning || DASH) : d.r[0][1];
  // 复习结算：只说本次复习答对/答错多少条，错词回顾是练习轮次的概念
  if (inReview()) return `<section>
  <h2 class="head sm">${msg('reviewDoneTitle')}</h2>
  <p class="lede">${fmt('reviewDoneSummary', {n: rev.total, k: rev.ok, b: rev.bad})}</p>
  <div class="nav"><button class="btn primary" type="button" data-act="review-back">${msg('reviewBack')}</button></div>
</section>`;
  const list = missed.map(d => `<li><span lang="ja">${headText(d)}</span>${gap}<span lang="ja">${d.a.join('・')}</span>${gap}<span class="meta">${meaning(d)}</span>${gap}${nadeHTML(d, true)}</li>`).join('');
  return `<section>
  <h2 class="head sm">${msg('doneTitle')}</h2>
  <p class="lede">${fmt('doneSummary', {n: total, k: firstOk})}</p>
  ${missed.length ? `<h3 class="sum-h">${msg('reviewHeading')}</h3><ol class="missed">${list}</ol>` : `<p class="lede">${msg('allFirstOk')}</p>`}
  <div class="nav"><button class="btn primary" type="button" data-act="start">${msg('practiceAgain')}</button><button class="btn" type="button" data-act="home">${msg('backToSettings')}</button></div>
</section>`;
}

// ---- 统计页：累计（跨语言共享）+ 本轮；数字都用 data-stat 标名，与语言无关

// 列表只依赖统计键：词头按规范词头显示，作答次数多的在前，同次数按词频
function statsRows(){
  const q = statsQuery.trim().toLowerCase();
  const rows = [];
  for (const key of Object.keys(ST.w)) {
    const rec = ST.w[key], d = BY_WORD.get(key), n = rec.ok + rec.bad;
    if (!n) continue;
    if (q && !(key.toLowerCase().includes(q) || (d && d.ew && d.ew.toLowerCase().includes(q)))) continue;
    rows.push({w: key, n, f: d ? d.f : Infinity, ok: rec.ok, bad: rec.bad, last: rec.last, streak: rec.streak});
  }
  rows.sort((a, b) => (b.n - a.n) || (a.f - b.f) || (a.w < b.w ? -1 : a.w > b.w ? 1 : 0));
  return rows;
}

// 掌握度的一行：词头 + 作答次数 + 答对/答错/最近结果/连续答对；单元格用 data-mastery 标名
const lastLabel = v => v === 'ok' ? msg('masteryOk') : v === 'bad' ? msg('masteryBad') : DASH;

function statsListHTML(){
  const rows = statsRows();
  const pages = Math.max(1, Math.ceil(rows.length / STATS_PAGE));
  write.ui({statsPage: Math.min(Math.max(1, statsPage), pages)});
  const shown = rows.slice((statsPage - 1) * STATS_PAGE, statsPage * STATS_PAGE);
  // data-label 给窄屏堆叠列表用：表头藏起来后每行仍能看出每个数字是什么
  const body = shown.map(r => `<tr><th lang="ja" scope="row">${esc(r.w)}</th><td class="num" data-mastery="answers" data-label="${msg('statsAnswered')}">${r.n}</td><td class="num" data-mastery="ok" data-label="${msg('statsOk')}">${r.ok}</td><td class="num" data-mastery="bad" data-label="${msg('statsBad')}">${r.bad}</td><td class="last" data-mastery="last" data-label="${msg('statsLast')}">${lastLabel(r.last)}</td><td class="num" data-mastery="streak" data-label="${msg('statsStreak')}">${r.streak}</td></tr>`).join('');
  const table = shown.length
    ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th scope="col">${msg('statsWord')}</th><th class="num" scope="col">${msg('statsAnswered')}</th><th class="num" scope="col">${msg('statsOk')}</th><th class="num" scope="col">${msg('statsBad')}</th><th class="last" scope="col">${msg('statsLast')}</th><th class="num" scope="col">${msg('statsStreak')}</th></tr></thead><tbody>${body}</tbody></table></div>`
    : `<p class="hint">${statsQuery.trim() ? msg('statsNoMatch') : msg('statsEmpty')}</p>`;
  const pager = pages > 1
    ? `<div class="pager"><button class="btn" type="button" data-act="stats-prev"${statsPage <= 1 ? ' disabled' : ''}>${msg('statsPrev')}</button><span id="stats-pager-status" class="meta">${fmt('statsPage', {i: statsPage, n: pages})}</span><button class="btn" type="button" data-act="stats-next"${statsPage >= pages ? ' disabled' : ''}>${msg('statsNext')}</button></div>`
    : '';
  return table + pager;
}

const renderStatsList = () => { const box = $('#stats-list'); if (box) box.innerHTML = statsListHTML(); };

// 「本轮」数字：轮次练习看本轮计数器，自由挑战看本次挑战（挑战没有错词重做）
function roundNums(){
  return chal
    ? {total: chal.total, firstOk: chal.ok, skip: chal.skip, redo: 0}
    : {total, firstOk, skip: roundSkip, redo: roundRedo};
}

// 答对/答错的占比条形图：纯 HTML/CSS，只换标签不换比例；两根条按百分比分配宽度
function accChartHTML(){
  const ok = ST.n ? Math.round(ST.ok * 100 / ST.n) : 0;
  const bad = ST.n ? 100 - ok : 0;
  const row = (name, pct, label) =>
    `<div class="chart-row ${name}"><span class="chart-key" data-chart-label="${name}">${label}</span><div class="chart-track"><i data-chart-bar="${name}" style="width:${pct}%"></i></div><span class="chart-val" data-chart-value="${name}">${pct}%</span></div>`;
  return `<div class="chart" data-chart="accuracy">${row('ok', ok, msg('masteryOk'))}${row('bad', bad, msg('masteryBad'))}</div>`;
}

// 统计视图最上方的错词复习入口：标题 + 待复习数量 + 「开始复习」
// 数量为 0 时按钮禁用并显示空态引导；点「开始复习」进入统计视图内的复习模式
function reviewEntryHTML(){
  const due = dueCount();
  return `<section class="card review" data-review="entry" aria-labelledby="review-title">
  <h2 class="review-h" id="review-title">${msg('reviewTitle')}</h2>
  <p class="review-count"><span class="meta" data-review="label">${msg('reviewDue')}</span><span class="review-badge" data-review="due">${due}</span></p>
  <div class="nav"><button class="btn primary" type="button" data-act="review-start"${due ? '' : ' disabled'}>${msg('reviewStart')}</button></div>
  ${due ? '' : `<p class="hint" data-review="empty">${msg('reviewEmpty')}</p>`}
</section>`;
}

// 待复习清单（P1）：只用调度卡自带的 state 分四组，固定顺序，不引入第二套分类维度。
// 组名键同时是页面上的 data-review-group，测试与样式都按这个名字找。
// 样式类一律用 .review-* 前缀，与入口卡的 .review 一族同名同源，不再另起一套缩写。
const REVIEW_GROUPS = [
  {name: 'New', state: State.New, label: 'reviewGroupNew'},
  {name: 'Learning', state: State.Learning, label: 'reviewGroupLearning'},
  {name: 'Review', state: State.Review, label: 'reviewGroupReview'},
  {name: 'Relearning', state: State.Relearning, label: 'reviewGroupRelearning'},
];

// 清单每行的到期标记：过去的天数向下取整，不足一天只说「已到期」。
// 只是展示口径，不改卡上的 due（与「下次复习：N 天后」的向上取整同理，两边都是天粒度文案）
function dueMarkHTML(key, due){
  const days = Math.floor((Date.now() - due) / 86400000);
  const text = days >= 1 ? fmt('reviewOverdueDays', {n: days}) : msg('reviewDueNow');
  return `<span class="review-due" data-review-due="${esc(key)}">${text}</span>`;
}

// 清单只列当前到期的卡（与入口徽标同一口径），按 state 归组。
// 四组都渲染：空组显示 0 并默认折叠，有内容的组默认展开；折叠用原生 details，键盘可操作。
function reviewListHTML(){
  const due = new Set(dueKeys());
  const groups = REVIEW_GROUPS.map(g => ({...g, rows: []}));
  for (const [key, card] of allCards()) {
    if (!due.has(key)) continue;
    const d = BY_WORD.get(key);
    // state 认不出来的旧数据归到「待复习」，免得到期词条从清单里漏掉
    const g = groups.find(x => x.state === card.state) || groups[0];
    g.rows.push({key, due: card.due.getTime(), f: d ? d.f : Infinity});
  }
  const body = groups.map(g => {
    // 组内先看到期的，再按词频；都相同按词头定序，保证同一份数据每次渲染顺序一致
    g.rows.sort((a, b) => (a.due - b.due) || (a.f - b.f) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const n = g.rows.length;
    const rows = n
      ? `<ul class="rd-list review-words">${g.rows.map(r => `<li class="review-row"><button class="icon" type="button" data-act="rev-play" data-w="${esc(r.key)}" aria-label="${msg('reviewPlay')}">▶</button><span class="review-word" lang="ja">${esc(r.key)}</span>${dueMarkHTML(r.key, r.due)}</li>`).join('')}</ul>`
      : `<p class="hint review-none" data-review-group-empty="${g.name}">${msg('reviewGroupEmpty')}</p>`;
    return `<details class="review-group" data-review-group="${g.name}"${n ? ' open' : ''}>
  <summary class="review-group-sum"><span class="review-group-name">${msg(g.label)}</span><span class="review-group-count" data-review-group-count="${g.name}">${n}</span></summary>
  ${rows}
</details>`;
  }).join('');
  return `<section class="card review-list" data-review="list" aria-labelledby="review-list-title">
  <h2 class="review-list-h" id="review-list-title">${msg('reviewListHeading')}</h2>
  ${body}
</section>`;
}

function statsHTML(){
  const acc = ST.n ? Math.round(ST.ok * 100 / ST.n) + '%' : '—';
  const round = roundNums();
  const card = (k, v, label) => `<li class="card"><b data-stat="${k}">${v}</b><span>${label}</span></li>`;
  return `<section id="stats">
  ${reviewEntryHTML()}
  ${reviewListHTML()}
  <h2 class="head sm">${msg('statsTitle')}</h2>
  <h3 class="sum-h">${msg('statsAllTime')}</h3>
  <ul class="cards">${card('total', ST.n, msg('statsTotal'))}${card('correct', ST.ok, msg('statsCorrect'))}${card('accuracy', acc, msg('statsAccuracy'))}</ul>
  ${accChartHTML()}
  <h3 class="sum-h">${msg('statsRound')}</h3>
  <ul class="cards">${card('round-total', round.total, msg('statsRoundTotal'))}${card('round-first-ok', round.firstOk, msg('statsRoundFirstOk'))}${card('round-skip', round.skip, msg('statsRoundSkip'))}${card('round-redo', round.redo, msg('statsRoundRedo'))}</ul>
  <h3 class="sum-h">${msg('statsWords')}</h3>
  <form class="srch" id="stats-search-form" role="search">
    <input id="stats-search" type="search" value="${esc(statsQuery)}" placeholder="${msg('statsSearch')}" aria-label="${msg('statsSearch')}" autocomplete="off" spellcheck="false" enterkeyhint="search">
  </form>
  <div id="stats-list">${statsListHTML()}</div>
  <div class="nav"><button class="btn" type="button" data-act="stats-clear">${msg('statsClear')}</button></div>
  ${askClear ? `<div class="confirm"><p class="hint">${msg('statsClearWarn')}</p><div class="nav"><button class="btn primary" type="button" data-act="stats-clear-confirm">${msg('statsClearConfirm')}</button><button class="btn" type="button" data-act="stats-clear-cancel">${msg('statsClearCancel')}</button></div></div>` : ''}
</section>`;
}

// 清空只动累计统计与词条掌握度：当前题目、会话进度与设置都不受影响
function clearStatsNow(){
  resetStats();
  draw();
}

// 切到某个顶级视图：离开旧视图时停止朗读与录音，换 view、把内容区滚回顶部，然后重绘
function gotoView(target){
  if (!isView(target) || target === view) return;
  // 离开视图时停止朗读与录音：走开的那一页不该继续出声
  stop();
  // 走开的这段时间里挑战可能已经到点：先结算，再决定这一屏显示什么
  if (target === 'challenge') chEndIfExpired();
  write.nav({view: target});
  if (target === 'practice') {
    write.nav({phase: practiceSubView()});
    if (phase === 'quiz') write.round({cur: Q[0]});
  }
  // 当前题是练习与挑战共用的指针：切回自由挑战时换回挑战自己的那一题，
  // 否则会拿着练习的当前题去显示与判题
  if (target === 'challenge' && chal && chal.cq.length) write.round({cur: chal.cq[0]});
  window.scrollTo(0, 0);
  draw();
}

// 页面渲染表：视图 + 子页 → 视图函数；练习与挑战的答案页共用一个
const PRACTICE_PAGES = {home: homeHTML, quiz: quizHTML, answer: answerHTML, done: doneHTML};
const CHALLENGE_PAGES = {quiz: chQuizHTML, answer: answerHTML, done: chDoneHTML};

// 复习是统计视图内的模式：它的三个子页就是练习的答题页/判定页/结算页（用 inReview() 分支改文案与按钮），
// 所以直接查 PRACTICE_PAGES——复习的 revPhase 只可能是 quiz / answer / done，三键都在表里
function pageHTML(){
  if (view === 'stats') {
    const revPage = inReview() ? PRACTICE_PAGES[revPhase] : null;
    return revPage ? revPage() : statsHTML();
  }
  if (view === 'challenge') return (CHALLENGE_PAGES[chPhase] || chFormHTML)(pool(S).length);
  return (PRACTICE_PAGES[phase] || homeHTML)();
}

// 读屏播报：只报当前视图的判定结果、待复习数量的变化与视图切换，避免整块 main 重绘都进 live region

// 判定/结算的结果文案：只有答案页与结算页有「结果」可说，别的页面返回空串。
// 它与 liveText() 的页面标题回落分开，是因为数量变化要跟「结果」合并成一次播报——
// 合并页面标题没有意义（读屏用户要听的是「答对了：…。待复习 0 个」）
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

// 整页播报：有结果就报结果，否则报一句当前页（切视图时读「统计」「错词复习」这类标题）
// result 可由调用方先算好传进来，避免同一帧里把 liveResult() 走两遍
function liveText(result = liveResult()){
  if (result) return result;
  if (inReview()) return msg('reviewTitle');
  if (view === 'stats') return msg('statsTitle');
  if (view === 'challenge' && chPhase === 'done') return msg('chDoneTitle');
  return '';
}

// 复习的当前题由 rev.i 决定，而 cur 是练习与挑战共用的指针：切走再切回来、
// 或复习期间别的视图动过 cur 时，先把 cur 换回复习自己的那一题，避免串题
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
  // 播报优先级：这次绘制指定的文案（复习开始/结束）> 判定/结算结果与待复习数量变化的合并 > 当前子页文案。
  // 数量变化是「事件」而不是「换了一页」，要越过 announcedKey 的「同页不重复」直接写上；
  // 但它也不该把刚出现的判定顶掉——两件事同时发生时合成一句「答对了：…。待复习 0 个」，
  // 只有当前页没有判定文案（例如统计视图）时才单独播报数量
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
  // 自由挑战视图不写会话（挑战本身不持久化）；挑战在后台时，练习作答与当前视图仍要落盘，
  // 否则切出去玩一会儿再刷新就把练习进度和所在视图一起丢了
  if (!(chal && view === 'challenge')) saveSession();
  if (S.auto && play && atAnswer() && cardShown()) playSeq(cardShown());
}

// ---- events
document.addEventListener('click', e => {
  // 时间已到：自由挑战视图里的下一次事件先结算，不让挑战继续；
  // 人在别的视图时不该被吞掉点击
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
  // 导航项：点当前项是 no-op（不重绘、不动滚动位置），gotoView 自己判重
  const vb = e.target.closest('[data-view]');
  if (vb) return gotoView(vb.dataset.view);
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const a = b.dataset.act, k = +b.dataset.k;
  if (a === 'start') start();
  else if (a === 'ch-start') chStart();
  else if (a === 'ch-end') chEnd('manual');
  else if (a === 'home') {
    // 挑战结算页的「返回设置」结束本次挑战；练习里的「返回设置」只换子页，进度保留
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
  // 复习入口与返回：进出复习都只改复习自己的状态，view 仍是 stats
  else if (a === 'review-start') startReview();
  else if (a === 'review-back') revBack();
  // 清单里的词条直接点播第一条读音的录音：清单不在答题页，不经过 cardShown()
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
// 搜索只重绘列表本身，输入框保持焦点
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
  // 只有自由挑战视图里的按键要先做时间检查；练习视图的输入不该被吞掉
  if (view === 'challenge' && chEndIfExpired()) { e.preventDefault(); return; }
  if (atAnswer() && e.key === 'Enter' && !e.isComposing && !e.repeat) { e.preventDefault(); next(); }
});
// 标签页切回来时补一次时间检查（后台标签页的计时器会被浏览器降频）
document.addEventListener('visibilitychange', () => { if (!document.hidden) chEndIfExpired(); });
restoreSession();
applyLang();
applyArt();
draw();
