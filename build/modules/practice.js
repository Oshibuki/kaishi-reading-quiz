// 练习视图：设置页、答题页、判定页（含「错在哪」句子构造）、结算页的 HTML 渲染。
// 只读状态、词表、文案与调度卡；不反向依赖渲染或流程模块。
// 判定页需要的「挑战顶部 HTML」由渲染层作为参数注入，本模块不调用挑战视图。
import {$, esc, plain, hira} from './util.js';
import {toRomaji, diffOps, diffSegments, diffSides, errType, closestReading} from './kana.js';
import {LANG, CONTENT_LANG, S, view, phase, total, Q, cur, missed, firstOk, inReview, rev, revPhase,
  cardShown, resultShown, askRestart} from './state.js';
import {msg, fmt, countText, DASH, senseEn, senseMeaning, senseNotes, senseSentenceMeaning,
  sensePos, headText} from './i18n.js';
import {noJaVoice} from './audio.js';
import {canon, pool} from './deck.js';
import {cardOf} from './fsrs.js';

/** 练习与挑战答题共用的读音字段：标签、输入框与提交按钮。 */
export function answerFieldsHTML(){
  return `<label class="ans-label" for="in">${msg('readingLabel')}</label>
<form id="qf" class="ans" autocomplete="off">
  <span class="ans-field"><input id="in" lang="ja" aria-label="${msg('readingLabel')}" placeholder="${msg('readingPlaceholder')}" autocapitalize="off" autocomplete="off" spellcheck="false" enterkeyhint="done"></span>
  <button class="btn primary" type="submit">${msg('submit')}</button>
</form>`;
}

// ---- Nadeshiko 深链：把词头送到日语例句库；只做导航，不参与判定与统计
const nadeUrl = w => `https://nadeshiko.co/${LANG === 'en' ? 'en' : 'zh'}/search/${encodeURIComponent(w)}`;
function nadeHTML(d, short){
  const label = fmt('nadeLabel', { word: d.w });
  // 「在新标签页打开」不靠 title 悬停提示：判定页已有整页可见的 .nade-note 说明，
  // 回顾页错词一多 title 会重复弹窗；aria-label 保留，读屏用户仍能听到完整说明
  return `<a class="link nade" href="${esc(nadeUrl(d.w))}" target="_blank" rel="noopener noreferrer" aria-label="${esc(label)}">${msg(short ? 'nadeLinkShort' : 'nadeLink')}</a>`;
}
function nadeBlockHTML(d){
  if (!(view === 'practice' || inReview())) return '';
  return `<div class="nade-block"><p class="nade-hint">${msg('nadeHint')}</p>${nadeHTML(d)}<p class="nade-note">${msg('nadeNote')}</p></div>`;
}

// ---- 「错在哪」句子构造：依赖界面文案，留在视图层；纯函数判定在 kana.js。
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

