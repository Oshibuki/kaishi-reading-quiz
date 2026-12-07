import { test, expect } from '@playwright/test';
import { openApp } from './helpers/app';

/**
 * 测试跑在 `build/build.py site` 生成的 `dist/` 上，而不是仓库根目录。
 *
 * 这组用例守住这条前提：页面是外链资源的小 HTML，静态服务器的根目录就是 `dist/`。
 * 一旦服务器退回仓库根目录（加载旧单文件页面），或者产物结构变了，这里先红。
 */
test.describe('被测页面是 dist/ 产物', () => {
  test('页面外链样式与模块脚本，文档里不含内联录音', async ({ page }) => {
    await openApp(page);

    const doc = await page.evaluate(() => {
      const script = document.querySelector('script[type="module"]');
      const sheet = document.querySelector('link[rel="stylesheet"]');
      return {
        html: document.documentElement.outerHTML,
        scriptSrc: script?.getAttribute('src') ?? null,
        sheetHref: sheet?.getAttribute('href') ?? null,
        inlineScripts: Array.from(document.querySelectorAll('script:not([src])')).length,
      };
    });

    expect(doc.scriptSrc, '页面应通过 <script type="module" src> 加载应用脚本').toMatch(/assets\/app\.js$/);
    expect(doc.sheetHref, '页面应通过 <link rel="stylesheet"> 加载样式').toMatch(/assets\/app\.css$/);
    expect(doc.inlineScripts, '页面不应再有内联脚本').toBe(0);
    expect(doc.html, '文档里不应内联 base64 录音').not.toContain('data:audio');
    expect(doc.html.length, '页面外壳应小于 100 KB').toBeLessThan(100 * 1024);
  });

  test('静态服务器只暴露 dist/：产物路径可访问，仓库源文件不可访问', async ({ page }) => {
    const asset = await page.request.get('/assets/app.js');
    expect(asset.status(), 'dist/assets/app.js 应可访问').toBe(200);

    const source = await page.request.get('/build/app.js');
    expect(source.status(), '静态服务器的根目录应是 dist/，不应暴露仓库源文件').toBe(404);
  });

  test('词表以 ES 模块提供：assets/deck.js 导出 DECK 与 ALIASES', async ({ page }) => {
    await openApp(page);

    const mod = await page.evaluate(async () => {
      const url = new URL('assets/deck.js', document.baseURI).href;
      const loaded = (await import(url)) as { DECK?: unknown[]; ALIASES?: unknown };
      return { deckLength: loaded.DECK?.length ?? 0, hasAliases: 'ALIASES' in loaded };
    });

    expect(mod.deckLength, 'deck.js 应导出全部词条').toBe(1476);
    expect(mod.hasAliases, 'deck.js 应导出 ALIASES').toBe(true);
  });

  test('页面外壳不缓存、录音可短暂缓存，预取才不会白下载', async ({ page }) => {
    const html = await page.request.get('/index.html');
    expect(html.headers()['cache-control'], '页面外壳每次都应新拿').toBe('no-store');

    const audio = await page.request.get('/assets/audio/0.mp3');
    expect(audio.status(), 'dist/assets/audio/0.mp3 应可访问').toBe(200);
    expect(audio.headers()['cache-control'], '录音应允许短暂缓存').toMatch(/max-age=\d+/);
  });
});
