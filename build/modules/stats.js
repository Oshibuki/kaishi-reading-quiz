// 统计视图：统计页、复习入口、待复习清单、条形图的 HTML 渲染。
// 只读状态、词表、文案与调度卡；不反向依赖渲染或流程模块。
import {$, esc, rubyHTML} from './util.js';
import {ST, statsQuery, statsPage, STATS_PAGE, askClear, chal, total, firstOk, roundSkip, roundRedo,
  write} from './state.js';
import {BY_WORD} from './deck.js';
import {wordOf} from './deck-storage.js';
import {dueKeys, dueCount, allCards, RAGroups} from './fsrs.js';
import {msg, fmt, countText, DASH} from './i18n.js';

// 列表只依赖统计键：词头按规范词头显示（复合身份拆出词头），作答次数多的在前，同次数按词频
function statsRows(){
  const q = statsQuery.trim().toLowerCase();
  const rows = [];
  for (const key of Object.keys(ST.w)) {
    const rec = ST.w[key], w = wordOf(key), d = BY_WORD.get(w), n = rec.ok + rec.bad;
    if (!n) continue;
    if (q && !(w.toLowerCase().includes(q) || (d && d.ew && d.ew.toLowerCase().includes(q)))) continue;
    rows.push({w, d, n, f: d ? d.f : Infinity, ok: rec.ok, bad: rec.bad, last: rec.last, streak: rec.streak});
  }
  rows.sort((a, b) => (b.n - a.n) || (a.f - b.f) || (a.w < b.w ? -1 : a.w > b.w ? 1 : 0));
  return rows;
}

// 掌握度的一行（§4.6.4）：词条（带假名 ruby）、累计答对、累计答错、最近结果、连续答对。
// 「最近结果」是文字徽章（答对/答错 + ✓/✗ 图标），不只靠颜色——四主题里 --error 与
// --primary 同为强调色，文字与图标形状才是判定通道，底色只是加强。
// 排序仍按累计作答次数（多者在前），但作答次数不再占一列（清单五列在手机上是卡片行）。
const lastChip = v => v === 'ok'
  ? `<span class="stats-chip ok"><i aria-hidden="true">✓</i>${msg('masteryOk')}</span>`
  : v === 'bad'
    ? `<span class="stats-chip bad"><i aria-hidden="true">✗</i>${msg('masteryBad')}</span>`
    : DASH;

