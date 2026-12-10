// 界面文案与语言：I18N 双语文案表、查表与占位符替换、语言相关的词条文本选择
// （英文义项对齐），以及语言切换时外壳文案的应用。只依赖工具层与状态层的 LANG；
// 不碰主题属性、调度卡、音频与视图 HTML。
import {$, esc} from './util.js';
import {LANG, CONTENT_LANG, write} from './state.js';
import {CONTENT_LANGS} from './deck.js';

// 主题取值 → 文案键的唯一映射：界面文案与主题层都从这里取，避免两份手工副本（R1）
export const THEME_LABEL_KEY = {system: 'themeOptSystem', light: 'themeOptLight', dark: 'themeOptDark'};

// ---- 界面文案（I18N）：中文与英文两套，键名与语言无关
export const I18N = {
  zh: {
    title:'Kaishi 读音练习', h1:'读音练习', sub:'Kaishi 1.5k · 读音测试卡包',
    // 外观与语言菜单：一个按钮打开，里面三组单选分段控件（视觉风格 / 主题 / 界面语言）
    appearanceLabel:'外观与语言', appearanceArt:'视觉风格', appearanceTheme:'主题', appearanceLang:'界面语言',
    // 按钮的可读名称带上当前主题态（视觉上按钮只写「外观与语言」）
    appearanceState:'外观与语言，当前主题：{theme}',
    // 三组的分段选项文案：菜单里只写取值名，组名已经说了是哪一组
    artAnime:'二次元', artPaper:'纸墨',
    themeOptSystem:'跟随系统', themeOptLight:'浅色', themeOptDark:'深色',
    langZh:'中文', langEn:'English',
    // 顶级视图的导航项文案；navLabel 是导航条的读屏名字
    navLabel:'视图', navPractice:'练习', navStats:'统计', navChallenge:'自由挑战',
    deckPick:'练习集', deckSample:'（样本）',
    // 内容语言（与界面语言正交）：选项文案随界面语言本地化，选项本身只列该集支持的语种
    contentLangLabel:'内容语言', contentLangSC:'简体中文', contentLangTC:'繁体中文', contentLangEN:'英文',
    relLabel:'关系词', relSynonym:'关联词', relAntonym:'反义词',
    tallyNone:'尚未开始', tally:'累计 {n} 题 · 正确率 {p}%',
    howTitle:'怎么练',
    howStep1:'看到日语汉字词，输入它的读音，不用写意思。平假名、片假名都行，片假名会先转成平假名再判断。',
    howStep2:'回车提交；这个词的任一读音答对就算通过。',
    howStep3:'答完会列出全部读音、释义和例句；再按一次回车进入下一题。',
    howTip:'输入 {s} 跳过、{d} 本轮不再出现；进度会自动保存，刷新后可继续。',
    githubLink:'在 GitHub 上查看源码',
    githubLabel:'在 GitHub 上查看源码（在新标签页打开）',
    // 页脚「相关资源」槽位的可读名称；槽位内容由维护者后续添加，不在此编造链接
    footResources:'相关资源',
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
    // 续玩按钮只写动作；进度移到续玩卡正文（resumeProgress），不重复在按钮里
    resume:'继续上一轮',
    restartWarn:'放弃后这一轮的进度就没了，已答过的题不会计入统计；设置与词条范围保留。',
    restartConfirm:'确认放弃并重开', restartCancel:'取消',
    start:'开始 · {n} 题',
    // 设置页改版（#90）：标题、续玩卡、两张卡的分组名与摘要短文案
    setupTitle:'开始一轮练习',
    resumeCardTitle:'有一轮没做完',
    resumeProgress:'已完成 {done} / {total} 题',
    orderLabel:'顺序', countLabel:'题数',
    orderFreqShort:'未答对优先', orderRandShort:'随机', autoShort:'自动朗读',
    restartShort:'放弃并重开',
    progress:'已完成 {done} / {total}，剩余 {left}',
    quizPrompt:'打出读音（平假名或片假名），回车提交',
    readingLabel:'读音',
    readingPlaceholder:'平假名或片假名',
    submit:'提交',
    skip:'跳过（输入 s）',
    drop:'不再出现（输入 d）',
    backHome:'返回设置（进度会保留）',
    verdictOk:'答对了', verdictBad:'不对', verdictSkip:'已跳过',
    // 判定页补强（#104）：朱印与文字标签并存；朱印只作视觉强调，读屏由标签承担。
    sealOk:'正', sealBad:'誤', sealSkip:'跳',
    yourAnswerLabel:'你的答案：', correctAnswerLabel:'正确读音：',
    // 中文没有单复数：只放一份文案（术语表用「义项」，不用「释义」）
    readingsLabel:'正确读音：', senseCount:'共 {n} 个义项',
    // 判定页改版（#91）：例句独立区的标题与折叠开关、关系词卡片的空态。
    // 义项区只留读音/词性/义项数，例句全部搬到独立区，所以标题要报总条数。
    examplesTitle:'例句 · {n} 条', examplesMore:'展开另外 {n} 条',
    relAntonymEmpty:'这个词暂无反义词。',
    playReading:'播放读音', readSentence:'朗读例句',
    // 判定页纠错反馈：罗马字三态与「错在哪」
    romaLabel:'罗马字', romaOff:'关闭', romaWrong:'只在答错时', romaAlways:'总是显示',
    romaHint:'判定页是否显示罗马字读音。',
    // Nadeshiko 深链：把词头送到日语例句库，只在练习与复习的判定页、以及练习结算的错词里出现
    nadeLink:'在 Nadeshiko 看更多例句', nadeLinkShort:'更多例句 ↗',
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
    // 结算页改版（#92 §4.5）：首次答对率进度条、需要再看的词列表、你打的原文
    doneRate:'首次答对率 {p}%', doneMissedTitle:'需要再看的词 · {n} 个',
    doneMissedNote:'例句链接会在新标签页打开。', doneTyped:'你打的：{t}',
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
    // 复习结算（§4.7）：数字块下的一句去向说明
    reviewDoneNote:'答错的词会很快回到待复习清单。',
    // 待复习清单（P1）：按调度状态分四组，组名沿用 FSRS 的状态名；空组给一句占位
    reviewListHeading:'待复习清单', reviewGroupNew:'待复习', reviewGroupLearning:'学习中',
    reviewGroupReview:'已稳定', reviewGroupRelearning:'需重学', reviewGroupEmpty:'暂无',
    // 清单每行的到期标记：过去的天数向下取整，不足一天只说「已到期」
    reviewOverdueDays:'已到期 {n} 天', reviewDueNow:'已到期',
    reviewPlay:'播放读音',
    // 分片与全量词表都取不到：保留当前页，提示刷新重试（没有可点击的重试入口，不说「请重试」）
    dataErrorRetry:'词表加载失败，请刷新页面重试',
    practiceAgain:'再练一轮', backToSettings:'返回设置',
    statsTitle:'统计', statsAllTime:'累计', statsRound:'本轮',
    statsTotal:'累计题数', statsCorrect:'答对题数', statsAccuracy:'正确率',
    statsRoundTotal:'本轮题数', statsRoundFirstOk:'首次答对', statsRoundSkip:'跳过次数',
    statsRoundRedo:'错词重做次数',
    statsWord:'词条',
    // 词条掌握度（§4.6.4）：区块标题与默认页说明；「最近结果」列的文字徽章沿用 masteryOk/Bad
    statsMastery:'词条掌握度', statsTopN:'默认显示前 {n} 个词条',
    statsOk:'累计答对', statsBad:'累计答错', statsLast:'最近结果', statsStreak:'连续答对',
    masteryOk:'答对', masteryBad:'答错',
    statsSearch:'搜索词条', statsEmpty:'还没有统计数据。', statsNoMatch:'没有匹配的词条。',
    statsPrev:'上一页', statsNext:'下一页', statsPage:'第 {i} / {n} 页',
    statsClear:'清空统计', statsClearWarn:'清空后累计统计与词条掌握度都会归零，且无法恢复。当前题目、进度和设置不受影响。',
    statsClearConfirm:'确认清空', statsClearCancel:'取消',
    chLegend:'自由挑战', chLede:'连续出题，不设固定题数。至少设置一项结束条件，也可以随时结束；结果计入累计统计与词条掌握度，但不保存进度。',
    chCondTitle:'结束条件', chCondHint:'至少设置一项，也可以随时手动结束。',
    chCountOn:'题数达到', chCountEnd:'题结束', chTimeOn:'时长达到', chTimeEnd:'分钟后结束',
    chAccOn:'正确率达到', chAccEnd:'% 结束',
    chNeed:'至少设置一项结束条件。', chStart:'开始自由挑战', chEnd:'结束挑战',
    chProgress:'已答 {n} 题 · 答对 {k} 题', chRemaining:'剩余',
    chConditions:'结束条件：{list}', chCondCount:'{n} 题', chCondTime:'{n} 分钟', chCondAcc:'正确率 {p}%',
    chCondLeft:'结束条件：{list} · {left}', chLeftCount:'剩余 {n} 题', chLeftTime:'剩余 {t}', chCondNone:'无自动结束条件，只可手动结束。',
    chDoneTitle:'挑战结束',
    chReasonCount:'已答满 {n} 题，本次挑战结束。', chReasonTime:'时间到，本次挑战结束。',
    chReasonAcc:'正确率达到 {p}%，本次挑战结束。', chReasonManual:'已手动结束本次挑战。',
    chDoneTotal:'本次题数', chDoneOk:'答对', chDoneBad:'答错', chDoneSkip:'跳过',
    chDoneAcc:'正确率', chDoneElapsed:'用时', chAgain:'再来一次',
    chDoneNote:'结果已计入累计统计与词条掌握度，不保存进度。', chViewStats:'查看统计'
  },
  en: {
    title:'Kaishi Reading Practice', h1:'Reading Practice', sub:'Kaishi 1.5k · Reading quiz deck',
    appearanceLabel:'Appearance and language', appearanceArt:'Visual style', appearanceTheme:'Theme', appearanceLang:'Interface language',
    appearanceState:'Appearance and language, current theme: {theme}',
    artAnime:'Anime', artPaper:'Paper',
    themeOptSystem:'System', themeOptLight:'Light', themeOptDark:'Dark',
    langZh:'中文', langEn:'English',
    navLabel:'Views', navPractice:'Practice', navStats:'Stats', navChallenge:'Challenge',
    deckPick:'Deck', deckSample:' (sample)',
    contentLangLabel:'Content language', contentLangSC:'Simplified Chinese',
    contentLangTC:'Traditional Chinese', contentLangEN:'English',
    relLabel:'Related', relSynonym:'Related', relAntonym:'Opposite',
    tallyNone:'Not started', tally:'{n} answered · {p}% correct',
    howTitle:'How it works',
    howStep1:'Read the Japanese headword and type its reading — no meaning needed. Hiragana and katakana both work; katakana is converted to hiragana before checking.',
    howStep2:'Press Enter. Any accepted reading of the word counts as correct.',
    howStep3:'After each answer, every reading, meaning and example sentence is listed. Press Enter again for the next word.',
    howTip:'Type {s} to skip, or {d} to drop a word for this round. Progress is saved automatically, so a refresh picks up where you left off.',
    githubLink:'View source on GitHub',
    githubLabel:'View source on GitHub (opens in a new tab)',
    footResources:'Related resources',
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
    resume:'Resume last round',
    restartWarn:'This discards the progress of the current round; answered questions will not count towards stats. Settings and scope are kept.',
    restartConfirm:'Discard and start over', restartCancel:'Cancel',
    start:'Start · {n} questions',
    setupTitle:'Start a round',
    resumeCardTitle:'A round is unfinished',
    resumeProgress:'{done} of {total} questions done',
    orderLabel:'Order', countLabel:'Questions',
    orderFreqShort:'Least-answered first', orderRandShort:'Random', autoShort:'Auto-read',
    restartShort:'Start over',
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
    yourAnswerLabel:'Your answer: ', correctAnswerLabel:'Correct reading: ',
    readingsLabel:'Readings: ', senseCount:'{n} senses', senseOne:'{n} sense',
    examplesTitle:'Examples · {n}', examplesMore:'Show {n} more',
    relAntonymEmpty:'No antonyms for this word yet.',
    playReading:'Play reading', readSentence:'Read the sentence',
    romaLabel:'Romaji', romaOff:'Off', romaWrong:'Only when wrong', romaAlways:'Always',
    romaHint:'Whether the verdict page shows the romaji reading.',
    nadeLink:'More examples on Nadeshiko', nadeLinkShort:'More ↗',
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
    doneRate:'{p}% correct on the first try', doneMissedTitle:'Words to review · {n}',
    doneMissedNote:'Example links open in a new tab.', doneTyped:'You typed: {t}',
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
    // 复习结算（§4.7）：数字块下的一句去向说明
    reviewDoneNote:'Words you missed will be due for review again soon.',
    reviewListHeading:'Due for review', reviewGroupNew:'New', reviewGroupLearning:'Learning',
    reviewGroupReview:'Review', reviewGroupRelearning:'Relearning', reviewGroupEmpty:'None',
    reviewOverdueDays:'Overdue {n}d', reviewDueNow:'Due now',
    reviewPlay:'Play reading',
    // Both data paths failed: keep the page and ask the learner to refresh (no retry button)
    dataErrorRetry:'Failed to load the word list, refresh to retry',
    practiceAgain:'Practice again', backToSettings:'Back to settings',
    statsTitle:'Statistics', statsAllTime:'All time', statsRound:'This round',
    statsTotal:'Questions answered', statsCorrect:'Correct answers', statsAccuracy:'Accuracy',
    statsRoundTotal:'Questions this round', statsRoundFirstOk:'First-try correct',
    statsRoundSkip:'Skips', statsRoundRedo:'Redo attempts',
    statsWord:'Word',
    // 词条掌握度（§4.6.4）：区块标题与默认页说明；「最近结果」列的文字徽章沿用 masteryOk/Bad
    statsMastery:'Word mastery', statsTopN:'Showing the first {n} words',
    statsOk:'Correct', statsBad:'Wrong', statsLast:'Last result', statsStreak:'Streak',
    masteryOk:'Correct', masteryBad:'Wrong',
    statsSearch:'Search words', statsEmpty:'No stats yet.', statsNoMatch:'No matching words.',
    statsPrev:'Previous', statsNext:'Next', statsPage:'Page {i} of {n}',
    statsClear:'Clear stats', statsClearWarn:'This sets the all-time totals and every word mastery back to zero and cannot be undone. Your current question, progress and settings stay as they are.',
    statsClearConfirm:'Clear everything', statsClearCancel:'Cancel',
    chLegend:'Free challenge', chLede:'Questions keep coming; there is no fixed length. Set at least one way to finish, and you can end the challenge whenever you like. Results count towards your all-time stats and word mastery, but progress is not saved.',
    chCondTitle:'Ways to finish', chCondHint:'Set at least one way to finish — you can also end the challenge manually at any time.',
    chCountOn:'Stop after', chCountEnd:'questions', chTimeOn:'Stop after', chTimeEnd:'minutes',
    chAccOn:'Stop at', chAccEnd:'% accuracy',
    chNeed:'Set at least one way to finish.', chStart:'Start free challenge', chEnd:'End challenge',
    chProgress:'Answered {n} · correct {k}', chRemaining:'Left',
    chConditions:'Ends at: {list}', chCondCount:'{n} questions', chCondTime:'{n} min', chCondAcc:'{p}% accuracy',
    chCondLeft:'Ends at: {list} · {left}', chLeftCount:'{n} left', chLeftTime:'{t} left', chCondNone:'No automatic end — end it manually.',
    chDoneTitle:'Challenge complete',
    chReasonCount:'Reached {n} questions.', chReasonTime:'Time is up.',
    chReasonAcc:'Reached {p}% accuracy.', chReasonManual:'You ended the challenge.',
    chDoneTotal:'Questions', chDoneOk:'Correct', chDoneBad:'Wrong', chDoneSkip:'Skipped',
    chDoneAcc:'Accuracy', chDoneElapsed:'Time taken', chAgain:'Try again',
    chDoneNote:'Results count towards your all-time stats and word mastery. Progress is not saved.', chViewStats:'View stats'
  }
};

