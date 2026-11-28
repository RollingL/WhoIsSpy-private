/** 测试用玩家：真实的 HTTP 会话 + WebSocket 连接，记录收到的全部原始消息 */
import type { Action, ChatMessage, ErrorCode, RoomView, ServerMessage } from "../../src/shared/protocol";
import { sleep, type TestServer } from "./server";

type Ack = { ok: true } | { ok: false; err: ErrorCode };
type GameAct = "confirm_word" | "describe" | "end_discussion" | "vote";

export class Client {
  cookie = "";
  ws!: WebSocket;
  view!: RoomView;
  chat: ChatMessage[] = [];
  /** 收到的所有原始消息（用于泄密检查与流量统计） */
  raw: string[] = [];
  closed: number | null = null;
  private acks = new Map<string, (a: Ack) => void>();
  private seq = 0;

  constructor(
    public server: TestServer,
    public name: string,
  ) {}

  static async join(server: TestServer, name: string, body: Record<string, unknown> = {}): Promise<Client> {
    const c = new Client(server, name);
    const res = await c.post({ name, ...body });
    if (!res.ok) throw new Error(`创建会话失败 ${res.status} ${await res.text()}`);
    await c.open();
    return c;
  }

  post(body: unknown, origin = this.server.url): Promise<Response> {
    return fetch(`${this.server.url}/api/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin, ...(this.cookie ? { Cookie: this.cookie } : {}) },
      body: JSON.stringify(body),
    }).then((res) => {
      const set = res.headers.get("set-cookie");
      if (set) this.cookie = set.split(";")[0]!;
      return res;
    });
  }

  /** 建立连接并等待首个快照；连接被拒绝时返回关闭码 */
  open(origin = this.server.url): Promise<number | null> {
    this.closed = null;
    return new Promise((resolve, reject) => {
      // Node 的 WebSocket 支持通过第二个参数传自定义请求头
      const ws = new WebSocket(`${this.server.ws}/api/ws`, { headers: { Cookie: this.cookie, Origin: origin } } as never);
      this.ws = ws;
      ws.onmessage = (ev) => {
        const text = String(ev.data);
        this.raw.push(text);
        if (text === "pong") return;
        const msg = JSON.parse(text) as ServerMessage;
        if (msg.t === "snap") {
          this.view = msg.s;
          this.chat = msg.chat;
          resolve(null);
        } else if (msg.t === "state") this.view = msg.s;
        else if (msg.t === "chat") this.chat.push(msg.m);
        else if (msg.t === "history") this.chat = msg.chat;
        else if (msg.t === "ack") {
          this.acks.get(msg.id)?.(msg.ok ? { ok: true } : { ok: false, err: msg.err });
          this.acks.delete(msg.id);
        }
      };
      ws.onclose = (ev) => {
        if (ws === this.ws) this.closed = ev.code;
        resolve(ev.code);
      };
      ws.onerror = () => reject(new Error("WebSocket 握手失败"));
    });
  }

  get id(): string {
    return this.view.me;
  }
  get game() {
    return this.view.game!;
  }
  get me() {
    return this.view.users.find((u) => u.id === this.id)!;
  }

  send(payload: unknown): void {
    this.ws.send(typeof payload === "string" ? payload : JSON.stringify(payload));
  }

  act(action: Action, id = `${this.name}-${++this.seq}`): Promise<Ack> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.name} 的 ${action.a} 没有收到确认`)), 5000);
      this.acks.set(id, (a) => {
        clearTimeout(timer);
        resolve(a);
      });
      this.send({ t: "act", id, ...action });
    });
  }

  g(a: GameAct, extra: Record<string, unknown> = {}): Promise<Ack> {
    return this.act({ a, g: this.game.id, seq: this.game.seq, ...extra } as Action);
  }

  say(text: string): Promise<Ack> {
    return this.act({ a: "chat", text });
  }

  async until(pred: (c: Client) => boolean, what = "条件", timeout = 6000): Promise<void> {
    const start = Date.now();
    while (!safely(() => pred(this))) {
      if (Date.now() - start > timeout) throw new Error(`${this.name} 等待「${what}」超时，当前阶段 ${this.view?.phase}`);
      await sleep(15);
    }
  }
  phase(phase: RoomView["phase"], timeout?: number): Promise<void> {
    return this.until((c) => c.view.phase === phase, phase, timeout);
  }

  close(): void {
    this.ws.close();
  }
}

function safely(fn: () => boolean): boolean {
  try {
    return fn();
  } catch {
    return false;
  }
}

/** 等所有客户端都同步到同一版本 */
export async function synced(clients: Client[]): Promise<void> {
  await sleep(30);
  const start = Date.now();
  while (new Set(clients.filter((c) => c.closed === null).map((c) => c.view.v)).size > 1) {
    if (Date.now() - start > 5000) throw new Error("客户端状态未能同步");
    await sleep(15);
  }
}

/** 创建 n 名玩家并开局，停在看词阶段 */
export async function startGame(server: TestServer, n: number, prefix = "玩家"): Promise<Client[]> {
  const players: Client[] = [];
  for (let i = 1; i <= n; i++) players.push(await Client.join(server, `${prefix}${i}`));
  for (const p of players) await p.act({ a: "join" });
  for (const p of players) await p.act({ a: "ready", on: true });
  await Promise.all(players.map((p) => p.phase("WORD_REVEAL")));
  return players;
}

/** 从看词 / 回合结果推进到投票阶段 */
export async function toVoting(players: Client[]): Promise<void> {
  const alive = () => players.filter((p) => p.game.players.find((x) => x.id === p.id)?.alive);
  const any = players[0]!;
  if (any.view.phase === "WORD_REVEAL") for (const p of alive()) await p.g("confirm_word");
  await any.phase("DESCRIBING");
  await synced(players);
  while (any.view.phase === "DESCRIBING") {
    const speaker = players.find((p) => p.id === any.game.queue[0])!;
    await speaker.g("describe", { text: `${speaker.name}的描述` });
    await synced(players);
  }
  await any.phase("DISCUSSING");
  await synced(players);
  for (const p of alive()) await p.g("end_discussion");
  await Promise.all(players.map((p) => p.phase("VOTING")));
}

/** 所有存活玩家投给 target（target 自己弃票） */
export async function voteOut(players: Client[], targetId: string): Promise<void> {
  await synced(players);
  const alive = players.filter((p) => p.game.players.find((x) => x.id === p.id)?.alive);
  await Promise.all(alive.map((p) => p.g("vote", { target: p.id === targetId ? null : targetId })));
  await synced(players);
}
