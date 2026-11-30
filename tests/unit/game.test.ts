import { describe, expect, it } from "vitest";
import { DEFAULT_TIMINGS as T, ROLE_TABLE } from "../../src/game/config";
import { PAIRS, Room } from "./harness";

describe("发牌", () => {
  it.each([3, 4, 5, 6, 7, 8])("%i 人局的阵营数量符合配置", (n) => {
    const room = Room.started(n);
    expect(room.ids_("civilian")).toHaveLength(ROLE_TABLE[n]!.civilian);
    expect(room.ids_("undercover")).toHaveLength(ROLE_TABLE[n]!.undercover);
  });

  it("词语来自同一词对且不同；平民同词、卧底同词", () => {
    const room = Room.started(8);
    const { civilian, undercover } = room.game.words;
    expect(civilian).not.toBe(undercover);
    expect(PAIRS.some((p) => p.includes(civilian) && p.includes(undercover))).toBe(true);
    for (const id of room.ids_("civilian")) expect(room.view(id).game!.myWord).toBe(civilian);
    for (const id of room.ids_("undercover")) expect(room.view(id).game!.myWord).toBe(undercover);
  });

  it("身份、词语方向、发言顺序都是随机的", () => {
    const undercovers = new Set<string>();
    const firsts = new Set<string>();
    const swaps = new Set<boolean>();
    for (let seed = 1; seed <= 60; seed++) {
      const room = Room.started(4, seed);
      undercovers.add(room.ids_("undercover")[0]!);
      firsts.add(room.game.order[0]!);
      swaps.add(PAIRS.some((p) => p[0] === room.game.words.civilian));
    }
    expect(undercovers.size).toBe(4);
    expect(firsts.size).toBe(4);
    expect(swaps.size).toBe(2);
  });

  it("连续开局尽量不重复选词", () => {
    const room = Room.started(3);
    const seen = [room.game.words.civilian];
    for (let i = 0; i < 1; i++) {
      room.eliminate(room.ids_("undercover")[0]!);
      room.act("p1", { a: "play_again" });
      for (const id of ["p1", "p2", "p3"]) room.act(id, { a: "ready", on: true });
      room.advance(T.countdown);
      seen.push(room.game.words.civilian);
    }
    const pairOf = (w: string) => PAIRS.findIndex((p) => p.includes(w));
    expect(pairOf(seen[0]!)).not.toBe(pairOf(seen[1]!));
  });
});

describe("秘密信息不外泄", () => {
  it("对局进行中，任何人的视图都不包含他人的词语和存活玩家的身份", () => {
    const room = Room.started(6);
    room.connect("watcher");
    room.toVoting();
    const { civilian, undercover } = room.game.words;
    for (const uid of [...room.alive(), "watcher"]) {
      const view = room.view(uid);
      const json = JSON.stringify(view);
      const mine = view.game!.myWord;
      const other = mine === civilian ? undercover : civilian;
      expect(json).not.toContain(other);
      if (uid === "watcher") expect(json).not.toContain(civilian);
      expect(json).not.toContain('"role"');
      expect(json).not.toContain('"words"');
      expect(json).not.toContain('"ballots"');
    }
  });

  it("投票期间只公开谁已投票，不公开投给了谁；自己能看到自己的票", () => {
    const room = Room.started(4);
    room.toVoting();
    const [a, b] = room.alive() as [string, string];
    room.g(a, "vote", { target: b });
    const other = room.view(b).game!;
    expect(other.voted).toEqual([a]);
    expect(other.myVote).toBeUndefined();
    expect(JSON.stringify(other.rounds)).not.toContain('"target"');
    expect(room.view(a).game!.myVote).toBe(b);
  });

  it("淘汰后只公开该玩家身份，不公开词语；终局后全部公开", () => {
    const room = Room.started(5);
    const civ = room.ids_("civilian")[0]!;
    room.eliminate(civ);
    expect(room.phase).toBe("ROUND_RESULT");
    room.connect("watcher");
    const mid = room.view("watcher").game!;
    expect(mid.players.find((p) => p.id === civ)!.role).toBe("civilian");
    expect(mid.players.filter((p) => p.role !== undefined)).toHaveLength(1);
    expect(mid.result).toBeNull();
    expect(JSON.stringify(mid)).not.toContain(room.game.words.civilian);

    room.eliminate(room.ids_("undercover")[0]!);
    const end = room.view("watcher").game!;
    expect(end.result!.words).toEqual(room.game.words);
    expect(end.players.every((p) => p.role !== undefined)).toBe(true);
  });
});

