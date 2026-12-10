// 入口：事件委托与三个开关（语言/风格/主题）的编排。
// 渲染在 modules/render.js，流程控制在 modules/flow.js；入口只做路由，不含视图、状态机或数据加载逻辑。
import {$} from './modules/util.js';
import {view, ART} from './modules/state.js';
import {cycleLang as cycleLangText, setContentLang} from './modules/i18n.js';
import {applyArt, setArt, cycleTheme} from './modules/theme.js';
import {draw, liveText} from './modules/render.js';
import {onAct, onSubmitQuiz, onStatsSearch, onChallengeForm, onSettingsForm,
  onKeydown, onVisible, gotoView, chEndIfExpired, boot, switchDeck} from './modules/flow.js';

// ---- events：委托到流程模块；挑战过期守卫在委托最前面统一拦下
document.addEventListener('click', e => {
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
  const vb = e.target.closest('[data-view]');
  if (vb) return gotoView(vb.dataset.view);
  const b = e.target.closest('[data-act]');
  if (b) return onAct(b.dataset.act, b);
});
document.addEventListener('submit', e => {
  if (e.target.id === 'qf') {
    e.preventDefault();
    if (view === 'challenge' && chEndIfExpired()) return;
    onSubmitQuiz();
  }
  else e.preventDefault();
});
document.addEventListener('input', e => {
  if (view === 'challenge' && chEndIfExpired()) return;
  if (e.target.id !== 'stats-search') return;
  onStatsSearch(e.target.value);
});
document.addEventListener('change', e => {
  const sel = e.target.closest('[data-deck-select]');
  if (sel) { switchDeck(sel.value); return; }
  const cl = e.target.closest('[data-content-lang-select]');
  if (cl) {
    // 内容语言与界面语言正交：只动释义语种，重绘当前视图并保留正在输入的内容
    setContentLang(cl.value);
    draw();
    const typed = $('#in') ? $('#in').value : null;
    if (typed) { const i = $('#in'); if (i) { i.value = typed; i.focus(); } }
    return;
  }
  const f = e.target.form;
  if (!f) return;
  if (f.id === 'ch-opts') return onChallengeForm(f);
  if (f.id !== 'opts') return;
  onSettingsForm(f);
});
document.addEventListener('keydown', onKeydown);
document.addEventListener('visibilitychange', onVisible);

// ---- 启动：先清空启动标记（每次导航都执行，避免读到上一次的旧值），
// 再由 boot() 在首帧渲染后置为 1；浏览器测试据此等待，不依赖「内容区非空」的中间态。
document.documentElement.dataset.booted = '';
boot();
