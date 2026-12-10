// 录音播放与语音合成：播放序号、当前 Audio、预取集合与语音表都私有持有。
// 例句文本经 i18n 层的 senseSentence 取（语言相关的文本选择），不反向依赖视图。
// 依赖方向：工具层（plain）与文案层（senseSentence）；不碰共享状态与流程。
import {plain} from './util.js';
import {senseSentence} from './i18n.js';
import {LANG} from './state.js';
import {DECK_SET_ID} from './deck.js';

let seq = 0, curAudio = null;
export const stop = () => { seq++; if (curAudio) { curAudio.pause(); curAudio = null; } if ('speechSynthesis' in window) speechSynthesis.cancel(); };
const wait = ms => new Promise(r => setTimeout(r, ms));
// 录音地址：默认集仍是 assets/audio/<key>.mp3（字节不变）；命名集按当前集目录解析，
// 键本身已带 <set-id>/ 命名空间，不会与默认集串音。
const audioUrl = key => DECK_SET_ID === 'kaishi-1.5k'
  ? 'assets/audio/' + key + '.mp3'
  : 'assets/decks/' + DECK_SET_ID + '/audio/' + key + '.mp3';
// 播放一段录音：传义项数组（判定页）或索引里的首义项录音键（待复习清单）
export function playWord(r){
  return new Promise(res => {
    if (r[6] == null) return res(false);
    playKey(r[6]).then(res);
  });
}
export function playKey(key){
  return new Promise(res => {
    if (key == null) return res(false);
    const a = new Audio(audioUrl(key)); curAudio = a;
    a.onended = () => res(true); a.onerror = () => res(false);
    a.play().catch(() => res(false));
  });
}
// 预取：新题出现时先把首段录音拉进缓存，揭晓时再播就不用等网络。
// 首义项录音键来自轻量索引（deck.key），首屏不需要下载全量词表
const prefetched = new Set();
export function prefetchWord(d){
  if (!d || d.key == null) return;
  const src = audioUrl(d.key);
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
export const noJaVoice = () => !!voices.length && !pickVoice('ja');
// 语音表一直不填充时最多等 1.2s，超时按 utterance 的 lang 硬说
const whenVoices = () => new Promise(res => {
  if (voicesLoaded || !('speechSynthesis' in window)) return res();
  const t = setTimeout(res, 1200);
  voiceWaiters.push(() => { clearTimeout(t); res(); });
});
export function say(text, lang = 'ja-JP'){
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
export async function playSeq(card){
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
