// 入口：事件委托、外观与语言菜单的开合，以及三组直接选择（语言/风格/主题）的编排。
// 渲染在 modules/render.js，流程控制在 modules/flow.js；入口只做路由，不含视图、状态机或数据加载逻辑。
import {$} from './modules/util.js';
import {view, LANG} from './modules/state.js';
import {setLang, setContentLang} from './modules/i18n.js';
import {applyArt, setArt, setTheme} from './modules/theme.js';
import {draw, liveText} from './modules/render.js';
import {onAct, onSubmitQuiz, onStatsSearch, onChallengeForm, onSettingsForm,
  onKeydown, onVisible, gotoView, chEndIfExpired, boot, switchDeck} from './modules/flow.js';

// ---- 外观与语言菜单：开合只改外壳上的 hidden 与 aria-expanded，不重绘视图。
// 菜单里的三组是单选分段控件，选中态由主题层 / 文案层写 aria-checked。
function toggleAppearance(btn){
  const menu = $('#appearance-menu');
  if (!menu) return;
  const open = menu.hasAttribute('hidden');
  if (open) menu.removeAttribute('hidden');
  else menu.setAttribute('hidden', '');
  btn.setAttribute('aria-expanded', String(open));
}
function closeAppearance(){
  const menu = $('#appearance-menu');
  if (!menu || menu.hasAttribute('hidden')) return;
  menu.setAttribute('hidden', '');
  const btn = $('#appearance-btn');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

// ---- events：委托到流程模块；挑战过期守卫在委托最前面统一拦下
document.addEventListener('click', e => {
  if (view === 'challenge' && chEndIfExpired()) return;
  // 外观与语言菜单：一枚按钮开关，三组分段控件都是直接选择（不再是点按循环）。
  // 委托入口保留在选项自身，值是目标取值，所以同一次点击既选态也关菜单。
  const menuBtn = e.target.closest('#appearance-btn');
  if (menuBtn) return toggleAppearance(menuBtn);
  const tb = e.target.closest('[data-theme-toggle]');
  if (tb) { setTheme(tb.getAttribute('data-theme-toggle')); return closeAppearance(); }
  const ab = e.target.closest('[data-art-toggle]');
  if (ab) { setArt(ab.getAttribute('data-art-toggle')); return closeAppearance(); }
  const lb = e.target.closest('[data-lang-toggle]');
  if (lb) {
    const next = lb.getAttribute('data-lang-toggle');
    if (next !== LANG) {
      setLang(next);
      applyArt();
      const typed = $('#in') ? $('#in').value : null;
      draw();
      const live = $('#live');
      if (live && live.textContent) live.textContent = liveText();
      if (typed) { const i = $('#in'); if (i) { i.value = typed; i.focus(); } }
    }
    return closeAppearance();
  }
  // 点菜单外部或按 Esc 收起菜单（菜单是页面内的浮层，不是模态框）
  if (!e.target.closest('#appearance-menu')) closeAppearance();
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
document.addEventListener('keydown', e => {
  // Esc 收起外观菜单；菜单收起时不影响答题页的 Enter 快捷键
  if (e.key === 'Escape') closeAppearance();
  onKeydown(e);
});
document.addEventListener('visibilitychange', onVisible);

// ---- 启动：先清空启动标记（每次导航都执行，避免读到上一次的旧值），
// 再由 boot() 在首帧渲染后置为 1；浏览器测试据此等待，不依赖「内容区非空」的中间态。
document.documentElement.dataset.booted = '';
boot();