describe("看词阶段", () => {
  it("全员确认后立即进入描述；重复确认无副作用", () => {
    const room = Room.started(3);
    expect(room.phase).toBe("WORD_REVEAL");
    room.g("p1", "confirm_word");
    room.g("p1", "confirm_word");
    room.g("p2", "confirm_word");
    expect(room.phase).toBe("WORD_REVEAL");
    room.g("p3", "confirm_word");
    expect(room.phase).toBe("DESCRIBING");
  });

  it("15 秒后自动进入描述", () => {
    const room = Room.started(3);
    room.advance(T.reveal);
    expect(room.phase).toBe("DESCRIBING");
    expect(room.game.round).toBe(1);
  });

  it("旁观者不能替玩家确认", () => {
    const room = Room.started(3);
    room.connect("w");
    expect(room.g("w", "confirm_word")).toEqual({ ok: false, err: "not_allowed" });
  });
});

describe("描述阶段", () => {
  it("按随机顺序轮流描述，只有当前发言人可以提交，且每轮只能一次", () => {
    const room = Room.started(4);
    room.confirmWords();
    const order = [...room.game.order];
    expect(room.game.queue).toEqual(order);
    expect(room.g(order[1]!, "describe", { text: "抢答" })).toEqual({ ok: false, err: "not_allowed" });
    const seq = room.game.seq;
    expect(room.g(order[0]!, "describe", { text: "第一个" }).ok).toBe(true);
    // 用旧序号重发（重复请求）被拒绝
    expect(room.act(order[0]!, { a: "describe", g: room.game.id, seq, text: "再来" })).toEqual({ ok: false, err: "stale" });
    // 用新序号也不行：已经不是发言人
    expect(room.g(order[0]!, "describe", { text: "再来" })).toEqual({ ok: false, err: "not_allowed" });
    expect(room.game.queue[0]).toBe(order[1]);
    expect(room.game.rounds[0]!.descs).toEqual([{ pid: order[0], text: "第一个", tie: false }]);
  });

  it("空白与超长描述被拒绝，恰好 100 字可以", () => {
    const room = Room.started(3);
    room.confirmWords();
    const id = room.game.queue[0]!;
    expect(room.g(id, "describe", { text: "   " })).toEqual({ ok: false, err: "text_invalid" });
    expect(room.g(id, "describe", { text: "字".repeat(101) })).toEqual({ ok: false, err: "text_invalid" });
    expect(room.g(id, "describe", { text: "字".repeat(100) }).ok).toBe(true);
  });

  it("每人 60 秒，超时自动跳过；全部结束后进入讨论", () => {
    const room = Room.started(3);
    room.confirmWords();
    const first = room.game.queue[0]!;
    expect(room.state.endsAt).toBe(room.now + T.describe);
    room.advance(T.describe);
    expect(room.game.rounds[0]!.descs[0]).toEqual({ pid: first, text: null, tie: false });
    expect(room.state.endsAt).toBe(room.now + T.describe);
    room.describeAll();
    expect(room.phase).toBe("DISCUSSING");
    expect(room.game.rounds[0]!.descs).toHaveLength(3);
  });

  it("每轮重新随机发言顺序，已淘汰玩家不再描述", () => {
    const room = Room.started(6);
    room.confirmWords();
    const first = [...room.game.queue];
    expect([...first].sort()).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
    const civ = room.ids_("civilian")[0]!;
    room.eliminate(civ);
    room.fire();
    expect(room.phase).toBe("DESCRIBING");
    expect(room.game.queue).toHaveLength(5);
    expect(room.game.queue).not.toContain(civ);
    expect(room.g(civ, "describe", { text: "我还想说" })).toEqual({ ok: false, err: "not_allowed" });
    // 多试几个种子：第二轮的顺序不是第一轮的简单轮换
    let reshuffled = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const r = Room.started(6, seed);
      r.confirmWords();
      const q1 = [...r.game.queue];
      const out = r.ids_("civilian")[0]!;
      r.eliminate(out);
      r.fire();
      const rotated = [...q1.slice(1), q1[0]!].filter((id) => id !== out);
      if (r.game.queue.join() !== rotated.join()) reshuffled++;
    }
    expect(reshuffled).toBeGreaterThan(15);
  });

  it("描述会作为独立聊天事件输出", () => {
    const room = Room.started(3);
    room.confirmWords();
    const id = room.game.queue[0]!;
    room.g(id, "describe", { text: "很甜" });
    expect(room.chat.at(-1)).toMatchObject({ ch: "public", kind: "desc", uid: id, text: "很甜" });
  });
});