// ---- 内容语言（spec #79 / ticket #85）：释义语种与界面语言正交。
// 每个练习集按构建期声明的 CONTENT_LANGS 支持若干语种（简体中文 / 繁体中文 / 英文）；
// 请求的语种不在声明里时降级到第一可用语种（ADR-0013 的文档记录取舍），
// 默认集保持英文优先、缺失显示 — 且不回退中文的旧行为。
export const contentLangs = () => CONTENT_LANGS;
export const contentLang = () => CONTENT_LANG;
export const contentLangOf = lang => CONTENT_LANGS.includes(lang) ? lang : (CONTENT_LANGS[0] || 'zh-CN');
// 内容语言选项的界面文案：简/繁/英三枚键，随界面语言本地化
export const contentLangOption = lang => msg({
  'zh-CN': 'contentLangSC', 'zh-TW': 'contentLangTC', en: 'contentLangEN',
}[lang] || 'contentLangSC');
// 切换内容语言：只接受当前集声明支持的语种（等于当前值也照写，落盘显式选择标记），随后由调用方重绘
export function setContentLang(lang){
  write.contentLang(contentLangOf(lang));
}

// ---- 英文义项对齐：英文牌组的义项按读音对齐到中文义项，对不上时退回同下标
export const DASH = '—';
const normReading = s => String(s == null ? '' : s).replace(/<[^>]*>/g, '').replace(/\s/g, '');
export const senseEn = (d, k) => {
  const list = d.e || [];
  if (!list.length) return null;
  const key = normReading(d.r[k] && d.r[k][0]);
  const byReading = key && list.find(s => normReading(s.reading) === key);
  return byReading || list[k] || null;
};
// 义项文本按内容语言选择：英文走英文牌组的 e；简体取元组第 1 项；
// 繁体取第 8/9 项（构建期影射的 meaningTC / exampleTranslationTC，缺失回退简体）
export const senseMeaning = (d, k) => {
  if (CONTENT_LANG === 'en') return ((senseEn(d, k) || {}).meaning || '');
  const r = d.r[k];
  return (CONTENT_LANG === 'zh-TW' && r[8]) ? r[8] : r[1];
};
export const senseNotes = (d, k) => (CONTENT_LANG === 'en' ? ((senseEn(d, k) || {}).notes || '') : d.r[k][3]);
export const senseSentenceMeaning = (d, k) => {
  if (CONTENT_LANG === 'en') return ((senseEn(d, k) || {}).sentenceMeaning || '');
  const r = d.r[k];
  return (CONTENT_LANG === 'zh-TW' && r[9]) ? r[9] : r[5];
};
export const senseSentence = (d, k) => (CONTENT_LANG === 'en' ? ((senseEn(d, k) || {}).sentence || '') : d.r[k][4]);
export const sensePos = (d, k) => (CONTENT_LANG === 'en' ? '' : d.r[k][2]);
// 词头与例句的来源按内容语言选择：英文内容优先英文牌组的 ew，缺失时留空不回退中文
export const headText = d => (CONTENT_LANG === 'en' && d.ew) ? d.ew : d.w;

