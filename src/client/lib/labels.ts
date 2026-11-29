import type { EndReason, GameView, OutReason, Phase, Role, RoomView, Winner } from "../../shared/protocol";

export const PHASE_LABEL: Record<Phase, string> = {
  LOBBY: "等待准备",
  COUNTDOWN: "即将开始",
  WORD_REVEAL: "查看词语",
  DESCRIBING: "轮流描述",
  DISCUSSING: "自由讨论",
  VOTING: "投票",
  TIE_DESCRIBING: "平票补充描述",
  TIE_VOTING: "平票重投",
  BLANK_GUESS: "白板猜词",
  ROUND_RESULT: "本轮结果",
  GAME_RESULT: "游戏结束",
};

export const ROLE_LABEL: Record<Role, string> = { civilian: "平民", undercover: "卧底", blank: "白板" };

/** 各身份的文字颜色：平民墨绿、卧底绯红、白板米金 */
export const ROLE_TONE: Record<Role, string> = { civilian: "text-good", undercover: "text-spy", blank: "text-accent" };

export const WINNER_LABEL: Record<Winner, string> = {
  civilian: "平民获胜",
  undercover: "卧底获胜",
  blank: "白板获胜",
  draw: "平局",
  aborted: "本局终止",
};

export const OUT_LABEL: Record<OutReason, string> = { voted: "被投票淘汰", quit: "主动退出", offline: "掉线超时" };

export function endReasonText(reason: EndReason, forfeit: boolean, rounds = 5): string {
  switch (reason) {
    case "undercover_out":
      return forfeit ? "卧底退出或掉线，已全部出局" : "所有卧底都被找出来了";
    case "civilians_down":
      return forfeit ? "有玩家退出或掉线，平民人数不足" : "平民人数不足，卧底潜伏成功";
    case "round_limit":
      return `${rounds} 轮投票后仍有卧底存活`;
    case "blank_last":
      return "卧底都出局了，但白板撑到了最后";
    case "blank_guess":
      return "白板被投出后，猜中了平民的词语";
    case "no_elimination":
      return "连续 3 轮无人被淘汰";
    case "no_players":
      return "所有玩家都已退出或掉线，不判定胜负";
  }
}

/** 玩家序号：对局中（含结算阶段）按本局参赛名单，否则按大厅里的入座顺序。从 1 开始 */
export function seatNumbers(view: RoomView): Map<string, number> {
  const inGame = view.game && view.phase !== "LOBBY" && view.phase !== "COUNTDOWN";
  const ids = inGame ? view.game!.players.map((p) => p.id) : view.users.filter((u) => u.seat).map((u) => u.id);
  return new Map(ids.map((id, i) => [id, i + 1]));
}

export function playerName(game: GameView, id: string | null): string {
  return game.players.find((p) => p.id === id)?.name ?? "？";
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m ? `${m} 分 ${s} 秒` : `${s} 秒`;
}

export function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