// ---- 设置页：标题 + 续玩卡 + 两张选项卡（胶囊分段控件）+ 底部固定操作栏。
// 选项仍是原生 input：表单读取（onSettingsForm）与键盘语义都不变，只在样式上把
// 单选做成胶囊、选中项实心主色。复选框（词条范围、自动朗读）本来就是多选，保持原生。
export function homeHTML(){
  const n = pool(S).length, n2 = Math.min(n, S.count || n);
  const radio = (name, val, text) => `<label class="seg-opt"><input type="radio" name="${name}" value="${val}"${String(S[name]) === String(val) ? ' checked' : ''}><span>${text}</span></label>`;
  const seg = (name, id, items) => `<p class="seg-name" id="seg-${id}-name">${msg(name)}</p>
    <div class="seg-pill" role="radiogroup" aria-labelledby="seg-${id}-name">${items}</div>`;
  // 摘要只报当前真正生效的项：题数（或「全部」）、顺序，自动朗读打开时才列出
  const sum = [S.count ? fmt('countUnit', {n: n2}) : msg('countAll'),
    msg(S.order === 'rand' ? 'orderRandShort' : 'orderFreqShort')];
  if (S.auto) sum.push(msg('autoShort'));
  return `<h2 class="setup-h" id="setup-title">${msg('setupTitle')}</h2>
${Q.length ? (askRestart ? `<section class="card-emph resume-card resume-confirm" aria-labelledby="resume-title">
  <div>
    <p class="resume-h" id="resume-title">${msg('resumeCardTitle')}</p>
    <p class="hint">${msg('restartWarn')}</p>
  </div>
  <div class="resume-actions">
    <button class="btn primary" type="button" data-act="restart-confirm">${msg('restartConfirm')}</button>
    <button class="btn" type="button" data-act="restart-cancel">${msg('restartCancel')}</button>
  </div>
</section>` : `<section class="card-emph resume-card" aria-labelledby="resume-title">
  <div>
    <p class="resume-h" id="resume-title">${msg('resumeCardTitle')}</p>
    <p class="resume-progress">${fmt('resumeProgress', {done: total - Q.length, total})}</p>
  </div>
  <div class="resume-actions">
    <button class="btn" type="button" data-act="restart"${n ? '' : ' disabled'}>${msg('restartShort')}</button>
    <button class="btn primary" type="button" data-act="resume">${msg('resume')}</button>
  </div>
</section>`) : ''}
<form id="opts">
  <fieldset class="opt-card">
    <legend>${msg('scopeLegend')}</legend>
    <label><input type="checkbox" name="kanji"${S.kanji ? ' checked' : ''}>${msg('scopeKanji')}</label>
    <label><input type="checkbox" name="maxRead"${S.maxRead ? ' checked' : ''}>${msg('scopeRead')}</label>
    <label><input type="checkbox" name="maxLen"${S.maxLen ? ' checked' : ''}>${msg('scopeLen')}</label>
    <p class="hint">${fmt('scopeHint', {n})}</p>
  </fieldset>
  <fieldset class="opt-card">
    <legend>${msg('setupLegend')}</legend>
    ${seg('orderLabel', 'order', radio('order','freq',msg('orderFreq')) + radio('order','rand',msg('orderRand')))}
    ${seg('countLabel', 'count', radio('count','10',fmt('countUnit',{n:10})) + radio('count','20',fmt('countUnit',{n:20})) + radio('count','50',fmt('countUnit',{n:50})) + radio('count','0',msg('countAll')))}
    <label class="opt-check"><input type="checkbox" name="auto"${S.auto ? ' checked' : ''}>${msg('autoLabel')}</label>
    ${noJaVoice() ? `<p class="hint" data-tts-hint>${msg('ttsVoiceHint')}</p>` : ''}
    ${seg('romaLabel', 'roma', radio('roma','off',msg('romaOff')) + radio('roma','wrong',msg('romaWrong')) + radio('roma','always',msg('romaAlways')))}
    <p class="hint">${msg('romaHint')}</p>
  </fieldset>
  <div class="action-bar">
    <span class="bar-sum">${esc(sum.join(' · '))}</span>
    <button class="btn primary" type="button" data-act="start"${n ? '' : ' disabled'}>${fmt('start', {n: n2})}</button>
  </div>
</form>
<details class="card how">
  <summary class="how-sum">${msg('howTitle')}</summary>
  <div class="how-body">
    <ol class="how-steps">
      <li>${msg('howStep1')}</li>
      <li>${msg('howStep2')}</li>
      <li>${msg('howStep3')}</li>
    </ol>
    <p class="hint">${fmt('howTip', {s:'<kbd>s</kbd>', d:'<kbd>d</kbd>'})}</p>
  </div>
</details>`;
}

