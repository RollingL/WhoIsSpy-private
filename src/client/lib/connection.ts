/**
 * 与房间的实时连接：WebSocket 收发、自动重连、前后台切换时的恢复。
 * 这是一个与 React 无关的小型外部 store，组件通过 useSyncExternalStore 订阅。
 */
import { CLOSE, type Action, type ChatMessage, type ErrorCode, type RoomView, type ServerMessage } from "../../shared/protocol";

export type Status =
  | "connecting"
  | "online"
  | "reconnecting"
  | "unauthorized" // 会话失效，需要重新设置昵称
  | "full" // 房间已满
  | "replaced"; // 在其他标签页打开过多

export type ActError = ErrorCode | "offline" | "timeout";
export type Ack = { ok: true } | { ok: false; err: ActError };

export interface Snapshot {
  status: Status;
  view: RoomView | null;
  chat: ChatMessage[];
  /** 服务端时间 - 本地时间（毫秒），用于本地计算倒计时 */
  clockOffset: number;
}

const PING_INTERVAL = 25_000;
const PONG_TIMEOUT = 4_000;
const ACK_TIMEOUT = 8_000;
const MAX_CHAT = 300;

export class RoomConnection {
  private snap: Snapshot = { status: "connecting", view: null, chat: [], clockOffset: 0 };
  private listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private attempts = 0;
  private retryTimer: number | undefined;
  private pingTimer: number | undefined;
  private pongTimer: number | undefined;
  private pending = new Map<string, (ack: Ack) => void>();
  private seq = 0;
  private stopped = true;
  private readonly tag = Math.random().toString(36).slice(2, 8);

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.snap;

  private set(patch: Partial<Snapshot>): void {
    this.snap = { ...this.snap, ...patch };
    for (const fn of this.listeners) fn();
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    document.addEventListener("visibilitychange", this.onForeground);
    window.addEventListener("pageshow", this.onForeground);
    window.addEventListener("online", this.onForeground);
    window.addEventListener("offline", this.onOffline);
    this.open();
  }

  stop(): void {
    this.stopped = true;
    document.removeEventListener("visibilitychange", this.onForeground);
    window.removeEventListener("pageshow", this.onForeground);
    window.removeEventListener("online", this.onForeground);
    window.removeEventListener("offline", this.onOffline);
    this.teardown();
    this.snap = { status: "connecting", view: null, chat: [], clockOffset: 0 };
  }

  /** 用户手动要求重连（如「在此处继续」） */
  retryNow(): void {
    this.attempts = 0;
    this.teardown();
    this.open();
  }

  /**
   * 发送操作并等待服务端确认。
   * 重试聊天消息时传入原来的请求 ID，服务端据此去重。
   */
  act(action: Action, id = this.newRequestId()): Promise<Ack> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.resolve({ ok: false, err: "offline" });
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, err: "timeout" });
      }, ACK_TIMEOUT);
      this.pending.set(id, (ack) => {
        window.clearTimeout(timer);
        resolve(ack);
      });
      ws.send(JSON.stringify({ t: "act", id, ...action }));
    });
  }

  newRequestId(): string {
    return `${this.tag}-${++this.seq}`;
  }

  // ---------- 连接管理 ----------

  private open(): void {
    if (this.stopped) return;
    window.clearTimeout(this.retryTimer);
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/api/ws`);
    this.ws = ws;
    ws.onmessage = (ev) => ws === this.ws && this.onMessage(ev.data as string);
    ws.onclose = (ev) => ws === this.ws && this.onClose(ev.code);
    ws.onopen = () => {
      if (ws !== this.ws) return;
      window.clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => this.ping(), PING_INTERVAL);
    };
  }

  private teardown(): void {
    window.clearTimeout(this.retryTimer);
    window.clearInterval(this.pingTimer);
    window.clearTimeout(this.pongTimer);
    this.pongTimer = undefined;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = ws.onmessage = ws.onopen = null;
      ws.close();
    }
    for (const resolve of this.pending.values()) resolve({ ok: false, err: "offline" });
    this.pending.clear();
  }

  private onMessage(data: string): void {
    if (data === "pong") {
      window.clearTimeout(this.pongTimer);
      this.pongTimer = undefined;
      return;
    }
    let msg: ServerMessage;
    try {
      msg = JSON.parse(data) as ServerMessage;
    } catch {
      return;
    }
    switch (msg.t) {
      case "snap":
        this.attempts = 0;
        this.set({ status: "online", view: msg.s, chat: msg.chat, clockOffset: msg.now - Date.now() });
        break;
      case "state":
        // 同一连接内消息有序；这里仍然防御性地丢弃旧版本
        if (this.snap.view && msg.s.v < this.snap.view.v) break;
        this.set({ view: msg.s, clockOffset: msg.now - Date.now() });
        break;
      case "chat":
        if (this.snap.chat.some((m) => m.id === msg.m.id)) break;
        this.set({ chat: [...this.snap.chat, msg.m].slice(-MAX_CHAT) });
        break;
      case "history":
        this.set({ chat: msg.chat });
        break;
      case "ack": {
        const resolve = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        resolve?.(msg.ok ? { ok: true } : { ok: false, err: msg.err });
        break;
      }
    }
  }

  private onClose(code: number): void {
    this.teardown();
    if (this.stopped) return;
    if (code === CLOSE.unauthorized) return this.set({ status: "unauthorized" });
    if (code === CLOSE.replaced) return this.set({ status: "replaced" });
    const full = code === CLOSE.full;
    this.set({ status: full ? "full" : "reconnecting" });
    // 指数退避 + 随机抖动，避免所有人同时重连
    const base = full ? 8000 : Math.min(15_000, 500 * 2 ** this.attempts);
    this.attempts++;
    this.retryTimer = window.setTimeout(() => this.open(), base * (0.5 + Math.random()));
  }

  private ping(): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || this.pongTimer !== undefined) return;
    ws.send("ping");
    // 收不到应答说明连接已经「假死」（iOS 后台挂起后常见），主动重连
    this.pongTimer = window.setTimeout(() => {
      this.pongTimer = undefined;
      if (ws === this.ws) this.onClose(0);
    }, PONG_TIMEOUT);
  }

  /** 回到前台 / 网络恢复：立刻检查连接是否还活着 */
  private onForeground = (): void => {
    if (this.stopped || document.visibilityState !== "visible") return;
    const { status } = this.snap;
    if (status === "unauthorized" || status === "replaced") return;
    if (this.ws?.readyState === WebSocket.OPEN) this.ping();
    else if (this.ws?.readyState !== WebSocket.CONNECTING) this.retryNow();
  };

  private onOffline = (): void => {
    if (this.ws) this.onClose(0);
  };
}
