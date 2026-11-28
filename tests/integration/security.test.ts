import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CLOSE } from "../../src/shared/protocol";
import { WORD_PAIRS } from "../../src/word-bank";
import { Client } from "./client";
import { startServer, type TestServer } from "./server";

describe("会话与来源校验", () => {
  let server: TestServer;
  beforeAll(async () => void (server = await startServer()));
  afterAll(() => server.stop());

  it("会话 Cookie 为 HttpOnly + SameSite，令牌不可预测；接口响应禁止缓存", async () => {
    const res = await fetch(`${server.url}/api/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: server.url },
      body: JSON.stringify({ name: "曲奇" }),
    });
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^sid=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+$/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(JSON.stringify(await res.json())).not.toContain(cookie.slice(4, 68));
  });

  it("刷新页面后凭 Cookie 恢复昵称与身份", async () => {
    const a = await Client.join(server, "阿瑞");
    const id = a.id;
    a.close();
    const info = await fetch(`${server.url}/api/session`, { headers: { Cookie: a.cookie } }).then((r) => r.json());
    expect(info).toEqual({ name: "阿瑞", passcode: false });
    await a.open();
    expect(a.id).toBe(id);
    a.close();
  });

  it("昵称校验：非法 400，与在线用户重复 409", async () => {
    const a = await Client.join(server, "重名君");
    const b = new Client(server, "x");
    expect((await b.post({ name: "" })).status).toBe(400);
    expect((await b.post({ name: "<img onerror=1>" })).status).toBe(400);
    expect((await b.post({ name: "重名君" })).status).toBe(409);
    expect(b.cookie).toBe("");
    a.close();
  });

  it("昵称不是凭证：没有 Cookie 或伪造 Cookie 无法连接", async () => {
    const victim = await Client.join(server, "受害者");
    const attacker = new Client(server, "受害者");
    expect(await attacker.open()).toBe(CLOSE.unauthorized);
    attacker.cookie = `sid=${"0".repeat(64)}`;
    expect(await attacker.open()).toBe(CLOSE.unauthorized);
    attacker.cookie = "sid=../../etc";
    expect(await attacker.open()).toBe(CLOSE.unauthorized);
    victim.close();
  });

  it("跨站来源被拒绝：POST 与 WebSocket 都要求同源 Origin", async () => {
    const a = await Client.join(server, "同源君");
    expect((await a.post({ name: "改名" }, "https://evil.example")).status).toBe(403);
    await expect(a.open("https://evil.example")).rejects.toThrow();
    const noOrigin = await fetch(`${server.url}/api/session`, { method: "POST", body: "{}" });
    expect(noOrigin.status).toBe(403);
    a.close();
  });

  it("异常消息：非 JSON、缺字段、类型错误都只得到 bad_request，连接与房间不受影响", async () => {
    const a = await Client.join(server, "捣蛋鬼");
    const before = a.view.v;
    const bad = [
      "not json",
      "null",
      "[]",
      '{"t":"act"}',
      '{"t":"act","id":"1","a":"nope"}',
      '{"t":"act","id":"1","a":"ready","on":"yes"}',
      '{"t":"act","id":"1","a":"vote","g":"x","seq":"1","target":"y"}',
      '{"t":"act","id":"1","a":"chat","text":{"$ne":1}}',
      `{"t":"act","id":"${"x".repeat(41)}","a":"join"}`,
      '{"t":"state","s":{"phase":"GAME_RESULT"}}',
      '{"t":"act","id":"1","a":"__proto__"}',
    ];
    for (const m of bad) a.send(m);
    await a.until((c) => c.raw.filter((r) => r.includes('"bad_request"')).length === bad.length, "全部被拒绝");
    expect(a.closed).toBeNull();
    expect(a.view.v).toBe(before);
    expect((await a.act({ a: "join" })).ok).toBe(true);
    a.close();
  });

  it("超大消息直接断开；高频聊天被限速", async () => {
    const a = await Client.join(server, "话痨");
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => a.say(`刷屏${i}`)));
    expect(results.filter((r) => r.ok).length).toBe(5);
    expect(results.filter((r) => !r.ok && r.err === "rate_limited").length).toBe(7);
    a.send("x".repeat(3000));
    await a.until((c) => c.closed === CLOSE.abuse, "被断开");
  });

  it("聊天内容原样作为文本传输（不解析 HTML），由前端转义渲染", async () => {
    const a = await Client.join(server, "注入者");
    const payload = '<script>alert(1)</script><img src=x onerror="alert(2)">';
    await new Promise((r) => setTimeout(r, 1200));
    expect((await a.say(payload)).ok).toBe(true);
    await a.until((c) => c.chat.some((m) => m.text === payload), "收到消息");
    a.close();
  });

  it("同一请求 ID 的聊天重发只入库一次", async () => {
    const a = await Client.join(server, "重发君");
    await new Promise((r) => setTimeout(r, 1200));
    expect((await a.act({ a: "chat", text: "只说一次" }, "dup-1")).ok).toBe(true);
    expect((await a.act({ a: "chat", text: "只说一次" }, "dup-1")).ok).toBe(true);
    await new Promise((r) => setTimeout(r, 100));
    expect(a.chat.filter((m) => m.text === "只说一次")).toHaveLength(1);
    a.close();
  });
});

describe("可选访问口令", () => {
  let server: TestServer;
  beforeAll(async () => void (server = await startServer({ vars: { ACCESS_PASSCODE: "芝麻开门" } })));
  afterAll(() => server.stop());

  it("启用后必须提供正确口令才能创建会话", async () => {
    const info = await fetch(`${server.url}/api/session`).then((r) => r.json());
    expect(info).toEqual({ name: null, passcode: true });
    const c = new Client(server, "访客");
    expect((await c.post({ name: "访客" })).status).toBe(403);
    expect((await c.post({ name: "访客", passcode: "乱猜" })).status).toBe(403);
    expect(c.cookie).toBe("");
    expect((await c.post({ name: "访客", passcode: "芝麻开门" })).status).toBe(200);
    expect(await c.open()).toBeNull();
    c.close();
  });
});

describe("在线人数上限", () => {
  let server: TestServer;
  beforeAll(async () => void (server = await startServer({ vars: { MAX_ONLINE: "2" } })));
  afterAll(() => server.stop());

  it("超过上限的新用户收到「房间已满」关闭码", async () => {
    const a = await Client.join(server, "甲");
    const b = await Client.join(server, "乙");
    const c = new Client(server, "丙");
    await c.post({ name: "丙" });
    expect(await c.open()).toBe(CLOSE.full);
    expect(a.view.users).toHaveLength(2);
    a.close();
    b.close();
  });
});

describe("构建产物", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));

  it("词库只存在于服务端代码，没有被打包进前端静态资源", () => {
    const client = files("dist/client")
      .filter((f) => /\.(js|css|html|json|webmanifest)$/.test(f))
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");
    const sample = WORD_PAIRS.filter((_, i) => i % 7 === 0).slice(0, 300);
    // 个别常用词可能出现在界面文案里，因此按「词对同时出现」来判断
    const leaked = sample.filter(([a, b]) => client.includes(a) && client.includes(b));
    expect(leaked).toEqual([]);
    expect(readFileSync("dist/whoisspy/index.js", "utf8")).toContain(WORD_PAIRS[0]![0]);
  });

  it("Service Worker 不处理 /api/ 请求", () => {
    const sw = readFileSync("dist/client/sw.js", "utf8");
    expect(sw).toContain('url.pathname.startsWith("/api/")');
    expect(sw).not.toContain("__ASSETS__");
    const assets = JSON.parse(/const ASSETS = (\[.*?\]);/.exec(sw)![1]!) as string[];
    expect(assets).toContain("/");
    expect(assets.some((a) => a.startsWith("/api"))).toBe(false);
  });
});
