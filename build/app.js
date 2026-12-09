/*__FSRS__*/
/*__DATA__*/
// 两个占位符由 build.py site 换成 import 语句：调度器来自本地 vendor 产物，词表来自 deck.js。
// FSRS 的入口（fsrs / generatorParameters / createEmptyCard / Rating / State）供错词复习用：
// 首次答错建卡，复习作答按 Good / Again 推进到期时间。

const $ = s => document.querySelector(s);
const esc = s => s.replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const LS = {
  g(k, d){ try { return JSON.parse(localStorage.getItem(k)) ?? d } catch(e){ return d } },
  s(k, v){ try { localStorage.setItem(k, JSON.stringify(v)) } catch(e){} }
};

// ---- 界面文案（I18N）：中文与英文两套，键名与语言无关
const I18N = {
  zh: {
    title:'Kaishi 读音练习', h1:'读音练习', sub:'Kaishi 1.5k · 读音测试卡包', artLabel:'视觉风格开关', artName:'二次元风格',
    // 导航条三个图标开关的可读名称与提示；主题名随三态变化
    themeSystem:'主题：跟随系统', themeLight:'主题：浅色', themeDark:'主题：深色',
    themeNextSystem:'点击切换到跟随系统', themeNextLight:'点击切换到浅色', themeNextDark:'点击切换到深色',
    artTitle:'切换视觉风格',
    // 语言单按钮：可读名称说当前界面语言，提示说下一次点击切到哪种语言
    langZhLabel:'界面语言：中文', langEnLabel:'界面语言：英文',
    langZhTitle:'点击切换到中文', langEnTitle:'点击切换到英文',
    // 顶级视图的导航项文案；navLabel 是导航条的读屏名字
    navLabel:'视图', navPractice:'练习', navStats:'统计', navChallenge:'自由挑战',
    tallyNone:'尚未开始', tally:'累计 {n} 题 · 正确率 {p}%',
    howTitle:'怎么练',
    howStep1:'看到日语汉字词，输入它的读音，不用写意思。平假名、片假名都行，片假名会先转成平假名再判断。',
    howStep2:'回车提交；这个词的任一读音答对就算通过。',
    howStep3:'答完会列出全部读音、释义和例句；再按一次回车进入下一题。',
    howTip:'输入 {s} 跳过、{d} 本轮不再出现；进度会自动保存，刷新后可继续。',
    githubLink:'在 GitHub 上查看源码',
    githubLabel:'在 GitHub 上查看源码（在新标签页打开）',
    scopeLegend:'词条范围',
    scopeKanji:'只含汉字的词（去掉纯假名词条）',
    scopeRead:'读音不超过 3 个',
    scopeLen:'词长不超过 4 个字',
    scopeHint:'符合条件 {n} 个词。前三项与 JPDB_大辞林_1000 测试的筛选一致。',
    setupLegend:'出题方式',
    orderFreq:'优先未答对过的词，再按频率', orderRand:'随机',
    countUnit:'{n} 题', countAll:'全部',
    autoLabel:'答完自动朗读读音和例句',
    ttsVoiceHint:'自动朗读需要设备装有日语语音；缺少时会按默认语音朗读，发音可能不准。',
    resume:'继续上一轮 · 已完成 {done} / {total}',
    restartNew:'放弃进度，开始新一轮 · {n} 题',
    start:'开始 · {n} 题',
    progress:'已完成 {done} / {total}，剩余 {left}',
    quizPrompt:'打出读音（平假名或片假名），回车提交',
    readingLabel:'读音',
    readingPlaceholder:'平假名或片假名',
    submit:'提交',
    skip:'跳过（输入 s）',
    drop:'不再出现（输入 d）',
    backHome:'返回设置（进度会保留）',
    verdictOk:'答对了', verdictBad:'不对', verdictSkip:'已跳过',
    sealOk:'正', sealBad:'误', sealSkip:'跳',
    yourAnswerLabel:'你的答案：',
    // 中文没有单复数：只放一份文案（术语表用「义项」，不用「释义」）
    readingsLabel:'正确读音：', senseCount:'共 {n} 个义项',
    playReading:'播放读音', readSentence:'朗读例句',
    // 判定页纠错反馈：罗马字三态与「错在哪」
    romaLabel:'罗马字', romaOff:'关闭', romaWrong:'只在答错时', romaAlways:'总是显示',
    romaHint:'判定页是否显示罗马字读音。',
    // Nadeshiko 深链：把词头送到日语例句库，只在练习与复习的判定页、以及练习结算的错词里出现
    nadeLink:'在 Nadeshiko 看更多例句', nadeLinkShort:'更多例句',
    nadeHint:'想知道这个词在动画里怎么用？',
    nadeNote:'每次会在新标签打开，建议用完关闭。',
    nadeLabel:'在 Nadeshiko 查看「{word}」的例句（在新标签页打开）',
    fixTitle:'错在哪', fixTyped:'你打的：', fixShould:'应为：',
    fixRoma:'罗马字：{roma}',
    errLong:'长音', errSokuon:'促音', errDaku:'浊音', errHandaku:'半浊音',
    errYouon:'拗音', errSeion:'清音',
    errExpect:'{type}：这里应该是 {kana}', errExtra:'{type}：这里多了一个 {kana}',
    errMissing:'{type}：这里少了一个 {kana}',
    next:'下一题', seeResults:'查看结果',
    doneTitle:'本轮结束', doneSummary:'共 {n} 题，首次答对 {k} 题。',
    reviewHeading:'需要再看的词', allFirstOk:'全部首次答对。',
    // 错词复习入口（统计视图最上方）：标题、待复习数量的标签、按钮与空态
    reviewTitle:'错词复习', reviewDue:'待复习', reviewStart:'开始复习',
    reviewEmpty:'先做一轮练习，答错的词条会出现在这里。',
    // 读屏播报（#live）：待复习数量的变化、复习开始与复习结束，页面上不显示
    // reviewDueJoin 把判定文案与数量变化拼成一次播报（「答对了：…。待复习 0 个」）
    reviewDueChanged:'待复习 {n} 个', reviewStartAnnounce:'开始复习',
    reviewBackAnnounce:'复习结束，待复习 {n} 个', reviewDueJoin:'。',
    // 复习答题页：统计视图内的模式，进度标成「复习 N/M」，只允许作答。
    // 差异文案按出稿契约 §2.5：判定写「下次再见约 N 天」、末条按钮「查看本次结果」，
    // 结算标题「复习完成」且摘要只报本次答对/答错条数。
    reviewProgress:'复习 {done}/{total}', reviewNext:'下次再见约 {n} 天',
    reviewDoneTitle:'复习完成', reviewDoneSummary:'答对 {k} 条，答错 {b} 条。',
    reviewBack:'返回统计', reviewSeeResults:'查看本次结果',
    // 待复习清单（P1）：按调度状态分四组，组名沿用 FSRS 的状态名；空组给一句占位
    reviewListHeading:'待复习清单', reviewGroupNew:'待复习', reviewGroupLearning:'学习中',
    reviewGroupReview:'已稳定', reviewGroupRelearning:'需重学', reviewGroupEmpty:'暂无',
    // 清单每行的到期标记：过去的天数向下取整，不足一天只说「已到期」
    reviewOverdueDays:'已到期 {n} 天', reviewDueNow:'已到期',
    reviewPlay:'播放读音',
    practiceAgain:'再练一轮', backToSettings:'返回设置',
    statsTitle:'统计', statsAllTime:'累计', statsRound:'本轮',
    statsTotal:'累计题数', statsCorrect:'答对题数', statsAccuracy:'正确率',
    statsRoundTotal:'本轮题数', statsRoundFirstOk:'首次答对', statsRoundSkip:'跳过次数',
    statsRoundRedo:'错词重做次数',
    statsWords:'词条', statsWord:'词条', statsAnswered:'作答次数',
    statsOk:'累计答对', statsBad:'累计答错', statsLast:'最近结果', statsStreak:'连续答对',
    masteryOk:'答对', masteryBad:'答错',
    statsSearch:'搜索词条', statsEmpty:'还没有统计数据。', statsNoMatch:'没有匹配的词条。',
    statsPrev:'上一页', statsNext:'下一页', statsPage:'第 {i} / {n} 页',
    statsClear:'清空统计', statsClearWarn:'清空后累计统计与词条掌握度都会归零，且无法恢复。当前题目、进度和设置不受影响。',
    statsClearConfirm:'确认清空', statsClearCancel:'取消',
    chLegend:'自由挑战', chLede:'连续出题，不设固定题数。至少设置一项结束条件，也可以随时结束；结果计入累计统计与词条掌握度，但不保存进度。',
    chCountOn:'题数达到', chCountEnd:'题结束', chTimeOn:'时长达到', chTimeEnd:'结束',
    chAccOn:'正确率达到', chAccEnd:'结束', chMinutes:'{n} 分钟',
    chNeed:'至少设置一项结束条件。', chStart:'开始自由挑战', chEnd:'结束挑战',
    chProgress:'已答 {n} 题 · 答对 {k} 题', chRemaining:'剩余',
    chConditions:'结束条件：{list}', chCondCount:'{n} 题', chCondTime:'{t}', chCondAcc:'正确率 {p}%',
    chDoneTitle:'挑战结束',
    chReasonCount:'已答满 {n} 题，本次挑战结束。', chReasonTime:'时间到，本次挑战结束。',
    chReasonAcc:'正确率达到 {p}%，本次挑战结束。', chReasonManual:'已手动结束本次挑战。',
    chDoneTotal:'本次题数', chDoneOk:'答对', chDoneBad:'答错', chDoneSkip:'跳过',
    chDoneAcc:'正确率', chDoneElapsed:'用时', chAgain:'再来一次'
  },
  en: {
    title:'Kaishi Reading Practice', h1:'Reading Practice', sub:'Kaishi 1.5k · Reading quiz deck', artLabel:'Visual style', artName:'Anime style',
    themeSystem:'Theme: System', themeLight:'Theme: Light', themeDark:'Theme: Dark',
    themeNextSystem:'Click to switch to System', themeNextLight:'Click to switch to Light', themeNextDark:'Click to switch to Dark',
    artTitle:'Switch visual style',
    langZhLabel:'Interface language: Chinese', langEnLabel:'Interface language: English',
    langZhTitle:'Click to switch to Chinese', langEnTitle:'Click to switch to English',
    navLabel:'Views', navPractice:'Practice', navStats:'Stats', navChallenge:'Challenge',
    tallyNone:'Not started', tally:'{n} answered · {p}% correct',
    howTitle:'How it works',
    howStep1:'Read the Japanese headword and type its reading — no meaning needed. Hiragana and katakana both work; katakana is converted to hiragana before checking.',
    howStep2:'Press Enter. Any accepted reading of the word counts as correct.',
    howStep3:'After each answer, every reading, meaning and example sentence is listed. Press Enter again for the next word.',
    howTip:'Type {s} to skip, or {d} to drop a word for this round. Progress is saved automatically, so a refresh picks up where you left off.',
    githubLink:'View source on GitHub',
    githubLabel:'View source on GitHub (opens in a new tab)',
    scopeLegend:'Deck scope',
    scopeKanji:'Only words that contain kanji (drop kana-only entries)',
    scopeRead:'At most 3 readings',
    scopeLen:'Of at most 4 characters',
    scopeHint:'{n} words match. The first three filters mirror the JPDB Daijirin 1000 test.',
    setupLegend:'Question set',
    orderFreq:'Least-answered words first, then by frequency', orderRand:'Random',
    countUnit:'{n} questions', countAll:'All',
    autoLabel:'Read the readings and example sentences aloud after answering',
    ttsVoiceHint:'Automatic reading needs a Japanese voice installed; without one, sentences are read by the default voice and may sound off.',
    resume:'Resume last round · {done} of {total} done',
    restartNew:'Discard progress and start a new round · {n} questions',
    start:'Start · {n} questions',
    progress:'{done} of {total} done, {left} left',
    quizPrompt:'Type the reading (hiragana or katakana), then press Enter',
    readingLabel:'Reading',
    readingPlaceholder:'Hiragana or katakana',
    submit:'Submit',
    skip:'Skip (type s)',
    drop:'Skip for this round (type d)',
    backHome:'Back to settings (progress is kept)',
    verdictOk:'Correct', verdictBad:'Not quite', verdictSkip:'Skipped',
    sealOk:'OK', sealBad:'X', sealSkip:'–',
    yourAnswerLabel:'Your answer: ',
    readingsLabel:'Readings: ', senseCount:'{n} senses', senseOne:'{n} sense',
    playReading:'Play reading', readSentence:'Read the sentence',
    romaLabel:'Romaji', romaOff:'Off', romaWrong:'Only when wrong', romaAlways:'Always',
    romaHint:'Whether the verdict page shows the romaji reading.',
    nadeLink:'More examples on Nadeshiko', nadeLinkShort:'More',
    nadeHint:'Want to see how this word is used in anime?',
    nadeNote:'Opens in a new tab each time — close it when you are done.',
    nadeLabel:'See example sentences for "{word}" on Nadeshiko (opens in a new tab)',
    fixTitle:'What went wrong', fixTyped:'You typed: ', fixShould:'Expected: ',
    fixRoma:'Romaji: {roma}',
    errLong:'Long vowel', errSokuon:'Geminate', errDaku:'Voiced', errHandaku:'Semi-voiced',
    errYouon:'Contracted', errSeion:'Unvoiced',
    errExpect:'{type}: should be {kana}', errExtra:'{type}: extra {kana}',
    errMissing:'{type}: missing {kana}',
    next:'Next', seeResults:'See results',
    doneTitle:'Round complete', doneSummary:'{n} questions, {k} correct on the first try.',
    reviewHeading:'Words to review', allFirstOk:'All correct on the first try.',
    reviewTitle:'Review mistakes', reviewDue:'Due', reviewStart:'Start review',
    reviewEmpty:'Practice a round first — words you get wrong show up here.',
    // 读屏播报（#live）：数量变化、复习开始与结束，页面上不显示
    reviewDueChanged:'{n} due', reviewStartAnnounce:'Review started',
    reviewBackAnnounce:'Review finished, {n} due', reviewDueJoin:'. ',
    // 复习答题页：1 天用单数，其余用复数；英文文案与中文 §2.5 对齐，已确认定稿。
    reviewProgress:'Review {done}/{total}',
    reviewNextOne:'See you again in about {n} day', reviewNext:'See you again in about {n} days',
    reviewDoneTitle:'Review complete',
    reviewDoneSummary:'{k} correct, {b} wrong.',
    reviewBack:'Back to stats', reviewSeeResults:'See these results',
    reviewListHeading:'Due for review', reviewGroupNew:'New', reviewGroupLearning:'Learning',
    reviewGroupReview:'Review', reviewGroupRelearning:'Relearning', reviewGroupEmpty:'None',
    reviewOverdueDays:'Overdue {n}d', reviewDueNow:'Due now',
    reviewPlay:'Play reading',
    practiceAgain:'Practice again', backToSettings:'Back to settings',
    statsTitle:'Statistics', statsAllTime:'All time', statsRound:'This round',
    statsTotal:'Questions answered', statsCorrect:'Correct answers', statsAccuracy:'Accuracy',
    statsRoundTotal:'Questions this round', statsRoundFirstOk:'First-try correct',
    statsRoundSkip:'Skips', statsRoundRedo:'Redo attempts',
    statsWords:'Words', statsWord:'Word', statsAnswered:'Answered',
    statsOk:'Correct', statsBad:'Wrong', statsLast:'Last result', statsStreak:'Streak',
    masteryOk:'Correct', masteryBad:'Wrong',
    statsSearch:'Search words', statsEmpty:'No stats yet.', statsNoMatch:'No matching words.',
    statsPrev:'Previous', statsNext:'Next', statsPage:'Page {i} of {n}',
    statsClear:'Clear stats', statsClearWarn:'This sets the all-time totals and every word mastery back to zero and cannot be undone. Your current question, progress and settings stay as they are.',
    statsClearConfirm:'Clear everything', statsClearCancel:'Cancel',
    chLegend:'Free challenge', chLede:'Questions keep coming; there is no fixed length. Set at least one way to finish, and you can end the challenge whenever you like. Results count towards your all-time stats and word mastery, but progress is not saved.',
    chCountOn:'Stop after', chCountEnd:'questions', chTimeOn:'Stop after', chTimeEnd:'',
    chAccOn:'Stop at', chAccEnd:'accuracy', chMinuteOne:'{n} minute', chMinutes:'{n} minutes',
    chNeed:'Set at least one way to finish.', chStart:'Start free challenge', chEnd:'End challenge',
    chProgress:'Answered {n} · correct {k}', chRemaining:'Left',
    chConditions:'Ends at: {list}', chCondCount:'{n} questions', chCondTime:'{t}', chCondAcc:'{p}% accuracy',
    chDoneTitle:'Challenge complete',
    chReasonCount:'Reached {n} questions.', chReasonTime:'Time is up.',
    chReasonAcc:'Reached {p}% accuracy.', chReasonManual:'You ended the challenge.',
    chDoneTotal:'Questions', chDoneOk:'Correct', chDoneBad:'Wrong', chDoneSkip:'Skipped',
    chDoneAcc:'Accuracy', chDoneElapsed:'Time taken', chAgain:'Try again'
  }
};
// 首次访问按浏览器语言选择：en* 用英文，其余用中文；之后沿用用户的选择
let LANG = (() => {
  const saved = LS.g('kaishi-lang', null);
  if (saved === 'zh' || saved === 'en') return saved;
  return /^en\b|^en-/i.test(navigator.language || '') ? 'en' : 'zh';
})();
// 视觉风格默认开二次元；data-art 只影响表现层，与系统深色偏好正交
let ART = (() => {
  const saved = LS.g('kaishi-art', null);
  return saved === 'anime' || saved === 'paper' ? saved : 'anime';
})();
// 主题偏好三态：默认跟随系统；与视觉风格正交，两者合成为 data-ui-theme 四值。
// 组合挂在 body 上：documentElement 的旧 data-art 色值规则由清理工单再删，互不影响。
let THEME = (() => {
  const saved = LS.g('kaishi-theme', null);
  return saved === 'system' || saved === 'light' || saved === 'dark' ? saved : 'system';
})();
const DARK_QUERY = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const wantsDark = () => THEME === 'dark' || (THEME === 'system' && !!(DARK_QUERY && DARK_QUERY.matches));
// 主题开关的图标与可读名称：跟随系统用显示器、浅色用太阳、深色用月亮
const THEME_ICON = {
  system:'<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
  light:'<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/></svg>',
  dark:'<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>'
};
const THEME_NAME_KEY = {system:'themeSystem', light:'themeLight', dark:'themeDark'};
// title 描述「下一次点击会切到哪态」，因此按当前态映射到下一态的提示文案
const THEME_NEXT_KEY = {system:'themeNextLight', light:'themeNextDark', dark:'themeNextSystem'};
const THEME_ORDER = ['system', 'light', 'dark'];
// 主题色元信息取当前组合 computed --surface：单点权威在 CSS/令牌，外壳只写 JS 启动前的兜底值。
function applyTheme(){
  const combo = ART + '-' + (wantsDark() ? 'dark' : 'light');
  document.body.setAttribute('data-ui-theme', combo);
  const meta = $('meta[name="theme-color"]');
  if (meta) {
    const surface = getComputedStyle(document.body).getPropertyValue('--surface').trim();
    if (surface) meta.setAttribute('content', surface);
  }
  const b = $('#theme-btn');
  if (!b) return;
  b.setAttribute('aria-label', msg(THEME_NAME_KEY[THEME]));
  b.setAttribute('title', msg(THEME_NEXT_KEY[THEME]));
  b.innerHTML = THEME_ICON[THEME];
}
function setTheme(theme){
  if (theme !== 'system' && theme !== 'light' && theme !== 'dark') return;
  THEME = theme;
  LS.s('kaishi-theme', theme);
  applyTheme();
}
function cycleTheme(){
  setTheme(THEME_ORDER[(THEME_ORDER.indexOf(THEME) + 1) % THEME_ORDER.length]);
}
// 跟随系统态要在系统深浅变化时实时换色；手动固定态不受影响。
if (DARK_QUERY) {
  const onSchemeChange = () => { if (THEME === 'system') applyTheme(); };
  if (DARK_QUERY.addEventListener) DARK_QUERY.addEventListener('change', onSchemeChange);
  else if (DARK_QUERY.addListener) DARK_QUERY.addListener(onSchemeChange);
}
// 文案查表：msg 取一条，fmt 再替换 {name} 占位符
const msg = k => (I18N[LANG] && I18N[LANG][k] !== undefined) ? I18N[LANG][k] : k;
const fmt = (k, vars) => {
  let s = msg(k);
  for (const name in (vars || {})) s = s.split('{' + name + '}').join(String(vars[name]));
  return s;
};
// 单复数文案：中文没有单复数，表里只留复数键；有单数键的语言（英文）按 n 选择
const countText = (oneKey, manyKey, n) =>
  fmt(n === 1 && I18N[LANG][oneKey] !== undefined ? oneKey : manyKey, {n});