// ---- 答题页
export function quizHTML(){
  const rv = inReview();
  const done = rv ? rev.i : total - Q.length;
  const n = rv ? rev.total : total;
  const pct = Math.round(done * 100 / n);
  const meta = rv
    ? `<p class="meta quiz-progress" data-review="progress">${fmt('reviewProgress', {done, total: n})}</p>`
    : `<p class="meta quiz-progress">${fmt('progress', {done, total, left: Q.length})}</p>`;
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

// ---- 判定页：chTop 由渲染层注入（挑战顶部 HTML），练习与复习传空串
export function answerHTML(chTop){
  const d = cardShown(), L = resultShown(), en = LANG === 'en';
  const cls = L.kind === 'skip' ? 'skip' : L.ok ? '' : 'bad';
  const seal = L.kind === 'skip' ? msg('sealSkip') : L.ok ? msg('sealOk') : msg('sealBad');
  const title = L.kind === 'skip' ? msg('verdictSkip') : L.ok ? msg('verdictOk') : msg('verdictBad');
  const you = L.kind === 'skip' ? '' : `<p class="readline verdict-ans"><span class="verdict-ans-l">${msg('yourAnswerLabel')}</span><span class="verdict-ans-v" lang="ja">${esc(L.typed)}</span></p>`;
  const rows = d.r.map((r, k) => {
    // 释义文本按内容语言选择（简/繁/英）；英文缺失显示 — 且不回退中文，
    // 简繁缺失时回退到简体释义（构建期已声明该集支持繁体，繁体字段缺失属数据缺项）
    const mean = CONTENT_LANG === 'en' ? (senseMeaning(d, k) || DASH) : senseMeaning(d, k);
    const pos = sensePos(d, k);
    const notes = CONTENT_LANG === 'en' ? (senseNotes(d, k) || DASH) : senseNotes(d, k);
    const sentenceMeaning = CONTENT_LANG === 'en'
      ? (senseSentenceMeaning(d, k) || DASH) : senseSentenceMeaning(d, k);
    const hasSentence = CONTENT_LANG === 'en'
      ? !!((senseEn(d, k) || {}).sentence || r[4]) : !!r[4];
    const sentence = CONTENT_LANG === 'en' ? ((senseEn(d, k) || {}).sentence || DASH) : r[4];
    return `<li>
  <div class="row"><span class="kana" lang="ja">${r[0]}</span><button class="icon" type="button" data-act="play" data-k="${k}" aria-label="${msg('playReading')}">▶</button></div>
  <p class="mean">${mean}</p>
  ${pos ? `<p class="meta">${pos}</p>` : ''}
  ${notes ? `<p class="note">${notes}</p>` : ''}
  ${hasSentence ? `<p class="sent" lang="ja">${sentence}</p><p class="sent-zh">${sentenceMeaning}</p><button class="link" type="button" data-act="say" data-k="${k}">${msg('readSentence')}</button>` : ''}
</li>`;
  }).join('');
  // 关系词（关联词 / 反义词）：只在判定页作附件展示，不参与出题、判题与复习调度
  const relItems = (d.relations || []).flatMap((relsOfSense, k) => relsOfSense.map(rel => {
    const kind = rel.kind === 'antonym' ? msg('relAntonym') : msg('relSynonym');
    const reading = rel.reading && rel.reading !== rel.headword ? ` ${esc(rel.reading)}` : '';
    return `<li><span class="meta">${esc(kind)}</span> <span lang="ja">${esc(rel.headword)}${reading}</span>${rel.meaning ? `<span class="sent-zh">${esc(rel.meaning)}</span>` : ''}</li>`;
  }));
  const relations = relItems.length
    ? `<div class="rels"><p class="meta">${msg('relLabel')}</p><ul>${relItems.join('')}</ul></div>`
    : '';
  const gap = en ? ' ' : '　';
  const inChallenge = view === 'challenge';
  const inRev = inReview();
  const reviewDays = () => {
    const card = rev && rev.last ? cardOf(canon(rev.last)) : null;
    if (!card) return 1;
    return Math.max(1, Math.ceil((card.due.getTime() - Date.now()) / 86400000));
  };
  const nextLine = inRev
    ? `<p class="meta" data-review="next">${countText('reviewNextOne', 'reviewNext', reviewDays())}</p>`
    : '';
  const revLast = inRev && rev.i + 1 >= rev.total;
  const nav = inChallenge
    ? `<div class="nav"><button class="btn primary" type="button" data-act="next">${msg('next')}<kbd>Enter</kbd></button><button class="btn" type="button" data-act="ch-end">${msg('chEnd')}</button></div>`
    : inRev
      ? `<div class="nav"><button class="btn primary" type="button" data-act="next">${revLast ? msg('reviewSeeResults') : msg('next')}<kbd>Enter</kbd></button><button class="btn" type="button" data-act="review-back">${msg('reviewBack')}</button></div>`
      : `<div class="nav"><button class="btn primary" type="button" data-act="next">${Q.length ? msg('next') : msg('seeResults')}<kbd>Enter</kbd></button></div>`;
  return `<section class="answer">
  ${inChallenge && chTop ? `<div class="answer-top">${chTop}</div>` : ''}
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
    ${relations}
  </div>
  ${nav}
</section>`;
}

// ---- 结算页
export function doneHTML(){
  const en = LANG === 'en', gap = en ? ' · ' : '　';
  const meaning = d => CONTENT_LANG === 'en' ? (senseMeaning(d, 0) || DASH) : senseMeaning(d, 0);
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
