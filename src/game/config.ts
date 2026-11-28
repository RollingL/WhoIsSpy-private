/** 游戏规则集中配置：调整人数、时间、轮数只需要改这个文件。 */

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 8;

/** 各人数下的阵营数量 */
export const ROLE_TABLE: Readonly<Record<number, { civilian: number; undercover: number }>> = {
  3: { civilian: 2, undercover: 1 },
  4: { civilian: 3, undercover: 1 },
  5: { civilian: 4, undercover: 1 },
  6: { civilian: 5, undercover: 1 },
  7: { civilian: 5, undercover: 2 },
  8: { civilian: 6, undercover: 2 },
};

export const RULES = {
  /** 最多进行几轮投票；之后卧底仍存活则卧底获胜 */
  maxVoteRounds: 5,
  /** 连续几轮无人淘汰判平局 */
  maxNoElimination: 3,
  /** 记住最近用过的词对数量，避免连续重复 */
  recentPairs: 400,
} as const;

/** 各阶段时长（毫秒） */
export interface Timings {
  countdown: number;
  reveal: number;
  describe: number;
  discuss: number;
  vote: number;
  roundResult: number;
  gameResult: number;
  /** 断线恢复宽限时间 */
  offlineGrace: number;
  /** 大厅里其他人都准备好后，未准备玩家被请下座位前的等待时间 */
  readyKick: number;
  /** 房间无人后清理临时数据的时间 */
  idleCleanup: number;
}

export const DEFAULT_TIMINGS: Timings = {
  countdown: 5_000,
  reveal: 15_000,
  describe: 60_000,
  discuss: 180_000,
  vote: 30_000,
  roundResult: 8_000,
  gameResult: 120_000,
  offlineGrace: 120_000,
  readyKick: 60_000,
  idleCleanup: 24 * 3600_000,
};
