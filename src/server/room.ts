/**
 * GameRoom：唯一游戏房间的 Durable Object。
 *
 * 职责：会话认证、WebSocket 连接管理、把外部事件交给游戏引擎、
 * 持久化状态、按用户权限下发视图与聊天、用 Alarm 驱动计时。
 * 游戏规则本身全部在 src/game，这里不写任何规则。
 *
 * 内存中的一切都可以随时丢失（休眠、重启、代码更新）：
 * 状态每次变化都先写入 SQLite，再对外广播。
 */
import { DurableObject } from "cloudflare:workers";
import { DEFAULT_TIMINGS, type Timings } from "../game/config";
import { Engine, type EngineDeps, type Result } from "../game/engine";
import { newRoomState, type RoomState } from "../game/types";
import { viewFor } from "../game/view";
import {
  CLOSE,
  LIMITS,
  normalizeAvatar,
  normalizeName,
  type Action,
  type AvatarChoice,
  type Channel,
  type ChatMessage,
  type ErrorCode,
  type GameMode,
  type Skin,
  type OptionKey,
  type ServerMessage,
  type SessionInfo,
} from "../shared/protocol";
import { WORD_PAIRS } from "../word-bank";
import { totalPairs } from "../word-bank/pick";
import { WordStore } from "../word-bank/store";
import { AdminApi } from "./admin";

const COOKIE = "sid";
const SESSION_TTL_MS = 30 * 24 * 3600_000;
const MAX_SESSIONS = 500;
const MAX_SOCKETS_PER_USER = 3;
/** 令牌桶：容量与每秒恢复量 */
const RATE = { all: { cap: 30, perSec: 3 }, chat: { cap: 5, perSec: 1 } };
const MAX_PASSCODE_FAILS_PER_MIN = 20;

interface Session {
  uid: string;
  name: string;
  avatar: AvatarChoice | null;
  token: string;
}
interface Bucket {
  all: number;
  chat: number;
  at: number;
}
type Row = Record<string, SqlStorageValue>;

