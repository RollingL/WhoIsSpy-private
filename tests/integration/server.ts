/** 启动一个真实的本地 Worker（wrangler dev + workerd），每个测试一个独立实例与存储目录 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Timings } from "../../src/game/config";

export const FAST: Partial<Timings> = {
  countdown: 300,
  reveal: 8000,
  describe: 8000,
  discuss: 8000,
  vote: 8000,
  roundResult: 300,
  gameResult: 60_000,
  offlineGrace: 2000,
  readyKick: 60_000,
};

let nextPort = 8810 + Math.floor(Math.random() * 500);

export interface TestServer {
  url: string;
  ws: string;
  stop(opts?: { kill?: boolean; keepData?: boolean }): Promise<void>;
  /** 用同一份持久化数据重启（模拟进程崩溃 / 重新部署） */
  restart(): Promise<void>;
}

export async function startServer(opts: { timings?: Partial<Timings>; vars?: Record<string, string> } = {}): Promise<TestServer> {
  const port = nextPort++;
  const dir = mkdtempSync(join(tmpdir(), "whoisspy-"));
  const vars = { TEST_TIMINGS: JSON.stringify({ ...FAST, ...opts.timings }), ...opts.vars };
  const url = `http://localhost:${port}`;
  let child: ChildProcess;

  const boot = async () => {
    const args = ["wrangler", "dev", "-c", "dist/whoisspy/wrangler.json", "--port", String(port), "--persist-to", dir];
    args.push("--inspector-port", String(port + 1000), "--show-interactive-dev-session=false");
    for (const [k, v] of Object.entries(vars)) args.push("--var", `${k}:${v}`);
    child = spawn("npx", args, { stdio: "ignore", detached: true });
    for (let i = 0; i < 150; i++) {
      try {
        if ((await fetch(`${url}/api/session`)).ok) return;
      } catch {
        /* 还没起来 */
      }
      await sleep(200);
    }
    throw new Error("本地 Worker 启动超时");
  };
  const halt = async (kill: boolean) => {
    const exited = new Promise((r) => child.once("exit", r));
    try {
      process.kill(-child.pid!, kill ? "SIGKILL" : "SIGTERM");
    } catch {
      /* 已退出 */
    }
    await Promise.race([exited, sleep(5000)]);
  };

  await boot();
  return {
    url,
    ws: url.replace("http", "ws"),
    async stop(o = {}) {
      await halt(o.kill ?? false);
      if (!o.keepData) rmSync(dir, { recursive: true, force: true });
    },
    async restart() {
      await halt(true);
      await boot();
    },
  };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
