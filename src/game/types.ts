/** 服务端内部的完整房间状态（可直接 JSON 序列化持久化）。绝不整体下发给客户端。 */
import type {
  AvatarChoice,
  EndReason,
  GameMode,
  Skin,
  GameSettings,
  OutReason,
  Phase,
  Role,
  RoundView,
  Variant,
  Winner,
} from "../shared/protocol";

export interface User {
  id: string;
  name: string;
  /** 自选头像；没选过则没有这个字段 */
  avatar?: AvatarChoice;
  /** 是否占有参赛座位（否则为旁观者） */
  seat: boolean;
  ready: boolean;
  online: boolean;
  offlineAt: number | null;
}

export interface GamePlayer {
  id: string;
  name: string;
  role: Role;
  alive: boolean;
  out: { round: number; reason: OutReason } | null;
}

/** 回合记录只包含已公开的信息，因此与下发视图同构 */
export type RoundRecord = RoundView;

export interface Game {
  id: string;
  startedAt: number;
  endedAt: number | null;
  seq: number;
  round: number;
  players: GamePlayer[];
  /** 开局随机决定的发言顺序 */
  order: string[];
  /** 平民词为空字符串表示「平民无词」配置 */
  words: { civilian: string; undercover: string };
  /** 开局时的玩法模式与实际配置。旧版本保存的对局里没有这两个字段，按经典处理 */
  mode?: GameMode;
  variant?: Variant;
  /** 当前待发言队列 */
  queue: string[];
  confirms: string[];
  /** 本次投票已提交的选票（未公开） */
  ballots: Record<string, string | null>;
  noElim: number;
  /** 被投票淘汰、正在猜词的白板（仅 BLANK_GUESS 阶段） */
  guesser?: string;
  rounds: RoundRecord[];
  result: { winner: Winner; reason: EndReason; forfeit: boolean; blankWon?: boolean } | null;
}

export interface RoomState {
  /** 状态版本：由持久化层（Durable Object）在状态确实变化时加一 */
  v: number;
  phase: Phase;
  endsAt: number | null;
  kickAt: number | null;
  users: Record<string, User>;
  game: Game | null;
  /** 最近使用过的词组（pairKey 形式）。旧版本存的是数字下标，读取时会丢弃 */
  recent: string[];
  /** 房间变为无人的时间 */
  idleSince: number | null;
  /** 玩家在大厅里改过的设置（秒）；没改过的项沿用默认时长。旧版本保存的状态里没有这个字段 */
  settings?: Partial<GameSettings>;
  /** 下一局的玩法模式；没设置过则为经典 */
  mode?: GameMode;
  /** 全房间共用的皮肤；没换过则用默认的 */
  skin?: Skin;
  /** 玩家指定的卧底人数；没有或 0 表示自动 */
  undercover?: number;
}

export function newRoomState(): RoomState {
  return { v: 0, phase: "LOBBY", endsAt: null, kickAt: null, users: {}, game: null, recent: [], idleSince: null, settings: {} };
}