describe("聊天权限", () => {
  const say = (room: Room, uid: string) => room.act(uid, { a: "chat", text: "hi" });

  it("大厅里所有人都可以在公共频道聊天", () => {
    const room = new Room();
    room.connect("a");
    expect(say(room, "a").ok).toBe(true);
    expect(room.chat.at(-1)).toMatchObject({ ch: "public", kind: "user", uid: "a" });
  });

  it("存活玩家只能在讨论阶段发言；旁观者与淘汰者只能进旁观频道", () => {
    const room = Room.started(5);
    room.connect("w");
    const alive = room.alive()[0]!;
    expect(say(room, alive)).toEqual({ ok: false, err: "not_allowed" }); // 看词
    room.confirmWords();
    expect(say(room, alive)).toEqual({ ok: false, err: "not_allowed" }); // 描述
    say(room, "w");
    expect(room.chat.at(-1)).toMatchObject({ ch: "spectator", uid: "w" });
    room.describeAll();
    expect(say(room, alive).ok).toBe(true); // 讨论
    expect(room.chat.at(-1)).toMatchObject({ ch: "public", uid: alive });
    room.endDiscussion();
    expect(say(room, alive)).toEqual({ ok: false, err: "not_allowed" }); // 投票

    const civ = room.ids_("civilian")[0]!;
    room.voteAll({}, civ);
    say(room, civ);
    expect(room.chat.at(-1)).toMatchObject({ ch: "spectator", uid: civ });
  });

  it("存活玩家看不到旁观频道，淘汰后可以；游戏结束后恢复公共聊天", () => {
    const room = Room.started(5);
    room.connect("w");
    const e = () => room.engine();
    const civ = room.ids_("civilian")[0]!;
    expect(e().canSee(civ, "spectator")).toBe(false);
    expect(e().canSee("w", "spectator")).toBe(true);
    room.eliminate(civ);
    expect(e().canSee(civ, "spectator")).toBe(true);
    room.eliminate(room.ids_("undercover")[0]!);
    expect(room.phase).toBe("GAME_RESULT");
    for (const id of ["w", "p1", civ]) expect(e().chatChannel(id)).toBe("public");
  });

  it("空白与超长消息被拒绝", () => {
    const room = new Room();
    room.connect("a");
    expect(room.act("a", { a: "chat", text: "​ \n" })).toEqual({ ok: false, err: "text_invalid" });
    expect(room.act("a", { a: "chat", text: "x".repeat(201) })).toEqual({ ok: false, err: "text_invalid" });
  });
});

describe("讨论阶段", () => {
  it("全员确认结束讨论可提前投票，否则 180 秒后自动投票", () => {
    const room = Room.started(3);
    room.confirmWords();
    room.describeAll();
    room.g("p1", "end_discussion");
    room.g("p2", "end_discussion");
    expect(room.phase).toBe("DISCUSSING");
    room.advance(T.discuss);
    expect(room.phase).toBe("VOTING");

    const room2 = Room.started(3);
    room2.confirmWords();
    room2.describeAll();
    room2.endDiscussion();
    expect(room2.phase).toBe("VOTING");
  });

  it("掉线玩家不阻塞提前结束讨论", () => {
    const room = Room.started(4);
    room.confirmWords();
    room.describeAll();
    room.disconnect("p4");
    for (const id of ["p1", "p2", "p3"]) room.g(id, "end_discussion");
    expect(room.phase).toBe("VOTING");
  });
});

