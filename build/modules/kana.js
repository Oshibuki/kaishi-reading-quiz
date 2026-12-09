// 假名/罗马字纯函数：罗马字转写、编辑距离、差异分段、错误类型判定、最接近读音选择。
// 只依赖通用工具层的 hira / esc；不读共享状态，也不拼界面文案（那属于视图层）。
import {hira, esc} from './util.js';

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
export function toRomaji(kana){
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
export function editDistance(a, b){
  const m = b.length;
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= m; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[m];
}
export function diffOps(a, b){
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
export function diffSegments(ops){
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
export function diffSides(ops){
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
export function errType(left, right, before){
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
// 挑与输入编辑距离最近的受容读音；同距离取靠前的一条
export function closestReading(typed, d){
  const t = hira(typed || '');
  let best = d.a[0] || '', bestDist = Infinity;
  for (const r of d.a) {
    const dist = t ? editDistance(t, hira(r)) : 0;
    if (dist < bestDist) { bestDist = dist; best = r; }
  }
  return { raw: best, h: hira(best), dist: bestDist };
}
