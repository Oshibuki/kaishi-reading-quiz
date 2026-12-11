// 练习视图：设置页、答题页、判定页（含「错在哪」句子构造）、结算页的 HTML 渲染。
// 只读状态、词表、文案与调度卡；不反向依赖渲染或流程模块。
// 判定页需要的「挑战顶部 HTML」由渲染层作为参数注入，本模块不调用挑战视图。
import {$, esc, plain, hira} from './util.js';
import {toRomaji, diffOps, diffSegments, diffSides, errType, closestReading} from './kana.js';
import {LANG, CONTENT_LANG, S, view, phase, total, Q, cur, missed, firstOk, inReview, rev, revPhase,
  roundSkip, roundRedo, missedTyped, cardShown, resultShown, askRestart} from './state.js';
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
  // 判定页的入口是描边按钮（#91 要求「说明文案 + 描边按钮」）；结算错词行仍用短文字链接
  const cls = short ? 'link nade' : 'btn nade-cta nade';
  return `<a class="${cls}" href="${esc(nadeUrl(d.w))}" target="_blank" rel="noopener noreferrer" aria-label="${esc(label)}">${msg(short ? 'nadeLinkShort' : 'nadeLink')}</a>`;
}
function nadeBlockHTML(d){
  if (!(view === 'practice' || inReview())) return '';
  return `<div class="nade-block"><p class="nade-hint">${msg('nadeHint')}</p>${nadeHTML(d)}<p class="nade-note">${msg('nadeNote')}</p></div>`;
}

// ---- 判定页题头的 ruby 假名标注（#91）：假名标在汉字上方，<rp> 给不支持的环
// 境留退化括号。只对含汉字的词头加 ruby：纯假名词头再加一遍假名只是重复。
const KANJI_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
function headRubyHTML(d){
  const base = headText(d);
  const reading = d.a && d.a[0] ? d.a[0] : '';
  if (!KANJI_RE.test(base) || !reading || reading === base) return esc(base);
  return `<ruby>${esc(base)}<rp>(</rp><rt>${esc(reading)}</rt><rp>)</rp></ruby>`;
}

// ---- 判定页「你的答案」：沿用纠错反馈的 diff 定位差异假名（kana.js 的 diffOps），
// 但「你打的」一侧要保留用户的原字符（片假名不转平假名），所以只在归一化串上
// 求对齐，再按位置回填原字符。归一化是逐字映射，长度变了就退回整串原文。
function markedTypedHTML(typed, d){
  const best = closestReading(typed, d);
  const chars = [...typed];
  const flat = hira(typed);
  if (!best.raw || best.dist === 0 || flat.length !== chars.length) return esc(typed);
  // 先按 diff 收集片段，再决定标哪个字：少打（ins）时你打的那一侧没有字可标，
  // 就标它该插入位置上的那个字，指向「这里少了一个」。
  const parts = [];
  let i = 0;
  for (const op of diffOps(flat, best.h)) {
    if (op.t === 'del') { parts.push({ mark: true, ch: chars[i] }); i++; }
    else if (op.t === 'ins') { parts.push({ mark: true, gap: true }); }
    else { parts.push({ mark: false, ch: chars[i] }); i++; }
  }
  // 纯插入（少打）：把标记挪到紧随其后的那个字上；插在末尾则标最后一个字
  for (let k = 0; k < parts.length; k++) {
    if (!parts[k].gap) continue;
    let j = k + 1;
    while (j < parts.length && parts[j].gap) j++;
    if (j < parts.length) { parts[j].mark = true; }
    else if (k > 0) { parts[k - 1].mark = true; }
  }
  const out = parts.filter(p => !p.gap).map(p => p.mark ? `<mark>${esc(p.ch)}</mark>` : esc(p.ch)).join('');
  return out;
}