describe("投票", () => {
  it("不能投自己、投已淘汰者、重复投票；旁观者与淘汰者不能投票", () => {
    const room = Room.started(6);
    room.connect("w");
    const civ = room.ids_("civilian")[0]!;
    room.eliminate(civ);
    room.toVoting();
    const [a, b] = room.alive() as [string, string];
    expect(room.g(a, "vote", { target: a })).toEqual({ ok: false, err: "not_allowed" });
    expect(room.g(a, "vote", { target: civ })).toEqual({ ok: false, err: "not_allowed" });
    expect(room.g(a, "vote", { target: "nobody" })).toEqual({ ok: false, err: "not_allowed" });
    expect(room.g("w", "vote", { target: a })).toEqual({ ok: false, err: "not_allowed" });
    expect(room.g(civ, "vote", { target: a })).toEqual({ ok: false, err: "not_allowed" });
    expect(room.g(a, "vote", { target: b }).ok).toBe(true);
    expect(room.g(a, "vote", { target: b })).toEqual({ ok: false, err: "not_allowed" });
    expect(room.game.ballots).toEqual({ [a]: b });
  });

  it("全员投完立即结算：最高票唯一者被淘汰并公开投票详情", () => {
    const room = Room.started(5);
    const civ = room.ids_("civilian")[0]!;
    room.eliminate(civ);
    expect(room.phase).toBe("ROUND_RESULT");
    const rec = room.game.rounds[0]!;
    expect(rec.eliminated).toBe(civ);
    expect(rec.outcome).toBe("eliminated");
    expect(rec.votes).toHaveLength(5);
    expect(rec.votes!.find((v) => v.voter === civ)!.target).toBeNull();
    expect(room.game.players.find((p) => p.id === civ)).toMatchObject({ alive: false, out: { round: 1, reason: "voted" } });
    room.fire();
    expect(room.phase).toBe("DESCRIBING");
    expect(room.game.round).toBe(2);
  });

  it("30 秒超时未投票视为弃票", () => {
    const room = Room.started(5);
    room.toVoting();
    const [a, b, c] = room.ids_("civilian") as [string, string, string];
    room.g(a, "vote", { target: c });
    room.g(b, "vote", { target: c });
    room.advance(T.vote);
    expect(room.game.rounds[0]!.eliminated).toBe(c);
    expect(room.game.rounds[0]!.votes!.filter((v) => v.target === null)).toHaveLength(3);
  });

  it("过期的对局 ID 或序号被拒绝", () => {
    const room = Room.started(3);
    room.toVoting();
    expect(room.act("p1", { a: "vote", g: "other", seq: room.game.seq, target: "p2" })).toEqual({ ok: false, err: "stale" });
    expect(room.act("p1", { a: "vote", g: room.game.id, seq: room.game.seq - 1, target: "p2" })).toEqual({ ok: false, err: "stale" });
    expect(room.game.ballots).toEqual({});
  });
});

