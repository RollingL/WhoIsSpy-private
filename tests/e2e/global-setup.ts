import { execSync } from "node:child_process";

export default function setup(): void {
  if (!process.env.SKIP_BUILD) execSync("npx vite build", { stdio: "inherit" });
}
