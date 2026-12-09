// 词表访问：DECK / ALIASES 的唯一读取处，规范词头、按词头索引、筛选与出题顺序。
// 只依赖构建生成的数据模块；不读偏好、不写共享状态——筛选条件与掌握度查询由调用方传入。
import {DECK, ALIASES} from '../deck.js';

export {DECK, ALIASES};

// 统计与语言的解耦：键用规范词头，别名把已知异形词归并到同一词头。
// ALIASES 由构建从 build/merge.py 注入（唯一来源）；英文卡包原文放在 ew，这里再补一层数据驱动的别名。
export const canon = w => ALIASES[w] || w;
for (const d of DECK) if (d.ew && d.ew !== d.w) ALIASES[d.ew] = d.w;

// 按词头索引：复习队列、会话恢复与判定页当前卡都从这里取词条对象，保持引用不变。
export const BY_WORD = new Map(DECK.map(d => [d.w, d]));
export const byWord = w => BY_WORD.get(w) || null;

const KANJI = /[\u3400-\u9fff\uf900-\ufaff]/;

// Entry layout: DECK[i] = {w: headword, a: accepted readings, f: frequency, r: senses}
// sense r = [reading, meaning, pos, notes, sentence, sentenceMeaning, audioKey|null, freq]
export function pool(settings){
  return DECK.filter(d => (!settings.kanji || KANJI.test(d.w))
    && (!settings.maxRead || d.a.length <= 3)
    && (!settings.maxLen || [...d.w].length <= 4));
}

// 出题顺序：随机，或「优先未答对过的词，再按频率」。轮次练习与自由挑战共用。
// 掌握度查询由状态层传入，词表访问层不持有统计副本。
export function ordered(p, settings, wordRec){
  if (settings.order === 'rand') {
    for (let i = p.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [p[i], p[j]] = [p[j], p[i]]; }
  } else {
    p.sort((a, b) => (wordRec(a.w).ok - wordRec(b.w).ok) || a.f - b.f);
  }
  return p;
}
