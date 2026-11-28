import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client, startGame, synced, toVoting, voteOut } from "./client";
import { sleep, startServer, type TestServer } from "./server";

let server: TestServer;
beforeEach(async () => void (server = await startServer()));
afterEach(() => server.stop());

/** 根据各自收到的词语推断阵营（少数派是卧底）。仅测试可以这么做——它同时掌握所有玩家的连接。 */
function sides(players: Client[]) {
  const words = [...new Set(players.map((p) => p.game.myWord!))];
  const group = (w: string) => players.filter((p) => p.game.myWord === w);
  const [x, y] = [group(words[0]!), group(words[1]!)];
  return x.length < y.length ? { undercover: x, civilian: y } : { undercover: y, civilian: x };
}

describe("完整对局（5 名玩家 + 2 名旁观者）", () => {
  it("大厅 → 发词 → 描述 → 讨论 → 投票 → 结算 → 再来一局，全程无泄密", async () => {
    const watcher = await Client.join(server, "观众甲");
    const players = await startGame(server, 5);
    const late = await Client.join(server, "迟到乙");
    const everyone = [...players, watcher, late];

    // —— 发词：每人只收到自己的词，旁观者没有 ——
    expect(players.every((p) => typeof p.game.myWord === "string")).toBe(true);
    expect(new Set(players.map((p) => p.game.myWord)).size).toBe(2);
    expect(watcher.game.myWord).toBeNull();
    expect(late.game.myWord).toBeNull();
    const { undercover, civilian } = sides(players);
    expect(undercover).toHaveLength(1);
    const civWord = civilian[0]!.game.myWord!;
    const spyWord = undercover[0]!.game.myWord!;

    // —— 中途进入的用户不能加入本局 ——
    expect(await late.act({ a: "join" })).toEqual({ ok: false, err: "not_allowed" });

    // —— 描述阶段：只有当前发言人能描述，其他人不能聊天 ——
    for (const p of players) await p.g("confirm_word");
    await Promise.all(everyone.map((c) => c.phase("DESCRIBING")));
    await synced(everyone);
    const speaker = players.find((p) => p.id === p.game.queue[0])!;
    const other = players.find((p) => p !== speaker)!;
    expect(await other.g("describe", { text: "插队" })).toEqual({ ok: false, err: "not_allowed" });
    expect(await other.say("悄悄话")).toEqual({ ok: false, err: "not_allowed" });
    expect((await speaker.g("describe", { text: "这是一个提示" })).ok).toBe(true);
    await watcher.until((c) => c.chat.some((m) => m.kind === "desc" && m.text === "这是一个提示"), "旁观者实时看到描述");

    // —— 旁观聊天与存活玩家隔离 ——
    expect((await watcher.say("我猜是玩家3")).ok).toBe(true);
    await late.until((c) => c.chat.some((m) => m.text === "我猜是玩家3"), "另一位旁观者收到");
    expect(late.chat.find((m) => m.text === "我猜是玩家3")!.ch).toBe("spectator");

    await synced(everyone);
    while (speaker.view.phase === "DESCRIBING") {
      const s = players.find((p) => p.id === speaker.game.queue[0])!;
      await s.g("describe", { text: `${s.name}说` });
      await synced(everyone);
    }

    // —— 讨论阶段：存活玩家自由聊天，旁观者的话进不了公共频道 ——
    await Promise.all(everyone.map((c) => c.phase("DISCUSSING")));
    expect((await other.say("我觉得有人在划水")).ok).toBe(true);
    await watcher.until((c) => c.chat.some((m) => m.text === "我觉得有人在划水" && m.ch === "public"), "讨论同步");
    await watcher.say("旁观者插话");
    await sleep(150);
    for (const p of players) expect(p.raw.join("\n")).not.toContain("旁观者插话");

    // —— 投票：先淘汰一名平民 ——
    for (const p of players) await p.g("end_discussion");
    await Promise.all(everyone.map((c) => c.phase("VOTING")));
    const victim = civilian[0]!;
    expect(await watcher.act({ a: "vote", g: watcher.game.id, seq: watcher.game.seq, target: victim.id })).toEqual({ ok: false, err: "not_allowed" });
    expect(await victim.g("vote", { target: victim.id })).toEqual({ ok: false, err: "not_allowed" });
    const first = players.find((p) => p !== victim)!;
    expect((await first.g("vote", { target: victim.id })).ok).toBe(true);
    expect(await first.g("vote", { target: undercover[0]!.id })).toEqual({ ok: false, err: "not_allowed" });
    await synced(everyone);
    // 投票期间只能看到谁投了，看不到投给谁
    expect(watcher.game.voted).toEqual([first.id]);
    expect(JSON.stringify(watcher.view)).not.toContain('"target"');
    for (const p of players) if (p !== first && p !== victim) await p.g("vote", { target: victim.id });
    await victim.g("vote", { target: null });
    await Promise.all(everyone.map((c) => c.phase("ROUND_RESULT")));

    // —— 回合结果：公开投票详情与被淘汰者身份，但不公开词语 ——
    const rec = watcher.game.rounds[0]!;
    expect(rec.eliminated).toBe(victim.id);
    expect(rec.votes).toHaveLength(5);
    expect(watcher.game.players.find((p) => p.id === victim.id)!.role).toBe("civilian");
    expect(watcher.game.players.filter((p) => p.role).length).toBe(1);

    // —— 被淘汰者：转入旁观频道，能看到之前的旁观聊天，不能再参与 ——
    await victim.until((c) => c.view.chat === "spectator", "进入旁观频道");
    await victim.until((c) => c.chat.some((m) => m.text === "我猜是玩家3"), "看到旁观聊天历史");
    await victim.say("我是好人啊");
    await watcher.until((c) => c.chat.some((m) => m.text === "我是好人啊"), "旁观者收到淘汰者的话");
    const stillIn = players.filter((p) => p !== victim);
    for (const p of stillIn) expect(p.raw.join("\n")).not.toContain("我是好人啊");

    // —— 到目前为止，旁观者收到的全部数据里不含任何词语；平民与卧底互相看不到对方的词 ——
    for (const c of [watcher, late]) {
      expect(c.raw.join("\n")).not.toContain(civWord);
      expect(c.raw.join("\n")).not.toContain(spyWord);
    }
    for (const p of civilian) expect(p.raw.join("\n")).not.toContain(spyWord);
    expect(undercover[0]!.raw.join("\n")).not.toContain(civWord);
    for (const c of everyone) expect(c.raw.join("\n")).not.toContain('"words"');

    // —— 第二轮：淘汰卧底，平民获胜 ——
    await Promise.all(everyone.map((c) => c.phase("DESCRIBING")));
    expect(stillIn[0]!.game.round).toBe(2);
    expect(await victim.g("describe", { text: "诈尸" })).toEqual({ ok: false, err: "not_allowed" });
    await toVoting(stillIn);
    await voteOut(stillIn, undercover[0]!.id);
    await Promise.all(everyone.map((c) => c.phase("GAME_RESULT")));

    // —— 结算：全部公开 ——
    const result = late.game.result!;
    expect(result.winner).toBe("civilian");
    expect(result.words).toEqual({ civilian: civWord, undercover: spyWord });
    expect(late.game.players.every((p) => p.role)).toBe(true);
    expect(late.game.rounds).toHaveLength(2);
    expect(late.view.chat).toBe("public");
    expect((await late.say("精彩")).ok).toBe(true);
    await players[0]!.until((c) => c.chat.some((m) => m.text === "精彩"), "结算后恢复公共聊天");

    // —— 再来一局：名单保留、准备清空、旁观者不会被自动加入 ——
    expect(await watcher.act({ a: "play_again" })).toEqual({ ok: false, err: "not_allowed" });
    expect((await players[0]!.act({ a: "play_again" })).ok).toBe(true);
    await Promise.all(everyone.map((c) => c.phase("LOBBY")));
    await synced(everyone);
    expect(watcher.view.users.filter((u) => u.seat).map((u) => u.name).sort()).toEqual(players.map((p) => p.name).sort());
    expect(watcher.view.users.every((u) => !u.ready)).toBe(true);
    const previous = watcher.game.id;
    for (const p of players) await p.act({ a: "ready", on: true });
    await Promise.all(everyone.map((c) => c.phase("WORD_REVEAL")));
    expect(watcher.game.id).not.toBe(previous);
    expect(watcher.game.rounds).toEqual([]);
    for (const c of everyone) c.close();
  });
});

