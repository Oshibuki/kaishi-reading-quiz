import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.KAISHI_TEST_PORT ?? 4173);
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  // dist/ 过期时直接失败：npm test 有 pretest 兜底，但 `npx playwright test <file>`
  // 会绕过它，在不重建的情况下对着旧产物「验证」，把改动看成没生效。
  globalSetup: './tests/e2e/dist-guard.ts',
  testDir: './tests/e2e',
  // 页面从本地静态服务器加载外置资源（词表约 640 KB，录音按需请求），朗读计时器也偏慢，给足余量
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: 2,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    headless: true,
    // 页面首次访问会按浏览器语言选界面语言；固定成中文，避免依赖运行机器的系统语言。
    // 需要验证浏览器语言的用例在文件内用 test.use({ locale }) 覆盖。
    locale: 'zh-CN',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    // 服务 build/build.py site 生成的 dist/，测的就是当前模板产出的页面
    command: `node tests/e2e/static-server.js --port ${PORT} --root dist`,
    url: `${BASE_URL}/index.html`,
    // 端口已被占用时直接失败：复用旧服务器会让测试跑在过期产物上
    reuseExistingServer: false,
    timeout: 30_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
