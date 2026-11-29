/**
 * 前后端共享的类型与通信协议。
 * 这里只放「客户端有权看到」的数据结构；服务端内部状态定义在 src/game/types.ts。
 */

export type Phase =
  | "LOBBY"
  | "COUNTDOWN"
  | "WORD_REVEAL"
  | "DESCRIBING"
  | "DISCUSSING"
  | "VOTING"
  | "TIE_DESCRIBING"
  | "TIE_VOTING"
  /** 白板被投票淘汰后猜平民词 */
  | "BLANK_GUESS"
  | "ROUND_RESULT"
  | "GAME_RESULT";

/** 白板：没有词语，独立的第三方，不属于平民也不属于卧底（每局最多 1 名） */
export type Role = "civilian" | "undercover" | "blank";
/**
 * 获胜方。blank 表示白板被投出后猜中平民词、独自获胜；
 * 白板活到终局时与获胜的一方一同获胜，记在 result.blankWon 里。
 */
export type Winner = "civilian" | "undercover" | "blank" | "draw" | "aborted";
/** 玩法模式（大厅里选择） */
export type GameMode = "classic" | "blank" | "random";
/** 一局实际采用的身份配置：经典 / 带白板 / 平民无词（只有卧底有词） */
export type Variant = "classic" | "blank" | "noword";
export type OutReason = "voted" | "quit" | "offline";
export type EndReason =
  | "undercover_out" // 卧底全部出局
  | "civilians_down" // 平民人数不足
  | "round_limit" // 投票轮数用尽，卧底仍存活
  | "blank_guess" // 白板被投出后猜中了平民词
  | "blank_last" // 卧底全部出局后，白板撑到平民人数不足
  | "no_elimination" // 连续多轮无人淘汰
  | "no_players"; // 所有玩家失去参赛资格
export type Channel = "public" | "spectator";

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 12;

export const LIMITS = {
  nameMax: 12,
  descMax: 100,
  chatMax: 200,
  /** 白板猜词的最大长度 */
  guessMax: 20,
  /** 单条 WebSocket 消息的最大长度（字符数） */
  wsMessageMax: 2048,
  chatHistory: 100,
} as const;

// ---------- 可调的游戏设置 ----------

export type OptionKey = "describe" | "discuss" | "vote";

/** 大厅里可以调整的参数及其可选值（单位：秒）。增减选项只需要改这里。 */
export const GAME_OPTIONS: Readonly<Record<OptionKey, { label: string; choices: readonly number[] }>> = {
  describe: { label: "描述时间", choices: [30, 45, 60, 90, 120] },
  discuss: { label: "讨论时间", choices: [60, 120, 180, 300] },
  vote: { label: "投票时间", choices: [15, 30, 45, 60] },
};
export const OPTION_KEYS = Object.keys(GAME_OPTIONS) as OptionKey[];

/** 皮肤：整套界面的外观。全房间共用一套，有人切换后所有人一起变 */
export type Skin = "classic" | "style1" | "style2";
export const SKINS: Readonly<Record<Skin, { label: string; desc: string }>> = {
  classic: { label: "经典", desc: "紫色渐变，表情头像。" },
  style1: { label: "夜色", desc: "复古海报风，人物头像。" },
  style2: { label: "派对", desc: "奶油色卡通风，动物头像。" },
};
export const SKIN_KEYS = Object.keys(SKINS) as Skin[];
/** 没人换过皮肤时用哪一套。public/theme.js 里有一份同样的默认值，要一起改 */
export const DEFAULT_SKIN: Skin = "style1";

export const GAME_MODES: Readonly<Record<GameMode, { label: string; desc: string }>> = {
  classic: { label: "经典", desc: "只有平民和卧底。" },
  blank: {
    label: "白板",
    desc: "6 人及以上时加入 1 名白板：没有词语，自成一派。平民要把卧底和白板都投出去才算赢，不限轮数；白板活到最后就算赢，被投出时可以猜平民词，猜中直接获胜。不足 6 人时按经典玩法进行。",
  },
  random: {
    label: "随机",
    desc: "每局随机抽一种配置，而且不公布：经典或带白板（6 人及以上）；还有约一成的机会碰上彩蛋局「平民都没有词，只有卧底有词」。",
  },
};
/** 「卧底人数」设置的可选值：0 表示自动（按人数表） */
export const UNDERCOVER_CHOICES = [0, 1, 2, 3] as const;

/**
 * 某个人数下最多能有几名卧底：开局时平民必须比「坏人」多，否则一开始就输了。
 * 带白板的局按「平民 > 卧底 + 白板」算；经典局 4 人以上还要求至少 3 名平民。
 */
export function maxUndercover(playerCount: number, withBlank: boolean): number {
  if (withBlank) return Math.max(1, Math.ceil((playerCount - 2) / 2) - 1);
  return Math.max(1, Math.min(playerCount - 3, Math.floor((playerCount - 1) / 2)));
}