// 导航项的文案键与视图名的对应关系（与界面语言无关）
const NAV_KEY = {practice: 'navPractice', stats: 'navStats', challenge: 'navChallenge'};

// 导航条在页面外壳里，不进 #app：切换视图与重绘内容都不会动它，
// 所以点当前项既不会重绘、也不会把滚动位置带回顶部
function renderNav(){
  const nav = $('#nav');
  if (!nav) return;
  nav.setAttribute('aria-label', msg('navLabel'));
  for (const b of nav.querySelectorAll('[data-view]')) {
    b.textContent = msg(NAV_KEY[b.dataset.view]);
    if (b.dataset.view === view) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
}

// 切换视觉风格：令牌随属性层叠，图标按钮的可读名称与提示在这里同步
function applyArt(){
  document.documentElement.setAttribute('data-art', ART);
  // 视觉风格是主题组合的一维：切风格时同步重算 body 上的四值组合。
  applyTheme();
  const b = $('#art-btn');
  if (!b) return;
  b.setAttribute('aria-pressed', String(ART === 'anime'));
  b.setAttribute('aria-label', msg('artLabel'));
  b.setAttribute('title', msg('artTitle'));
  // 调色板图标之外的文字只放在 sr-only 里，供读屏与无样式回退，不占导航宽度
  const name = b.querySelector('.sr-only');
  if (name) name.textContent = msg('artName');
}
function setArt(art){
  if (art !== 'anime' && art !== 'paper') return;
  ART = art;
  LS.s('kaishi-art', art);
  applyArt();
}
function applyLang(){
  document.documentElement.lang = LANG === 'en' ? 'en' : 'zh-CN';
  document.title = msg('title');
  $('#title').textContent = msg('h1');
  $('#sub').textContent = msg('sub');
  // 单枚语言按钮：可见字形、可读名称与提示都描述当前界面语言，提示兼说下一次点击的动作。
  const langBtn = $('#lang-btn');
  if (langBtn) {
    const zh = LANG === 'zh';
    langBtn.textContent = zh ? '中' : 'A';
    langBtn.setAttribute('aria-label', msg(zh ? 'langZhLabel' : 'langEnLabel'));
    langBtn.setAttribute('title', msg(zh ? 'langEnTitle' : 'langZhTitle'));
  }
  // 页脚在 #app 之外，切视图不会重绘它；语言切换时在这里单独更新
  const gh = $('#gh-link'), ghText = $('#gh-text');
  gh.setAttribute('aria-label', msg('githubLabel'));
  ghText.textContent = msg('githubLink');
  applyArt();
  renderNav();
}

// 切换语言只重绘当前视图：题目、会话、统计、朗读状态都不动
function setLang(lang){
  if (lang !== 'zh' && lang !== 'en') return;
  if (lang !== LANG) { LANG = lang; LS.s('kaishi-lang', lang); }
  const typed = $('#in') ? $('#in').value : null;
  applyLang();
  draw();
  // live region 里可能还留着上一语言的判定文案，切语言时一起换掉
  const live = $('#live');
  if (live && live.textContent) live.textContent = liveText();
  if (typed) { const i = $('#in'); if (i) { i.value = typed; i.focus(); } }
}
// 语言开关是循环按钮：点一次按当前界面语言取反，与主题/风格开关的循环钩子同名同形
function cycleLang(){
  setLang(LANG === 'zh' ? 'en' : 'zh');
}

let S = Object.assign({kanji:true, maxRead:true, maxLen:true, order:'freq', count:20, auto:true, roma:'wrong'}, LS.g('kaishi-set', {}));

// ---- 统计与语言的解耦：键用规范词头，别名把已知异形词归并到同一词头
// ALIASES 由构建从 build/merge.py 注入（唯一来源）；英文卡包原文放在 ew，这里再补一层数据驱动的别名
const canon = w => ALIASES[w] || w;
for (const d of DECK) if (d.ew && d.ew !== d.w) ALIASES[d.ew] = d.w;
const BY_WORD = new Map(DECK.map(d => [d.w, d]));

// ---- 错词复习的调度卡（kaishi-fsrs）：只存卡，复习进度留在 kaishi-session
// 形状 {v:1, cards:{规范词头:{due, stability, difficulty, elapsed_days, scheduled_days,
// learning_steps, reps, lapses, state, last_review}}}；日期一律存 epoch 毫秒，读取兼容 ISO 字符串。
// fuzz 关掉：到期天数要可复现，否则同一份数据每次算出不同的 due。
const FS_V = 1;
const FSRS = fsrs(generatorParameters({enable_fuzz: false}));
const asDate = v => { const ms = typeof v === 'number' ? v : Date.parse(String(v)); return Number.isFinite(ms) ? new Date(ms) : null; };
const asNum = v => Number.isFinite(Number(v)) ? Number(v) : 0;
// 读回来的一张卡：没有可用的 due 就是坏数据，整张丢掉，不抛错
function asCard(raw){
  if (!raw || typeof raw !== 'object') return null;
  const due = asDate(raw.due);
  if (!due) return null;
  return {due, stability: asNum(raw.stability), difficulty: asNum(raw.difficulty),
    elapsed_days: asNum(raw.elapsed_days), scheduled_days: asNum(raw.scheduled_days),
    learning_steps: asNum(raw.learning_steps), reps: asNum(raw.reps), lapses: asNum(raw.lapses),
    state: asNum(raw.state), last_review: asDate(raw.last_review) || undefined};
}
const outCard = c => ({due: c.due.getTime(), stability: c.stability, difficulty: c.difficulty,
  elapsed_days: c.elapsed_days || 0, scheduled_days: c.scheduled_days, learning_steps: c.learning_steps,
  reps: c.reps, lapses: c.lapses, state: c.state,
  last_review: c.last_review ? c.last_review.getTime() : null});
// 键一律是规范词头：异形词留下的多条旧记录归并到同一张卡，进展更多的那张留下
function loadCards(raw){
  const cards = new Map();
  const src = (raw && typeof raw === 'object' && raw.cards && typeof raw.cards === 'object') ? raw.cards : {};
  for (const key of Object.keys(src)) {
    const card = asCard(src[key]);
    if (!card) continue;
    const k = canon(key), prev = cards.get(k);
    if (!prev || card.reps > prev.reps) cards.set(k, card);
  }
  return cards;
}
let FS = loadCards(LS.g('kaishi-fsrs', null));
const saveCards = () => LS.s('kaishi-fsrs', {v: FS_V, cards: Object.fromEntries([...FS].map(([k, c]) => [k, outCard(c)]))});
// 待复习数量的唯一口径：词表里有这个词条、且 due <= 现在 的卡数。
// 统计入口的徽标、待复习清单与复习题目池都从这里取，三者不会各自算出不同的数。
// 词表里查不到的孤儿卡（旧版本留下的异形词键、词表改动后的死键）不计入：
// 清单点不开、复习也出不了这道题，让它们留下只会出现「徽标 > 0 却无题可做」。
const dueKeys = () => [...FS]
  .filter(([k, c]) => BY_WORD.has(k) && c.due.getTime() <= Date.now())
  .map(([k]) => k);
const dueCount = () => dueKeys().length;

// 答错即入队：新词条建空卡后按 Again 评一次，已有卡只更新它（不新建第二张）。
// 两种情况都把 due 拉回当前时间，这样数量立刻 +1、该词仍待复习。
function rememberWrong(d){
  const key = canon(d.w), now = new Date();
  const next = FSRS.next(FS.get(key) || createEmptyCard(now), now, Rating.Again).card;
  next.due = now;
  FS.set(key, next);
  saveCards();
}

// ---- 错词复习：统计视图内的模式
// 复习不是第四个视图：view 仍是 stats，rev 非空表示正在复习，revPhase 是复习自己的子页。
// 题目池只取当前到期的卡（与 dueCount 同一口径）：答对按 Good 推后，答错按 Again 拉回当前。
let rev = null;          // {keys, i, ok, bad, total, last, lr}；null 表示不在复习
let revPhase = null;     // quiz / answer / done；null 表示不在复习

const inReview = () => view === 'stats' && !!revPhase;

// 复习的一题：题目对象与练习同形（d = 词条，miss = 本轮第几次作答）；复习没有重做，miss 恒为 0
const asCur = d => ({d, miss: 0});

// 到期快照按 due 升序，同 due 按词频：先考最早该复习的词，同一天的先考更常用的
function startReview(){
  const keys = dueKeys()
    .sort((a, b) => (FS.get(a).due - FS.get(b).due) ||
      (BY_WORD.get(a).f - BY_WORD.get(b).f) || (a < b ? -1 : a > b ? 1 : 0));
  if (!keys.length) return;
  stop();
  rev = {keys, i: 0, ok: 0, bad: 0, total: keys.length, last: null, lr: null};
  revPhase = 'quiz';
  cur = asCur(BY_WORD.get(keys[0]));
  liveOverride = msg('reviewStartAnnounce');
  window.scrollTo(0, 0);
  draw();
}

// 复习作答：照常写累计统计与词条掌握度（与练习一致），再单独推进这张调度卡。
// 答对保留 FSRS 给的 due；答错把 due 拉回当前，保证该词仍待复习、数量不因此减少。
function revJudge(ok, typed){
  const d = cur.d, key = canon(d.w), now = new Date();
  rev.last = key;
  rev.lr = {kind: 'ans', ok, typed};
  if (ok) rev.ok++; else rev.bad++;
  recordAnswer(d, ok);
  const nextCard = FSRS.next(FS.get(key) || createEmptyCard(now), now, ok ? Rating.Good : Rating.Again).card;
  if (!ok) nextCard.due = now;
  FS.set(key, nextCard);
  saveCards();
  revPhase = 'answer';
  draw(true);
}

// 「下次复习：X 天后」：按天向上取整、至少 1 天，只是展示口径，不改卡上的真实 due
function reviewDays(){
  const card = rev && rev.last ? FS.get(canon(rev.last)) : null;
  if (!card) return 1;
  return Math.max(1, Math.ceil((card.due.getTime() - Date.now()) / 86400000));
}

function revNext(){
  stop();
  rev.i++;
  rev.lr = null;
  if (rev.i >= rev.total) { revPhase = 'done'; rev.last = null; return draw(); }
  cur = asCur(BY_WORD.get(rev.keys[rev.i]));
  revPhase = 'quiz';
  draw();
}

// 结束复习回统计：清空复习状态后重绘，入口徽标按当前 kaishi-fsrs 重算
function revBack(){
  stop();
  rev = null;
  revPhase = null;
  window.scrollTo(0, 0);
  liveOverride = fmt('reviewBackAnnounce', {n: dueCount()});
  draw();
}

// 统计结构：{v:2, n:累计作答, ok:累计答对, w:{规范词头:掌握度}}
// 掌握度 = {ok:累计答对, bad:累计答错, last:最近结果('ok'|'bad'|null), streak:连续答对}
const STATS_V = 2;
const newStats = () => ({v: STATS_V, n: 0, ok: 0, w: {}});
const emptyRec = () => ({ok: 0, bad: 0, last: null, streak: 0});
const asCount = v => Math.max(0, Math.trunc(Number(v)) || 0);
const asLast = v => (v === 'ok' || v === 'bad') ? v : null;
// 旧记录没有 last/streak（ticket 06 才加），缺省为「未知」与 0；补齐后再次加载就无需改动
function asRecord(val){
  const rec = {ok: asCount(val.ok), bad: asCount(val.bad), last: asLast(val.last), streak: asCount(val.streak)};
  const stale = !('last' in val) || !('streak' in val) || rec.last !== val.last || rec.streak !== val.streak;
  return {rec, stale};
}
// 旧版本把 w[词] 直接存成「答对次数」的数字；迁移时保留这个数字，答错次数记为 0
function normalizeStats(raw){
  const st = newStats();
  if (!raw || typeof raw !== 'object') return {st, changed: false};
  let changed = raw.v !== STATS_V;
  st.n = asCount(raw.n);
  st.ok = asCount(raw.ok);
  const src = (raw.w && typeof raw.w === 'object') ? raw.w : {};
  for (const key of Object.keys(src)) {
    const val = src[key];
    let rec;
    if (typeof val === 'number') { rec = {ok: asCount(val), bad: 0, last: null, streak: 0}; changed = true; }
    else if (val && typeof val === 'object') {
      const norm = asRecord(val);
      rec = norm.rec;
      if (norm.stale) changed = true;
    } else { changed = true; continue; }
    const k = canon(key);
    if (k !== key) changed = true;
    const prev = st.w[k];
    if (prev) {
      // 同一词头出现多条记录（异形词归并）：累计相加；最近结果与连续答对无从判断，按未知处理
      st.w[k] = {ok: prev.ok + rec.ok, bad: prev.bad + rec.bad, last: null, streak: 0};
      changed = true;
    } else {
      st.w[k] = rec;
    }
  }
  return {st, changed};
}
const loadedStats = normalizeStats(LS.g('kaishi-stats', null));
let ST = loadedStats.st;
if (loadedStats.changed) LS.s('kaishi-stats', ST);
const KANJI = /[\u3400-\u9fff\uf900-\ufaff]/;
// katakana -> hiragana, full-width normalisation, drop spaces: makes "シタ", "した" and "ｼﾀ" equivalent
const hira = s => s.normalize('NFKC').replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 96)).replace(/\s/g, '');
const plain = s => { const tpl = document.createElement('template'); tpl.innerHTML = s.replace(/<br>/g, ' '); return tpl.content.textContent.trim(); };

