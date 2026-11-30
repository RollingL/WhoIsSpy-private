import { describe, expect, it } from "vitest";
import { DEFAULT_TIMINGS as T } from "../../src/game/config";
import { Room } from "./harness";

function lobby(n: number): Room {
  const room = new Room();
  for (let i = 1; i <= n; i++) room.connect(`p${i}`);
  return room;
}

describe("进入房间与昵称", () => {
  it("新用户默认是旁观者", () => {
    const room = lobby(1);
    expect(room.state.users.p1).toMatchObject({ seat: false, ready: false, online: true });
  });

  it("改名校验：非法、重复（不区分大小写）、合法", () => {
    const room = lobby(2);
    expect(room.act("p1", { a: "rename", name: "" })).toEqual({ ok: false, err: "name_invalid" });
    expect(room.act("p1", { a: "rename", name: "一二三四五六七八九十一二三" })).toEqual({ ok: false, err: "name_invalid" });
    expect(room.act("p1", { a: "rename", name: "<b>x</b>" })).toEqual({ ok: false, err: "name_invalid" });
    expect(room.act("p1", { a: "rename", name: "P2" })).toEqual({ ok: false, err: "name_taken" });
    expect(room.act("p1", { a: "rename", name: " 小明Ab1 " })).toEqual({ ok: true });
    expect(room.state.users.p1!.name).toBe("小明Ab1");
  });

  it("会话恢复时昵称已被占用会自动加后缀", () => {
    const room = lobby(1);
    room.connect("x", "p1");
    expect(room.state.users.x!.name).toBe("p12");
  });

  it("总在线人数达到上限后拒绝新用户，但已存在的用户可以重连", () => {
    const room = new Room(1, T, 2);
    room.connect("a");
    room.connect("b");
    expect(room.connect("c")).toEqual({ ok: false, err: "full" });
    room.disconnect("a");
    expect(room.connect("c")).toEqual({ ok: true });
    expect(room.connect("a")).toEqual({ ok: true });
  });
});

describe("座位与准备", () => {
  it("加入、退出、准备、取消准备", () => {
    const room = lobby(1);
    expect(room.act("p1", { a: "ready", on: true })).toEqual({ ok: false, err: "not_allowed" });
    room.act("p1", { a: "join" });
    room.act("p1", { a: "ready", on: true });
    expect(room.state.users.p1).toMatchObject({ seat: true, ready: true });
    room.act("p1", { a: "ready", on: false });
    expect(room.state.users.p1!.ready).toBe(false);
    room.act("p1", { a: "leave" });
    expect(room.state.users.p1).toMatchObject({ seat: false, ready: false });
  });

  it("最多 12 人参赛，第 13 人只能旁观", () => {
    const room = lobby(13);
    for (let i = 1; i <= 12; i++) expect(room.act(`p${i}`, { a: "join" }).ok).toBe(true);
    expect(room.act("p13", { a: "join" })).toEqual({ ok: false, err: "full" });
    room.act("p1", { a: "leave" });
    expect(room.act("p13", { a: "join" }).ok).toBe(true);
  });
});

