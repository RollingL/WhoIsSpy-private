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
  ])("%i 人局的阵营人数：卧底只有 1 个", (n, expected) => {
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

  it("只淘汰卧底不算赢：白板也要找出来；两者都出局平民获胜", () => {
    const room = start(6, "blank");
    const [uc] = room.ids_("undercover");
    const [blank] = room.ids_("blank");
    room.eliminate(uc!);
    expect(room.phase).toBe("ROUND_RESULT");
    expect(room.chat.some((m) => m.text.includes("身份是【卧底】"))).toBe(true);
    room.eliminate(blank!);
    expect(room.chat.some((m) => m.text.includes("身份是【白板】"))).toBe(true);
    expect(room.phase).toBe("GAME_RESULT");
    expect(room.game.result).toMatchObject({ winner: "civilian", reason: "undercover_out" });
  });

  it("平民只剩 2 人时卧底阵营获胜，即使只剩白板", () => {
    const room = start(6, "blank");
    const [uc] = room.ids_("undercover");
    const civ = room.ids_("civilian");
    room.eliminate(uc!);
    room.eliminate(civ[0]!);
    expect(room.phase).toBe("ROUND_RESULT");
    room.eliminate(civ[1]!);
    expect(room.game.result).toMatchObject({ winner: "undercover", reason: "civilians_down" });
    // 结束后公开全部身份
    expect(room.view(civ[2]!).game!.players.find((p) => p.role === "blank")).toBeTruthy();
  });
});

describe("随机模式", () => {
  /** 多试一些种子，统计各种配置出现的情况 */
  function sample(n: number): Map<Variant, Room> {
    const seen = new Map<Variant, Room>();
    for (let seed = 1; seed <= 60; seed++) {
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
    [11, { civilian: 8, undercover: 1, blank: 2 }],
    [12, { civilian: 9, undercover: 1, blank: 2 }],
  ])("白板 %i 人局：卧底始终 1 名，卧底阵营总人数与经典相同", (n, expected) => {
    const room = start(n, "blank");
    expect(count(room)).toEqual(expected);
    expect(room.chat.some((m) => m.text.includes(`其中卧底 1 人、白板 ${expected.blank} 人`))).toBe(true);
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