// Entry layout: DECK[i] = {w: headword, a: accepted readings, f: frequency, r: senses}
// sense r = [reading, meaning, pos, notes, sentence, sentenceMeaning, audioKey|null, freq]
function pool(){
  return DECK.filter(d => (!S.kanji || KANJI.test(d.w))
    && (!S.maxRead || d.a.length <= 3)
    && (!S.maxLen || [...d.w].length <= 4));
}

// 本轮统计：total / firstOk 是本轮题数与首次答对；skip、redo 随本轮清零
let total = 0, Q = [], cur = null, lastCard = null, lastResult = null, missed = [], firstOk = 0;
let roundSkip = 0, roundRedo = 0;

// ---- 顶级视图：练习 / 统计 / 自由挑战
// view 显式记录当前显示哪个视图，不由 phase 反推：挑战计时在统计视图里到点时，
// 视图仍是 stats，而挑战已经结算（chPhase 已经是 done）。
// 练习与自由挑战各自保留自己的子 phase，切视图只换 view，互不覆盖。
const VIEWS_LIST = ['practice', 'stats', 'challenge'];
let view = 'practice';
let phase = 'home';     // 练习视图内的子页：home / quiz / answer / done
let chPhase = 'form';   // 自由挑战视图内的子页：form / quiz / answer / done

