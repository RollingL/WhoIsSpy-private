import { execSync } from "node:child_process";

/** 集成测试针对真实构建产物运行：先构建一次 */
export default function setup(): void {
  if (process.env.SKIP_BUILD) return;
  execSync("npx vite build", { stdio: "inherit" });
}
