import { describe, expect, it } from "vitest";
import { DEFAULT_TIMINGS as T } from "../../src/game/config";
import { Room } from "./harness";

describe("主动退出", () => {
  it("退出后放弃参赛转为旁观，不能重新加入当前对局", () => {
    const room = Room.started(5);
    const civ = room.ids_("civilian")[0]!;
    room.act(civ, { a: "leave" });
    expect(room.state.users[civ]!.seat).toBe(false);
    expect(room.game.players.find((p) => p.id === civ)).toMatchObject({ alive: false, out: { reason: "quit" } });
    expect(room.act(civ, { a: "join" })).toEqual({ ok: false, err: "not_allowed" });
    expect(room.game.result).toBeNull();
  });

  it("当前发言人退出：记为跳过并轮到下一位", () => {
    // 换种子直到第一位发言人不是卧底（卧底退出会直接结束对局）
    let room = Room.started(5);
    for (let seed = 1; ; seed++) {
      room = Room.started(5, seed);
      room.confirmWords();
      if (room.game.queue[0] !== room.ids_("undercover")[0]) break;
    }
    const [first, second] = room.game.queue as [string, string];
    room.act(first, { a: "leave" });
    expect(room.game.queue[0]).toBe(second);
    expect(room.game.rounds[0]!.descs[0]).toEqual({ pid: first, text: null, tie: false });
    expect(room.state.endsAt).toBe(room.now + T.describe);
  });

  it("投票阶段最后一个未投票者退出：立即结算，投给退出者的票作废", () => {
    const room = Room.started(6);
    room.toVoting();
    const [a, b, c, d] = room.ids_("civilian") as [string, string, string, string];
    const rest = room.alive().filter((id) => ![a, b, c, d].includes(id));
    room.g(a, "vote", { target: d });
    room.g(b, "vote", { target: d });
    room.g(c, "vote", { target: a });
    for (const id of rest) room.g(id, "vote", { target: null });
    expect(room.phase).toBe("VOTING");
    room.act(d, { a: "leave" });
    expect(room.phase).toBe("ROUND_RESULT");
    expect(room.game.rounds[0]!.eliminated).toBe(a);
    expect(room.game.rounds[0]!.votes!.find((v) => v.voter === a)!.target).toBeNull();
  });

  it("卧底退出导致卧底全部出局：平民获胜并标记为因退出结束", () => {
    const room = Room.started(4);
    room.confirmWords();
    room.act(room.ids_("undercover")[0]!, { a: "leave" });
    expect(room.phase).toBe("GAME_RESULT");
    expect(room.game.result).toEqual({ winner: "civilian", reason: "undercover_out", forfeit: true });
  });

  it("平民退出导致人数不足：卧底获胜", () => {
    const room = Room.started(4);
    room.act(room.ids_("civilian")[0]!, { a: "leave" });
    expect(room.game.result).toEqual({ winner: "undercover", reason: "civilians_down", forfeit: true });
  });
});

describe("断线与恢复", () => {
  it("断线不立即移除；宽限期内重连后继续参赛，词语与已提交状态都在", () => {
    const room = Room.started(4);
    room.toVoting();
    room.g("p1", "vote", { target: "p2" });
    room.disconnect("p1");
    expect(room.game.players.find((p) => p.id === "p1")!.alive).toBe(true);
    expect(room.view("p2").users.find((u) => u.id === "p1")!.online).toBe(false);
    room.advance(1000);
    room.connect("p1");
    const view = room.view("p1");
    expect(view.game!.myWord).toBeTruthy();
    expect(view.game!.myVote).toBe("p2");
    expect(room.state.users.p1).toMatchObject({ online: true, offlineAt: null });
  });

  it("断线期间计时继续：错过描述被跳过，错过投票视为弃票", () => {
    const room = Room.started(4);
    room.confirmWords();
    const first = room.game.queue[0]!;
    room.disconnect(first);
    room.advance(T.describe);
    expect(room.game.rounds[0]!.descs[0]).toEqual({ pid: first, text: null, tie: false });
    room.describeAll();
    room.endDiscussion(); // 掉线玩家的确认被忽略，在线玩家全部确认即可
    expect(room.phase).toBe("VOTING");
    const target = room.ids_("civilian").find((id) => id !== first)!;
    for (const id of room.alive()) if (id !== first && id !== target) room.g(id, "vote", { target });
    room.g(target, "vote", { target: null });
    expect(room.phase).toBe("VOTING"); // 仍在等掉线玩家
    room.advance(T.vote);
    expect(room.game.rounds[0]!.votes!.find((v) => v.voter === first)!.target).toBeNull();
  });

  it("超过 120 秒未恢复：取消参赛资格并重新检查胜负", () => {
    const room = Room.started(4);
    const u = room.ids_("undercover")[0]!;
    room.disconnect(u);
    room.confirmWords();
    room.describeAll(); // 轮到掉线者时需要超时
    while (room.game.result === null) room.fire();
    expect(room.game.players.find((p) => p.id === u)!.out!.reason).toBe("offline");
    expect(room.game.result).toEqual({ winner: "civilian", reason: "undercover_out", forfeit: true });
    expect(room.state.users[u]).toBeUndefined();
  });

  it("所有玩家都掉线超时：终止本局，不判胜负；之后回到大厅且无人占座", () => {
    const room = Room.started(3);
    for (const id of ["p1", "p2", "p3"]) room.disconnect(id);
    room.advance(T.offlineGrace);
    expect(room.game.result).toEqual({ winner: "aborted", reason: "no_players", forfeit: true });
    expect(room.phase).toBe("GAME_RESULT");
    room.fire();
    expect(room.phase).toBe("LOBBY");
    expect(Object.keys(room.state.users)).toHaveLength(0);
  });

  it("同时全部掉线（同一时刻超时）判定为终止", () => {
    const room = Room.started(8);
    room.confirmWords();
    for (const id of room.alive()) room.disconnect(id);
    room.now += T.offlineGrace;
    const e = room.engine();
    e.tick(room.now);
    // 同一时刻到期的人一起移除、只判一次：没有人还在，所以是终止而不是某一方获胜
    expect(room.state.game!.result!.winner).toBe("aborted");
    expect(room.state.game!.players.some((p) => p.alive && room.state.users[p.id])).toBe(false);
  });

  it("被移除后重新连接只能旁观，但仍能看到自己这一局的词语", () => {
    const room = Room.started(6);
    const civ = room.ids_("civilian")[0]!;
    room.disconnect(civ);
    room.advance(T.offlineGrace);
    expect(room.game.result).toBeNull();
    room.connect(civ);
    expect(room.state.users[civ]!.seat).toBe(false);
    expect(room.view(civ).game!.myWord).toBe(room.game.words.civilian);
    expect(room.engine().chatChannel(civ)).toBe("spectator");
  });

  it("对局中已离开玩家的名字不能被别人冒用", () => {
    const room = Room.started(6);
    const civ = room.ids_("civilian")[0]!;
    room.disconnect(civ);
    room.advance(T.offlineGrace);
    room.connect("x", "路人");
    expect(room.act("x", { a: "rename", name: civ })).toEqual({ ok: false, err: "name_taken" });
    room.connect("y", civ); // 新会话直接用这个名字：自动加后缀
    expect(room.state.users.y!.name).not.toBe(civ);
  });
});