// 某个词头的掌握度记录（按规范词头归并）
const wordRec = w => ST.w[canon(w)] || emptyRec();

// 出题顺序：随机，或「优先未答对过的词，再按频率」。轮次练习与自由挑战共用
function ordered(p){
  if (S.order === 'rand') {
    for (let i = p.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [p[i], p[j]] = [p[j], p[i]]; }
  } else {
    p.sort((a, b) => (wordRec(a.w).ok - wordRec(b.w).ok) || a.f - b.f);
  }
  return p;
}

function start(){
  let p = ordered(pool());
  if (!p.length) return;
  if (S.count) p = p.slice(0, S.count);
  Q = p.map(d => ({d, miss: 0}));
  total = Q.length; missed = []; firstOk = 0; roundSkip = 0; roundRedo = 0;
  cur = Q[0]; phase = 'quiz'; draw();
}

// 一次作答计入累计统计与词条掌握度；轮次练习与自由挑战共用
function recordAnswer(d, ok){
  ST.n++;
  // 只有答对/答错进入 mastery；跳过与「不再出现」不写掌握度，也不动 last/streak
  const key = canon(d.w), rec = ST.w[key] || (ST.w[key] = emptyRec());
  if (ok) { ST.ok++; rec.ok++; rec.streak++; rec.last = 'ok'; }
  else { rec.bad++; rec.streak = 0; rec.last = 'bad'; }
  LS.s('kaishi-stats', ST);
}

