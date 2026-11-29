import { describe, expect, it } from "vitest";
import { DEFAULT_TIMINGS as T } from "../../src/game/config";
import type { GameMode, Variant } from "../../src/shared/protocol";
import { Room } from "./harness";

/** n 人入座、选好模式、全员准备并走完倒计时 */
function start(n: number, mode: GameMode, seed = 1): Room {
  const room = new Room(seed);
  for (let i = 1; i <= n; i++) {
    room.connect(`p${i}`);
    room.act(`p${i}`, { a: "join" });
  }
  if (mode !== "classic") expect(room.act("p1", { a: "set_mode", mode })).toEqual({ ok: true });
  for (let i = 1; i <= n; i++) room.act(`p${i}`, { a: "ready", on: true });
  room.advance(T.countdown);
  expect(room.phase).toBe("WORD_REVEAL");
  return room;
}

const count = (room: Room) => ({
  civilian: room.ids_("civilian").length,
  undercover: room.ids_("undercover").length,
  blank: room.ids_("blank").length,
});

describe("玩法模式的设置", () => {
  it("默认经典；入座玩家在大厅可以切换并有系统提示；旁观者、对局中、非法值被拒绝", () => {
    const room = new Room();
    room.connect("p1");
    room.connect("p2");
    room.act("p1", { a: "join" });
    expect(room.view("p2").mode).toBe("classic");
    expect(room.act("p2", { a: "set_mode", mode: "blank" })).toEqual({ ok: false, err: "not_allowed" });
    expect(room.act("p1", { a: "set_mode", mode: "hard" as never })).toEqual({ ok: false, err: "bad_request" });
    expect(room.act("p1", { a: "set_mode", mode: "toString" as never })).toEqual({ ok: false, err: "bad_request" });
    expect(room.act("p1", { a: "set_mode", mode: "blank" })).toEqual({ ok: true });
    expect(room.view("p2").mode).toBe("blank");
    expect(room.chat.at(-1)!.text).toBe("p1 把玩法改成了「白板模式」");
    const started = start(3, "classic");
    expect(started.act("p1", { a: "set_mode", mode: "random" })).toEqual({ ok: false, err: "not_allowed" });
  });

  it("皮肤：全房间共用，入座玩家在大厅里可以换，换了会通知大家", () => {
    const room = new Room();
    room.connect("p1");
    room.connect("p2");
    room.act("p1", { a: "join" });
    expect(room.view("p2").skin).toBe("style1");
    expect(room.act("p2", { a: "set_skin", skin: "style2" })).toEqual({ ok: false, err: "not_allowed" });
    expect(room.act("p1", { a: "set_skin", skin: "neon" as never })).toEqual({ ok: false, err: "bad_request" });
    expect(room.act("p1", { a: "set_skin", skin: "toString" as never })).toEqual({ ok: false, err: "bad_request" });
    expect(room.act("p1", { a: "set_skin", skin: "style2" })).toEqual({ ok: true });
    expect(room.view("p2").skin).toBe("style2");
    expect(room.chat.at(-1)!.text).toBe("p1 把皮肤换成了「派对」");
    room.state.skin = "gone" as never;
    expect(room.view("p1").skin).toBe("style1");
    const started = start(3, "classic");
    expect(started.act("p1", { a: "set_skin", skin: "classic" })).toEqual({ ok: false, err: "not_allowed" });
  });

  it("旧版本保存的状态与对局没有模式字段，按经典处理", () => {
    const room = start(4, "classic");
    delete room.state.mode;
    delete room.game.mode;
    delete room.game.variant;
    expect(room.view("p1").mode).toBe("classic");
    expect(room.view("p1").game).toMatchObject({ mode: "classic", variant: "classic" });
  });
});