// 判定页的差异对比：把「你的答案」与「正确读音」并排，各自标出差异处。
// 这是判定页的主信息——用户要一眼看出自己哪里打错了，而不是在两处文字之间来回找。
// 答对时两边相同，只显示你的答案，不摆一个空的对比列。
function diffCompareHTML(L, d){
  const typed = L.typed || '';
  const best = closestReading(typed, d);
  const mine = markedTypedHTML(typed, d);
  if (L.ok || !best.raw || best.dist === 0) {
    return `<p class="readline verdict-ans"><span class="verdict-ans-l">${msg('yourAnswerLabel')}</span><span class="verdict-ans-v" lang="ja">${mine}</span></p>`;
  }
  // 正确读音一侧：与「你的答案」用同一份 diff，把对不上的字标出来，两行一一对应
  const right = diffSides(diffOps(hira(typed), best.h)).right;
  return `<div class="diff-compare">
  <p class="readline diff-row diff-mine"><span class="verdict-ans-l">${msg('yourAnswerLabel')}</span><span class="verdict-ans-v" lang="ja">${mine}</span></p>
  <p class="readline diff-row diff-right"><span class="verdict-ans-l">${msg('correctAnswerLabel')}</span><span class="verdict-ans-v" lang="ja">${right}</span></p>
</div>`;
}

// 判定标签的图标：形状本身承担一部分语义，色觉差异与同色主题下仍可区分
const TAG_ICO_OK = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m20 6-11 11-5-5"/></svg>';
const TAG_ICO_BAD = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
const TAG_ICO_SKIP = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M5 12h14"/></svg>';

