// 与状态无关的通用工具：DOM 查询、转义、localStorage 读写、文本清理、假名归一化、时间格式。
// 不读偏好、不写共享状态、不拼界面文案；只被入口与其它模块引用。
export const $ = s => document.querySelector(s);
export const esc = s => s.replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
export const LS = {
  g(k, d){ try { return JSON.parse(localStorage.getItem(k)) ?? d } catch(e){ return d } },
  s(k, v){ try { localStorage.setItem(k, JSON.stringify(v)) } catch(e){} }
};
export const plain = s => { const tpl = document.createElement('template'); tpl.innerHTML = s.replace(/<br>/g, ' '); return tpl.content.textContent.trim(); };
// katakana -> hiragana, full-width normalisation, drop spaces: makes "シタ", "した" and "ｼﾀ" equivalent
export const hira = s => s.normalize('NFKC').replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 96)).replace(/\s/g, '');
// 假名 ruby 标注（#93）：假名标在汉字上方，<rp> 给不支持 ruby 的环境留退化括号。
// 与判定页题头的 ruby 同一形态：词头含汉字且读音与之不同才加，纯假名重复标注没有意义。
const KANJI_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
export const rubyHTML = (base, reading) =>
  !KANJI_RE.test(base) || !reading || reading === base
    ? esc(base)
    : `<ruby>${esc(base)}<rp>(</rp><rt>${esc(reading)}</rt><rp>)</rp></ruby>`;
// 时间显示成 mm:ss：与界面语言无关，切换语言时也不会变样
export function mmss(ms){
  const s = Math.max(0, Math.ceil(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