export const MODE_KEYS = Object.keys(GAME_MODES) as GameMode[];
/** 出现白板所需的最少人数 */
export const BLANK_MIN_PLAYERS = 6;

export const VARIANT_LABEL: Readonly<Record<Variant, string>> = {
  classic: "平民 + 卧底",
  blank: "平民 + 卧底 + 白板",
  noword: "平民没有词，只有卧底有词",
};

/** 当前生效的设置（单位：秒） */
export type GameSettings = Record<OptionKey, number>;

/** 把秒数写成好读的时长：90 秒、3 分钟 */
export function formatDuration(seconds: number): string {
  return seconds >= 120 && seconds % 60 === 0 ? `${seconds / 60} 分钟` : `${seconds} 秒`;
}

// ---------- 头像 ----------

/** 可选的头像表情。只能在末尾追加：玩家保存的是下标，改动顺序会让已选的头像变样 */
export const AVATAR_EMOJIS = [
  "🐶", "🐱", "🐼", "🦊", "🐯", "🐸", "🐵", "🐰", "🐷", "🐧", "🦁", "🐨",
  "🐙", "🦄", "🐲", "👻", "🤖", "👽", "🎃", "🍉", "🍔", "⚽", "🎮", "🌟",
] as const;

/** 可选的头像底色。同样只能在末尾追加 */
export const AVATAR_COLORS = [
  "#c2553f", "#b7791f", "#3f8f5f", "#2f7f8f", "#3b6fb5", "#6b5bb5", "#a04f9a", "#8a6f4d",
  "#d0577c", "#1f9d8a", "#d98324", "#5b6770",
] as const;

/**
 * 玩家自选的头像：表情与底色在上面两个列表里的下标。
 * emoji 为 null 表示显示昵称的第一个字；color 为 null 表示按身份自动分配颜色。
 */
export interface AvatarChoice {
  emoji: number | null;
  color: number | null;
}

/** 校验来自客户端或数据库的头像数据；不合法返回 null */
export function normalizeAvatar(raw: unknown): AvatarChoice | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { emoji, color } = raw as Record<string, unknown>;
  const index = (v: unknown, size: number): v is number | null =>
    v === null || (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < size);
  if (!index(emoji, AVATAR_EMOJIS.length) || !index(color, AVATAR_COLORS.length)) return null;
  return { emoji, color };
}

// ---------- 视图（服务端按用户裁剪后下发） ----------

export interface UserView {
  id: string;
  name: string;
  /** 自选头像；没选过则没有这个字段 */
  avatar?: AvatarChoice;
  seat: boolean;
  ready: boolean;
  online: boolean;
}

export interface PlayerView {
  id: string;
  name: string;
  alive: boolean;
  out: { round: number; reason: OutReason } | null;
  /** 仅在该玩家已出局或游戏结束后下发 */
  role?: Role;
}

export interface DescView {
  pid: string;
  /** null 表示超时或离开被跳过 */
  text: string | null;
  tie: boolean;
}

export interface VoteView {
  voter: string;
  /** null 表示弃票 */
  target: string | null;
}

export interface RoundView {
  n: number;
  descs: DescView[];
  /** 结算后才公开 */
  votes: VoteView[] | null;
  tie: { candidates: string[]; votes: VoteView[] | null } | null;
  eliminated: string | null;
  outcome: "eliminated" | "tie" | "abstain" | null;
  /** 本轮被投出的是白板时，其猜词结果（text 为 null 表示没猜）。猜完才出现 */
  guess?: { pid: string; text: string | null; correct: boolean };
}

export interface GameView {
  id: string;
  /** 回合内的状态序号：每次阶段或发言人变化加一，用于拒绝过期操作 */
  seq: number;
  round: number;
  active: boolean;
  startedAt: number;
  endedAt: number | null;
  players: PlayerView[];
  /** 当前待发言队列，第一个是当前发言人 */
  queue: string[];
  /** 本局开始时选的玩法模式 */
  mode: GameMode;
  /** 本局实际的身份配置；随机模式下对局结束后才公开 */
  variant?: Variant;
  /** 自己的词语（仅本局参赛者可见）：空字符串表示没有拿到词语，null 表示不是参赛者 */
  myWord: string | null;
  /** 已确认（看词 / 结束讨论）的玩家 */
  confirmed: string[];
  /** 已投票的玩家（不含投票对象） */
  voted: string[];
  /** 我的投票：undefined 未投，null 弃票 */
  myVote?: string | null;
  /** 平票候选人（平票阶段） */
  candidates: string[] | null;
  /** 正在猜词的白板（仅猜词阶段） */
  guesser: string | null;
  rounds: RoundView[];
  result: {
    winner: Winner;
    reason: EndReason;
    /** 是否因退出/掉线直接导致结束 */
    forfeit: boolean;
    /** 白板是否获胜（活到终局，或猜中平民词） */
    blankWon: boolean;
    words: { civilian: string; undercover: string };
  } | null;
}