describe("白板模式", () => {
  it.each([
    [6, { civilian: 4, undercover: 1, blank: 1 }],
    [7, { civilian: 5, undercover: 1, blank: 1 }],
    [8, { civilian: 6, undercover: 1, blank: 1 }],
  ])("%i 人局的阵营人数：1 卧底 1 白板", (n, expected) => {
    const room = start(n, "blank");
    expect(count(room)).toEqual(expected);
    expect(room.chat.some((m) => m.text.includes("其中卧底 1 人、白板 1 人"))).toBe(true);
  });

  it.each([3, 4, 5])("%i 人局不出现白板，按经典进行", (n) => {
    const room = start(n, "blank");
    expect(count(room).blank).toBe(0);
    expect(room.game.variant).toBe("classic");
  });

  it("白板拿不到词，也看不到别人的词和身份", () => {
    const room = start(6, "blank");
    const blank = room.ids_("blank")[0]!;
    const view = room.view(blank).game!;
    expect(view.myWord).toBe("");
    expect(view.variant).toBe("blank");
    expect(JSON.stringify(view)).not.toContain(room.game.words.civilian);
    expect(JSON.stringify(view)).not.toContain(room.game.words.undercover);
    expect(view.players.every((p) => p.role === undefined)).toBe(true);
    expect(room.view(room.ids_("civilian")[0]!).game!.myWord).toBe(room.game.words.civilian);
    // 旁观者：不是参赛者，没有词
    room.connect("w");
    expect(room.view("w").game!.myWord).toBeNull();
  });

  it("只投出卧底不算赢：还要把白板投出去；白板猜错后平民获胜", () => {
    const room = start(6, "blank");
    const [uc] = room.ids_("undercover");
    const [blank] = room.ids_("blank");
    room.eliminate(uc!);
    expect(room.phase).toBe("ROUND_RESULT");
    room.eliminate(blank!);
    expect(room.phase).toBe("BLANK_GUESS");
    room.g(blank!, "guess", { text: "猜错" });
    expect(room.game.result).toEqual({ winner: "civilian", reason: "undercover_out", forfeit: false });
    expect(room.view(blank!).game!.result!.blankWon).toBe(false);
  });

  it("平民人数不比「卧底 + 白板」多时卧底获胜，活着的白板一同获胜", () => {
    const room = start(6, "blank");
    const civ = room.ids_("civilian");
    room.eliminate(civ[0]!);
    expect(room.phase).toBe("ROUND_RESULT");
    room.eliminate(civ[1]!);
    expect(room.game.result).toEqual({ winner: "undercover", reason: "civilians_down", forfeit: false, blankWon: true });
    expect(room.chat.at(-1)!.text).toBe("游戏结束，卧底获胜！白板活到了最后，也算获胜");
  });

  it("卧底出局后白板撑到平民人数不比自己多：白板独自获胜", () => {
    const room = start(6, "blank");
    const civ = room.ids_("civilian");
    room.eliminate(room.ids_("undercover")[0]!);
    for (let i = 0; i < 2; i++) room.eliminate(civ[i]!);
    expect(room.phase).toBe("ROUND_RESULT");
    room.eliminate(civ[2]!);
    expect(room.game.result).toEqual({ winner: "blank", reason: "blank_last", forfeit: false, blankWon: true });
  });

  it("带白板的局不限投票轮数；连续 3 轮无人淘汰仍判平局", () => {
    const room = start(12, "blank");
    const civ = room.ids_("civilian");
    // 9 平民 2 卧底 1 白板：投出 5 名平民后还剩 4 > 3，继续
    for (let i = 0; i < 5; i++) room.eliminate(civ[i]!);
    expect(room.phase).toBe("ROUND_RESULT");
    for (let i = 0; i < 2; i++) {
      room.toVoting();
      room.voteAll({}, null);
      expect(room.phase).toBe("ROUND_RESULT");
    }
    expect(room.game.round).toBe(7);
    room.toVoting();
    room.voteAll({}, null);
    expect(room.game.result).toMatchObject({ winner: "draw", reason: "no_elimination" });
  });

  /** 6 人白板局，第一轮把白板投出，停在猜词阶段 */
  function guessing(n = 6) {
    const room = start(n, "blank");
    const [blank] = room.ids_("blank");
    room.eliminate(blank!);
    expect(room.phase).toBe("BLANK_GUESS");
    return { room, blank: blank! };
  }

  it("白板被投出后进入猜词阶段：身份公开、所有人禁言、白板看不到旁观频道", () => {
    const { room, blank } = guessing();
    const civ = room.ids_("civilian")[0]!;
    const view = room.view(civ).game!;
    expect(view.guesser).toBe(blank);
    expect(view.players.find((p) => p.id === blank)!.role).toBe("blank");
    expect(view.players.filter((p) => p.role !== undefined)).toHaveLength(1);
    expect(room.view(blank).chat).toBeNull();
    expect(room.view(civ).chat).toBeNull();
    expect(room.engine().canSee(blank, "spectator")).toBe(false);
    expect(JSON.stringify(room.view(blank))).not.toContain(room.game.words.civilian);
    expect(room.chat.at(-1)!.text).toContain("身份是【白板】");
  });

  it("猜错：白板出局，公布猜的词，游戏继续；之后平民获胜时白板不算赢", () => {
    const { room, blank } = guessing();
    const civ = room.ids_("civilian")[0]!;
    expect(room.g(civ, "guess", { text: room.game.words.civilian })).toEqual({ ok: false, err: "not_allowed" });
    expect(room.g(blank, "guess", { text: "   " })).toEqual({ ok: false, err: "text_invalid" });
    expect(room.g(blank, "guess", { text: "不对的词" })).toEqual({ ok: true });
    expect(room.phase).toBe("ROUND_RESULT");
    expect(room.game.guesser).toBeUndefined();
    expect(room.game.players.find((p) => p.id === blank)).toMatchObject({ alive: false, out: { round: 1, reason: "voted" } });
    expect(room.game.rounds[0]!.guess).toEqual({ pid: blank, text: "不对的词", correct: false });
    expect(room.chat.at(-1)!.text).toBe(`${blank} 猜平民的词语是「不对的词」，猜错了`);
    expect(room.view(blank).chat).toBe("spectator");
    room.eliminate(room.ids_("undercover")[0]!);
    expect(room.game.result).toEqual({ winner: "civilian", reason: "undercover_out", forfeit: false });
    expect(room.view(blank).game!.result!.blankWon).toBe(false);
  });

  it("猜词阶段平民退出到人数不足：还没猜完的白板不算在场，也不算赢", () => {
    const { room, blank } = guessing();
    // 4 平民 1 卧底（白板待猜词）：3 名平民退出后平民 1 ≤ 卧底 1
    for (const id of room.ids_("civilian").slice(0, 3)) room.act(id, { a: "leave" });
    expect(room.game.result).toEqual({ winner: "undercover", reason: "civilians_down", forfeit: true });
    expect(room.game.players.find((p) => p.id === blank)!.alive).toBe(false);
  });

  it("猜对：白板独自获胜，游戏立刻结束", () => {
    const { room, blank } = guessing();
    expect(room.g(blank, "guess", { text: ` ${room.game.words.civilian} ` })).toEqual({ ok: true });
    expect(room.phase).toBe("GAME_RESULT");
    expect(room.game.result).toEqual({ winner: "blank", reason: "blank_guess", forfeit: false, blankWon: true });
    expect(room.game.rounds[0]!.guess).toMatchObject({ correct: true });
    expect(room.chat.at(-1)!.text).toBe("游戏结束，白板获胜！");
  });

  it("猜卧底的词不算对", () => {
    const { room, blank } = guessing();
    room.g(blank, "guess", { text: room.game.words.undercover });
    expect(room.phase).toBe("ROUND_RESULT");
  });

  it("猜词超时视为没猜，游戏继续", () => {
    const { room, blank } = guessing();
    room.advance(T.guess);
    expect(room.phase).toBe("ROUND_RESULT");
    expect(room.game.rounds[0]!.guess).toEqual({ pid: blank, text: null, correct: false });
    expect(room.chat.at(-1)!.text).toBe(`${blank} 没有猜词`);
  });

  it("猜词阶段白板退出：按被投票淘汰算，游戏继续", () => {
    const { room, blank } = guessing();
    room.act(blank, { a: "leave" });
    expect(room.phase).toBe("ROUND_RESULT");
    expect(room.game.players.find((p) => p.id === blank)!.out).toEqual({ round: 1, reason: "voted" });
  });

  it("猜词阶段卧底退出：平民获胜，还没猜完的白板不算赢", () => {
    const { room, blank } = guessing();
    room.act(room.ids_("undercover")[0]!, { a: "leave" });
    expect(room.game.result).toEqual({ winner: "civilian", reason: "undercover_out", forfeit: true });
    expect(room.game.guesser).toBeUndefined();
    expect(room.game.players.find((p) => p.id === blank)!.alive).toBe(false);
  });

  it("猜词阶段平民退出不影响猜词", () => {
    const { room, blank } = guessing();
    room.act(room.ids_("civilian")[0]!, { a: "leave" });
    expect(room.phase).toBe("BLANK_GUESS");
    expect(room.g(blank, "guess", { text: room.game.words.civilian })).toEqual({ ok: true });
    expect(room.game.result).toMatchObject({ winner: "blank" });
  });

  it("白板主动退出没有猜词机会；其他阶段不能猜词", () => {
    const room = start(6, "blank");
    const [blank] = room.ids_("blank");
    expect(room.g(blank!, "guess", { text: room.game.words.civilian })).toEqual({ ok: false, err: "stale" });
    room.act(blank!, { a: "leave" });
    expect(room.phase).toBe("WORD_REVEAL");
    expect(room.game.guesser).toBeUndefined();
    expect(room.chat.at(-1)!.text).toContain("退出了游戏，身份是【白板】");
  });

  it("平票重投后被投出的白板同样可以猜词", () => {
    const room = start(6, "blank");
    const [blank] = room.ids_("blank");
    const [uc] = room.ids_("undercover");
    const civ = room.ids_("civilian");
    room.toVoting();
    room.voteAll({ [civ[0]!]: blank!, [civ[1]!]: blank!, [civ[2]!]: uc!, [civ[3]!]: uc! }, null);
    expect(room.phase).toBe("TIE_DESCRIBING");
    room.describeAll();
    room.voteAll({}, blank!);
    expect(room.phase).toBe("BLANK_GUESS");
  });
});