describe("平票", () => {
  /** 6 人局制造 a、b 平票（各 2 票，其余弃票） */
  function tied() {
    const room = Room.started(6);
    room.toVoting();
    const [a, b, c, d] = room.ids_("civilian") as [string, string, string, string];
    room.voteAll({ [a]: b, [b]: a, [c]: a, [d]: b });
    return { room, a, b, c, d };
  }

  it("第一次平票：平票玩家按顺序补充描述，然后只能在平票者中重新投票", () => {
    const { room, a, b, c } = tied();
    expect(room.phase).toBe("TIE_DESCRIBING");
    const candidates = room.game.order.filter((id) => id === a || id === b);
    expect(room.game.queue).toEqual(candidates);
    expect(room.view(c).game!.candidates).toEqual(candidates);
    expect(room.g(c, "describe", { text: "我也想说" })).toEqual({ ok: false, err: "not_allowed" });
    room.describeAll();
    expect(room.phase).toBe("TIE_VOTING");
    expect(room.game.rounds[0]!.descs.filter((d) => d.tie)).toHaveLength(2);

    expect(room.g(c, "vote", { target: c })).toEqual({ ok: false, err: "not_allowed" });
    const outsider = room.alive().find((id) => id !== a && id !== b && id !== c)!;
    expect(room.g(c, "vote", { target: outsider })).toEqual({ ok: false, err: "not_allowed" });
    expect(room.g(a, "vote", { target: a })).toEqual({ ok: false, err: "not_allowed" });
    room.voteAll({ [a]: b, [b]: a }, a);
    expect(room.game.rounds[0]!.eliminated).toBe(a);
    expect(room.game.rounds[0]!.tie!.votes).toHaveLength(6);
  });

  it("第二次仍平票：无人淘汰，进入下一轮完整描述", () => {
    const { room, a, b } = tied();
    room.describeAll();
    room.voteAll({ [a]: b, [b]: a });
    expect(room.phase).toBe("ROUND_RESULT");
    expect(room.game.rounds[0]).toMatchObject({ eliminated: null, outcome: "tie" });
    expect(room.game.noElim).toBe(1);
    room.fire();
    expect(room.phase).toBe("DESCRIBING");
    expect(room.game.queue).toHaveLength(6);
  });

  it("平票补充描述超时跳过；重投超时全员弃票则无人淘汰", () => {
    const { room } = tied();
    room.advance(T.describe);
    room.advance(T.describe);
    expect(room.phase).toBe("TIE_VOTING");
    room.advance(T.vote);
    expect(room.game.rounds[0]).toMatchObject({ eliminated: null, outcome: "abstain" });
  });

  it("重投时没有合法对象的玩家自动弃票", () => {
    const { room, a, b } = tied();
    room.act(a, { a: "leave" }); // 一名平票者退出，只剩 b 一个候选人
    room.describeAll();
    expect(room.phase).toBe("TIE_VOTING");
    expect(room.game.ballots[b]).toBeNull();
    expect(room.engine().legalTargets(b)).toEqual([]);
  });

  it("重投中途候选人退出：没有可投对象的人自动弃票，其他人投完立刻结算，不用干等", () => {
    const { room, a, b } = tied();
    room.describeAll();
    expect(room.phase).toBe("TIE_VOTING");
    room.act(a, { a: "leave" }); // 只剩 b 一个候选人，b 自己没人可投
    expect(room.phase).toBe("TIE_VOTING");
    expect(room.game.ballots[b]).toBeNull();
    for (const id of room.alive()) if (id !== b) expect(room.g(id, "vote", { target: b })).toEqual({ ok: true });
    expect(room.phase).not.toBe("TIE_VOTING");
    expect(room.game.rounds[0]!.eliminated).toBe(b);
  });

  it("重投中途有人退出时，已经投出的票不会被改成弃票", () => {
    const { room, a, b, c } = tied();
    room.describeAll();
    expect(room.g(b, "vote", { target: a })).toEqual({ ok: true });
    room.act(c, { a: "leave" });
    expect(room.game.ballots[b]).toBe(a);
  });

  it("全员弃票：无人淘汰", () => {
    const room = Room.started(4);
    room.toVoting();
    room.voteAll({});
    expect(room.game.rounds[0]).toMatchObject({ eliminated: null, outcome: "abstain", tie: null });
    expect(room.phase).toBe("ROUND_RESULT");
  });

  it("连续三轮无人淘汰判平局；中途有人被淘汰则重新计数", () => {
    const room = Room.started(8);
    for (let i = 0; i < 2; i++) {
      room.toVoting();
      room.voteAll({});
    }
    expect(room.game.noElim).toBe(2);
    room.eliminate(room.ids_("civilian")[0]!);
    expect(room.game.noElim).toBe(0);

    const room2 = Room.started(4);
    for (let i = 0; i < 3; i++) {
      expect(room2.game.result).toBeNull();
      room2.toVoting();
      room2.voteAll({});
    }
    expect(room2.phase).toBe("GAME_RESULT");
    expect(room2.game.result).toEqual({ winner: "draw", reason: "no_elimination", forfeit: false });
  });
});