describe("自动开始", () => {
  it("不足 3 人全员准备也不会开始", () => {
    const room = lobby(2);
    for (const id of ["p1", "p2"]) {
      room.act(id, { a: "join" });
      room.act(id, { a: "ready", on: true });
    }
    expect(room.phase).toBe("LOBBY");
  });

  it("全员准备后进入 5 秒倒计时，结束后开始游戏；旁观者不会被加入", () => {
    const room = lobby(4);
    for (const id of ["p1", "p2", "p3"]) {
      room.act(id, { a: "join" });
      room.act(id, { a: "ready", on: true });
    }
    expect(room.phase).toBe("COUNTDOWN");
    expect(room.state.endsAt).toBe(room.now + 5000);
    room.advance(4999);
    expect(room.phase).toBe("COUNTDOWN");
    room.advance(1);
    expect(room.phase).toBe("WORD_REVEAL");
    expect(room.game.players.map((p) => p.id).sort()).toEqual(["p1", "p2", "p3"]);
    expect(Object.values(room.state.users).every((u) => !u.ready)).toBe(true);
  });

  it.each([
    ["取消准备", (r: Room) => r.act("p1", { a: "ready", on: false })],
    ["退出座位", (r: Room) => r.act("p1", { a: "leave" })],
    ["玩家掉线", (r: Room) => r.disconnect("p1")],
    ["新玩家入座", (r: Room) => r.act("p4", { a: "join" })],
  ])("倒计时期间%s会取消倒计时", (_name, breakIt) => {
    const room = lobby(4);
    for (const id of ["p1", "p2", "p3"]) {
      room.act(id, { a: "join" });
      room.act(id, { a: "ready", on: true });
    }
    expect(room.phase).toBe("COUNTDOWN");
    breakIt(room);
    expect(room.phase).toBe("LOBBY");
    expect(room.state.endsAt).toBeNull();
    room.advance(T.countdown);
    expect(room.phase).toBe("LOBBY");
  });

  it("取消后重新满足条件会重新倒计时", () => {
    const room = lobby(3);
    for (const id of ["p1", "p2", "p3"]) {
      room.act(id, { a: "join" });
      room.act(id, { a: "ready", on: true });
    }
    room.act("p1", { a: "ready", on: false });
    room.advance(3000);
    room.act("p1", { a: "ready", on: true });
    expect(room.state.endsAt).toBe(room.now + 5000);
  });

  it("无房主防卡死：其余人都准备后，迟迟不准备的玩家被转为旁观并自动开局", () => {
    const room = lobby(4);
    for (const id of ["p1", "p2", "p3", "p4"]) room.act(id, { a: "join" });
    for (const id of ["p1", "p2", "p3"]) room.act(id, { a: "ready", on: true });
    expect(room.phase).toBe("LOBBY");
    expect(room.state.kickAt).toBe(room.now + T.readyKick);
    room.fire();
    expect(room.state.users.p4!.seat).toBe(false);
    expect(room.phase).toBe("COUNTDOWN");
  });

  it("准备人数不足 3 人时不会启动踢人计时", () => {
    const room = lobby(4);
    for (const id of ["p1", "p2", "p3", "p4"]) room.act(id, { a: "join" });
    for (const id of ["p1", "p2"]) room.act(id, { a: "ready", on: true });
    expect(room.state.kickAt).toBeNull();
  });

  it("大厅中掉线超过宽限时间的玩家被移除", () => {
    const room = lobby(3);
    room.act("p1", { a: "join" });
    room.disconnect("p1");
    room.advance(T.offlineGrace - 1);
    expect(room.state.users.p1).toBeDefined();
    room.advance(1);
    expect(room.state.users.p1).toBeUndefined();
  });
});

describe("游戏进行中的新用户", () => {
  it("只能旁观，不能加入当前对局，也看不到任何秘密", () => {
    const room = Room.started(4);
    room.connect("late");
    expect(room.act("late", { a: "join" })).toEqual({ ok: false, err: "not_allowed" });
    const view = room.view("late");
    expect(view.game!.myWord).toBeNull();
    expect(view.game!.players.every((p) => p.role === undefined)).toBe(true);
  });
});

describe("房间空闲清理", () => {
  it("所有人离开超过清理时间后清空临时数据", () => {
    const room = lobby(1);
    room.disconnect("p1");
    room.fire();
    expect(Object.keys(room.state.users)).toHaveLength(0);
    expect(room.state.idleSince).not.toBeNull();
    const e = room.engine();
    e.tick(room.now + T.idleCleanup);
    expect(e.purgeChat).toBe(true);
    expect(e.nextDeadline()).toBeNull();
  });
});