describe("状态恢复与并发", () => {
  it("定时器严重迟到时只推进一个阶段，下一阶段从当前时间重新计时", () => {
    const room = Room.started(3);
    room.advance(T.reveal + T.describe * 3 + T.discuss + T.vote);
    expect(room.phase).toBe("DESCRIBING");
    expect(room.game.rounds[0]!.descs).toEqual([]);
    expect(room.state.endsAt).toBe(room.now + T.describe);
  });

  it("定时器提前或重复触发不会推进状态", () => {
    const room = Room.started(3);
    const v = JSON.stringify({ ...room.state, v: 0 });
    room.advance(0);
    room.advance(0);
    expect(JSON.stringify({ ...room.state, v: 0 })).toBe(v);
  });

  it("两人同时提交最后一票：只结算一次", () => {
    const room = Room.started(4);
    room.toVoting();
    const game = room.game;
    const { id, seq } = game;
    const [a, b, c, d] = room.alive() as [string, string, string, string];
    room.g(a, "vote", { target: b });
    room.g(b, "vote", { target: a });
    // c、d 基于同一份旧状态同时发出请求
    expect(room.act(c, { a: "vote", g: id, seq, target: a }).ok).toBe(true);
    expect(room.act(d, { a: "vote", g: id, seq, target: a }).ok).toBe(true);
    expect(room.game.rounds).toHaveLength(1);
    expect(room.game.rounds[0]!.eliminated).toBe(a);
    // 结算后迟到的重复请求被拒绝
    expect(room.act(d, { a: "vote", g: id, seq, target: b })).toEqual({ ok: false, err: "stale" });
  });
});

describe("完整对局模拟", () => {
  it.each([3, 4, 5, 6, 7, 8])("%i 人局在随机操作下总能正常结束", (n) => {
    for (let seed = 1; seed <= 40; seed++) {
      const room = Room.started(n, seed);
      let rand = seed * 7919;
      const next = (m: number) => (rand = (rand * 1103515245 + 12345) & 0x7fffffff) % m;
      let steps = 0;
      while (room.game.result === null) {
        if (++steps > 2000) throw new Error(`seed ${seed} 未能结束，卡在 ${room.phase}`);
        const alive = room.alive();
        const who = alive[next(alive.length)]!;
        const roll = next(100);
        if (roll < 3) room.act(who, { a: "leave" });
        else if (roll < 6) room.disconnect(who);
        else if (roll < 12) room.connect(who);
        else if (roll < 30) room.fire();
        else if (room.phase === "WORD_REVEAL") room.g(who, "confirm_word");
        else if (room.phase === "DESCRIBING" || room.phase === "TIE_DESCRIBING") room.g(room.game.queue[0]!, "describe", { text: "嗯" });
        else if (room.phase === "DISCUSSING") room.g(who, "end_discussion");
        else if (room.phase === "VOTING" || room.phase === "TIE_VOTING") {
          const targets = room.engine().legalTargets(who);
          room.g(who, "vote", { target: targets.length && next(5) ? targets[next(targets.length)]! : null });
        } else room.fire();

        // 不变量
        const g = room.game;
        if (g.result === null) {
          expect(g.round).toBeLessThanOrEqual(5);
          expect(room.state.endsAt).not.toBeNull();
          if (room.phase === "DESCRIBING" || room.phase === "TIE_DESCRIBING") expect(alive).toContain(g.queue[0]);
        }
      }
      expect(room.phase).toBe("GAME_RESULT");
      expect(room.game.rounds.length).toBeLessThanOrEqual(5);
    }
  });
});
