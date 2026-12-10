// 主题与视觉风格：主题三态与视觉风格两态的读取（状态层持有）、data-ui-theme 组合、
// 主题色 meta、外观菜单里两组分段控件的选中态。只依赖状态层、文案层与工具层；不碰视图 HTML 与流程。
import {$} from './util.js';
import {ART, THEME, write} from './state.js';
import {msg, fmt} from './i18n.js';

// 主题组合挂在 body 上：documentElement 的旧 data-art 色值规则由清理工单再删，互不影响。
const DARK_QUERY = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const wantsDark = () => THEME === 'dark' || (THEME === 'system' && !!(DARK_QUERY && DARK_QUERY.matches));
// 菜单按钮的可读名称带上当前主题态，读屏能听出现在是哪一态
const THEME_NAME_KEY = {system:'themeOptSystem', light:'themeOptLight', dark:'themeOptDark'};

// 外观菜单的两组分段控件：选项的选中态就是 aria-checked，与单选语义一致。
// 委托入口留在选项自身（data-art-toggle / data-theme-toggle），值是目标取值而非「切到下一个」。
function markSegments(attr, value){
  const options = document.querySelectorAll('[' + attr + ']');
  for (const b of options) b.setAttribute('aria-checked', String(b.getAttribute(attr) === value));
}
// 主题色元信息取当前组合 computed --surface：单点权威在 CSS/令牌，外壳只写 JS 启动前的兜底值。
export function applyTheme(){
  const combo = ART + '-' + (wantsDark() ? 'dark' : 'light');
  document.body.setAttribute('data-ui-theme', combo);
  const meta = $('meta[name="theme-color"]');
  if (meta) {
    const surface = getComputedStyle(document.body).getPropertyValue('--surface').trim();
    if (surface) meta.setAttribute('content', surface);
  }
  markSegments('data-theme-toggle', THEME);
  // 菜单按钮的可读名称随当前主题变化，读屏能听出「现在是哪一态」
  const btn = $('#appearance-btn');
  if (btn) {
    btn.setAttribute('aria-label', fmt('appearanceState', {theme: msg(THEME_NAME_KEY[THEME])}));
  }
}
export function setTheme(theme){
  if (theme !== 'system' && theme !== 'light' && theme !== 'dark') return;
  write.theme(theme);
  applyTheme();
}
// 跟随系统态要在系统深浅变化时实时换色；手动固定态不受影响。
if (DARK_QUERY) {
  const onSchemeChange = () => { if (THEME === 'system') applyTheme(); };
  if (DARK_QUERY.addEventListener) DARK_QUERY.addEventListener('change', onSchemeChange);
  else if (DARK_QUERY.addListener) DARK_QUERY.addListener(onSchemeChange);
}
// 切换视觉风格：令牌随属性层叠，菜单里那组的选中态在这里同步
export function applyArt(){
  document.documentElement.setAttribute('data-art', ART);
  // 视觉风格是主题组合的一维：切风格时同步重算 body 上的四值组合。
  applyTheme();
  markSegments('data-art-toggle', ART);
}
export function setArt(art){
  if (art !== 'anime' && art !== 'paper') return;
  write.art(art);
  applyArt();
}