describe("游戏设置", () => {
  it("默认使用配置里的时长", () => {
    const room = lobby(1);
    expect(room.view("p1").settings).toEqual({ describe: 60, discuss: 180, vote: 30 });
  });

  it("入座玩家可以在大厅修改，所有人可见并有系统提示", () => {
    const room = lobby(2);
    room.act("p1", { a: "join" });
    expect(room.act("p1", { a: "set_option", key: "describe", value: 90 })).toEqual({ ok: true });
    expect(room.view("p2").settings).toEqual({ describe: 90, discuss: 180, vote: 30 });
    expect(room.chat.at(-1)).toMatchObject({ kind: "system", ch: "public", text: "p1 把描述时间改成了 90 秒" });
    // 改成当前值：成功但不重复提示
    const count = room.chat.length;
    expect(room.act("p1", { a: "set_option", key: "describe", value: 90 })).toEqual({ ok: true });
    expect(room.chat.length).toBe(count);
    room.act("p1", { a: "set_option", key: "discuss", value: 300 });
    expect(room.chat.at(-1)!.text).toBe("p1 把讨论时间改成了 5 分钟");
  });

  it("旁观者不能改；不在可选值里的数值与未知项被拒绝", () => {
    const room = lobby(2);
    room.act("p1", { a: "join" });
    expect(room.act("p2", { a: "set_option", key: "vote", value: 15 })).toEqual({ ok: false, err: "not_allowed" });
    expect(room.act("p1", { a: "set_option", key: "vote", value: 1 })).toEqual({ ok: false, err: "bad_request" });
    expect(room.act("p1", { a: "set_option", key: "vote", value: 15.5 })).toEqual({ ok: false, err: "bad_request" });
    for (const key of ["countdown", "toString", "__proto__"]) {
      expect(room.act("p1", { a: "set_option", key, value: 30 } as never)).toEqual({ ok: false, err: "bad_request" });
    }
    expect(room.view("p1").settings).toEqual({ describe: 60, discuss: 180, vote: 30 });
  });

  it("倒计时与对局中不能改，结算阶段可以改", () => {
    const room = lobby(3);
    for (const id of ["p1", "p2", "p3"]) room.act(id, { a: "join" });
    for (const id of ["p1", "p2", "p3"]) room.act(id, { a: "ready", on: true });
    expect(room.phase).toBe("COUNTDOWN");
    expect(room.act("p1", { a: "set_option", key: "vote", value: 15 })).toEqual({ ok: false, err: "not_allowed" });
    room.advance(T.countdown);
    expect(room.phase).toBe("WORD_REVEAL");
    expect(room.act("p1", { a: "set_option", key: "vote", value: 15 })).toEqual({ ok: false, err: "not_allowed" });
    room.act("p1", { a: "leave" });
    room.act("p2", { a: "leave" });
    expect(room.phase).toBe("GAME_RESULT");
    expect(room.act("p3", { a: "set_option", key: "vote", value: 15 })).toEqual({ ok: true });
  });

  it("修改后的时长在下一局生效，并保留到之后的对局", () => {
    const room = lobby(3);
    for (const id of ["p1", "p2", "p3"]) room.act(id, { a: "join" });
    room.act("p1", { a: "set_option", key: "describe", value: 30 });
    room.act("p1", { a: "set_option", key: "discuss", value: 60 });
    room.act("p1", { a: "set_option", key: "vote", value: 45 });
    for (const id of ["p1", "p2", "p3"]) room.act(id, { a: "ready", on: true });
    room.advance(T.countdown);
    room.confirmWords();
    expect(room.phase).toBe("DESCRIBING");
    expect(room.state.endsAt).toBe(room.now + 30_000);
    // 每位发言人都重新计时
    room.g(room.game.queue[0]!, "describe", { text: "第一句" });
    expect(room.state.endsAt).toBe(room.now + 30_000);
    room.describeAll();
    expect(room.phase).toBe("DISCUSSING");
    expect(room.state.endsAt).toBe(room.now + 60_000);
    room.endDiscussion();
    expect(room.phase).toBe("VOTING");
    expect(room.state.endsAt).toBe(room.now + 45_000);
  });

  it("旧版本保存的状态里没有设置字段，也能正常读取和修改", () => {
    const room = lobby(1);
    delete room.state.settings;
    expect(room.view("p1").settings).toEqual({ describe: 60, discuss: 180, vote: 30 });
    room.act("p1", { a: "join" });
    expect(room.act("p1", { a: "set_option", key: "vote", value: 60 })).toEqual({ ok: true });
    expect(room.view("p1").settings.vote).toBe(60);
  });
});

