// 统计视图：统计页、复习入口、待复习清单、条形图的 HTML 渲染。
// 只读状态、词表、文案与调度卡；不反向依赖渲染或流程模块。
import {$, esc} from './util.js';
import {ST, statsQuery, statsPage, STATS_PAGE, askClear, chal, total, firstOk, roundSkip, roundRedo,
  write} from './state.js';
import {BY_WORD} from './deck.js';
import {dueKeys, dueCount, allCards} from './fsrs.js';
import {msg, fmt, countText, DASH} from './i18n.js';
import {State} from '../vendor/fsrs.esm.js';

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

export function statsListHTML(){
  const rows = statsRows();
  const pages = Math.max(1, Math.ceil(rows.length / STATS_PAGE));
  write.ui({statsPage: Math.min(Math.max(1, statsPage), pages)});
  const shown = rows.slice((statsPage - 1) * STATS_PAGE, statsPage * STATS_PAGE);
  const body = shown.map(r => `<tr><th lang="ja" scope="row">${esc(r.w)}</th><td class="num" data-mastery="answers" data-label="${msg('statsAnswered')}">${r.n}</td><td class="num" data-mastery="ok" data-label="${msg('statsOk')}">${r.ok}</td><td class="num" data-mastery="bad" data-label="${msg('statsBad')}">${r.bad}</td><td class="last" data-mastery="last" data-label="${msg('statsLast')}">${lastLabel(r.last)}</td><td class="num" data-mastery="streak" data-label="${msg('statsStreak')}">${r.streak}</td></tr>`).join('');
  const table = shown.length
    ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th scope="col">${msg('statsWord')}</th><th class="num" scope="col">${msg('statsAnswered')}</th><th class="num" scope="col">${msg('statsOk')}</th><th class="num" scope="col">${msg('statsBad')}</th><th class="last" scope="col">${msg('statsLast')}</th><th class="num" scope="col">${msg('statsStreak')}</th></tr></thead><tbody>${body}</tbody></table></div>`
    : `<p class="hint">${statsQuery.trim() ? msg('statsNoMatch') : msg('statsEmpty')}</p>`;
  const pager = pages > 1
    ? `<div class="pager"><button class="btn" type="button" data-act="stats-prev"${statsPage <= 1 ? ' disabled' : ''}>${msg('statsPrev')}</button><span id="stats-pager-status" class="meta">${fmt('statsPage', {i: statsPage, n: pages})}</span><button class="btn" type="button" data-act="stats-next"${statsPage >= pages ? ' disabled' : ''}>${msg('statsNext')}</button></div>`
    : '';
  return table + pager;
}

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
const REVIEW_GROUPS = [
  {name: 'New', state: State.New, label: 'reviewGroupNew'},
  {name: 'Learning', state: State.Learning, label: 'reviewGroupLearning'},
  {name: 'Review', state: State.Review, label: 'reviewGroupReview'},
  {name: 'Relearning', state: State.Relearning, label: 'reviewGroupRelearning'},
];

function dueMarkHTML(key, due){
  const days = Math.floor((Date.now() - due) / 86400000);
  const text = days >= 1 ? fmt('reviewOverdueDays', {n: days}) : msg('reviewDueNow');
  return `<span class="review-due" data-review-due="${esc(key)}">${text}</span>`;
}

function reviewListHTML(){
  const due = new Set(dueKeys());
  const groups = REVIEW_GROUPS.map(g => ({...g, rows: []}));
  for (const [key, card] of allCards()) {
    if (!due.has(key)) continue;
    const d = BY_WORD.get(key);
    const g = groups.find(x => x.state === card.state) || groups[0];
    g.rows.push({key, due: card.due.getTime(), f: d ? d.f : Infinity});
  }
  const body = groups.map(g => {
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

export function statsHTML(){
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
