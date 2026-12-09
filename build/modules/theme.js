// 主题与视觉风格：主题三态与视觉风格两态的读取（状态层持有）、data-ui-theme 组合、
// 主题色 meta、主题开关图标与名称键表。只依赖状态层、文案层与工具层；不碰视图 HTML 与流程。
import {$} from './util.js';
import {ART, THEME, write} from './state.js';
import {msg} from './i18n.js';

// 主题组合挂在 body 上：documentElement 的旧 data-art 色值规则由清理工单再删，互不影响。
const DARK_QUERY = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const wantsDark = () => THEME === 'dark' || (THEME === 'system' && !!(DARK_QUERY && DARK_QUERY.matches));
// 主题开关的图标与可读名称：跟随系统用显示器、浅色用太阳、深色用月亮
const THEME_ICON = {
  system:'<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
  light:'<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/></svg>',
  dark:'<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>'
};
const THEME_NAME_KEY = {system:'themeSystem', light:'themeLight', dark:'themeDark'};
// title 描述「下一次点击会切到哪态」，因此按当前态映射到下一态的提示文案
const THEME_NEXT_KEY = {system:'themeNextLight', light:'themeNextDark', dark:'themeNextSystem'};
const THEME_ORDER = ['system', 'light', 'dark'];
// 主题色元信息取当前组合 computed --surface：单点权威在 CSS/令牌，外壳只写 JS 启动前的兜底值。
export function applyTheme(){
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
export function setTheme(theme){
  if (theme !== 'system' && theme !== 'light' && theme !== 'dark') return;
  write.theme(theme);
  applyTheme();
}
export function cycleTheme(){
  setTheme(THEME_ORDER[(THEME_ORDER.indexOf(THEME) + 1) % THEME_ORDER.length]);
}
// 跟随系统态要在系统深浅变化时实时换色；手动固定态不受影响。
if (DARK_QUERY) {
  const onSchemeChange = () => { if (THEME === 'system') applyTheme(); };
  if (DARK_QUERY.addEventListener) DARK_QUERY.addEventListener('change', onSchemeChange);
  else if (DARK_QUERY.addListener) DARK_QUERY.addListener(onSchemeChange);
}
// 切换视觉风格：令牌随属性层叠，图标按钮的可读名称与提示在这里同步
export function applyArt(){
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
export function setArt(art){
  if (art !== 'anime' && art !== 'paper') return;
  write.art(art);
  applyArt();
}