// 关系词胶囊标签里的 ruby：假名标在汉字上方。数据里的 reading 有时是词头本身的
// 重复（不是假名），这时加 ruby 只是把同一个词写两遍，退回纯文本。
// 另有一些槽位的 reading 是「夹心括号」记法（悪[わる]い、お 姉[ねえ]さん）：括号
// 之外还有假名，整串塞进 <rt> 会把方括号和词形一起标到词头上。这类按片段还原——
// 每段「漢字[かんじ]」变成一枚 ruby，其余字符（空格、送假名）原样保留；任何未被
// 该记法完整覆盖的括号都视为脏数据，退回纯文本，不把原始括号渲染出来。
//
// 还有一类是「列表词头」：headword 用「・」并列多项（一・二・…・十），而 reading
// 只对应其中**最后一项**（じゅう = 十）。整串包一枚 ruby 会让浏览器把短假名摊在
// 整行汉字上方、并在窄容器里折行成一上一下两截。这类把读音只标到末项上，其余项
// 保持纯文本——实测 84 条这样的关系词里 80 条的读音与末项量级相称，语义一致。
const REL_BRACKET_RE = /([\u3400-\u9fff\uf900-\ufaff]+)\[([^\[\]]+)\]/g;
const REL_BARE_BRACKET_RE = /[\[\]]/;
const REL_LIST_SEP = '・';
const REL_ITEM_SPLIT_RE = /・/;
function relRubyHTML(rel){
  const base = rel.headword || '';
  const reading = rel.reading || '';
  // 构建期已把「漢字[かんじ]」记法解析成逐段读音（含多段与夹心括号）：
  // 优先按分段拼，每段汉字自带自己的 ruby，不会出现读音盖错词头的情况。
  if (Array.isArray(rel.segments) && rel.segments.length) {
    const html = rel.segments.map((seg) => (seg.reading
      ? `<ruby>${esc(seg.base || '')}<rp>(</rp><rt>${esc(seg.reading)}</rt><rp>)</rp></ruby>`
      : esc(seg.text || ''))).join('');
    // 构造期不写死 <b>，但源数据里可能带强调标签；这里只保留纯文本，不渲染标记
    return html || esc(base);
  }
  if (!KANJI_RE.test(base) || !reading || reading === base) return esc(base);
  if (!REL_BARE_BRACKET_RE.test(reading)) {
    // 列表词头：读音只属于末项。末项不含汉字时（サラダオイル）整串退回纯文本，
    // 给假名项加 ruby 只是在同一个词上重写一遍。
    if (base.includes(REL_LIST_SEP)) {
      const items = base.split(REL_ITEM_SPLIT_RE);
      const last = items[items.length - 1];
      if (!KANJI_RE.test(last)) return esc(base);
      const head = items.slice(0, -1).join(REL_LIST_SEP);
      return `${esc(head)}${REL_LIST_SEP}`
        + `<ruby>${esc(last)}<rp>(</rp><rt>${esc(reading)}</rt><rp>)</rp></ruby>`;
    }
    return `<ruby>${esc(base)}<rp>(</rp><rt>${esc(reading)}</rt><rp>)</rp></ruby>`;
  }
  const parts = [];
  let last = 0;
  for (const m of reading.matchAll(REL_BRACKET_RE)) {
    const gap = reading.slice(last, m.index);
    // 括号必须被该记法整串吃干净：夹在汉字前的 `お[お]` 或多余的后括号都是脏数据，
    // 渲染出来只会把方括号暴露给用户，退回纯文本。
    if (REL_BARE_BRACKET_RE.test(gap)) return esc(base);
    if (gap) parts.push(esc(gap));
    parts.push(`<ruby>${esc(m[1])}<rp>(</rp><rt>${esc(m[2])}</rt><rp>)</rp></ruby>`);
    last = m.index + m[0].length;
  }
  const tail = reading.slice(last);
  if (!parts.length || REL_BARE_BRACKET_RE.test(tail)) return esc(base);
  if (tail) parts.push(esc(tail));
  return parts.join('');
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
// 词条范围卡片（#94）：练习与挑战的设置页共用同一份标记——范围只有 S 一个来源，
// 两个表单的 change 处理都写回 write.settings，不各存一份副本（R1）。
export function scopeCardHTML(n){
  return `<fieldset class="opt-card ch-scope" data-scope-card>
    <legend>${msg('scopeLegend')}</legend>
    <label><input type="checkbox" name="kanji"${S.kanji ? ' checked' : ''}>${msg('scopeKanji')}</label>
    <label><input type="checkbox" name="maxRead"${S.maxRead ? ' checked' : ''}>${msg('scopeRead')}</label>
    <label><input type="checkbox" name="maxLen"${S.maxLen ? ' checked' : ''}>${msg('scopeLen')}</label>
    <p class="hint">${fmt('scopeHint', {n})}</p>
  </fieldset>`;
}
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
  ${scopeCardHTML(n)}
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
  // 判定结论由右上角的朱印独占（#106 复审）：文字标签已删除，印章那块位置就是它的。
  // 朱印仍带 aria-label，读屏能听到「答对了 / 不对 / 已跳过」，语义不丢。
  const sealCls = L.kind === 'skip' ? 'skip' : L.ok ? 'ok' : 'bad';
  const sealText = L.kind === 'skip' ? msg('sealSkip') : L.ok ? msg('sealOk') : msg('sealBad');
  const sealLabel = L.kind === 'skip' ? msg('verdictSkip') : L.ok ? msg('verdictOk') : msg('verdictBad');
  // 差异对比是这个页面的主角：你的答案与正确读音并排，各自把不同处标出来。
  // 答对/跳过时没有差异可比，只显示你的答案。
  const you = L.kind === 'skip' ? '' : diffCompareHTML(L, d);
  // 义项区只留读音 / 词性 / 义项数 / 释义 / 注释；例句全部搬到独立区（#91）
  const rows = d.r.map((r, k) => {
    // 释义文本按内容语言选择（简/繁/英）；英文缺失显示 — 且不回退中文，
    // 简繁缺失时回退到简体释义（构建期已声明该集支持繁体，繁体字段缺失属数据缺项）
    const mean = CONTENT_LANG === 'en' ? (senseMeaning(d, k) || DASH) : senseMeaning(d, k);
    const pos = sensePos(d, k);
    const notes = CONTENT_LANG === 'en' ? (senseNotes(d, k) || DASH) : senseNotes(d, k);
    return `<li>
  <div class="row"><span class="kana" lang="ja">${r[0]}</span><button class="icon" type="button" data-act="play" data-k="${k}" aria-label="${msg('playReading')}">▶</button></div>
  <p class="mean">${mean}</p>
  ${pos ? `<p class="meta">${pos}</p>` : ''}
  ${notes ? `<p class="note">${notes}</p>` : ''}
</li>`;
  }).join('');
  // 独立例句区（#91）：默认 3 条，其余折在「展开另外 N 条」里。每条 = 朗读按钮 + 原句 + 译文。
  const exRows = d.r.flatMap((r, k) => {
    const hasSentence = CONTENT_LANG === 'en'
      ? !!((senseEn(d, k) || {}).sentence || r[4]) : !!r[4];
    if (!hasSentence) return [];
    const sentence = CONTENT_LANG === 'en' ? ((senseEn(d, k) || {}).sentence || DASH) : r[4];
    const meaning = CONTENT_LANG === 'en'
      ? (senseSentenceMeaning(d, k) || DASH) : senseSentenceMeaning(d, k);
    return [`<li class="ex-item"><button class="icon" type="button" data-act="say" data-k="${k}" aria-label="${msg('readSentence')}">▶</button><div><p class="sent" lang="ja">${sentence}</p><p class="sent-zh">${meaning}</p></div></li>`];
  });
  const exShown = exRows.slice(0, 3), exRest = exRows.slice(3);
  const examples = exRows.length
    ? `<section class="examples" aria-labelledby="ex-title">
  <h3 class="ex-title" id="ex-title">${fmt('examplesTitle', {n: exRows.length})}</h3>
  <ol class="ex-list">${exShown.join('')}</ol>
  ${exRest.length ? `<details class="ex-more"><summary>${fmt('examplesMore', {n: exRest.length})}</summary><ol class="ex-list">${exRest.join('')}</ol></details>` : ''}
</section>`
    : '';
  // 关系词独立卡片（#91）：关联词 / 反义词分组，每枚胶囊标签里假名标在汉字上方。
  // 只作附件展示，不参与出题、判题与复习调度（#84 的既有契约不变）。
  const relTag = rel => `<li class="rel-tag"><span lang="ja">${relRubyHTML(rel)}</span>${rel.meaning ? `<span class="rel-mean">${esc(rel.meaning)}</span>` : ''}</li>`;
  const relSyn = [], relAnt = [];
  (d.relations || []).forEach(relsOfSense => relsOfSense.forEach(rel => {
    (rel.kind === 'antonym' ? relAnt : relSyn).push(relTag(rel));
  }));
  const relations = `<section class="rel-card" aria-label="${esc(msg('relLabel'))}">
  ${relSyn.length ? `<h3 class="rel-h">${msg('relSynonym')}</h3><ul class="rel-tags">${relSyn.join('')}</ul>` : ''}
  <h3 class="rel-h">${msg('relAntonym')}</h3>
  ${relAnt.length ? `<ul class="rel-tags">${relAnt.join('')}</ul>` : `<p class="rel-empty">${msg('relAntonymEmpty')}</p>`}
</section>`;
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
    <div class="verdict ${sealCls}">
      <div class="verdict-body">
        <div class="verdict-head">
          <h2 class="head sm quiz-head" lang="ja">${headRubyHTML(d)}</h2>
          <span class="seal ${sealCls}" role="img" aria-label="${esc(sealLabel)}">${sealText}</span>
        </div>
        ${you}${nextLine}
        <p class="verdict-meta"><span class="meta">${countText('senseOne', 'senseCount', d.r.length)}</span></p>
      </div>
    </div>
    ${L.ok || L.kind === 'skip'
      ? `<p class="readline">${msg('readingsLabel')}<span lang="ja">${d.a.join('　')}</span></p>`
      /* 答错时正确读音已在卡片里的对比块逐字给出，这里不重复 */
      : ''}
    ${romaLineHTML()}
    ${fixHTML()}
    ${examples}
  </div>
  <div class="answer-senses">
    <ol class="rd-list">${rows}</ol>
    ${relations}
    ${nadeBlockHTML(d)}
  </div>
  ${nav}
</section>`;
}

// ---- 结算页（#92 §4.5）：本轮结束 + 首次答对率进度条 + 四个数字块 + 需要再看的词 + 操作。
export function doneHTML(){
  // 复习结算（§4.7 ReviewSummary）：标题「复习完成」+ 摘要句 + 答对/答错两个数字块
  // + 一句去向说明；判定结论仍由朱印口径承载（ADR-0017），这里只有文字与数字。
  if (inReview()) return `<section>
  <h2 class="head sm">${msg('reviewDoneTitle')}</h2>
  <p class="lede">${fmt('reviewDoneSummary', {n: rev.total, k: rev.ok, b: rev.bad})}</p>
  <ul class="cards review-done-cards">
    <li class="card" data-review-done="ok"><b>${rev.ok}</b><span>${msg('masteryOk')}</span></li>
    <li class="card" data-review-done="bad"><b>${rev.bad}</b><span>${msg('masteryBad')}</span></li>
  </ul>
  <p class="hint" data-review="done-note">${msg('reviewDoneNote')}</p>
  <div class="nav"><button class="btn primary" type="button" data-act="review-back">${msg('reviewBack')}</button></div>
</section>`;
  const meaning = d => CONTENT_LANG === 'en' ? (senseMeaning(d, 0) || DASH) : senseMeaning(d, 0);
  // 首次答对率：0 题时 0%，避免除零；文案是 progress 条的可见文字说明（不只靠颜色）
  const pct = total ? Math.round(firstOk * 100 / total) : 0;
  const rateLabel = fmt('doneRate', {p: pct});
  // 四个数字块：本轮题数 / 首次答对 / 跳过 / 错词重做（窄屏两列，.done-nums 网格）
  const num = (k, v, label) => `<li class="card done-num" data-done="${k}"><b>${v}</b><span>${label}</span></li>`;
  // 需要再看的词：播放按钮 + 带假名的词头 + 释义 + 「你打的」+ 右侧 Nadeshiko 深链。
  // 每行的播放按钮复用 .icon 的 44px 触控与 .btn 键盘语义；点它读首义项录音键，
  // 与待复习清单的 rev-play 同一条录音路径（flow.onAct 里的 play 只读判定页当前卡）。
  const typedText = d => missedTyped[canon(d.w)];
  const list = missed.map(d => {
    const typed = typedText(d);
    const mean = meaning(d) || DASH;
    const typedPart = typed ? `<p class="done-typed" data-done-typed="${esc(typed)}">${fmt('doneTyped', {t: `<span lang="ja">${esc(typed)}</span>`})}</p>` : '';
    return `<li class="done-row">
  <button class="icon" type="button" data-act="done-play" data-w="${esc(d.w)}" aria-label="${msg('playReading')}">▶</button>
  <div class="done-body">
    <div class="done-head" lang="ja">${headRubyHTML(d)}</div>
    <p class="done-mean">${esc(mean)}</p>
    ${typedPart}
  </div>
  ${nadeHTML(d, true)}
</li>`;
  }).join('');
  const missedBlock = missed.length
    ? `<section class="card done-missed" aria-labelledby="done-missed-title">
  <h3 class="done-missed-title" id="done-missed-title">${fmt('doneMissedTitle', {n: missed.length})}</h3>
  <p class="done-missed-note">${msg('doneMissedNote')}</p>
  <ol class="done-missed-list">${list}</ol>
</section>`
    : `<p class="lede" data-done="all-ok">${msg('allFirstOk')}</p>`;
  return `<section class="done">
  <h2 class="head sm">${msg('doneTitle')}</h2>
  <p class="lede">${fmt('doneSummary', {n: total, k: firstOk})}</p>
  <div class="done-rate" role="img" aria-label="${esc(rateLabel)}">
    <div class="done-rate-track"><i class="done-rate-fill" style="width:${pct}%"></i></div>
    <p class="done-rate-text">${rateLabel}</p>
  </div>
  <ul class="cards done-nums">${num('total', total, msg('statsRoundTotal'))}${num('first-ok', firstOk, msg('statsRoundFirstOk'))}${num('skip', roundSkip, msg('statsRoundSkip'))}${num('redo', roundRedo, msg('statsRoundRedo'))}</ul>
  ${missedBlock}
  <div class="nav done-bar"><button class="btn" type="button" data-act="home">${msg('backToSettings')}</button><button class="btn primary" type="button" data-act="start">${msg('practiceAgain')}</button></div>
</section>`;
}