describe("头像", () => {
  it("可以选表情和底色，所有人可见；都选回默认时清除", () => {
    const room = lobby(2);
    expect(room.view("p2").users.find((u) => u.id === "p1")).not.toHaveProperty("avatar");
    expect(room.act("p1", { a: "set_avatar", emoji: 3, color: null })).toEqual({ ok: true });
    expect(room.view("p2").users.find((u) => u.id === "p1")!.avatar).toEqual({ emoji: 3, color: null });
    room.act("p1", { a: "set_avatar", emoji: 3, color: 11 });
    expect(room.view("p2").users.find((u) => u.id === "p1")!.avatar).toEqual({ emoji: 3, color: 11 });
    room.act("p1", { a: "set_avatar", emoji: null, color: null });
    expect(room.state.users.p1).not.toHaveProperty("avatar");
  });

  it("超出范围或格式不对的值被拒绝", () => {
    const room = lobby(1);
    for (const bad of [
      { emoji: 24, color: null },
      { emoji: -1, color: null },
      { emoji: 1.5, color: null },
      { emoji: "🐶", color: null },
      { emoji: null, color: 12 },
      { emoji: null },
    ]) {
      expect(room.act("p1", { a: "set_avatar", ...bad } as never)).toEqual({ ok: false, err: "bad_request" });
    }
    expect(room.state.users.p1).not.toHaveProperty("avatar");
  });

  it("对局中也可以换；重新进入房间时沿用会话里记住的头像", () => {
    const room = Room.started(3);
    expect(room.act("p1", { a: "set_avatar", emoji: 0, color: 0 })).toEqual({ ok: true });
    room.connect("late", "late", { emoji: 5, color: 2 });
    expect(room.state.users.late!.avatar).toEqual({ emoji: 5, color: 2 });
  });
});

describe("清空聊天记录", () => {
  it("入座玩家在大厅可以清空，并留下一条系统提示；旁观者与对局中不行", () => {
    const room = new Room();
    room.connect("p1");
    room.connect("w");
    room.act("p1", { a: "join" });
    expect(room.act("w", { a: "clear_chat" })).toEqual({ ok: false, err: "not_allowed" });
    const e = room.engine();
    expect(e.act("p1", { a: "clear_chat" }, room.now)).toEqual({ ok: true });
    expect(e.purgeChat).toBe(true);
    expect(e.chat.map((m) => m.text)).toEqual(["p1 清空了聊天记录"]);

    const started = Room.started(3);
    expect(started.act("p1", { a: "clear_chat" })).toEqual({ ok: false, err: "not_allowed" });
  });
});

describe("玩家序号", () => {
  it("序号按入座先后排：先进房间、后入座的人排在已入座玩家后面", () => {
    const room = lobby(4);
    for (const id of ["p3", "p2", "p4"]) room.act(id, { a: "join" });
    const seated = () => room.view("p1").users.filter((u) => u.seat).map((u) => u.id);
    expect(seated()).toEqual(["p3", "p2", "p4"]);
    room.act("p1", { a: "join" }); // 最早进房间的人最后入座
    expect(seated()).toEqual(["p3", "p2", "p4", "p1"]);
    // 离座再入座：排到最后，其他人依次前移
    room.act("p3", { a: "leave" });
    room.act("p3", { a: "join" });
    expect(seated()).toEqual(["p2", "p4", "p1", "p3"]);
    // 重复点加入、掉线重连都不改变顺序
    room.act("p2", { a: "join" });
    room.disconnect("p2");
    room.connect("p2");
    expect(seated()).toEqual(["p2", "p4", "p1", "p3"]);
    for (const id of seated()) room.act(id, { a: "ready", on: true });
    room.advance(T.countdown);
    expect(room.game.players.map((p) => p.id)).toEqual(["p2", "p4", "p1", "p3"]);
  });

  it("对局里的玩家顺序与大厅入座顺序一致，和身份无关", () => {
    const orders = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      const room = Room.started(6, seed);
      expect(room.game.players.map((p) => p.id)).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
      orders.add(room.ids_("undercover")[0]!);
    }
    expect(orders.size).toBeGreaterThan(3);
  });
});