describe("随机模式", () => {
  /** 多试一些种子，统计各种配置出现的情况 */
  function sample(n: number): Map<Variant, Room> {
    const seen = new Map<Variant, Room>();
    for (let seed = 1; seed <= 200; seed++) {
      const room = start(n, "random", seed);
      if (!seen.has(room.game.variant!)) seen.set(room.game.variant!, room);
    }
    return seen;
  }

  it("6 人及以上三种配置都会出现；不足 6 人不会出现白板", () => {
    expect([...sample(6).keys()].sort()).toEqual(["blank", "classic", "noword"]);
    expect([...sample(5).keys()].sort()).toEqual(["classic", "noword"]);
  });

  it("开局不公布配置：系统消息与对局视图都不透露，结束后才揭晓", () => {
    for (const [variant, room] of sample(6)) {
      expect(room.chat.some((m) => m.text.includes("随机模式，身份配置保密"))).toBe(true);
      expect(room.chat.some((m) => /卧底 \d 人|白板 \d 人/.test(m.text))).toBe(false);
      for (const id of room.alive()) expect(room.view(id).game).not.toHaveProperty("variant");
      // 全员退出 → 终止，此时公开
      for (const id of room.alive()) room.act(id, { a: "leave" });
      expect(room.phase).toBe("GAME_RESULT");
      expect(room.view("p1").game!.variant).toBe(variant);
    }
  });

  it("平民无词：平民拿不到词，只有卧底有词；人数与胜负规则同经典", () => {
    const room = sample(6).get("noword")!;
    expect(count(room)).toEqual({ civilian: 5, undercover: 1, blank: 0 });
    expect(room.game.words.civilian).toBe("");
    expect(room.game.words.undercover).not.toBe("");
    for (const id of room.ids_("civilian")) expect(room.view(id).game!.myWord).toBe("");
    const [uc] = room.ids_("undercover");
    expect(room.view(uc!).game!.myWord).toBe(room.game.words.undercover);
    room.eliminate(uc!);
    expect(room.game.result).toMatchObject({ winner: "civilian", reason: "undercover_out" });
    expect(room.view("p1").game!.result!.words.civilian).toBe("");
  });

  it("平民无词是彩蛋：大约一成的局", () => {
    for (const n of [5, 8]) {
      let noword = 0;
      for (let seed = 1; seed <= 400; seed++) if (start(n, "random", seed).game.variant === "noword") noword++;
      expect(noword).toBeGreaterThan(20);
      expect(noword).toBeLessThan(60);
    }
  });

  it("随机到带白板时人数与白板模式相同", () => {
    expect(count(sample(8).get("blank")!)).toEqual({ civilian: 6, undercover: 1, blank: 1 });
  });
});

