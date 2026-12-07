import { test, expect } from '@playwright/test';
import { expectHome, openApp } from './helpers/app';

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

test.describe('调度器随站点本地提供，断网可用', () => {
  test('页面 import 到 vendor 的 FSRS 模块，并能建出第一张调度卡', async ({ page }) => {
    // 只放行本机静态服务器：任何外部请求都被拦下并记账，模拟断网
    const blocked: string[] = [];
    await page.route('**/*', async (route) => {
      const host = new URL(route.request().url()).hostname;
      if (host === '127.0.0.1' || host === 'localhost') {
        await route.continue();
        return;
      }
      blocked.push(route.request().url());
      await route.abort();
    });

    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    const vendorStatuses: number[] = [];
    page.on('response', (response) => {
      if (response.url().endsWith('/assets/vendor/fsrs.esm.js')) {
        vendorStatuses.push(response.status());
      }
    });

    await openApp(page);
    await expectHome(page);

    expect(vendorStatuses.length, '页面脚本应以相对路径请求 assets/vendor/fsrs.esm.js').toBeGreaterThan(0);
    expect(vendorStatuses.filter((s) => s !== 200), '调度器应从本地产物取到，状态码 200').toEqual([]);
    expect(blocked, '断网加载不应发出任何外部请求').toEqual([]);
    expect(errors, '页面不应出现模块解析或运行错误').toEqual([]);

    const scheduler = await page.evaluate(async () => {
      const url = new URL('assets/vendor/fsrs.esm.js', document.baseURI).href;
      const mod = (await import(url)) as {
        fsrs?: (params: unknown) => {
          next: (card: unknown, now: Date, rating: number) => { card: { due: Date } };
        };
        generatorParameters?: (params: unknown) => unknown;
        createEmptyCard?: (now: Date) => { due: Date; state: number };
        Rating?: { Again: number };
        State?: { New: number };
      };
      const now = new Date('2026-12-08T00:00:00.000Z');
      const card = mod.createEmptyCard!(now);
      const engine = mod.fsrs!(mod.generatorParameters!({ enable_fuzz: false }));
      const next = engine.next(card, now, mod.Rating!.Again).card;

      return {
        exported: ['fsrs', 'generatorParameters', 'createEmptyCard', 'Rating', 'State'].filter(
          (name) => name in mod,
        ),
        newState: mod.State!.New,
        againRating: mod.Rating!.Again,
        cardState: card.state,
        cardDue: card.due.toISOString(),
        nextDue: next.due.toISOString(),
      };
    });

    expect(scheduler.exported, 'vendor 模块应导出页面要用的五个入口').toEqual([
      'fsrs',
      'generatorParameters',
      'createEmptyCard',
      'Rating',
      'State',
    ]);
    expect(scheduler.newState, 'FSRS 的 New 状态应为 0').toBe(0);
    expect(scheduler.cardState, '新建的卡应处于 New 状态').toBe(scheduler.newState);
    expect(scheduler.againRating, '评分的 Again 档应为 1').toBe(1);
    expect(scheduler.cardDue, '空卡的到期时间应是建卡时刻').toBe('2026-12-08T00:00:00.000Z');
    expect(scheduler.nextDue, '按 Again 评分后应算出一个有效的下次到期时间').not.toBe(
      scheduler.cardDue,
    );
  });
});
