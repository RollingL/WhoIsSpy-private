import { DEFAULT_TIMINGS, type Timings } from "../../src/game/config";
import { Engine, type ChatOut, type Result, type WordPair } from "../../src/game/engine";
import { newRoomState, type RoomState } from "../../src/game/types";
import { viewFor } from "../../src/game/view";
import type { Action, AvatarChoice, Role, RoomView } from "../../src/shared/protocol";

export const PAIRS: WordPair[] = [
  ["可乐", "雪碧"],
  ["牛奶", "豆浆"],
  ["火车", "地铁"],
  ["牙刷", "牙膏"],
];

export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type GameAction = "confirm_word" | "describe" | "end_discussion" | "vote" | "guess";

/** 测试用房间：包装引擎，提供假时钟与便捷操作 */
export class Room {
  now = 1_000_000;
  state: RoomState = newRoomState();
  chat: ChatOut[] = [];
  private random: () => number;
  private ids = 0;

  constructor(
    seed = 1,
    public timings: Timings = DEFAULT_TIMINGS,
    public maxOnline = 32,
  ) {
    this.random = seeded(seed);
  }

  /** 每次操作都新建引擎实例，模拟 Durable Object 随时可能被重建 */
  private run<T>(fn: (e: Engine) => T): T {
    this.state = JSON.parse(JSON.stringify(this.state)) as RoomState;
    const e = this.engine();
    const out = fn(e);
    this.chat.push(...e.chat);
    return out;
  }

  engine(): Engine {
    return new Engine(this.state, {
      timings: this.timings,
      random: this.random,
      newId: () => `g${++this.ids}`,
      bank: () => [{ weight: 1, pairs: PAIRS }],
      maxOnline: this.maxOnline,
    });
  }

  connect(uid: string, name = uid, avatar: AvatarChoice | null = null): Result {
    return this.run((e) => e.connect(uid, name, this.now, avatar));
  }
  disconnect(uid: string): void {
    this.run((e) => e.disconnect(uid, this.now));
  }
  act(uid: string, action: Action): Result {
    return this.run((e) => e.act(uid, action, this.now));
  }
  /** 对局内操作，自动带上当前对局 ID 与序号 */
  g(uid: string, a: GameAction, extra: Record<string, unknown> = {}): Result {
    const game = this.state.game!;
    return this.act(uid, { a, g: game.id, seq: game.seq, ...extra } as Action);
  }
  /** 时间前进并触发定时器 */
  advance(ms: number): void {
    this.now += ms;
    this.run((e) => e.tick(this.now));
  }
  /** 前进到下一个到期点并触发 */
  fire(): void {
    const next = this.engine().nextDeadline();
    if (next === null) throw new Error("没有待触发的定时器");
    this.advance(Math.max(0, next - this.now));
  }
  view(uid: string): RoomView {
    return viewFor(this.engine(), uid);
  }

  get phase() {
    return this.state.phase;
  }
  get game() {
    return this.state.game!;
  }
  ids_(role: Role, aliveOnly = true): string[] {
    return this.game.players.filter((p) => p.role === role && (!aliveOnly || p.alive)).map((p) => p.id);
  }
  alive(): string[] {
    return this.game.players.filter((p) => p.alive).map((p) => p.id);
  }

  /** n 名玩家入座并全部准备，走完倒计时，停在看词阶段 */
  static started(n: number, seed = 1, timings: Timings = DEFAULT_TIMINGS): Room {
    const room = new Room(seed, timings);
    for (let i = 1; i <= n; i++) {
      room.connect(`p${i}`);
      room.act(`p${i}`, { a: "join" });
    }
    for (let i = 1; i <= n; i++) room.act(`p${i}`, { a: "ready", on: true });
    if (room.phase !== "COUNTDOWN") throw new Error(`期望倒计时，实际 ${room.phase}`);
    room.advance(timings.countdown);
    return room;
  }

  /** 所有存活玩家确认看词 */
  confirmWords(): void {
    for (const id of this.alive()) this.g(id, "confirm_word");
  }
  /** 当前描述阶段内所有人依次描述 */
  describeAll(): void {
    while (this.phase === "DESCRIBING" || this.phase === "TIE_DESCRIBING") {
      const id = this.game.queue[0]!;
      const res = this.g(id, "describe", { text: `${id} 的描述` });
      if (!res.ok) throw new Error(`描述失败 ${res.err}`);
    }
  }
  endDiscussion(): void {
    for (const id of this.alive()) this.g(id, "end_discussion");
  }
  /** 所有存活玩家投票。votes: 投票人 → 目标；未列出的人投给 fallback（null 为弃票） */
  voteAll(votes: Record<string, string | null>, fallback: string | null = null): void {
    for (const id of this.alive()) {
      if (this.phase !== "VOTING" && this.phase !== "TIE_VOTING") return;
      const target = id in votes ? votes[id]! : fallback === id ? null : fallback;
      const res = this.g(id, "vote", { target });
      if (!res.ok) throw new Error(`${id} 投票失败 ${res.err}`);
    }
  }
  /** 从看词 / 本轮结果阶段推进到投票阶段 */
  toVoting(): void {
    if (this.phase === "WORD_REVEAL") this.confirmWords();
    if (this.phase === "ROUND_RESULT") this.fire();
    this.describeAll();
    this.endDiscussion();
    if (this.phase !== "VOTING") throw new Error(`期望投票阶段，实际 ${this.phase}`);
  }
  /** 完成一轮并让所有人把票投给 target */
  eliminate(target: string): void {
    this.toVoting();
    this.voteAll({}, target);
  }
}