export class GameRoom extends DurableObject<Env> {
  private sql: SqlStorage;
  private state: RoomState;
  private savedJson: string;
  private deps: EngineDeps;
  /** 已设置的 Alarm 时间；undefined 表示（刚被唤醒）未知 */
  private alarmAt: number | null | undefined;
  private buckets = new Map<string, Bucket>();
  private passcodeFails = { count: 0, windowStart: 0 };
  private authTag: Promise<string> | null = null;
  private words: WordStore;
  private admin: AdminApi;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (
        hash TEXT PRIMARY KEY, uid TEXT NOT NULL UNIQUE, name TEXT NOT NULL, auth TEXT NOT NULL, seen INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS chat (
        id INTEGER PRIMARY KEY AUTOINCREMENT, ch TEXT NOT NULL, kind TEXT NOT NULL,
        uid TEXT, name TEXT, text TEXT NOT NULL, ts INTEGER NOT NULL, rid TEXT);
    `);
    // 旧版本建的 sessions 表没有头像列：补上（已经有这一列时会报错，忽略即可）
    try {
      this.sql.exec("ALTER TABLE sessions ADD COLUMN avatar TEXT");
    } catch {
      /* 列已存在 */
    }
    const saved = this.sql.exec("SELECT v FROM kv WHERE k = 'room'").toArray()[0];
    this.state = saved ? (JSON.parse(saved.v as string) as RoomState) : newRoomState();
    // 旧版本记录的是词对下标（数字），换成在线词库后已无意义：丢掉
    this.state.recent = (this.state.recent ?? []).filter((k) => typeof k === "string");
    this.words = new WordStore(this.sql, (fn) => ctx.storage.transactionSync(fn));
    this.admin = new AdminApi(env, this.words);
    this.savedJson = stableJson(this.state);
    this.deps = {
      timings: readTimings(env),
      random: () => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32,
      newId: () => randomHex(8),
      // 在线词库（管理后台改完立即生效）；万一一个可用词组都没有，退回内置词库
      bank: () => {
        const bank = this.words.playable();
        return totalPairs(bank) > 0 ? bank : [{ weight: 1, pairs: WORD_PAIRS }];
      },
      maxOnline: Number(env.MAX_ONLINE) || 32,
    };
    // 心跳在运行时层自动应答，不会唤醒休眠中的对象
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    this.reconcile();
  }

  /**
   * 对象重建后，校正「状态里记录的在线情况」与「实际存活的连接」。
   * 例如进程崩溃时连接全部断开，但状态里这些用户仍被标记为在线。
   */
  private reconcile(): void {
    const connected = new Set(this.ctx.getWebSockets().map((ws) => uidOf(ws)));
    const ghosts = Object.values(this.state.users).filter((u) => u.online && !connected.has(u.id));
    if (ghosts.length) this.apply((e) => ghosts.forEach((u) => e.disconnect(u.id, Date.now())));
  }

  // ================= HTTP 入口 =================

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/session" && request.method === "GET") return this.getSession(request);
    if (url.pathname === "/api/session" && request.method === "POST") return this.postSession(request);
    if (url.pathname === "/api/ws" && request.method === "GET") return this.openSocket(request);
    if (url.pathname.startsWith("/api/admin/")) return this.admin.handle(request, url.pathname);
    return json({ error: "not_found" }, 404);
  }

  private async getSession(request: Request): Promise<Response> {
    const session = await this.findSession(request);
    const info: SessionInfo = {
      name: session ? (this.state.users[session.uid]?.name ?? session.name) : null,
      passcode: Boolean(this.env.ACCESS_PASSCODE),
    };
    // 滑动续期：每次打开应用都把 Cookie 有效期重新延长到 30 天
    return json(info, 200, session ? { "Set-Cookie": sessionCookie(request, session.token) } : {});
  }

  /** 设置昵称：没有会话则创建（签发 Cookie），已有会话则改名 */
  private async postSession(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as { name?: unknown; passcode?: unknown } | null;
    const name = normalizeName(body?.name);
    if (!name) return json({ error: "name_invalid" satisfies ErrorCode }, 400);

    const session = await this.findSession(request);
    if (session) {
      if (this.state.users[session.uid]) {
        const res = this.apply((e) => e.act(session.uid, { a: "rename", name }, Date.now()));
        if (!res.ok) return json({ error: res.err }, 409);
      } else if (this.nameInUse(name, session.uid)) {
        return json({ error: "name_taken" satisfies ErrorCode }, 409);
      }
      this.sql.exec("UPDATE sessions SET name = ? WHERE uid = ?", name, session.uid);
      return json({ name });
    }

    const required = this.env.ACCESS_PASSCODE;
    if (required) {
      const now = Date.now();
      if (now - this.passcodeFails.windowStart > 60_000) this.passcodeFails = { count: 0, windowStart: now };
      if (this.passcodeFails.count >= MAX_PASSCODE_FAILS_PER_MIN) return json({ error: "rate_limited" }, 429);
      if (typeof body?.passcode !== "string" || !(await safeEqual(body.passcode, required))) {
        this.passcodeFails.count++;
        return json({ error: "passcode_invalid" }, 403);
      }
    }
    if (this.nameInUse(name, "")) return json({ error: "name_taken" satisfies ErrorCode }, 409);

    this.pruneSessions();
    const token = randomHex(32);
    this.sql.exec(
      "INSERT INTO sessions (hash, uid, name, auth, seen) VALUES (?, ?, ?, ?, ?)",
      await sha256(token),
      randomHex(8),
      name,
      await this.currentAuthTag(),
      Date.now(),
    );
    return json({ name }, 200, { "Set-Cookie": sessionCookie(request, token) });
  }

  private nameInUse(name: string, exceptUid: string): boolean {
    const key = name.toLowerCase();
    return Object.values(this.state.users).some((u) => u.id !== exceptUid && u.name.toLowerCase() === key);
  }

  // ================= 会话 =================

  /** 口令的指纹：更换口令后，旧口令签发的会话自动失效 */
  private currentAuthTag(): Promise<string> {
    this.authTag ??= this.env.ACCESS_PASSCODE ? sha256(`passcode:${this.env.ACCESS_PASSCODE}`) : Promise.resolve("");
    return this.authTag;
  }

  private async findSession(request: Request): Promise<Session | null> {
    const token = parseCookie(request.headers.get("Cookie"), COOKIE);
    if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
    const hash = await sha256(token);
    const row = this.sql.exec("SELECT uid, name, auth, seen, avatar FROM sessions WHERE hash = ?", hash).toArray()[0];
    if (!row) return null;
    if (row.auth !== (await this.currentAuthTag()) || Date.now() - (row.seen as number) > SESSION_TTL_MS) {
      this.sql.exec("DELETE FROM sessions WHERE hash = ?", hash);
      return null;
    }
    return { uid: row.uid as string, name: row.name as string, avatar: parseAvatar(row.avatar), token };
  }

  private pruneSessions(): void {
    const now = Date.now();
    this.sql.exec("DELETE FROM sessions WHERE seen < ?", now - SESSION_TTL_MS);
    const count = this.sql.exec("SELECT COUNT(*) AS n FROM sessions").one().n as number;
    if (count < MAX_SESSIONS) return;
    // 会话过多时淘汰最久未使用、且当前不在房间里的会话
    const inRoom = new Set(Object.keys(this.state.users));
    const oldest = this.sql.exec("SELECT uid FROM sessions ORDER BY seen ASC LIMIT ?", count - MAX_SESSIONS + 50);
    for (const row of oldest) if (!inRoom.has(row.uid as string)) this.sql.exec("DELETE FROM sessions WHERE uid = ?", row.uid);
  }

  // ================= WebSocket =================

  private async openSocket(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({ error: "upgrade_required" }, 426);
    const session = await this.findSession(request);
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    const accepted = () => new Response(null, { status: 101, webSocket: client });
    // 认证失败 / 房间已满时也先完成握手，再用关闭码告诉客户端原因（握手前的 HTTP 错误浏览器读不到）。
    // 这类连接不交给休眠 API 管理，关闭后即释放。
    const refuse = (code: number, reason: string) => {
      server.accept();
      server.close(code, reason);
      return accepted();
    };

    if (!session) return refuse(CLOSE.unauthorized, "unauthorized");
    const { uid } = session;
    const res = this.apply((e) => e.connect(uid, session.name, Date.now(), session.avatar), () => {
      this.ctx.acceptWebSocket(server, [uid]);
      server.serializeAttachment({ uid });
    });
    if (!res.ok) return refuse(CLOSE.full, "full");

    const mine = this.ctx.getWebSockets(uid).filter((ws) => ws !== server);
    for (const old of mine.slice(0, Math.max(0, mine.length + 1 - MAX_SOCKETS_PER_USER))) {
      old.close(CLOSE.replaced, "replaced");
    }
    const name = this.state.users[uid]!.name;
    this.sql.exec("UPDATE sessions SET seen = ?, name = ? WHERE uid = ?", Date.now(), name, uid);
    return accepted();
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const uid = uidOf(ws);
    if (!uid) return;
    if (typeof raw !== "string" || raw.length > LIMITS.wsMessageMax) return ws.close(CLOSE.abuse, "message too large");

    const msg = parseClientMessage(raw);
    if (!msg) return send(ws, { t: "ack", id: "", ok: false, err: "bad_request" });
    const { id, action } = msg;
    const reject = (err: ErrorCode) => send(ws, { t: "ack", id, ok: false, err });

    if (!this.takeToken(uid, action.a === "chat")) return reject("rate_limited");

    // 聊天去重：同一请求 ID 的消息只入库一次（客户端在未收到确认时会用原 ID 重发）
    if (action.a === "chat" && this.sql.exec("SELECT 1 FROM chat WHERE uid = ? AND rid = ?", uid, id).toArray().length) {
      return send(ws, { t: "ack", id, ok: true });
    }

    const res = this.apply((e) => e.act(uid, action, Date.now()), undefined, id);
    if (!res.ok) return reject(res.err);
    if (action.a === "rename") this.sql.exec("UPDATE sessions SET name = ? WHERE uid = ?", this.state.users[uid]!.name, uid);
    if (action.a === "set_avatar") {
      // 头像跟着会话保存：玩家离开房间一段时间后再回来，头像还在
      const avatar = this.state.users[uid]!.avatar;
      this.sql.exec("UPDATE sessions SET avatar = ? WHERE uid = ?", avatar ? JSON.stringify(avatar) : null, uid);
    }
    send(ws, { t: "ack", id, ok: true });
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.onSocketGone(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.onSocketGone(ws);
  }

  private onSocketGone(ws: WebSocket): void {
    const uid = uidOf(ws);
    if (!uid) return;
    const others = this.ctx.getWebSockets(uid).filter((s) => s !== ws && s.readyState === WebSocket.OPEN);
    if (others.length === 0) {
      this.buckets.delete(uid);
      this.apply((e) => e.disconnect(uid, Date.now()));
    }
  }

  async alarm(): Promise<void> {
    this.alarmAt = null;
    this.apply((e) => e.tick(Date.now()));
  }

  private takeToken(uid: string, isChat: boolean): boolean {
    const now = Date.now();
    const b = this.buckets.get(uid) ?? { all: RATE.all.cap, chat: RATE.chat.cap, at: now };
    const elapsed = (now - b.at) / 1000;
    b.all = Math.min(RATE.all.cap, b.all + elapsed * RATE.all.perSec);
    b.chat = Math.min(RATE.chat.cap, b.chat + elapsed * RATE.chat.perSec);
    b.at = now;
    this.buckets.set(uid, b);
    if (b.all < 1 || (isChat && b.chat < 1)) return false;
    b.all--;
    if (isChat) b.chat--;
    return true;
  }

  // ================= 引擎调用、持久化与广播 =================

  /**
   * 所有状态变更的唯一通道：运行引擎 → 写库 → 设置 Alarm → 广播。
   * 整个过程同步完成（SQLite 写入是同步的），期间不会插入其他事件，
   * 所以不存在并发结算或重复结算。
   *
   * @param afterEngine 引擎执行成功后、广播之前的钩子（用于接纳新连接）
   * @param rid 触发本次调用的请求 ID（用于聊天去重）
   */
  private apply<T extends Result | void>(fn: (e: Engine) => T, afterEngine?: () => void, rid?: string): T {
    const engine = new Engine(this.state, this.deps);
    const sockets = () => this.ctx.getWebSockets().filter((ws) => uidOf(ws) && ws.readyState === WebSocket.OPEN);
    const sawSpectator = new Map(sockets().map((ws) => [ws, engine.canSee(uidOf(ws)!, "spectator")]));

    const out = fn(engine);
    if (out && !out.ok) return out;
    afterEngine?.();

    // 1. 持久化（先写库，再广播）
    const jsonNow = stableJson(this.state);
    const changed = jsonNow !== this.savedJson;
    if (changed) {
      this.state.v++;
      this.savedJson = jsonNow;
      this.sql.exec("INSERT OR REPLACE INTO kv (k, v) VALUES ('room', ?)", JSON.stringify(this.state));
    }
    if (engine.purgeChat) this.sql.exec("DELETE FROM chat");
    const now = Date.now();
    const messages: ChatMessage[] = engine.chat.map((m) => {
      const row = this.sql
        .exec(
          "INSERT INTO chat (ch, kind, uid, name, text, ts, rid) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
          m.ch, m.kind, m.uid, m.name, m.text, now, m.kind === "user" ? (rid ?? null) : null,
        )
        .one();
      return { id: row.id as number, ch: m.ch, kind: m.kind, uid: m.uid, name: m.name, text: m.text, ts: now };
    });
    for (const ch of new Set(messages.map((m) => m.ch))) {
      this.sql.exec(
        "DELETE FROM chat WHERE ch = ? AND id <= (SELECT id FROM chat WHERE ch = ? ORDER BY id DESC LIMIT 1 OFFSET ?)",
        ch, ch, LIMITS.chatHistory,
      );
    }

    // 2. 计时
    const deadline = engine.nextDeadline();
    if (deadline !== this.alarmAt) {
      this.alarmAt = deadline;
      void (deadline === null ? this.ctx.storage.deleteAlarm() : this.ctx.storage.setAlarm(deadline));
    }

    // 3. 广播：每个连接只收到自己有权看到的内容
    for (const ws of sockets()) {
      const uid = uidOf(ws)!;
      if (!this.state.users[uid]) continue;
      const seesSpectator = engine.canSee(uid, "spectator");
      if (!sawSpectator.has(ws)) {
        send(ws, { t: "snap", now, s: viewFor(engine, uid), chat: this.history(seesSpectator) });
        continue;
      }
      if (changed) send(ws, { t: "state", now, s: viewFor(engine, uid) });
      if (sawSpectator.get(ws) !== seesSpectator || engine.purgeChat) {
        // 旁观频道可见性变化（开局 / 被淘汰）：整体重载聊天记录
        send(ws, { t: "history", chat: this.history(seesSpectator) });
      } else {
        for (const m of messages) if (m.ch === "public" || seesSpectator) send(ws, { t: "chat", m });
      }
    }
    return out;
  }

  private history(includeSpectator: boolean): ChatMessage[] {
    const rows = this.sql
      .exec("SELECT id, ch, kind, uid, name, text, ts FROM chat WHERE ch = 'public' OR ? ORDER BY id", includeSpectator ? 1 : 0)
      .toArray() as Row[];
    return rows.map((r) => ({
      id: r.id as number,
      ch: r.ch as Channel,
      kind: r.kind as ChatMessage["kind"],
      uid: r.uid as string | null,
      name: r.name as string | null,
      text: r.text as string,
      ts: r.ts as number,
    }));
  }
}

// ================= 辅助函数 =================

/** HttpOnly：页面脚本读不到；SameSite=Lax + 来源校验：其他网站用不了；生产环境（HTTPS）加 Secure */
function sessionCookie(request: Request, token: string): string {
  const secure = new URL(request.url).protocol === "https:" ? " Secure;" : "";
  return `${COOKIE}=${token}; Path=/; HttpOnly;${secure} SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}`;
}

function uidOf(ws: WebSocket): string | null {
  const att = ws.deserializeAttachment() as { uid?: string } | null;
  return att?.uid ?? null;
}

function send(ws: WebSocket, msg: ServerMessage): void {
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // 连接已失效；关闭事件会负责清理
  }
}

/** 忽略版本号的状态序列化，用于判断状态是否真的变了 */
function stableJson(state: RoomState): string {
  return JSON.stringify({ ...state, v: 0 });
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

function readTimings(env: Env): Timings {
  // TEST_TIMINGS 仅用于自动化测试缩短各阶段时长，生产环境不要设置
  const raw = env.TEST_TIMINGS;
  if (!raw) return DEFAULT_TIMINGS;
  try {
    return { ...DEFAULT_TIMINGS, ...(JSON.parse(raw) as Partial<Timings>) };
  } catch {
    return DEFAULT_TIMINGS;
  }
}

function parseAvatar(raw: SqlStorageValue | undefined): AvatarChoice | null {
  if (typeof raw !== "string") return null;
  try {
    return normalizeAvatar(JSON.parse(raw));
  } catch {
    return null;
  }
}

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** 常数时间比较（先哈希成等长再比较），避免通过响应时间猜口令 */
async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

function parseCookie(header: string | null, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

/** 校验客户端消息格式；任何不符合协议的内容都返回 null */
function parseClientMessage(raw: string): { id: string; action: Action } | null {
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof m !== "object" || m === null || m.t !== "act") return null;
  const { id, a } = m;
  if (typeof id !== "string" || id.length < 1 || id.length > 40) return null;
  const str = (v: unknown): v is string => typeof v === "string";
  const inGame = str(m.g) && Number.isInteger(m.seq);
  const g = m.g as string;
  const seq = m.seq as number;
  let action: Action | null = null;
  if (a === "join" || a === "leave" || a === "play_again" || a === "clear_chat") action = { a };
  else if (a === "ready" && typeof m.on === "boolean") action = { a, on: m.on };
  else if (a === "rename" && str(m.name)) action = { a, name: m.name };
  else if (a === "chat" && str(m.text)) action = { a, text: m.text };
  else if (a === "set_mode" && str(m.mode)) action = { a, mode: m.mode as GameMode };
  else if (a === "set_skin" && str(m.skin)) action = { a, skin: m.skin as Skin };
  else if (a === "set_undercover" && Number.isInteger(m.count)) action = { a, count: m.count as number };
  else if (a === "set_avatar") {
    const avatar = normalizeAvatar(m);
    if (avatar) action = { a, ...avatar };
  } else if (a === "set_option" && str(m.key) && Number.isInteger(m.value)) {
    action = { a, key: m.key as OptionKey, value: m.value as number };
  }
  else if ((a === "confirm_word" || a === "end_discussion") && inGame) action = { a, g, seq };
  else if (a === "describe" && inGame && str(m.text)) action = { a, g, seq, text: m.text };
  else if (a === "guess" && inGame && str(m.text)) action = { a, g, seq, text: m.text };
  else if (a === "vote" && inGame && (str(m.target) || m.target === null)) action = { a, g, seq, target: m.target };
  return action ? { id, action } : null;
}