describe("9～12 人局", () => {
  it.each([
    [9, { civilian: 7, undercover: 2, blank: 0 }],
    [10, { civilian: 8, undercover: 2, blank: 0 }],
    [11, { civilian: 8, undercover: 3, blank: 0 }],
    [12, { civilian: 9, undercover: 3, blank: 0 }],
  ])("经典 %i 人局的阵营人数", (n, expected) => {
    expect(count(start(n, "classic"))).toEqual(expected);
  });

  it.each([
    [9, { civilian: 7, undercover: 1, blank: 1 }],
    [10, { civilian: 8, undercover: 1, blank: 1 }],
    [11, { civilian: 8, undercover: 2, blank: 1 }],
    [12, { civilian: 9, undercover: 2, blank: 1 }],
  ])("白板 %i 人局：白板始终 1 名，11、12 人局 2 名卧底", (n, expected) => {
    const room = start(n, "blank");
    expect(count(room)).toEqual(expected);
    expect(room.chat.some((m) => m.text.includes(`其中卧底 ${expected.undercover} 人、白板 1 人`))).toBe(true);
  });

  it("白板 12 人局要把 2 名卧底和白板都投出去", () => {
    const room = start(12, "blank");
    const uc = room.ids_("undercover");
    const [blank] = room.ids_("blank");
    room.eliminate(uc[0]!);
    room.eliminate(uc[1]!);
    expect(room.phase).toBe("ROUND_RESULT");
    room.eliminate(blank!);
    room.advance(T.guess);
    expect(room.game.result).toMatchObject({ winner: "civilian", reason: "undercover_out" });
  });

  it("12 人局最多 9 轮投票：第 5 轮后仍继续，第 9 轮后卧底阵营仍存活则获胜", () => {
    const room = start(12, "classic");
    const civ = room.ids_("civilian");
    const uc = room.ids_("undercover");
    // 前 6 轮各淘汰一名平民（剩 3 名平民，尚未触发「平民不足」），再淘汰两名卧底
    for (let i = 0; i < 6; i++) room.eliminate(civ[i]!);
    expect(room.game.round).toBe(6);
    expect(room.phase).toBe("ROUND_RESULT");
    room.eliminate(uc[0]!);
    room.eliminate(uc[1]!);
    expect(room.phase).toBe("ROUND_RESULT");
    // 第 9 轮全员弃票：轮数用完，卧底阵营获胜
    room.toVoting();
    room.voteAll({}, null);
    expect(room.game.round).toBe(9);
    expect(room.game.result).toMatchObject({ winner: "undercover", reason: "round_limit" });
  });

  it("12 人局找出全部 3 名卧底，平民获胜", () => {
    const room = start(12, "classic");
    for (const id of room.ids_("undercover")) room.eliminate(id);
    expect(room.game.result).toMatchObject({ winner: "civilian", reason: "undercover_out" });
  });
});