function judge(ok, typed){
  // 复习是统计视图内的模式，作答走自己的判定：不碰本轮队列、错词回顾与首次答对计数
  if (inReview()) return revJudge(ok, typed);
  if (view === 'challenge') return chJudge(ok, typed);
  lastCard = cur.d; lastResult = {kind:'ans', ok, typed};
  recordAnswer(cur.d, ok);
  if (ok && !cur.miss) firstOk++;
  // 本词本轮第一次作答就答错：建卡入队。同一轮重做（miss > 0）不再触发，卡里不会多出一条
  if (!ok && cur.miss === 0) rememberWrong(cur.d);
  Q.shift();
  if (!ok) { addMissed(cur.d); cur.miss++; if (cur.miss <= 3) { Q.splice(Math.min(3, Q.length), 0, cur); roundRedo++; } }
  phase = 'answer'; draw(true);
}

function resolve(kind){
  // 自由挑战没有「不再出现」：队列是连续的，跳过即可
  if (view === 'challenge') return chResolve();
  stop();
  if (kind === 'drop') { Q.shift(); if (!Q.length) phase = 'done'; else cur = Q[0]; return draw(); }
  lastCard = cur.d; lastResult = {kind:'skip'};
  roundSkip++;
  Q.shift(); addMissed(cur.d); phase = 'answer'; draw(true);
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
  if (!Q.length) phase = 'done'; else { phase = 'quiz'; cur = Q[0]; }
  draw();
}

function addMissed(d){ if (!missed.includes(d)) missed.push(d); }