// ---- 文案查表：msg 取一条，fmt 再替换 {name} 占位符
export const msg = k => (I18N[LANG] && I18N[LANG][k] !== undefined) ? I18N[LANG][k] : k;
export const fmt = (k, vars) => {
  let s = msg(k);
  for (const name in (vars || {})) s = s.split('{' + name + '}').join(String(vars[name]));
  return s;
};
// 单复数文案：中文没有单复数，表里只留复数键；有单数键的语言（英文）按 n 选择
export const countText = (oneKey, manyKey, n) =>
  fmt(n === 1 && I18N[LANG][oneKey] !== undefined ? oneKey : manyKey, {n});

// 导航项的文案键与视图名的对应关系（与界面语言无关）；渲染层据此重绘导航条
export const NAV_KEY = {practice: 'navPractice', stats: 'navStats', challenge: 'navChallenge'};

// 导航条的重绘在渲染层（render.js 的 renderNav）：它读状态里的当前视图，
// 属于「状态 → DOM」的编排，不属于文案查表。
// 语言切换时外壳文案的应用：document 标题、页首、页脚与语言按钮。
// 视觉风格按钮的同步由调用方在之后applyArt（主题模块），避免文案层依赖主题层。
export function applyLang(){
  document.documentElement.lang = LANG === 'en' ? 'en' : 'zh-CN';
  document.title = msg('title');
  $('#title').textContent = msg('h1');
  $('#sub').textContent = msg('sub');
  const pickLabel = $('#deck-pick-label');
  if (pickLabel) pickLabel.textContent = msg('deckPick');
  // 内容语言选择器的标签随界面语言本地化；选项内容由渲染层按声明重绘
  const clLabel = $('#content-pick-label');
  if (clLabel) clLabel.textContent = msg('contentLangLabel');
  // 外观与语言菜单：按钮名、三组组名与九个选项文案都跟随界面语言。
  // 选项的选中态由主题层与流程层写入 aria-checked，这里只管文字。
  const appearanceBtn = $('#appearance-btn');
  if (appearanceBtn) appearanceBtn.textContent = msg('appearanceLabel');
  // 菜单容器自身也是可读名称的来源：它不在按钮内部，光改按钮文字不会更新它
  const appearanceMenu = $('#appearance-menu');
  if (appearanceMenu) appearanceMenu.setAttribute('aria-label', msg('appearanceLabel'));
  const segLabels = {art: 'appearanceArt', theme: 'appearanceTheme', lang: 'appearanceLang'};
  for (const group in segLabels) {
    const el = $('#seg-' + group + '-label');
    if (el) el.textContent = msg(segLabels[group]);
  }
  // 三组选项：视觉风格两态、主题三态、界面语言两态
  const segText = {
    'data-art-toggle': {anime: 'artAnime', paper: 'artPaper'},
    'data-theme-toggle': THEME_LABEL_KEY,
    'data-lang-toggle': {zh: 'langZh', en: 'langEn'},
  };
  for (const attr in segText) {
    for (const b of document.querySelectorAll('[' + attr + ']')) {
      const key = segText[attr][b.getAttribute(attr)];
      if (key) b.textContent = msg(key);
    }
  }
  // 当前界面语言的两态按钮：可读名称说明「现在是哪种语言」，选中态即该语言的选项
  for (const b of document.querySelectorAll('[data-lang-toggle]')) {
    const isCurrent = b.getAttribute('data-lang-toggle') === LANG;
    b.setAttribute('aria-checked', String(isCurrent));
  }
  // 页脚在 #app 之外，切视图不会重绘它；语言切换时在这里单独更新
  const gh = $('#gh-link'), ghText = $('#gh-text');
  gh.setAttribute('aria-label', msg('githubLabel'));
  ghText.textContent = msg('githubLink');
  // 「相关资源」槽位的可读名称也随界面语言走（槽位本身保持为空）
  const footRes = document.querySelector('.foot-res');
  if (footRes) footRes.setAttribute('aria-label', msg('footResources'));
  // 导航条文案由渲染层的 draw() 重绘（renderNav 在此调用会形成 i18n ↔ render 环）
}

// 切换语言：只动语言偏好与外壳文案；重绘当前视图由调用方（流程层）随后执行
export function setLang(lang){
  if (lang !== 'zh' && lang !== 'en') return;
  if (lang !== LANG) write.lang(lang);
  applyLang();
}
