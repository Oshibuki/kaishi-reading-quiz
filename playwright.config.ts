import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.KAISHI_TEST_PORT ?? 4173);
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './tests/e2e',
  // 生成页把词表与录音都内嵌在一个文件里，加载与朗读计时器都偏慢，给足余量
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
    command: `node tests/e2e/static-server.js --port ${PORT} --root .`,
    url: `${BASE_URL}/index.html`,
    reuseExistingServer: true,
    timeout: 30_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
