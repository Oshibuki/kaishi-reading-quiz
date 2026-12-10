// 挑战视图：挑战条件表单、挑战答题页、挑战结算页、挑战顶部的 HTML 渲染。
// 只读状态、词表、文案与调度卡；不反向依赖渲染或流程模块。
// 挑战顶部 HTML 由本模块导出，渲染层把它作为参数注入判定页（practice.answerHTML）。
import {mmss, esc} from './util.js';
import {LANG, CONTENT_LANG, CH, CH_TIMES, CH_ACCS, chReady, chAccuracy, chal, cur, view, chPhase} from './state.js';
import {msg, fmt, countText, DASH, senseMeaning, headText} from './i18n.js';
import {pool} from './deck.js';
import {answerFieldsHTML} from './practice.js';

// 分钟标签：英文 1 分钟用单数，中文只有一份文案
const chMinText = sec => countText('chMinuteOne', 'chMinutes', Math.round(sec / 60));

// 自由挑战视图的条件表单：三行结束条件，至少勾一项（且出题池非空）才能开始
export function chFormHTML(available){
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
export function chTopHTML(){
  const left = chal.deadline
    ? `<p class="meta">${msg('chRemaining')} <span class="ch-time" id="ch-time" data-chal="remaining">${mmss(chal.deadline - Date.now())}</span></p>`
    : '';
  return `<p class="meta quiz-progress" data-chal="progress">${fmt('chProgress', {n: chal.total, k: chal.ok})}</p>
${left}
<p class="hint" data-chal="conditions">${fmt('chConditions', {list: chConditionsText()})}</p>`;
}

function chConditionsText(){
  const parts = [];
  if (CH.countOn) parts.push(fmt('chCondCount', {n: Math.max(1, CH.countN)}));
  if (CH.timeOn) parts.push(fmt('chCondTime', {t: mmss(Math.max(1, CH.timeSec) * 1000)}));
  if (CH.accOn) parts.push(fmt('chCondAcc', {p: CH.accPct}));
  return parts.join(' / ');
}

function chReasonText(){
  const r = chal.reason;
  if (r === 'count') return fmt('chReasonCount', {n: Math.max(1, CH.countN)});
  if (r === 'time') return msg('chReasonTime');
  if (r === 'acc') return fmt('chReasonAcc', {p: CH.accPct});
  return msg('chReasonManual');
}

export function chQuizHTML(){
  return `${chTopHTML()}
<p class="prompt">${msg('quizPrompt')}</p>
<h2 class="head quiz-head" lang="ja">${headText(cur.d)}</h2>
${answerFieldsHTML()}
<p class="keys"><button class="link" type="button" data-act="skip">${msg('skip')}</button><button class="link" type="button" data-act="ch-end">${msg('chEnd')}</button></p>`;
}

// 挑战结算：本次统计 + 需要再看的词；数字用 data-chal 标名，与语言无关
export function chDoneHTML(){
  const en = LANG === 'en', gap = en ? ' · ' : '　';
  const acc = chal.total ? chAccuracy() + '%' : DASH;
  const card = (k, v, label) => `<li class="card"><b data-chal="${k}">${v}</b><span>${label}</span></li>`;
  const list = chal.missed.map(d => {
    const meaning = CONTENT_LANG === 'en' ? (senseMeaning(d, 0) || DASH) : senseMeaning(d, 0);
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
