import { mkdirSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, startGame, synced, toVoting, voteOut } from "./client";
import { sleep, startServer, type TestServer } from "./server";

describe("实际规模：8 名玩家 + 8 名旁观者", () => {
  let server: TestServer;
  beforeAll(async () => void (server = await startServer({ timings: { reveal: 30_000, describe: 30_000, discuss: 30_000, vote: 30_000 } })));
  afterAll(() => server.stop());

  it("完整打完一局，记录消息量与延迟", async () => {
    const players = await startGame(server, 8);
    const watchers: Client[] = [];
    for (let i = 1; i <= 8; i++) watchers.push(await Client.join(server, `观众${i}`));
    const all = [...players, ...watchers];
    await synced(all);
    expect(watchers[0]!.view.users).toHaveLength(16);
    expect(watchers[0]!.view.users.filter((u) => u.seat)).toHaveLength(8);

    // 第 9 个人无法入座
    expect(await watchers[0]!.act({ a: "join" })).toEqual({ ok: false, err: "not_allowed" });

    // 操作往返延迟（发出请求 → 收到确认）
    const latencies: number[] = [];
    const timed = async (fn: () => Promise<unknown>) => {
      const t = performance.now();
      await fn();
      latencies.push(performance.now() - t);
    };

    let round = 0;
    while (players[0]!.view.phase !== "GAME_RESULT") {
      round++;
      const alive = players.filter((p) => p.game.players.find((x) => x.id === p.id)?.alive);
      await toVoting(alive);
      await sleep(1200); // 让聊天限速令牌恢复
      for (const w of watchers.slice(0, 3)) await timed(() => w.say(`第${round}轮旁观闲聊`));
      // 空闲 1.5 秒：服务端不应推送任何东西（没有每秒倒计时广播）
      await sleep(400); // 等上面几条聊天送达所有人，再开始观察
      const counts = all.map((c) => c.raw.length);
      await sleep(1500);
      const extra = all.flatMap((c, i) => c.raw.slice(counts[i]).map((m) => m.slice(0, 120)));
      expect(extra).toEqual([]);
      const target = alive[0]!;
      await timed(() => voteOut(alive, target.id));
      await players[0]!.until((c) => c.view.phase === "ROUND_RESULT" || c.view.phase === "GAME_RESULT", "本轮结算");
      if (players[0]!.view.phase === "ROUND_RESULT") await players[0]!.phase("DESCRIBING");
      await synced(all);
    }

    expect(players[0]!.game.result).not.toBeNull();
    expect(round).toBeLessThanOrEqual(5);
    await synced(all);
    for (const c of all) expect(c.view.v).toBe(all[0]!.view.v);

    const bytes = all.map((c) => c.raw.reduce((n, m) => n + m.length, 0));
    const msgs = all.map((c) => c.raw.length);
    const sorted = [...latencies].sort((x, y) => x - y);
    const summary =
      `[规模测试] ${round} 轮；每个客户端收到 ${Math.min(...msgs)}～${Math.max(...msgs)} 条消息、` +
        `${Math.round(Math.min(...bytes) / 1024)}～${Math.round(Math.max(...bytes) / 1024)} KB；` +
        `操作确认延迟中位数 ${sorted[Math.floor(sorted.length / 2)]!.toFixed(1)} ms，最大 ${sorted.at(-1)!.toFixed(1)} ms`;
    // 把实测数据写到文件，供验收报告引用
    mkdirSync("test-results", { recursive: true });
    writeFileSync("test-results/scale-metrics.txt", `${summary}\n`);
    // 单条状态消息保持很小
    expect(Math.max(...all.flatMap((c) => c.raw.map((m) => m.length)))).toBeLessThan(16_000);
    for (const c of all) c.close();
  }, 120_000);
});