describe("胜负判定", () => {
  it.each([3, 4, 5, 6, 7, 8])("%i 人局：卧底全部出局则平民获胜", (n) => {
    const room = Room.started(n);
    for (const u of room.ids_("undercover")) {
      expect(room.game.result).toBeNull();
      room.eliminate(u);
    }
    expect(room.game.result).toEqual({ winner: "civilian", reason: "undercover_out", forfeit: false });
    expect(room.phase).toBe("GAME_RESULT");
  });

  it("3 人局：淘汰一名平民后 1 卧底对 1 平民，卧底获胜", () => {
    const room = Room.started(3);
    room.eliminate(room.ids_("civilian")[0]!);
    expect(room.game.result).toMatchObject({ winner: "undercover", reason: "civilians_down" });
  });

  it.each([
    [4, 1],
    [5, 2],
    [6, 3],
    [7, 3],
    [8, 4],
  ])("%i 人局：淘汰 %i 名平民后平民只剩 2 人，卧底获胜", (n, kills) => {
    const room = Room.started(n);
    for (let i = 0; i < kills; i++) {
      expect(room.game.result).toBeNull();
      room.eliminate(room.ids_("civilian")[0]!);
    }
    expect(room.ids_("civilian")).toHaveLength(2);
    expect(room.game.result).toMatchObject({ winner: "undercover", reason: "civilians_down" });
  });

  it("5 轮投票后卧底仍存活：卧底获胜（优先于平局判定）", () => {
    const room = Room.started(8);
    // 第 1、2 轮淘汰平民，第 3、4、5 轮全员弃票
    room.eliminate(room.ids_("civilian")[0]!);
    room.eliminate(room.ids_("civilian")[0]!);
    room.toVoting();
    room.voteAll({});
    room.toVoting();
    room.voteAll({});
    expect(room.game.result).toBeNull();
    room.toVoting();
    room.voteAll({});
    expect(room.game.round).toBe(5);
    expect(room.game.result).toEqual({ winner: "undercover", reason: "round_limit", forfeit: false });
  });

  it("8 人局淘汰一名卧底后游戏继续", () => {
    const room = Room.started(8);
    room.eliminate(room.ids_("undercover")[0]!);
    expect(room.game.result).toBeNull();
    expect(room.phase).toBe("ROUND_RESULT");
  });
});

describe("游戏结束与再来一局", () => {
  function finished() {
    const room = Room.started(4);
    room.connect("w");
    room.eliminate(room.ids_("undercover")[0]!);
    return room;
  }

  it("结算信息完整：词语、身份、描述与投票记录、淘汰顺序、耗时", () => {
    const room = finished();
    const g = room.view("w").game!;
    expect(g.active).toBe(false);
    expect(g.result!.words.civilian).toBeTruthy();
    expect(g.rounds[0]!.descs).toHaveLength(4);
    expect(g.rounds[0]!.votes).toHaveLength(4);
    expect(g.players.filter((p) => p.out)).toHaveLength(1);
    expect(g.endedAt).toBeGreaterThanOrEqual(g.startedAt);
  });

  it("再来一局：保留玩家与旁观者名单，清除准备状态，不自动加入旁观者", () => {
    const room = finished();
    expect(room.act("w", { a: "play_again" })).toEqual({ ok: false, err: "not_allowed" });
    expect(room.act("p1", { a: "play_again" }).ok).toBe(true);
    expect(room.phase).toBe("LOBBY");
    const users = room.state.users;
    expect(["p1", "p2", "p3", "p4"].every((id) => users[id]!.seat && !users[id]!.ready)).toBe(true);
    expect(users.w!.seat).toBe(false);
    // 重复点击（别人已经点过）得到过期提示而不是出错
    expect(room.act("p2", { a: "play_again" })).toEqual({ ok: false, err: "stale" });
    // 上一局详情保留到下一局开始
    expect(room.view("w").game!.result).not.toBeNull();
    for (const id of ["p1", "p2", "p3", "p4"]) room.act(id, { a: "ready", on: true });
    room.advance(T.countdown);
    expect(room.phase).toBe("WORD_REVEAL");
    expect(room.game.round).toBe(0);
    expect(room.game.rounds).toEqual([]);
  });

  it("无人操作时结算页超时后自动回到大厅", () => {
    const room = finished();
    room.advance(T.gameResult);
    expect(room.phase).toBe("LOBBY");
  });

  it("结算阶段旁观者可以入座准备下一局，玩家可以退回旁观", () => {
    const room = finished();
    expect(room.act("w", { a: "join" }).ok).toBe(true);
    expect(room.act("p1", { a: "leave" }).ok).toBe(true);
    expect(room.game.result!.winner).toBe("civilian");
  });

  it("对局参赛者（含已淘汰）在结束前不能改名，结束后可以", () => {
    const room = Room.started(5);
    const civ = room.ids_("civilian")[0]!;
    room.eliminate(civ);
    expect(room.act(civ, { a: "rename", name: "新名字" })).toEqual({ ok: false, err: "not_allowed" });
    room.eliminate(room.ids_("undercover")[0]!);
    expect(room.act(civ, { a: "rename", name: "新名字" }).ok).toBe(true);
  });
});
