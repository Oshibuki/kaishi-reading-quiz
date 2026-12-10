import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

/**
 * dist/ 过期时让整个测试套件直接失败。
 *
 * 判断逻辑放在 `dist-guard.py` 里（与构建脚本同语言，mtime 比较一行命令就能手工复现）；
 * 这里只是把它的退出码转成 Playwright 的 globalSetup 失败。
 */
export default function globalSetup(): void {
  // globalSetup 被 Playwright 按 CJS 加载，不能用 import.meta.url；用 __dirname
  const script = join(__dirname, 'dist-guard.py');
  execFileSync('python3', [script], { stdio: 'inherit' });
}
