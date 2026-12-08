import type { Art } from './app';

/**
 * 四主题验收的共用口径：组合身份、契约 §3.2 的修正后色值与 WCAG 对比工具。
 * 只描述用户可见的浏览器 rgb 值，不含令牌名或实现细节；五个四主题 spec 共用此一份。
 */
export type Combo = 'anime-light' | 'paper-light' | 'anime-dark' | 'paper-dark';
export type Theme = 'system' | 'light' | 'dark';
export type Scheme = 'light' | 'dark';
export type Case = { combo: Combo; art: Art; theme: Theme; scheme: Scheme };

/** 显式 light/dark 与系统偏好相反，证明手动固定优先于系统。 */
export const CASES: Case[] = [
  { combo: 'anime-light', art: 'anime', theme: 'light', scheme: 'dark' },
  { combo: 'paper-light', art: 'paper', theme: 'light', scheme: 'light' },
  { combo: 'anime-dark', art: 'anime', theme: 'dark', scheme: 'light' },
  { combo: 'paper-dark', art: 'paper', theme: 'dark', scheme: 'dark' },
];

/** 契约 §3.2 修正后的角色色；断言用浏览器实际算出的 rgb 值，中文消息带实际值。 */
export type FourThemeColors = {
  bg: string;
  ink: string;
  soft: string;
  primary: string;
  onPrimary: string;
  /** 弱描边（--outline-variant）；控件边界（--outline）另取 soft，满足 ADR-0006 的 3.2:1 底线。 */
  outline: string;
  card: string;
  /** 题面色块；纸墨组合不设。 */
  headBlock?: string;
};

export const COLORS: Record<Combo, FourThemeColors> = {
  'anime-light': {
    bg: 'rgb(253, 244, 247)', ink: 'rgb(42, 26, 36)', soft: 'rgb(121, 108, 115)',
    primary: 'rgb(204, 49, 103)', onPrimary: 'rgb(255, 243, 247)',
    outline: 'rgb(232, 213, 222)', card: 'rgb(255, 255, 255)',
    headBlock: 'rgb(204, 49, 103)',
  },
  'paper-light': {
    bg: 'rgb(250, 247, 240)', ink: 'rgb(26, 26, 26)', soft: 'rgb(118, 111, 101)',
    primary: 'rgb(184, 52, 31)', onPrimary: 'rgb(255, 255, 255)',
    outline: 'rgb(224, 217, 200)', card: 'rgb(255, 255, 255)',
  },
  'anime-dark': {
    bg: 'rgb(20, 18, 43)', ink: 'rgb(242, 236, 250)', soft: 'rgb(147, 138, 168)',
    primary: 'rgb(240, 98, 156)', onPrimary: 'rgb(26, 16, 48)',
    outline: 'rgb(46, 42, 72)', card: 'rgb(30, 27, 56)',
    headBlock: 'rgb(240, 98, 156)',
  },
  'paper-dark': {
    bg: 'rgb(27, 25, 23)', ink: 'rgb(242, 237, 228)', soft: 'rgb(146, 139, 127)',
    primary: 'rgb(218, 90, 68)', onPrimary: 'rgb(27, 25, 23)',
    outline: 'rgb(58, 53, 46)', card: 'rgb(38, 35, 31)',
  },
};

/** 从 rgb(...) 取亮度，按 WCAG 2.1 算对比比；只依赖页面实际算出的颜色。 */
export function lum(rgb: string): number {
  const m = rgb.match(/\d+/g);
  if (!m || m.length < 3) throw new Error(`无法解析颜色：${rgb}`);
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(+m[0]) + 0.7152 * lin(+m[1]) + 0.0722 * lin(+m[2]);
}

export function contrast(a: string, b: string): number {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
