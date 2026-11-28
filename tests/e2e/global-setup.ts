import { execSync } from "node:child_process";

export default function setup(): void {
  if (!process.env.SKIP_BUILD) // 明确使用生产模式构建（测试运行器会把 NODE_ENV 设为 test，导致打进 React 开发版）
  execSync("npx vite build", { stdio: "inherit", env: { ...process.env, NODE_ENV: "production" } });
}
