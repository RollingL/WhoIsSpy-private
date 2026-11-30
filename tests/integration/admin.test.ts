import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AdminBank, AdminOp, AdminResponse } from "../../src/shared/admin";
import { WORD_PAIRS } from "../../src/word-bank";
import { startGame } from "./client";
import { startServer, type TestServer } from "./server";

const PASSWORD = "测试密码123";

describe("词库管理后台", () => {
  let server: TestServer;
  let token = "";
  beforeAll(async () => void (server = await startServer({ vars: { ADMIN_PASSWORD: PASSWORD } })));
  afterAll(() => server.stop());

  const api = async (path: string, body?: unknown, auth = token) => {
    const res = await fetch(`${server.url}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", Origin: server.url, Authorization: `Bearer ${auth}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as AdminResponse & { token?: string } };
  };
  const bank = async (): Promise<AdminBank> => {
    const r = await api("/api/admin/bank");
    if (!r.body.ok) throw new Error(r.body.message);
    return r.body.bank;
  };
  const op = async (o: AdminOp, base?: number) => (await api("/api/admin/op", { ...o, base: base ?? (await bank()).version })).body;

  it("密码不对不能登录；没登录不能读写", async () => {
    expect((await api("/api/admin/login", { password: "错的" })).status).toBe(403);
    expect((await api("/api/admin/bank", undefined, "")).status).toBe(401);
    expect((await api("/api/admin/bank", undefined, `${Date.now() + 99999}.${"0".repeat(64)}`)).status).toBe(401);
    expect((await api("/api/admin/op", { op: "delete", ids: [1], base: 1 }, "")).status).toBe(401);
    const ok = await api("/api/admin/login", { password: PASSWORD });
    expect(ok.status).toBe(200);
    token = ok.body.token!;
    expect(token).toMatch(/^\d+\.[0-9a-f]{64}$/);
  });

  it("第一次启动时导入初始词库，分类齐全", async () => {
    const b = await bank();
    expect(b.pairs).toHaveLength(WORD_PAIRS.length);
    expect(b.categories.map((c) => c.name)).toContain("食物饮品");
    expect(b.categories.every((c) => c.weight === 10)).toBe(true);
    expect(b.history).toHaveLength(1);
  });

  it("添加、查重、编辑、标记不常见、批量删除，每次都记一个历史版本", async () => {
    const food = (await bank()).categories.find((c) => c.name === "食物饮品")!;
    const added = await op({ op: "add", cat: food.id, lines: ["示例词甲|示例词乙", "可乐|雪碧", "雪碧 可乐", "坏 词 组", "好吃!|难吃"] });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.message).toContain("新增 1 组");
    expect(added.skipped).toHaveLength(4);
    const mango = added.bank.pairs.find((p) => p[1] === "示例词甲")!;

    const edited = await op({ op: "edit", id: mango[0], a: "示例词甲", b: "示例词丙", cat: food.id, rare: true });
    expect(edited.ok && edited.bank.pairs.find((p) => p[0] === mango[0])).toEqual([mango[0], "示例词甲", "示例词丙", food.id, 1]);
    expect((await op({ op: "edit", id: mango[0], a: "可乐", b: "雪碧", cat: food.id, rare: false })).ok).toBe(false);

    const before = (await bank()).pairs.length;
    const ids = (await bank()).pairs.slice(0, 5).map((p) => p[0]);
    const del = await op({ op: "delete", ids });
    expect(del.ok && del.bank.pairs.length).toBe(before - 5);
    expect((await bank()).history.length).toBe(4);
  });

  it("别处改过之后，用旧版本号提交会被拒绝", async () => {
    const v = (await bank()).version;
    expect((await op({ op: "rare", ids: [(await bank()).pairs[0]![0]], rare: true }, v)).ok).toBe(true);
    const stale = await op({ op: "rare", ids: [(await bank()).pairs[1]![0]], rare: true }, v);
    expect(stale.ok).toBe(false);
    expect(!stale.ok && stale.error).toBe("stale");
  });

  it("分类权重生效：只开一个分类时，开局的词一定来自这个分类，且不抽不常见的", async () => {
    const b = await bank();
    const target = b.categories.find((c) => c.name === "交通出行")!;
    // 把这个分类里除前两组以外的都标为不常见
    const inCat = b.pairs.filter((p) => p[3] === target.id);
    expect((await op({ op: "rare", ids: inCat.slice(2).map((p) => p[0]), rare: true })).ok).toBe(true);
    expect((await op({ op: "rare", ids: inCat.slice(0, 2).map((p) => p[0]), rare: false })).ok).toBe(true);
    const w = await op({ op: "weights", weights: b.categories.map((c) => ({ id: c.id, weight: c.id === target.id ? 50 : 0 })) });
    expect(w.ok).toBe(true);

    const allowed = new Set(inCat.slice(0, 2).flatMap((p) => [p[1], p[2]]));
    const players = await startGame(server, 4);
    for (const p of players) expect(allowed.has(p.game.myWord!)).toBe(true);
    for (const p of players) p.close();
  });

  it("恢复到旧版本：词库、分类权重都变回去，恢复本身也记一个版本", async () => {
    const first = (await bank()).history.at(-1)!;
    const res = await op({ op: "restore", version: first.id });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.bank.pairs).toHaveLength(WORD_PAIRS.length);
    expect(res.bank.categories.every((c) => c.weight === 10)).toBe(true);
    expect(res.bank.pairs.some((p) => p[4])).toBe(false);
    expect(res.bank.history[0]!.summary).toContain(`恢复到版本 #${first.id}`);
  });

  it("分类：新建、改名、删除（词组移到别的分类）", async () => {
    const added = await op({ op: "cat_add", name: "节日", weight: 5 });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const fest = added.bank.categories.find((c) => c.name === "节日")!;
    expect((await op({ op: "add", cat: fest.id, lines: ["春节|中秋节"] })).ok).toBe(true);
    expect((await op({ op: "cat_rename", id: fest.id, name: "节日习俗" })).ok).toBe(true);
    const daily = (await bank()).categories.find((c) => c.name === "日常生活")!;
    const del = await op({ op: "cat_delete", id: fest.id, moveTo: daily.id });
    expect(del.ok).toBe(true);
    if (!del.ok) return;
    expect(del.bank.categories.some((c) => c.id === fest.id)).toBe(false);
  });

  it("重启（重新部署）后改动还在", async () => {
    const before = await bank();
    await server.restart();
    const after = await bank();
    expect(after.version).toBe(before.version);
    expect(after.pairs.length).toBe(before.pairs.length);
  });
});

describe("没设置管理员密码时", () => {
  let server: TestServer;
  beforeAll(async () => void (server = await startServer()));
  afterAll(() => server.stop());

  it("后台不可用", async () => {
    const res = await fetch(`${server.url}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: server.url },
      body: JSON.stringify({ password: "" }),
    });
    expect(res.status).toBe(503);
  });
});
