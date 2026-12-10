// 渲染编排：整页绘制（pageHTML / draw）、导航条与统计列表的局部重绘（renderNav /
// renderStatsList）、语言应用与读屏播报（#live region 更新）。
// 只读状态层、文案层、视图层与调度卡只读查询；不反向依赖流程模块。
import {$, esc} from './util.js';
import {view, phase, chPhase, inReview, revPhase, rev, chal, total, firstOk, ST, announcedKey,
  announcedDue, liveOverride, dataError, cur, atQuiz, atAnswer, cardShown, resultShown, write, saveSession,
  S, asCur, CONTENT_LANG} from './state.js';
import {msg, fmt, NAV_KEY, contentLangs, contentLangOption} from './i18n.js';
import {dueCount} from './fsrs.js';
import {prefetchWord, playSeq} from './audio.js';
import {BY_WORD, pool, allDecks, DECK_SET_ID} from './deck.js';
import {homeHTML, quizHTML, answerHTML, doneHTML} from './practice.js';
import {statsHTML, statsListHTML} from './stats.js';
import {chFormHTML, chQuizHTML, chDoneHTML, chTopHTML} from './challenge.js';

// 页面渲染表：视图 + 子页 → 视图函数；练习与挑战的答案页共用一个
const PRACTICE_PAGES = {home: homeHTML, quiz: quizHTML, answer: answerHTML, done: doneHTML};
const CHALLENGE_PAGES = {quiz: chQuizHTML, answer: () => answerHTML(chTopHTML()), done: chDoneHTML};

// 复习是统计视图内的模式：它的三个子页就是练习的答题页/判定页/结算页（用 inReview() 分支改文案与按钮），
// 所以直接查 PRACTICE_PAGES——复习的 revPhase 只可能是 quiz / answer / done，三键都在表里
export function pageHTML(){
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
export function liveResult(){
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

export function liveText(result = liveResult()){
  if (result) return result;
  if (inReview()) return msg('reviewTitle');
  if (view === 'stats') return msg('statsTitle');
  if (view === 'challenge' && chPhase === 'done') return msg('chDoneTitle');
  return '';
}

// 复习进行中把当前题对齐到复习队列：恢复或跳题后 cur 可能过期，绘制前先校正
function syncReviewCur(){
  if (!inReview() || revPhase !== 'quiz') return;
  const d = BY_WORD.get(rev.keys[rev.i]);
  if (d) write.round({cur: asCur(d)});
}

export function draw(play){
  syncReviewCur();
  const app = $('#app');
  app.innerHTML = pageHTML();
  // 全量词表取不到时保留当前页并给出可重试提示（判定页还没切成答案页）
  if (dataError) {
    const notice = document.createElement('p');
    notice.className = 'hint data-error';
    notice.setAttribute('role', 'alert');
    notice.textContent = msg('dataErrorRetry');
    app.insertBefore(notice, app.firstChild);
  }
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
  renderDeckSelect();
  renderContentLangSelect();
  renderNav();
  if (atQuiz()) { $('#in').focus(); prefetchWord(cur && cur.d); }
  if (!(chal && view === 'challenge')) saveSession();
  if (S.auto && play && atAnswer() && cardShown()) playSeq(cardShown());
}

// 练习集选择器在页面外壳里：选项来自构建期登记表，只列 ID 与显示名（无词表数据）。
// 重绘只改选中项，不覆盖用户正在进行的切换；样本集在名字后加可本地化标记。
export function renderDeckSelect(){
  const sel = document.querySelector('[data-deck-select]');
  if (!sel) return;
  const lang = document.documentElement.lang === 'en' ? 'en' : 'zh';
  const options = allDecks().map(d => {
    const name = (d.name && d.name[lang]) || d.id;
    const label = name + (d.sample ? msg('deckSample') : '');
    return `<option value="${esc(d.id)}"${d.id === DECK_SET_ID ? ' selected' : ''}>${esc(label)}</option>`;
  }).join('');
  if (sel.innerHTML !== options) sel.innerHTML = options;
  if (sel.value !== DECK_SET_ID) sel.value = DECK_SET_ID;
}

// 内容语言选择器：选项只列当前练习集声明支持的语种（构建期 CONTENT_LANGS），
// 请求的语种不在声明里时由状态层降级到第一可用，选择器跟着显示降级后的值。
export function renderContentLangSelect(){
  const sel = document.querySelector('[data-content-lang-select]');
  if (!sel) return;
  const options = contentLangs().map(l =>
    `<option value="${esc(l)}"${l === CONTENT_LANG ? ' selected' : ''}>${esc(contentLangOption(l))}</option>`).join('');
  if (sel.innerHTML !== options) sel.innerHTML = options;
  if (sel.value !== CONTENT_LANG) sel.value = CONTENT_LANG;
}

// 导航条在页面外壳里，不进 #app：切换视图与重绘内容都不会动它，
// 所以点当前项既不会重绘、也不会把滚动位置带回顶部
export function renderNav(){
  const nav = $('#nav');
  if (!nav) return;
  nav.setAttribute('aria-label', msg('navLabel'));
  for (const b of nav.querySelectorAll('[data-view]')) {
    b.textContent = msg(NAV_KEY[b.dataset.view]);
    if (b.dataset.view === view) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
}

// 统计列表局部重绘：搜索与翻页只重画 #stats-list，不整页重绘
export const renderStatsList = () => { const box = $('#stats-list'); if (box) box.innerHTML = statsListHTML(); };