// ---- audio: deck recordings first, browser speech for example sentences and fallbacks
let seq = 0, curAudio = null;
const stop = () => { seq++; if (curAudio) { curAudio.pause(); curAudio = null; } if ('speechSynthesis' in window) speechSynthesis.cancel(); };
const wait = ms => new Promise(r => setTimeout(r, ms));
// 录音地址：按义项的 key 拼出 assets/audio/<key>.mp3，答题揭晓时才按需请求
const audioUrl = r => 'assets/audio/' + r[6] + '.mp3';
function playWord(r){
  return new Promise(res => {
    if (r[6] == null) return res(false);
    const a = new Audio(audioUrl(r)); curAudio = a;
    a.onended = () => res(true); a.onerror = () => res(false);
    a.play().catch(() => res(false));
  });
}
// 预取：新题出现时先把首段录音拉进缓存，揭晓时再播就不用等网络
const prefetched = new Set();
function prefetchWord(d){
  const r = d && d.r && d.r[0];
  if (!r || r[6] == null) return;
  const src = audioUrl(r);
  if (prefetched.has(src)) return;
  prefetched.add(src);
  // 只是预热缓存：失败不影响揭晓时的播放（那时会再取一次）
  fetch(src, {cache: 'force-cache'}).catch(() => prefetched.delete(src));
}
// ---- 语音合成：例句与读音兜底走系统 TTS
// Android 等平台的 getVoices() 常要等 voiceschanged 事件才填充：朗读发起时
// 语音表还没好就直接说，会落到系统默认语音——中文设备没装日语语音包时，
// 日语例句就被按中文发音读。语音表未就绪时先短暂等待，就绪后按内容语言选语音。
let voices = [], voicesLoaded = false, voiceWaiters = [];
const refreshVoices = () => {
  if (!('speechSynthesis' in window)) return;
  voices = speechSynthesis.getVoices() || [];
  if (voices.length && !voicesLoaded) {
    voicesLoaded = true;
    voiceWaiters.forEach(fn => fn());
    voiceWaiters = [];
  }
};
refreshVoices();
if ('speechSynthesis' in window && typeof speechSynthesis.addEventListener === 'function') {
  speechSynthesis.addEventListener('voiceschanged', refreshVoices);
}
// 语音表按基础语言匹配：'ja-JP'、'ja_JP'、'ja' 都算日语
const baseLang = l => String(l || '').split(/[-_]/)[0].toLowerCase();
const pickVoice = lang => voices.find(v => baseLang(v.lang) === baseLang(lang)) || null;
// 设备装了语音但没有日语语音时：自动朗读退回默认语音（发音不准），首页给出提示
const noJaVoice = () => !!voices.length && !pickVoice('ja');
// 语音表一直不填充时最多等 1.2s，超时按 utterance 的 lang 硬说
const whenVoices = () => new Promise(res => {
  if (voicesLoaded || !('speechSynthesis' in window)) return res();
  const t = setTimeout(res, 1200);
  voiceWaiters.push(() => { clearTimeout(t); res(); });
});
function say(text, lang = 'ja-JP'){
  return new Promise(res => {
    if (!text || !('speechSynthesis' in window)) return res();
    whenVoices().then(() => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang; u.rate = 0.9;
      const v = pickVoice(lang);
      if (v) u.voice = v;
      const f = () => res();
      u.onend = f; u.onerror = f;
      setTimeout(f, 1500 + text.length * 300);
      speechSynthesis.speak(u);
    });
  });
}
async function playSeq(card){
  const my = seq, alive = () => my === seq;
  for (let k = 0; k < card.r.length && alive(); k++) {
    const r = card.r[k];
    if (!(await playWord(r)) && alive()) await say(plain(r[0]));
    await wait(350);
  }
  for (let k = 0; k < card.r.length && alive(); k++) {
    const sentence = senseSentence(card, k);
    if (sentence) { await say(plain(sentence), LANG === 'en' ? 'en-US' : 'ja-JP'); await wait(300); }
  }
}

// ---- 自由挑战：连续出题、不设固定轮次；结果进累计统计与掌握度，但不写续玩会话
const CH_KEY = 'kaishi-challenge';
const CH_TIMES = [60, 180, 300, 600, 900];   // 时长条件可选项（秒）
const CH_ACCS = [70, 80, 90, 100];           // 正确率条件可选项（百分比）
const CH_ACC_MIN = 5;                        // 正确率条件的样本下限：少于这么多题不按正确率结束
const CH_DEF = {countOn:true, countN:20, timeOn:false, timeSec:300, accOn:false, accPct:90};
let CH = Object.assign({}, CH_DEF, LS.g(CH_KEY, {}));
let chal = null, chTimer = 0;

const chReady = () => !!(CH.countOn || CH.timeOn || CH.accOn);
const chAccuracy = () => (chal && chal.total) ? Math.round(chal.ok * 100 / chal.total) : 0;
// 时间显示成 mm:ss：与界面语言无关，切换语言时也不会变样
function mmss(ms){
  const s = Math.max(0, Math.ceil(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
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
  if (!chal.cq.length) chal.cq = ordered(pool()).map(d => ({d, miss:0}));
  cur = chal.cq[0];
}
function chStart(){
  if (!pool().length) return;
  stop();
  const now = Date.now();
  chal = {cq: [], total: 0, ok: 0, bad: 0, skip: 0, missed: [], startedAt: now,
          deadline: CH.timeOn ? now + Math.max(1, CH.timeSec) * 1000 : 0, elapsed: 0, reason: null,
          card: null, res: null};
  chFill(); chPhase = 'quiz'; draw();
  chClearTimer();
  if (chal.deadline) chTimer = setInterval(chTick, 500);
}
function chClearTimer(){ if (chTimer) { clearInterval(chTimer); chTimer = 0; } }
// 离开挑战：清掉挑战状态，自由挑战视图回到条件表单
function chHome(){ chal = null; chClearTimer(); stop(); chPhase = 'form'; }
// 达到任一结束条件即自动结算；正确率条件要等样本够 CH_ACC_MIN 题再判断
function chDue(){
  if (CH.countOn && chal.total >= Math.max(1, CH.countN)) return 'count';
  if (chal.deadline && Date.now() >= chal.deadline) return 'time';
  if (CH.accOn && chal.total >= CH_ACC_MIN && chAccuracy() >= CH.accPct) return 'acc';
  return null;
}
const chExpired = () => !!(chal && !chal.reason && chal.deadline && Date.now() >= chal.deadline);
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
  chPhase = 'done';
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
  chPhase = 'answer'; draw(true);
}
function chResolve(){
  stop();
  const d = cur.d;
  chal.card = d; chal.res = {kind:'skip'};
  chal.total++; chal.skip++;
  if (!chal.missed.includes(d)) chal.missed.push(d);
  const due = chDue();
  if (due) return chEnd(due);
  chPhase = 'answer'; draw(true);
}
function chNext(){
  stop();
  chal.cq.shift(); chFill();
  chal.card = null; chal.res = null;
  chPhase = 'quiz'; draw();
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
  const n = pool().length, n2 = Math.min(n, S.count || n);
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

// 英文义项按读音对齐到中文义项；对不上时退回同下标，仍没有就是缺失
const DASH = '—';
const normReading = s => String(s == null ? '' : s).replace(/<[^>]*>/g, '').replace(/\s/g, '');
function senseEn(d, k){
  const list = d.e || [];
  if (!list.length) return null;
  const key = normReading(d.r[k] && d.r[k][0]);
  const byReading = key && list.find(s => normReading(s.reading) === key);
  return byReading || list[k] || null;
}
// 词头与例句的来源按界面语言选择：英文模式优先英文牌组的 ew / e.sentence，缺失时留空不回退中文
const headText = d => (LANG === 'en' && d.ew) ? d.ew : d.w;
const senseSentence = (d, k) => (LANG === 'en' ? ((senseEn(d, k) || {}).sentence || '') : d.r[k][4]);

// ---- 判定页纠错反馈：罗马字转写 + 输入与受容读音的字符级对比（只做展示，不参与判定）
// 罗马字按 Hepburn；只用于判定页辅助，不是输入格式，也不改判定结果。
const KANA_ROMA = {
  'あ':'a','い':'i','う':'u','え':'e','お':'o',
  'か':'ka','き':'ki','く':'ku','け':'ke','こ':'ko',
  'さ':'sa','し':'shi','す':'su','せ':'se','そ':'so',
  'た':'ta','ち':'chi','つ':'tsu','て':'te','と':'to',
  'な':'na','に':'ni','ぬ':'nu','ね':'ne','の':'no',
  'は':'ha','ひ':'hi','ふ':'fu','へ':'he','ほ':'ho',
  'ま':'ma','み':'mi','む':'mu','め':'me','も':'mo',
  'や':'ya','ゆ':'yu','よ':'yo',
  'ら':'ra','り':'ri','る':'ru','れ':'re','ろ':'ro',
  'わ':'wa','を':'o','ん':'n',
  'が':'ga','ぎ':'gi','ぐ':'gu','げ':'ge','ご':'go',
  'ざ':'za','じ':'ji','ず':'zu','ぜ':'ze','ぞ':'zo',
  'だ':'da','ぢ':'ji','づ':'zu','で':'de','ど':'do',
  'ば':'ba','び':'bi','ぶ':'bu','べ':'be','ぼ':'bo',
  'ぱ':'pa','ぴ':'pi','ぷ':'pu','ぺ':'pe','ぽ':'po',
  'ぁ':'a','ぃ':'i','ぅ':'u','ぇ':'e','ぉ':'o',
  'ゃ':'ya','ゅ':'yu','ょ':'yo','ゎ':'wa','ゔ':'vu'
};
const KANA_ROMA2 = {
  'きゃ':'kya','きゅ':'kyu','きょ':'kyo',
  'しゃ':'sha','しゅ':'shu','しょ':'sho',
  'ちゃ':'cha','ちゅ':'chu','ちょ':'cho',
  'にゃ':'nya','にゅ':'nyu','にょ':'nyo',
  'ひゃ':'hya','ひゅ':'hyu','ひょ':'hyo',
  'みゃ':'mya','みゅ':'myu','みょ':'myo',
  'りゃ':'rya','りゅ':'ryu','りょ':'ryo',
  'ぎゃ':'gya','ぎゅ':'gyu','ぎょ':'gyo',
  'じゃ':'ja','じゅ':'ju','じょ':'jo',
  'びゃ':'bya','びゅ':'byu','びょ':'byo',
  'ぴゃ':'pya','ぴゅ':'pyu','ぴょ':'pyo'
};
const romaAt = (s, i) => {
  const two = s.slice(i, i + 2);
  if (KANA_ROMA2[two]) return { r: KANA_ROMA2[two], n: 2 };
  if (KANA_ROMA[s[i]]) return { r: KANA_ROMA[s[i]], n: 1 };
  return { r: '', n: 1 };
};
function toRomaji(kana){
  const s = hira(kana);
  let out = '';
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === 'っ') {
      const nx = romaAt(s, i + 1);
      // 促音：双写下一辅音；Hepburn 里 ち 前的促音写 t（まっちゃ → matcha）
      if (nx.r) out += (nx.r[0] === 'c' && nx.r[1] === 'h') ? 't' : nx.r[0];
      i++;
      continue;
    }
    if (c === 'ー') {
      const mac = { a: 'ā', i: 'ī', u: 'ū', e: 'ē', o: 'ō' }[out.slice(-1)];
      if (mac) out = out.slice(0, -1) + mac;
      i++;
      continue;
    }
    if (c === 'ん') {
      // ん 后接元音或 y 时写 n'；其余写 n（Hepburn 不按后接 b/p/m 改成 m）
      out += /[あいうえおやゆよ]/.test(s[i + 1] || '') ? "n'" : 'n';
      i++;
      continue;
    }
    const ch = romaAt(s, i);
    out += ch.r;
    i += ch.n;
  }
  // 长音：おう/おお→ō、えい/ええ→ē；いい 不并（おいしい → oishii）
  return out.replace(/ou/g, 'ō').replace(/oo/g, 'ō').replace(/ei/g, 'ē').replace(/ee/g, 'ē');
}