export function statsListHTML(){
  const rows = statsRows();
  const pages = Math.max(1, Math.ceil(rows.length / STATS_PAGE));
  write.ui({statsPage: Math.min(Math.max(1, statsPage), pages)});
  const shown = rows.slice((statsPage - 1) * STATS_PAGE, statsPage * STATS_PAGE);
  const body = shown.map(r => `<tr data-word="${esc(r.w)}"><th lang="ja" scope="row" data-label="${msg('statsWord')}">${rubyHTML(r.w, r.d && r.d.a && r.d.a[0])}</th><td class="num" data-mastery="ok" data-label="${msg('statsOk')}">${r.ok}</td><td class="num" data-mastery="bad" data-label="${msg('statsBad')}">${r.bad}</td><td class="last" data-mastery="last" data-label="${msg('statsLast')}">${lastChip(r.last)}</td><td class="num" data-mastery="streak" data-label="${msg('statsStreak')}">${r.streak}</td></tr>`).join('');
  const table = shown.length
    ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th scope="col">${msg('statsWord')}</th><th class="num" scope="col">${msg('statsOk')}</th><th class="num" scope="col">${msg('statsBad')}</th><th class="last" scope="col">${msg('statsLast')}</th><th class="num" scope="col">${msg('statsStreak')}</th></tr></thead><tbody>${body}</tbody></table></div>`
    : `<p class="hint">${statsQuery.trim() ? msg('statsNoMatch') : msg('statsEmpty')}</p>`;
  // 超过一页时注明默认只显示前 50 个（§4.6.4），与翻页控件同排：说明在左、控件在右
  const pager = pages > 1
    ? `<div class="pager"><p class="hint stats-mastery-note" data-stats="mastery-note">${fmt('statsTopN', {n: STATS_PAGE})}</p><div class="pager-nums"><button class="btn" type="button" data-act="stats-prev"${statsPage <= 1 ? ' disabled' : ''}>${msg('statsPrev')}</button><span id="stats-pager-status" class="meta">${fmt('statsPage', {i: statsPage, n: pages})}</span><button class="btn" type="button" data-act="stats-next"${statsPage >= pages ? ' disabled' : ''}>${msg('statsNext')}</button></div></div>`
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

// 统计视图最上方的错词复习入口（§4.6.1）：强调卡片（.card-emph，#88 基础件），
// 待复习与需重学两个数量徽标 + 「开始复习」；为空时沿用 reviewEmpty。
// 需重学口径：到期卡里调度状态为 Relearning 的那部分——待复习数与到期集合都取自
// fsrs.js 的同一份只读查询（dueKeys / RAGroups），不在这里另立定义。
const RELEARN_STATE = RAGroups.find(([name]) => name === 'Relearning')[1];
function reviewEntryHTML(){
  const dueKeysList = dueKeys();
  const due = dueKeysList.length;
  let relearn = 0;
  if (due) {
    const dueSet = new Set(dueKeysList);
    for (const [key, card] of allCards()) if (card.state === RELEARN_STATE && dueSet.has(key)) relearn++;
  }
  return `<section class="card-emph review" data-review="entry" aria-labelledby="review-title">
  <h2 class="review-h" id="review-title">${msg('reviewTitle')}</h2>
  <p class="review-count"><span class="meta" data-review="label">${msg('reviewDue')}</span><span class="review-badge" data-review="due">${due}</span>${relearn ? `<span class="meta" data-review="relearn-label">${msg('reviewGroupRelearning')}</span><span class="review-badge" data-review="relearn">${relearn}</span>` : ''}</p>
  <div class="nav"><button class="btn primary" type="button" data-act="review-start"${due ? '' : ' disabled'}>${msg('reviewStart')}</button></div>
  ${due ? '' : `<p class="hint" data-review="empty">${msg('reviewEmpty')}</p>`}
</section>`;
}

// 待复习清单（P1）：只用调度卡自带的 state 分四组，固定顺序，不引入第二套分类维度。
// 分组常量由调度卡模块导出（RAGroups），与调度器 State 枚举一致（构建测试断言）。
const REVIEW_GROUPS = RAGroups.map(([name, state, label]) => ({name, state, label}));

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
    const w = wordOf(key), d = BY_WORD.get(w);
    const g = groups.find(x => x.state === card.state) || groups[0];
    g.rows.push({key: w, due: card.due.getTime(), f: d ? d.f : Infinity});
  }
  const body = groups.map(g => {
    g.rows.sort((a, b) => (a.due - b.due) || (a.f - b.f) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const n = g.rows.length;
    const rows = n
      // 每项带假名（§4.6.3）：汉字词条用 ruby 标假名，纯假名不重复；读音取第一条义项
      ? `<ul class="rd-list review-words">${g.rows.map(r => `<li class="review-row"><button class="icon" type="button" data-act="rev-play" data-w="${esc(r.key)}" aria-label="${msg('reviewPlay')}">▶</button><span class="review-word" lang="ja" data-review-word="${esc(r.key)}">${rubyHTML(r.key, (BY_WORD.get(r.key) || {}).a && BY_WORD.get(r.key).a[0])}</span>${dueMarkHTML(r.key, r.due)}</li>`).join('')}</ul>`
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
  // 数字块按 §4.6.2：累计 3 格、本轮 4 格，同一形态的卡片；
  // 条形图区块不重设计（DESIGN §4.6 注记），仍留在累计数字块之后。
  const card = (k, v, label) => `<li class="card"><b data-stat="${k}">${v}</b><span>${label}</span></li>`;
  return `<section id="stats">
  ${reviewEntryHTML()}
  <h2 class="head sm">${msg('statsTitle')}</h2>
  <section class="stats-nums" data-stats="alltime" aria-labelledby="stats-alltime-title">
    <h3 class="stats-h" id="stats-alltime-title">${msg('statsAllTime')}</h3>
    <ul class="cards stats-cards">${card('total', ST.n, msg('statsTotal'))}${card('correct', ST.ok, msg('statsCorrect'))}${card('accuracy', acc, msg('statsAccuracy'))}</ul>
    ${accChartHTML()}
  </section>
  <section class="stats-nums" data-stats="round" aria-labelledby="stats-round-title">
    <h3 class="stats-h" id="stats-round-title">${msg('statsRound')}</h3>
    <ul class="cards stats-cards">${card('round-total', round.total, msg('statsRoundTotal'))}${card('round-first-ok', round.firstOk, msg('statsRoundFirstOk'))}${card('round-skip', round.skip, msg('statsRoundSkip'))}${card('round-redo', round.redo, msg('statsRoundRedo'))}</ul>
  </section>
  ${reviewListHTML()}
  <section class="card stats-mastery" data-stats="mastery" aria-labelledby="stats-mastery-title">
    <div class="stats-mastery-top">
      <h3 class="stats-h" id="stats-mastery-title">${msg('statsMastery')}</h3>
      <form class="srch" id="stats-search-form" role="search">
        <input id="stats-search" type="search" value="${esc(statsQuery)}" placeholder="${msg('statsSearch')}" aria-label="${msg('statsSearch')}" autocomplete="off" spellcheck="false" enterkeyhint="search">
      </form>
    </div>
    <div id="stats-list">${statsListHTML()}</div>
  </section>
  <section class="card stats-clear" data-stats="clear" aria-labelledby="stats-clear-title">
    <h3 class="stats-h" id="stats-clear-title">${msg('statsClear')}</h3>
    ${askClear ? `<div class="confirm"><p class="hint">${msg('statsClearWarn')}</p><div class="nav"><button class="btn btn-danger" type="button" data-act="stats-clear-confirm">${msg('statsClearConfirm')}</button><button class="btn" type="button" data-act="stats-clear-cancel">${msg('statsClearCancel')}</button></div></div>` : `<div class="nav"><button class="btn btn-danger" type="button" data-act="stats-clear">${msg('statsClear')}</button></div>`}
  </section>
</section>`;
}