describe("卧底人数设置", () => {
  const set = (room: Room, count: number) => room.act("p1", { a: "set_undercover", count });

  it("默认自动；入座玩家在大厅可改并有系统提示；旁观者与非法值被拒绝", () => {
    const room = new Room();
    room.connect("p1");
    room.connect("p2");
    room.act("p1", { a: "join" });
    expect(room.view("p2").undercover).toBe(0);
    expect(room.act("p2", { a: "set_undercover", count: 2 })).toEqual({ ok: false, err: "not_allowed" });
    for (const bad of [4, -1, 1.5]) expect(set(room, bad)).toEqual({ ok: false, err: "bad_request" });
    expect(set(room, 2)).toEqual({ ok: true });
    expect(room.view("p2").undercover).toBe(2);
    expect(room.chat.at(-1)!.text).toBe("p1 把卧底人数改成了 2 人");
    expect(set(room, 0)).toEqual({ ok: true });
    expect(room.chat.at(-1)!.text).toBe("p1 把卧底人数改成了自动");
  });

  function startWith(n: number, mode: GameMode, undercover: number): Room {
    const room = new Room();
    for (let i = 1; i <= n; i++) {
      room.connect(`p${i}`);
      room.act(`p${i}`, { a: "join" });
    }
    if (mode !== "classic") room.act("p1", { a: "set_mode", mode });
    expect(set(room, undercover)).toEqual({ ok: true });
    for (let i = 1; i <= n; i++) room.act(`p${i}`, { a: "ready", on: true });
    room.advance(T.countdown);
    return room;
  }

  it.each([
    [8, "classic", 3, { civilian: 5, undercover: 3, blank: 0 }],
    [8, "classic", 1, { civilian: 7, undercover: 1, blank: 0 }],
    [10, "blank", 2, { civilian: 7, undercover: 2, blank: 1 }],
    [12, "blank", 1, { civilian: 10, undercover: 1, blank: 1 }],
    // 人数不够时自动减少
    [4, "classic", 3, { civilian: 3, undercover: 1, blank: 0 }],
    [5, "classic", 3, { civilian: 3, undercover: 2, blank: 0 }],
    [6, "blank", 3, { civilian: 4, undercover: 1, blank: 1 }],
    [8, "blank", 3, { civilian: 5, undercover: 2, blank: 1 }],
  ] as const)("%i 人 %s 局指定 %i 名卧底", (n, mode, undercover, expected) => {
    const room = startWith(n, mode, undercover);
    expect(count(room)).toEqual(expected);
    expect(room.chat.some((m) => m.text.includes(`其中卧底 ${expected.undercover} 人`))).toBe(true);
  });
});