// 编辑距离与 LCS：kana 串都很短，O(n*m) 足够；只用来挑最接近的受容读音与标差异
function editDistance(a, b){
  const m = b.length;
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= m; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[m];
}
function diffOps(a, b){
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push({ t: 'eq', a: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ t: 'del', a: a[i] }); i++; }
    else { ops.push({ t: 'ins', b: b[j] }); j++; }
  }
  while (i < n) ops.push({ t: 'del', a: a[i++] });
  while (j < m) ops.push({ t: 'ins', b: b[j++] });
  return ops;
}
// 把连续的 del/ins 收成一个差异片段；before 记录正确侧前一个字，供长音判断
function diffSegments(ops){
  const segs = [];
  let before = '', k = 0;
  while (k < ops.length) {
    if (ops[k].t === 'eq') { before = ops[k].a; k++; continue; }
    const seg = { left: '', right: '', before };
    while (k < ops.length && ops[k].t !== 'eq') {
      if (ops[k].t === 'del') seg.left += ops[k].a; else seg.right += ops[k].b;
      k++;
    }
    segs.push(seg);
  }
  return segs;
}
// 两侧都渲染成带 <mark> 的 HTML：你打的标删除/替换，应为标插入/替换
function diffSides(ops){
  let left = '', right = '';
  for (const op of ops) {
    if (op.t === 'eq') { left += esc(op.a); right += esc(op.a); }
    else if (op.t === 'del') left += `<mark>${esc(op.a)}</mark>`;
    else right += `<mark>${esc(op.b)}</mark>`;
  }
  return { left, right };
}
const kanaBase = c => c.normalize('NFD').replace(/[\u3099\u309a]/g, '');
const kanaHandaku = c => /\u309a/.test(c.normalize('NFD'));
const VOWEL = { 'あ': 'a', 'い': 'i', 'う': 'u', 'え': 'e', 'お': 'o' };
const isVowelKana = c => !!VOWEL[c];
const vowelOf = c => VOWEL[c] || (KANA_ROMA[c] || '').slice(-1);
function errType(left, right, before){
  if (left.includes('っ') || right.includes('っ')) return 'sokuon';
  if (left.includes('ー') || right.includes('ー')) return 'long';
  if (left.length === 1 && right.length === 1 && kanaBase(left) === kanaBase(right)) {
    return kanaHandaku(left) !== kanaHandaku(right) ? 'handaku' : 'daku';
  }
  if (/[ゃゅょ]/.test(left) || /[ゃゅょ]/.test(right)) return 'youon';
  if (left.length === 1 && right.length === 1) {
    const lv = vowelOf(left), rv = vowelOf(right);
    // 元音 vs 同元音的清音（如 しゅく 的 く 对 しゅう 的 う）：多半是长音混淆
    if (lv && rv && lv === rv && (isVowelKana(left) !== isVowelKana(right))) return 'long';
    // お/え 后接同元音的另一元音（おう/えい 之类）
    if (isVowelKana(left) && isVowelKana(right) && /[おえ]/.test(before || '')) return 'long';
    return 'seion';
  }
  return 'generic';
}
function typeSentence(type, seg){
  const name = msg('err' + type[0].toUpperCase() + type.slice(1));
  const kana = seg.right || seg.left;
  const key = !seg.right ? 'errExtra' : !seg.left ? 'errMissing' : 'errExpect';
  return fmt(key, { type: name, kana: `<span lang="ja">${esc(kana)}</span>` });
}
// 挑与输入编辑距离最近的受容读音；同距离取靠前的一条
function closestReading(typed, d){
  const t = hira(typed || '');
  let best = d.a[0] || '', bestDist = Infinity;
  for (const r of d.a) {
    const dist = t ? editDistance(t, hira(r)) : 0;
    if (dist < bestDist) { bestDist = dist; best = r; }
  }
  return { raw: best, h: hira(best), dist: bestDist };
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
const STATS_PAGE = 50;   // 长列表默认只渲染一页，1476 条数据也不卡
let statsQuery = '', statsPage = 1, askClear = false;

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
  statsPage = Math.min(Math.max(1, statsPage), pages);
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
  for (const [key, card] of FS) {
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
  ST = newStats();
  LS.s('kaishi-stats', ST);
  askClear = false;
  statsQuery = ''; statsPage = 1;
  draw();
}

// 复习进度与会话一起存：只记词头与计数，调度卡本身仍在 kaishi-fsrs 里，不在会话里重复存。
// 不在复习时这两个字段写 null，恢复时按「旧会话」对待。
function saveSession(){
  LS.s('kaishi-session', {view, phase, total, firstOk, skip: roundSkip, redo: roundRedo,
    Q: Q.map(x => [x.d.w, x.miss]), missed: missed.map(d => d.w), last: lastCard ? lastCard.w : null, lr: lastResult,
    rev: rev && {keys: rev.keys.slice(), i: rev.i, ok: rev.ok, bad: rev.bad, total: rev.total, last: rev.last, lr: rev.lr},
    revPhase});
}
// 刷新后能恢复的练习子页。自由挑战不持久化，挑战的子页一个都不在其中
const RESTORABLE_PHASES = ['home', 'quiz', 'answer', 'done'];
const isView = v => VIEWS_LIST.includes(v);

// 复习的子页：与练习同名的三页，判定页另存那次结果
const isRevPhase = p => p === 'quiz' || p === 'answer' || p === 'done';
const asRevLr = v => (v && typeof v === 'object' && v.kind === 'ans' && typeof v.ok === 'boolean' &&
  typeof v.typed === 'string') ? {kind: 'ans', ok: v.ok, typed: v.typed} : null;

// 复习的刷新续做：只有仍在统计视图、形状合法、词头过滤后非空时才回到复习。
// 判定页要靠 last 才能渲染那一题；last 无效就没有判定可显示，退回该题的答题页（都答完了就看结算）。
function restoreReview(s){
  if (view !== 'stats' || !isRevPhase(s.revPhase)) return;
  const raw = s.rev;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.keys)) return;
  const keys = raw.keys.map(k => canon(String(k))).filter(k => BY_WORD.has(k));
  if (!keys.length) return;
  const total = keys.length, i = Math.min(asCount(raw.i), total);
  const last = (typeof raw.last === 'string' && BY_WORD.has(canon(raw.last))) ? canon(raw.last) : null;
  const lr = asRevLr(raw.lr);
  let p = s.revPhase;
  if (p === 'answer' && (!last || !lr)) p = i < total ? 'quiz' : 'done';
  if (p !== 'done' && i >= total) p = 'done';
  rev = {keys, i, ok: Math.min(asCount(raw.ok), total), bad: Math.min(asCount(raw.bad), total), total,
    last: p === 'done' ? null : last, lr: p === 'answer' ? lr : null};
  revPhase = p;
}

