import { execSync } from "node:child_process";

/** 集成测试针对真实构建产物运行：先构建一次 */
export default function setup(): void {
  if (process.env.SKIP_BUILD) return;
  // 明确使用生产模式构建（测试运行器会把 NODE_ENV 设为 test，导致打进 React 开发版）
  execSync("npx vite build", { stdio: "inherit", env: { ...process.env, NODE_ENV: "production" } });
}
