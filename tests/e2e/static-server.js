#!/usr/bin/env node
'use strict';
/**
 * 只读静态文件服务器，供 Playwright 加载 `build/build.py site` 生成的 dist/ 站点。
 *
 * 为什么要服务器而不是 file://：站点是 ES 模块（`import` 需要 http 源），
 * 而且浏览器里 file:// 页面的 localStorage 行为不可靠——本页把设置、统计和进度
 * 都存在 localStorage 里，测试需要预置这些值。用 http://127.0.0.1 源两者都稳。
 *
 * 用法：node tests/e2e/static-server.js --port 4173 --root dist
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const port = Number(process.env.KAISHI_TEST_PORT ?? arg('port', '4173'));
const root = path.resolve(arg('root', '.'));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
};

/**
 * 页面外壳与脚本每次都要新拿，录音则允许短暂缓存：
 * 页面会预取下一题首段录音，若录音也 no-store，预取就只是多下载一遍。
 */
function cacheControl(file) {
  return path.extname(file) === '.mp3' ? 'public, max-age=60' : 'no-store';
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const file = path.resolve(root, rel);
  if (!file.startsWith(root + path.sep) && file !== root) {
    res.writeHead(403).end('forbidden');
    return;
  }
  fs.readFile(file, (err, body) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end(`not found: ${rel}`);
      return;
    }
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
      'cache-control': cacheControl(file),
      'content-length': body.length,
    });
    res.end(body);
  });
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`static server: http://127.0.0.1:${port}/ (root ${root})\n`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