export interface RoomView {
  v: number;
  phase: Phase;
  /** 当前阶段的结束时间（服务端时间戳，毫秒） */
  endsAt: number | null;
  /** 大厅中未准备玩家被请下座位的时间 */
  kickAt: number | null;
  me: string;
  users: UserView[];
  /** 当前生效的游戏设置 */
  settings: GameSettings;
  /** 下一局的玩法模式 */
  mode: GameMode;
  /** 全房间共用的皮肤 */
  skin: Skin;
  /** 下一局的卧底人数：0 表示自动。人数不够时开局会自动减少 */
  undercover: number;
  /** 我当前可以发言的频道；null 表示禁言 */
  chat: Channel | null;
  game: GameView | null;
}

export interface ChatMessage {
  id: number;
  ch: Channel;
  kind: "user" | "system" | "desc";
  uid: string | null;
  name: string | null;
  text: string;
  ts: number;
}

// ---------- WebSocket 协议 ----------

export type Action =
  | { a: "join" }
  | { a: "leave" }
  | { a: "ready"; on: boolean }
  | { a: "rename"; name: string }
  | { a: "play_again" }
  | { a: "chat"; text: string }
  /** 清空所有人的聊天记录（仅入座玩家、仅大厅或结算阶段） */
  | { a: "clear_chat" }
  /** 更换自己的头像（随时可以换） */
  | { a: "set_avatar"; emoji: number | null; color: number | null }
  /** 切换玩法模式（权限同 set_option） */
  | { a: "set_mode"; mode: GameMode }
  | { a: "set_skin"; skin: Skin }
  /** 设置卧底人数，0 为自动（权限同 set_option） */
  | { a: "set_undercover"; count: number }
  /** 修改一项游戏设置（仅入座玩家、仅大厅或结算阶段） */
  | { a: "set_option"; key: OptionKey; value: number }
  // 以下为对局内操作，必须携带 g（对局 ID）与 seq（状态序号）
  | { a: "confirm_word"; g: string; seq: number }
  | { a: "describe"; g: string; seq: number; text: string }
  | { a: "end_discussion"; g: string; seq: number }
  | { a: "vote"; g: string; seq: number; target: string | null }
  /** 白板被投票淘汰后猜平民词（仅猜词阶段、仅该白板） */
  | { a: "guess"; g: string; seq: number; text: string };

/** 客户端 → 服务端：所有操作都带请求 ID，服务端逐条确认 */
export type ClientMessage = { t: "act"; id: string } & Action;

export type ErrorCode =
  | "bad_request"
  | "not_allowed"
  | "stale"
  | "name_taken"
  | "name_invalid"
  | "text_invalid"
  | "full"
  | "rate_limited";

export type ServerMessage =
  | { t: "snap"; now: number; s: RoomView; chat: ChatMessage[] }
  | { t: "state"; now: number; s: RoomView }
  | { t: "chat"; m: ChatMessage }
  /** 聊天历史需要整体重载（权限变化，如被淘汰后可见旁观频道） */
  | { t: "history"; chat: ChatMessage[] }
  | { t: "ack"; id: string; ok: true }
  | { t: "ack"; id: string; ok: false; err: ErrorCode };

/** WebSocket 关闭码 */
export const CLOSE = {
  replaced: 4001, // 同一用户连接过多，旧连接被替换
  unauthorized: 4003, // 会话无效，需要重新设置昵称
  full: 4008, // 房间已满
  abuse: 4029, // 消息过大或过于频繁
} as const;

// ---------- HTTP API ----------

export interface SessionInfo {
  /** 当前会话的昵称；null 表示还没有会话 */
  name: string | null;
  /** 是否启用了全局访问口令 */
  passcode: boolean;
}

// ---------- 文本规范化（前后端共用，服务端为准） ----------

const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

export function visibleLength(text: string): number {
  return Array.from(text).length;
}

/** 昵称：1～12 个字符，仅允许文字、数字和下划线。非法返回 null。 */
export function normalizeName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.normalize("NFC").trim();
  if (!/^[\p{L}\p{N}_]+$/u.test(name)) return null;
  const len = visibleLength(name);
  return len >= 1 && len <= LIMITS.nameMax ? name : null;
}

/** 聊天 / 描述文本：去掉控制字符，合并空白。空白或超长返回 null。 */
export function normalizeText(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.normalize("NFC").replace(INVISIBLE, " ").replace(/\s+/g, " ").trim();
  const len = visibleLength(text);
  return len >= 1 && len <= max ? text : null;
}
