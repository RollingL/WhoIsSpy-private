import { defineConfig, devices } from "@playwright/test";

/**
 * 端到端测试：真实浏览器 + 真实本地 Worker。
 * 每个测试用例启动一个独立的本地服务（见 tests/e2e/fixtures.ts），互不干扰。
 *
 * 默认在 Chromium 中以 iPhone / Android 的屏幕尺寸、触摸与 UA 运行。
 * 本机装有 WebKit 时可加 PW_WEBKIT=1 额外跑 Safari 内核（npx playwright install webkit）。
 * 注意：这些都不能代替真实 iPhone 上的测试，见 docs/IPHONE_CHECKLIST.md。
 */
const iphone = { ...devices["iPhone 14"], defaultBrowserType: "chromium" as const };

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 8_000 },
  reporter: [["list"]],
  use: { trace: "off", locale: "zh-CN", serviceWorkers: "allow" },
  projects: [
    { name: "iphone", use: iphone },
    { name: "android", use: devices["Pixel 7"], grep: /@smoke/ },
    ...(process.env.PW_WEBKIT
      ? [{ name: "webkit-iphone", use: devices["iPhone 14"], grep: /@smoke/ }]
      : []),
  ],
});
