// 挑战视图：挑战条件表单、挑战答题页、挑战结算页、挑战顶部的 HTML 渲染。
// 只读状态、词表、文案与调度卡；不反向依赖渲染或流程模块。
// 挑战顶部 HTML 由本模块导出，渲染层把它作为参数注入判定页（practice.answerHTML）。
import {mmss, esc} from './util.js';
import {LANG, CONTENT_LANG, CH, chReady, chAccuracy, chal, cur} from './state.js';
import {msg, fmt, DASH, senseMeaning, headText} from './i18n.js';
import {answerFieldsHTML, scopeCardHTML} from './practice.js';

// 结束条件的分量：表单摘要与进行中的提示行共用同一份拼法（R1，只在这里拼一次）
function chCondParts(){
  const parts = [];
  if (CH.countOn) parts.push(fmt('chCondCount', {n: Math.max(1, CH.countN)}));
  if (CH.timeOn) parts.push(fmt('chCondTime', {n: Math.max(1, Math.round(CH.timeSec / 60))}));
  if (CH.accOn) parts.push(fmt('chCondAcc', {p: CH.accPct}));
  return parts;
}
const chCondList = () => chCondParts().join(' · ');

// 条件行：复选框 + 名称 + 数字输入与单位（数字和单位贴近，如「90% 结束」）。
// 未勾选时输入框禁用（禁用态的变灰由 CSS 承担）
function chCondRow(on, label, numName, numVal, min, max, unit){
  return `<label class="ch-cond">
    <input type="checkbox" name="${on}"${CH[on] ? ' checked' : ''}>
    <span class="ch-cond-name">${label}</span>
    <span class="ch-cond-num"><input class="num" type="number" name="${numName}" min="${min}" max="${max}" inputmode="numeric" value="${numVal}"${CH[on] ? '' : ' disabled'} aria-label="${label}"><span class="ch-cond-unit">${unit}</span></span>
  </label>`;
}

// 自由挑战视图的条件表单：标题 + 说明 + 「结束条件」卡片（三行复选框 + 数字输入）
// + 与练习设置共用的词条范围卡片 + 底部固定操作栏（条件摘要 / 开始按钮）。
// 一项都没勾时摘要改为「至少设置一项」，开始按钮禁用（且出题池非空才能开始）。
export function chFormHTML(available){
  const timeMin = Math.max(1, Math.round(CH.timeSec / 60));
  const acc = Math.min(100, Math.max(1, CH.accPct));
  const canStart = chReady() && available > 0;
  const sum = chReady() ? fmt('chConditions', {list: chCondList()}) : msg('chNeed');
  return `<h2 class="setup-h ch-title">${msg('chLegend')}</h2>
<p class="lede ch-lede">${msg('chLede')}</p>
<form id="ch-opts" class="chal">
  <fieldset class="opt-card ch-conds">
    <legend>${msg('chCondTitle')}</legend>
    ${chCondRow('countOn', msg('chCountOn'), 'countN', Math.max(1, CH.countN), 1, 999, msg('chCountEnd'))}
    ${chCondRow('timeOn', msg('chTimeOn'), 'timeMin', timeMin, 1, 60, msg('chTimeEnd'))}
    ${chCondRow('accOn', msg('chAccOn'), 'accPct', acc, 1, 100, msg('chAccEnd'))}
    <p class="hint">${msg('chCondHint')}</p>
    ${chReady() ? '' : `<p class="hint" id="ch-need">${msg('chNeed')}</p>`}
  </fieldset>
  ${scopeCardHTML(available)}
  <div class="action-bar">
    <span class="bar-sum">${esc(sum)}</span>
    <button class="btn primary" type="button" data-act="ch-start"${canStart ? '' : ' disabled'}>${msg('chStart')}</button>
  </div>
</form>`;
}

// 进行中的剩余量：有题数条件按剩余题数算，否则按剩余时间算；两者都没有就不并进摘要
function chLeftText(){
  if (CH.countOn) return fmt('chLeftCount', {n: Math.max(0, Math.max(1, CH.countN) - chal.total)});
  if (chal.deadline) return fmt('chLeftTime', {t: mmss(Math.max(0, chal.deadline - Date.now()))});
  return '';
}
// 计时器每次 tick 只要文字：剩余时间不重绘整页（沿用 #ch-time 的既有契约）
export function chLeftTickText(){ return chal ? chLeftText() : ''; }

// 剩余进度条：题数条件按剩余题数，时长条件按剩余秒数；只有正确率条件时不画条
function chBarHTML(){
  let left, max;
  if (CH.countOn) {
    max = Math.max(1, CH.countN);
    left = Math.max(0, max - chal.total);
  } else if (chal.deadline) {
    max = Math.max(1, CH.timeSec);
    left = Math.max(0, Math.round((chal.deadline - Date.now()) / 1000));
  } else return '';
  return `<div class="bar" role="progressbar" aria-label="${esc(msg('chRemaining'))}" aria-valuenow="${left}" aria-valuemax="${max}" data-chal="bar"><i style="width:${Math.round(left * 100 / max)}%"></i></div>`;
}

// 挑战答题页与答案页共用的顶部：已答/答对 + 倒计时、剩余进度条、「结束条件… · 剩余 …」行
export function chTopHTML(){
  const timer = chal.deadline
    ? `<span class="ch-time" id="ch-time" data-chal="remaining">${mmss(chal.deadline - Date.now())}</span>`
    : '';
  const list = chCondList();
  const left = chLeftText();
  const conds = list
    ? (left ? fmt('chCondLeft', {list, left: `<span id="ch-left" data-chal="left">${left}</span>`}) : fmt('chConditions', {list}))
    : msg('chCondNone');
  return `<p class="meta ch-run-top"><span class="quiz-progress" data-chal="progress">${fmt('chProgress', {n: chal.total, k: chal.ok})}</span>${timer}</p>
${chBarHTML()}
<p class="hint" data-chal="conditions">${conds}</p>`;
}

function chReasonText(){
  const r = chal.reason;
  if (r === 'count') return fmt('chReasonCount', {n: Math.max(1, CH.countN)});
  if (r === 'time') return msg('chReasonTime');
  if (r === 'acc') return fmt('chReasonAcc', {p: CH.accPct});
  return msg('chReasonManual');
}

export function chQuizHTML(){
  // 答题区与普通练习完全一致（提示语、词头、读音字段都取自 practice）；
  // 「结束挑战」用危险描边按钮，与「提交」明显区分（#94），不再是行内文字链接。
  return `${chTopHTML()}
<p class="prompt">${msg('quizPrompt')}</p>
<h2 class="head quiz-head" lang="ja">${headText(cur.d)}</h2>
${answerFieldsHTML()}
<p class="keys"><button class="link" type="button" data-act="skip">${msg('skip')}</button></p>
<p class="ch-end-line"><button class="btn btn-danger" id="ch-end-btn" type="button" data-act="ch-end">${msg('chEnd')}</button></p>`;
}

// 挑战结算：标题 + 结束原因 + 六个数字 + 计入说明 + 三个操作；数字用 data-chal 标名，与语言无关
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
  <p class="hint ch-note">${msg('chDoneNote')}</p>
  ${chal.missed.length ? `<h3 class="sum-h">${msg('reviewHeading')}</h3><ol class="missed">${list}</ol>` : ''}
  <div class="nav"><button class="btn primary" type="button" data-act="ch-start">${msg('chAgain')}</button><button class="btn" type="button" data-act="ch-setup">${msg('backToSettings')}</button><button class="btn" type="button" data-act="ch-stats">${msg('chViewStats')}</button></div>
</section>`;
}
