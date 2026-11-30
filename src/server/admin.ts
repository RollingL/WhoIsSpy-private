/**
 * 词库管理后台的接口（/api/admin/*）。
 *
 * 认证：管理员密码通过 Secret ADMIN_PASSWORD 配置；没配置时后台整个不可用。
 * 登录成功后发一个 7 天有效的令牌（用密码签名，换密码后旧令牌自动失效），
 * 前端放在请求头 Authorization 里，不用 Cookie，所以别的网站借不到。
 */
import type { AdminOp, AdminRequest, AdminResponse } from "../shared/admin";
import { OpError, type WordStore } from "../word-bank/store";

const TOKEN_TTL_MS = 7 * 24 * 3600_000;
const MAX_LOGIN_FAILS_PER_MIN = 10;
const MAX_BODY = 512 * 1024;

export class AdminApi {
  private fails = { count: 0, windowStart: 0 };
  private keyPromise: Promise<CryptoKey> | null = null;

  constructor(
    private readonly env: Env,
    private readonly store: WordStore,
  ) {}

  async handle(request: Request, path: string): Promise<Response> {
    const password = this.env.ADMIN_PASSWORD;
    if (!password) return reply({ ok: false, error: "disabled", message: "后台还没设置管理员密码" }, 503);

    if (path === "/api/admin/login" && request.method === "POST") return this.login(request, password);
    if (!(await this.authorized(request))) return reply({ ok: false, error: "unauthorized", message: "请重新登录" }, 401);

    if (path === "/api/admin/bank" && request.method === "GET") {
      return reply({ ok: true, bank: this.store.bank(), message: "" });
    }
    if (path === "/api/admin/op" && request.method === "POST") return this.op(request);
    return reply({ ok: false, error: "not_found", message: "没有这个接口" }, 404);
  }

  private async login(request: Request, password: string): Promise<Response> {
    const now = Date.now();
    if (now - this.fails.windowStart > 60_000) this.fails = { count: 0, windowStart: now };
    if (this.fails.count >= MAX_LOGIN_FAILS_PER_MIN) {
      return reply({ ok: false, error: "rate_limited", message: "密码错误次数太多，请一分钟后再试" }, 429);
    }
    const body = (await request.json().catch(() => null)) as { password?: unknown } | null;
    if (typeof body?.password !== "string" || !(await safeEqual(body.password, password))) {
      this.fails.count++;
      return reply({ ok: false, error: "password_invalid", message: "密码不对" }, 403);
    }
    const exp = now + TOKEN_TTL_MS;
    return new Response(JSON.stringify({ ok: true, token: `${exp}.${await this.sign(String(exp))}` }), { headers: HEADERS });
  }

  private async op(request: Request): Promise<Response> {
    const text = await request.text();
    if (text.length > MAX_BODY) return reply({ ok: false, error: "bad_request", message: "内容太多了" }, 413);
    const req = parseRequest(text);
    if (!req) return reply({ ok: false, error: "bad_request", message: "请求格式不对" }, 400);
    if (req.base !== this.store.version()) {
      return reply({ ok: false, error: "stale", message: "词库刚在别处改过，已刷新为最新内容，请再操作一次", bank: this.store.bank() }, 409);
    }
    try {
      const out = this.store.apply(req);
      return reply({ ok: true, bank: this.store.bank(), ...out });
    } catch (err) {
      if (err instanceof OpError) return reply({ ok: false, error: err.code, message: err.message }, 400);
      throw err;
    }
  }

  private async authorized(request: Request): Promise<boolean> {
    const m = /^Bearer (\d{1,15})\.([0-9a-f]{64})$/.exec(request.headers.get("Authorization") ?? "");
    if (!m || Number(m[1]) < Date.now()) return false;
    return safeEqual(m[2]!, await this.sign(m[1]!));
  }

  private async sign(data: string): Promise<string> {
    this.keyPromise ??= crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(`whoisspy-admin:${this.env.ADMIN_PASSWORD}`),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const sig = await crypto.subtle.sign("HMAC", await this.keyPromise, new TextEncoder().encode(data));
    return hex(sig);
  }
}

const HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };

function reply(body: AdminResponse, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: HEADERS });
}

const isInt = (v: unknown): v is number => Number.isSafeInteger(v);
const isIds = (v: unknown): v is number[] => Array.isArray(v) && v.length <= 5000 && v.every(isInt);
const isStr = (v: unknown, max = 50): v is string => typeof v === "string" && v.length <= max;

/** 校验请求体；任何不符合格式的内容都返回 null */
function parseRequest(text: string): AdminRequest | null {
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof m !== "object" || m === null || !isInt(m.base)) return null;
  const base = m.base;
  let op: AdminOp | null = null;
  switch (m.op) {
    case "add":
      if (isInt(m.cat) && Array.isArray(m.lines) && m.lines.every((l) => isStr(l, 100))) op = { op: "add", cat: m.cat, lines: m.lines };
      break;
    case "edit":
      if (isInt(m.id) && isStr(m.a) && isStr(m.b) && isInt(m.cat) && typeof m.rare === "boolean") {
        op = { op: "edit", id: m.id, a: m.a, b: m.b, cat: m.cat, rare: m.rare };
      }
      break;
    case "delete":
      if (isIds(m.ids)) op = { op: "delete", ids: m.ids };
      break;
    case "move":
      if (isIds(m.ids) && isInt(m.cat)) op = { op: "move", ids: m.ids, cat: m.cat };
      break;
    case "rare":
      if (isIds(m.ids) && typeof m.rare === "boolean") op = { op: "rare", ids: m.ids, rare: m.rare };
      break;
    case "cat_add":
      if (isStr(m.name) && typeof m.weight === "number") op = { op: "cat_add", name: m.name, weight: m.weight };
      break;
    case "cat_rename":
      if (isInt(m.id) && isStr(m.name)) op = { op: "cat_rename", id: m.id, name: m.name };
      break;
    case "weights":
      if (Array.isArray(m.weights) && m.weights.length <= 100) {
        const ws = m.weights as { id?: unknown; weight?: unknown }[];
        if (ws.every((w) => typeof w === "object" && w !== null && isInt(w.id) && typeof w.weight === "number")) {
          op = { op: "weights", weights: ws.map((w) => ({ id: w.id as number, weight: w.weight as number })) };
        }
      }
      break;
    case "cat_delete":
      if (isInt(m.id) && (m.moveTo === null || isInt(m.moveTo))) op = { op: "cat_delete", id: m.id, moveTo: m.moveTo as number | null };
      break;
    case "restore":
      if (isInt(m.version)) op = { op: "restore", version: m.version };
      break;
  }
  return op ? ({ ...op, base } as AdminRequest) : null;
}

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** 常数时间比较（先哈希成等长再比较），避免通过响应时间猜密码 */
async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