describe("并发与超时", () => {
  it("所有人同时投票：只结算一次，票数完整", async () => {
    const players = await startGame(server, 6);
    await toVoting(players);
    const target = players[0]!;
    const acks = await Promise.all(players.map((p) => p.g("vote", { target: p === target ? null : target.id })));
    expect(acks.every((a) => a.ok)).toBe(true);
    await synced(players);
    const g = players[1]!.game;
    expect(g.rounds).toHaveLength(1);
    expect(g.rounds[0]!.votes).toHaveLength(6);
    expect(g.rounds[0]!.eliminated).toBe(target.id);
    // 结算后的迟到重复请求被拒绝
    const late = await players[1]!.act({ a: "vote", g: g.id, seq: g.seq - 1, target: players[2]!.id });
    expect(late).toEqual({ ok: false, err: "stale" });
    for (const p of players) p.close();
  });

  it("倒计时期间取消准备会中止开局；重复准备请求无副作用", async () => {
    const players: Client[] = [];
    for (const n of ["子", "丑", "寅"]) players.push(await Client.join(server, n));
    for (const p of players) await p.act({ a: "join" });
    await Promise.all(players.flatMap((p) => [p.act({ a: "ready", on: true }), p.act({ a: "ready", on: true })]));
    await players[0]!.phase("COUNTDOWN");
    await players[0]!.act({ a: "ready", on: false });
    await players[1]!.phase("LOBBY");
    await sleep(600);
    expect(players[1]!.view.phase).toBe("LOBBY");
    expect(players[1]!.view.game).toBeNull();
    for (const p of players) p.close();
  });
});

describe("服务端计时（Alarm）", () => {
  it("无人操作时各阶段由服务端自动推进，客户端只收到结束时间而不是每秒广播", async () => {
    await server.stop();
    server = await startServer({ timings: { reveal: 400, describe: 300, discuss: 500, vote: 400, roundResult: 300 } });
    const players = await startGame(server, 3);
    const p = players[0]!;
    expect(p.view.endsAt).toBeGreaterThan(Date.now());
    const before = p.raw.length;
    await p.phase("DISCUSSING", 5000);
    // 看词超时 + 3 人各超时一次：状态消息数量与阶段变化数量同级，而不是按秒计
    expect(p.raw.length - before).toBeLessThan(20);
    expect(p.game.rounds[0]!.descs.every((d) => d.text === null)).toBe(true);
    await p.phase("ROUND_RESULT", 5000);
    expect(p.game.rounds[0]!.outcome).toBe("abstain");
    for (const c of players) c.close();
  });
});
