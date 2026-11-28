import { afterEach, describe, expect, it } from "vitest";
import { CLOSE } from "../../src/shared/protocol";
import { Client, startGame, synced, toVoting } from "./client";
import { sleep, startServer, type TestServer } from "./server";

let server: TestServer;
afterEach(() => server.stop());

describe("断线与重连", () => {
  it("对局中断线后重连：身份、词语、已投的票全部恢复，期间不会被移除", async () => {
    server = await startServer({ timings: { offlineGrace: 20_000 } });
    const players = await startGame(server, 4);
    const [a, b, c] = players as [Client, Client, Client, Client];
    await toVoting(players);
    const word = a.game.myWord;
    await a.g("vote", { target: b.id });
    a.close();
    await b.until((x) => x.view.users.find((u) => u.id === a.id)?.online === false, "其他人看到 A 离线");
    expect(b.game.players.find((p) => p.id === a.id)!.alive).toBe(true);

    // 模拟切换网络：换一条全新的连接，只凭 Cookie
    expect(await a.open()).toBeNull();
    expect(a.view.phase).toBe("VOTING");
    expect(a.game.myWord).toBe(word);
    expect(a.game.myVote).toBe(b.id);
    await c.until((x) => x.view.users.find((u) => u.id === a.id)?.online === true, "其他人看到 A 回来");
    // 重连后不能重复投票
    expect(await a.g("vote", { target: c.id })).toEqual({ ok: false, err: "not_allowed" });
    for (const p of players) p.close();
  });

  it("断线超过宽限时间：被取消参赛资格；回来后只能旁观", async () => {
    server = await startServer({ timings: { offlineGrace: 800 } });
    const players = await startGame(server, 6);
    // 选一名平民掉线（词语与多数人相同）：若掉线的恰好是唯一的卧底，对局会直接结束，就测不到「回来后只能旁观」了
    const gone = players.find((p) => players.filter((q) => q.game.myWord === p.game.myWord).length > 1)!;
    const rest = players.filter((p) => p !== gone);
    gone.close();
    await rest[0]!.until((c) => c.game.players.find((p) => p.id === gone.id)?.out?.reason === "offline", "掉线者被移除", 5000);
    expect(rest[0]!.view.users.some((u) => u.id === gone.id)).toBe(false);
    await gone.open();
    expect(gone.me.seat).toBe(false);
    expect(gone.view.chat).toBe("spectator");
    expect(await gone.act({ a: "join" })).toEqual({ ok: false, err: "not_allowed" });
    for (const p of players) p.close();
  });

  it("所有人都掉线超时：对局自动终止，房间回到可用状态", async () => {
    server = await startServer({ timings: { offlineGrace: 600, gameResult: 500 } });
    const players = await startGame(server, 3);
    for (const p of players) p.close();
    await sleep(2500);
    const fresh = await Client.join(server, "新来的");
    expect(fresh.view.phase).toBe("LOBBY");
    expect(fresh.view.users).toHaveLength(1);
    expect(fresh.view.game!.result).not.toBeNull();
    expect((await fresh.act({ a: "join" })).ok).toBe(true);
    fresh.close();
  });

  it("同一用户多标签页：共享同一身份，关掉一个不算离线，超过 3 个时最旧的被替换", async () => {
    server = await startServer();
    const tab1 = await Client.join(server, "多开君");
    const other = await Client.join(server, "路人");
    const mk = async () => {
      const t = new Client(server, "多开君");
      t.cookie = tab1.cookie;
      await t.open();
      return t;
    };
    const tab2 = await mk();
    expect(tab2.id).toBe(tab1.id);
    expect(other.view.users).toHaveLength(2);
    await tab2.act({ a: "join" });
    await tab1.until((c) => c.me.seat, "另一个标签页同步入座");
    tab1.close();
    await sleep(200);
    expect(other.view.users.find((u) => u.id === tab2.id)!.online).toBe(true);

    const tab3 = await mk();
    const tab4 = await mk();
    await mk();
    await tab2.until((c) => c.closed === CLOSE.replaced, "最旧的连接被替换");
    expect(tab3.closed).toBeNull();
    expect(tab4.closed).toBeNull();
    expect(other.view.users.find((u) => u.id === tab2.id)!.online).toBe(true);
  });
});

describe("Durable Object 重启与休眠后的状态恢复", () => {
  it("进程被强杀后重启：对局、词语、已确认的投票都还在，计时继续，不会重复结算", async () => {
    server = await startServer({ timings: { offlineGrace: 30_000, vote: 6000 } });
    const players = await startGame(server, 4);
    const [a, b, c, d] = players as [Client, Client, Client, Client];
    await toVoting(players);
    await a.g("vote", { target: b.id });
    await b.g("vote", { target: a.id });
    await synced(players);
    const before = { id: a.game.id, seq: a.game.seq, endsAt: a.view.endsAt, words: players.map((p) => p.game.myWord) };

    await server.restart(); // SIGKILL：内存状态全部丢失
    for (const p of players) expect(await p.open()).toBeNull();
    await synced(players);

    expect(a.view.phase).toBe("VOTING");
    expect(a.game.id).toBe(before.id);
    expect(a.game.seq).toBe(before.seq);
    expect(a.view.endsAt).toBe(before.endsAt);
    expect(players.map((p) => p.game.myWord)).toEqual(before.words);
    expect(a.game.myVote).toBe(b.id);
    expect([...c.game.voted].sort()).toEqual([a.id, b.id].sort());
    expect(await a.g("vote", { target: c.id })).toEqual({ ok: false, err: "not_allowed" });

    // 剩下两人不投票：重启后 Alarm 仍会按原定时间结算
    await c.phase("TIE_DESCRIBING", 9000);
    expect(d.game.rounds).toHaveLength(1);
    expect(d.game.rounds[0]!.votes).toHaveLength(4);
    for (const p of players) p.close();
  }, 60_000);

  it("重启时无人重连：状态里残留的「在线」标记会被校正，对局按规则终止", async () => {
    server = await startServer({ timings: { offlineGrace: 500, reveal: 60_000, gameResult: 300 } });
    const players = await startGame(server, 3);
    await server.restart();
    await sleep(1500);
    const fresh = await Client.join(server, "路过");
    await fresh.until((c) => c.view.phase === "LOBBY" && c.view.users.length === 1, "残留玩家被清理", 8000);
    expect(fresh.view.game!.result!.winner).toBeTruthy();
    fresh.close();
    for (const p of players) p.close();
  }, 60_000);

  it("空闲超过休眠阈值后连接仍可用：心跳自动应答，状态完整", async () => {
    server = await startServer({ timings: { reveal: 120_000 } });
    const players = await startGame(server, 3);
    const a = players[0]!;
    const snapshot = JSON.stringify(a.view);
    const received = a.raw.length;
    await sleep(11_000); // 本地 workerd 约 10 秒无事件后让对象休眠
    expect(a.raw.length).toBe(received); // 空闲期间服务端没有推送任何东西
    a.send("ping");
    await a.until((c) => c.raw.at(-1) === "pong", "心跳应答");
    expect(JSON.stringify(a.view)).toBe(snapshot);
    expect((await a.g("confirm_word")).ok).toBe(true);
    await players[1]!.until((c) => c.game.confirmed.includes(a.id), "唤醒后状态正确广播");
    expect(players[1]!.game.myWord).toBeTruthy();
    for (const p of players) p.close();
  }, 60_000);
});
