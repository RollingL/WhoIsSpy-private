/**
 * 把完整房间状态裁剪成某个用户有权看到的视图。
 * 这是秘密信息（词语、身份、未公开选票）的唯一出口，新增字段时务必在这里把关。
 */
import type { GameView, PlayerView, RoomView } from "../shared/protocol";
import type { Engine } from "./engine";
import type { Role } from "../shared/protocol";
import type { Game } from "./types";

/** 某个身份拿到的词语；空字符串表示没有词（白板，或「平民无词」配置下的平民） */
export function wordFor(g: Game, role: Role): string {
  return role === "blank" ? "" : g.words[role];
}

export function viewFor(engine: Engine, uid: string): RoomView {
  const { s } = engine;
  return {
    v: s.v,
    phase: s.phase,
    endsAt: s.endsAt,
    kickAt: s.kickAt,
    me: uid,
    settings: engine.settings(),
    mode: engine.mode(),
    skin: engine.skin(),
    undercover: s.undercover ?? 0,
    users: Object.values(s.users).map(({ id, name, avatar, seat, ready, online }) => ({
      id,
      name,
      ...(avatar ? { avatar } : {}),
      seat,
      ready,
      online,
    })),
    chat: engine.chatChannel(uid),
    game: s.game ? gameView(s.game, uid) : null,
  };
}

function gameView(g: Game, uid: string): GameView {
  const over = g.result !== null;
  const me = g.players.find((p) => p.id === uid);
  const players: PlayerView[] = g.players.map((p) => ({
    id: p.id,
    name: p.name,
    alive: p.alive,
    out: p.out,
    // 身份只在出局或终局后公开（正在猜词的白板已被投出，身份同样公开）
    ...(over || !p.alive || p.id === g.guesser ? { role: p.role } : {}),
  }));
  const view: GameView = {
    id: g.id,
    seq: g.seq,
    round: g.round,
    active: !over,
    startedAt: g.startedAt,
    endedAt: g.endedAt,
    players,
    queue: g.queue,
    mode: g.mode ?? "classic",
    // 随机模式下，实际抽到哪种配置要等结束后才公开
    ...(over || g.mode !== "random" ? { variant: g.variant ?? "classic" } : {}),
    myWord: me ? wordFor(g, me.role) : null,
    confirmed: g.confirms,
    voted: Object.keys(g.ballots),
    candidates: g.rounds[g.rounds.length - 1]?.tie?.candidates ?? null,
    guesser: g.guesser ?? null,
    rounds: g.rounds,
    result: g.result ? { ...g.result, blankWon: g.result.blankWon === true, words: g.words } : null,
  };
  if (me && uid in g.ballots) view.myVote = g.ballots[uid] ?? null;
  return view;
}