function restoreSession(){
  const s = LS.g('kaishi-session', null);
  if (!s) return;
  const find = w => BY_WORD.get(w);
  if (Array.isArray(s.Q)) {
    Q = s.Q.map(([w, m]) => ({d: find(w), miss: m})).filter(x => x.d);
  } else {
    Q = [];
  }
  missed = (s.missed || []).map(find).filter(Boolean);
  total = s.total || Q.length; firstOk = s.firstOk || 0;
  roundSkip = s.skip || 0; roundRedo = s.redo || 0;
  lastCard = s.last ? (find(s.last) || null) : null; lastResult = s.lr || null;
  cur = Q[0] || null;
  const known = RESTORABLE_PHASES.includes(s.phase);
  phase = known ? s.phase : 'home';
  if (phase === 'answer' && !lastCard) phase = Q.length ? 'quiz' : 'done';
  if (phase === 'quiz' && !Q.length) phase = 'done';
  // 视图：新会话显式存了 view；旧会话只有 phase，按 phase 迁移（旧统计页 → 统计视图，
  // 挑战的子页不持久化，连同「从挑战返回」一起丢弃）
  if (isView(s.view)) view = s.view;
  else view = s.phase === 'stats' ? 'stats' : 'practice';
  if (view === 'challenge') chPhase = 'form';
  // 连练习子页都不认识的会话没有内容可恢复（例如旧版的 chdone）：回练习视图
  if (!known && s.phase !== 'stats') view = 'practice';
  // 复习是统计视图内的模式：视图不在统计时它的进度不恢复（复习本身没结束，只是人走开了）
  restoreReview(s);
}

// 进入「练习」时按会话状态挑子页：进行中回到当前题，已结算留在结算，否则看设置
function practiceSubView(){
  if (phase === 'quiz' || phase === 'answer') return Q.length ? 'quiz' : phase === 'answer' ? 'answer' : 'done';
  return phase;   // home / done 原样
}

// 切到某个顶级视图：离开旧视图时停止朗读与录音，换 view、把内容区滚回顶部，然后重绘
function gotoView(target){
  if (!isView(target) || target === view) return;
  // 离开视图时停止朗读与录音：走开的那一页不该继续出声
  stop();
  // 走开的这段时间里挑战可能已经到点：先结算，再决定这一屏显示什么
  if (target === 'challenge') chEndIfExpired();
  view = target;
  if (target === 'practice') {
    phase = practiceSubView();
    if (phase === 'quiz') cur = Q[0];
  }
  // 当前题是练习与挑战共用的指针：切回自由挑战时换回挑战自己的那一题，
  // 否则会拿着练习的当前题去显示与判题
  if (target === 'challenge' && chal && chal.cq.length) cur = chal.cq[0];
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
  if (view === 'challenge') return (CHALLENGE_PAGES[chPhase] || chFormHTML)(pool().length);
  return (PRACTICE_PAGES[phase] || homeHTML)();
}

// 当前显示的是答案页 / 答题页：练习、自由挑战与复习各一份，统计视图（复习模式之外）上都不成立
const atAnswer = () => inReview() ? revPhase === 'answer' : (view === 'challenge' ? chPhase === 'answer' : view === 'practice' && phase === 'answer');
const atQuiz = () => inReview() ? revPhase === 'quiz' : (view === 'challenge' ? chPhase === 'quiz' : view === 'practice' && phase === 'quiz');

// 判定页要显示的那张卡与那次结果：练习、自由挑战与复习各留一份，切视图互不覆盖
const cardShown = () => inReview() ? ((rev && rev.last) ? (BY_WORD.get(rev.last) || null) : null) : (view === 'challenge' && chal ? chal.card : lastCard);
const resultShown = () => inReview() ? (rev ? rev.lr : null) : (view === 'challenge' && chal ? chal.res : lastResult);

// 读屏播报：只报当前视图的判定结果、待复习数量的变化与视图切换，避免整块 main 重绘都进 live region
let announcedKey = null;
// 上一次播报时的待复习数量：null 表示还没播过（首次绘制只记基线，不播报）
let announcedDue = null;
// 这一次绘制要强制播报的文案（复习开始/结束）：由动作在 draw() 之前设置，draw() 用完即清
let liveOverride = null;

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
  if (d) cur = asCur(d);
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
  announcedKey = key;
  liveOverride = null;
  announcedDue = due;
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
  if (lb) return cycleLang();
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
    if (view === 'challenge') { chHome(); view = 'practice'; }
    phase = 'home';
    window.scrollTo(0, 0);
    draw();
  }
  else if (a === 'stats-clear') { askClear = true; draw(); }
  else if (a === 'stats-clear-cancel') { askClear = false; draw(); }
  else if (a === 'stats-clear-confirm') clearStatsNow();
  else if (a === 'stats-prev') { statsPage = Math.max(1, statsPage - 1); renderStatsList(); }
  else if (a === 'stats-next') { statsPage += 1; renderStatsList(); }
  else if (a === 'resume') { cur = Q[0]; phase = 'quiz'; draw(); }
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
  statsQuery = e.target.value; statsPage = 1; renderStatsList();
});
document.addEventListener('change', e => {
  const f = e.target.form;
  if (!f) return;
  if (f.id === 'ch-opts') {
    CH = chReadForm(f);
    LS.s(CH_KEY, CH);
    return draw();
  }
  if (f.id !== 'opts') return;
  S = {kanji: f.kanji.checked, maxRead: f.maxRead.checked, maxLen: f.maxLen.checked,
       order: f.order.value, count: +f.count.value, auto: f.auto.checked, roma: f.roma.value};
  LS.s('kaishi-set', S);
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
draw();
