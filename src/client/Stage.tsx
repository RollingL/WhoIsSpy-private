/** 舞台区：随游戏阶段变化的主操作区域。所有阶段都在同一个界面内完成，不做页面跳转。 */
import { useEffect, useState } from "react";
import { formatDuration, GAME_MODES, MAX_PLAYERS, MIN_PLAYERS, type Action, type GameMode, type GameView } from "../shared/protocol";
import { errorText } from "./lib/api";
import { useCountdown } from "./lib/hooks";
import { playerName, ROLE_LABEL, ROLE_TONE } from "./lib/labels";
import type { RoomProps } from "./Room";
import { Avatar, Button, RoleArt } from "./ui/kit";

type GameAct = "confirm_word" | "end_discussion";

export function Stage(props: RoomProps & { onShowResult: () => void }) {
  const { view, conn, toast } = props;
  const game = view.game?.active ? view.game : null;
  const [busy, setBusy] = useState(false);

  const send = async (action: Action) => {
    setBusy(true);
    const res = await conn.act(action);
    setBusy(false);
    // 「慢了一步」不算错误：别人已经触发了同样的流转
    if (!res.ok && res.err !== "stale") toast(errorText(res.err));
    return res.ok;
  };
  const gameAct = (a: GameAct) => send({ a, g: game!.id, seq: game!.seq });

  return (
    <section className="bg-card scroll-y kbd-stage min-h-24 shrink rounded-2xl px-3 py-3" aria-label="当前阶段" data-testid="stage">
      {game ? (
        <InGame {...props} game={game} busy={busy} send={send} gameAct={gameAct} />
      ) : (
        <Lobby {...props} busy={busy} send={send} />
      )}
    </section>
  );
}

type Send = (action: Action) => Promise<boolean>;

function Lobby({ view, clockOffset, busy, send, onShowResult }: RoomProps & { busy: boolean; send: Send; onShowResult: () => void }) {
  const me = view.users.find((u) => u.id === view.me)!;
  const seated = view.users.filter((u) => u.seat);
  const ready = seated.filter((u) => u.ready).length;
  const kick = useCountdown(view.kickAt, clockOffset);
  const start = useCountdown(view.phase === "COUNTDOWN" ? view.endsAt : null, clockOffset);

  let hint: string;
  if (view.phase === "GAME_RESULT") hint = "本局已结束";
  else if (view.phase === "COUNTDOWN") hint = `全员已准备，${start ?? ""} 秒后开始`;
  else if (seated.length < MIN_PLAYERS) hint = `还差 ${MIN_PLAYERS - seated.length} 人入座才能开始（${MIN_PLAYERS}～${MAX_PLAYERS} 人）`;
  else if (kick !== null) hint = `已准备 ${ready}/${seated.length}，未准备的玩家 ${kick} 秒后转为旁观`;
  else hint = `已准备 ${ready}/${seated.length}，全员准备后自动开始`;

  return (
    <div className="flex flex-col gap-2.5">
      <p className={`text-center text-sm ${view.phase === "COUNTDOWN" ? "text-accent font-semibold" : "text-mute"}`} data-testid="hint">
        {hint}
      </p>
      <p className="text-mute -mt-1.5 text-center text-xs">
        <span data-testid="mode">
          {GAME_MODES[view.mode].label}模式{view.undercover ? ` · 卧底 ${view.undercover} 人` : ""}
        </span>
        {" · "}
        <span data-testid="options">
          描述 {formatDuration(view.settings.describe)} · 讨论 {formatDuration(view.settings.discuss)} · 投票 {formatDuration(view.settings.vote)}
        </span>
      </p>
      {view.phase === "GAME_RESULT" ? (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="soft" onClick={onShowResult}>
            查看结果
          </Button>
          {me.seat ? (
            <Button disabled={busy} onClick={() => void send({ a: "play_again" })}>
              再来一局
            </Button>
          ) : (
            <Button disabled={busy || seated.length >= MAX_PLAYERS} onClick={() => void send({ a: "join" })}>
              {seated.length >= MAX_PLAYERS ? "座位已满" : "加入下一局"}
            </Button>
          )}
        </div>
      ) : me.seat ? (
        <div className="grid grid-cols-[1fr_2fr] gap-2">
          <Button variant="soft" disabled={busy} onClick={() => void send({ a: "leave" })}>
            转为旁观
          </Button>
          <Button variant={me.ready ? "danger" : "primary"} disabled={busy} onClick={() => void send({ a: "ready", on: !me.ready })}>
            {me.ready ? "取消准备" : "准备"}
          </Button>
        </div>
      ) : (
        <Button disabled={busy || seated.length >= MAX_PLAYERS} onClick={() => void send({ a: "join" })}>
          {seated.length >= MAX_PLAYERS ? "座位已满，只能旁观" : "加入游戏"}
        </Button>
      )}
      {view.game?.result && view.phase !== "GAME_RESULT" && (
        <button type="button" className="text-mute text-center text-xs underline underline-offset-2" onClick={onShowResult}>
          查看上一局结果
        </button>
      )}
    </div>
  );
}

interface InGameProps extends RoomProps {
  game: GameView;
  busy: boolean;
  send: Send;
  gameAct: (a: GameAct) => Promise<boolean>;
}

function InGame(props: InGameProps) {
  const { view, game, busy, gameAct } = props;
  const me = game.players.find((p) => p.id === view.me);
  const alive = game.players.filter((p) => p.alive);
  const iAmAlive = Boolean(me?.alive);
  const confirmed = game.confirmed.includes(view.me);
  const speaker = game.queue[0] ?? null;

  let body: React.ReactNode = null;
  switch (view.phase) {
    case "WORD_REVEAL":
      body = iAmAlive ? (
        <Button disabled={busy || confirmed} onClick={() => void gameAct("confirm_word")}>
          {confirmed ? `已查看，等待其他人（${game.confirmed.length}/${alive.length}）` : "已查看"}
        </Button>
      ) : (
        <Note>玩家正在查看各自的词语…</Note>
      );
      break;
    case "DESCRIBING":
    case "TIE_DESCRIBING":
      body = (
        <div className="flex items-center gap-3" data-testid="speaker">
          <Avatar id={speaker ?? ""} name={playerName(game, speaker)} size={40} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold">
              {speaker === view.me ? "轮到你描述了" : `${playerName(game, speaker)} 正在描述`}
            </p>
            <p className="text-mute truncate text-xs">
              {view.phase === "TIE_DESCRIBING" ? "平票玩家补充描述 · " : ""}
              {game.queue.length > 1 ? `接下来：${game.queue.slice(1).map((id) => playerName(game, id)).join("、")}` : "最后一位"}
            </p>
          </div>
        </div>
      );
      break;
    case "DISCUSSING":
      body = iAmAlive ? (
        <Button variant={confirmed ? "soft" : "primary"} disabled={busy || confirmed} onClick={() => void gameAct("end_discussion")}>
          {confirmed ? `等待其他人结束讨论（${game.confirmed.length}/${alive.length}）` : `结束讨论，开始投票（${game.confirmed.length}/${alive.length}）`}
        </Button>
      ) : (
        <Note>玩家正在自由讨论（{game.confirmed.length}/{alive.length} 人已同意投票）</Note>
      );
      break;
    case "VOTING":
    case "TIE_VOTING":
      body = <VotePanel {...props} canVote={iAmAlive} />;
      break;
    case "BLANK_GUESS":
      body = (
        <p className="py-1 text-center text-[15px] font-semibold" data-testid="guess-note">
          {game.guesser === view.me
            ? "你被投出了！在下方输入你猜的平民词语，猜中直接获胜（只有一次机会）"
            : `${playerName(game, game.guesser)} 是白板，正在猜平民的词语…`}
        </p>
      );
      break;
    case "ROUND_RESULT":
      body = <RoundResult game={game} />;
      break;
  }

  return (
    <div className="flex flex-col gap-2.5">
      {me && game.myWord !== null && (
        <WordCard word={game.myWord} mode={game.mode} open={view.phase === "WORD_REVEAL"} out={!me.alive} />
      )}
      {body}
    </div>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="text-mute py-1 text-center text-sm">{children}</p>;
}

/** 私密词语卡片：看词阶段展开显示，之后默认遮住，按住或点击可以重新查看 */
function WordCard({ word, mode, open, out }: { word: string; mode: GameMode; open: boolean; out: boolean }) {
  const [peek, setPeek] = useState(false);
  useEffect(() => {
    if (!peek) return;
    const timer = window.setTimeout(() => setPeek(false), 4000);
    return () => window.clearTimeout(timer);
  }, [peek]);
  const shown = open || peek;
  // 没拿到词：白板模式下一定是白板；随机模式下也可能是「平民都没有词」的那种配置
  const text = word || "没有词语";
  const note = word
    ? ""
    : mode === "random"
      ? "你没拿到词：可能你是白板，也可能这局平民都没有词。听别人怎么说，别露馅"
      : "你是白板，自成一派：活到最后就算赢；被投出时可以猜平民的词，猜中直接获胜";
  return (
    <>
    <button
      type="button"
      onClick={() => setPeek((v) => !v)}
      aria-label={shown ? `我的词语：${text}` : "点击查看我的词语"}
      data-testid="word-card"
      className={`flex w-full items-center justify-between rounded-2xl px-4 text-left ${open ? "bg-accent-soft border-accent/40 border py-5" : "bg-fill py-2.5"}`}
    >
      <span className="text-mute flex items-center gap-2.5 text-xs">
        {open && !word && mode === "blank" && <RoleArt role="blank" height={64} />}
        <span>
        我的词语{out ? "（已出局）" : ""}
        {!open && <span className="ml-1.5 opacity-70">{shown ? "点击隐藏" : "点击查看"}</span>}
        </span>
      </span>
      <span className={`font-black tracking-wide ${open ? "text-grad font-display text-[30px]" : "text-lg"}`} data-testid="word">
        {shown ? text : "••••"}
      </span>
    </button>
    {note && shown && (
      <p className="text-mute -mt-1 px-1 text-center text-xs" data-testid="word-note">
        {note}
      </p>
    )}
    </>
  );
}

function VotePanel({ view, game, busy, send, canVote }: InGameProps & { canVote: boolean }) {
  const [pick, setPick] = useState<string | null>(null);
  const alive = game.players.filter((p) => p.alive);
  const tie = view.phase === "TIE_VOTING";
  const targets = alive.filter((p) => p.id !== view.me && (!tie || game.candidates?.includes(p.id)));
  const voted = game.myVote !== undefined;
  const progress = `已投票 ${game.voted.length}/${alive.length}`;

  // 换了一轮投票（序号变化）时清空选择
  useEffect(() => setPick(null), [game.seq]);

  if (!canVote) return <Note>玩家正在投票（{progress}）</Note>;
  if (voted) {
    return (
      <Note>
        {game.myVote ? `你投给了 ${playerName(game, game.myVote)}` : "你已弃票"}，等待其他人（{progress}）
      </Note>
    );
  }
  // 人不多时用带大头像的卡片；人多时用紧凑的一行，保证小屏放得下
  const big = targets.length <= 6;
  const cast = (target: string | null) => void send({ a: "vote", g: game.id, seq: game.seq, target });
  return (
    <div className="flex flex-col gap-2.5" data-testid="vote-panel">
      <p className="text-mute text-center text-xs">
        {tie ? "只能投给平票玩家 · " : ""}选出你认为的卧底 · {progress}
      </p>
      <div className={`grid gap-2 ${targets.length > 4 || big ? "grid-cols-3" : "grid-cols-2"}`} role="radiogroup" aria-label="投票对象">
        {targets.map((p) => (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={pick === p.id}
            onClick={() => setPick(p.id)}
            data-testid={`vote-${p.name}`}
            className={`relative flex min-w-0 items-center rounded-2xl transition-transform active:scale-95 ${
              big ? "flex-col gap-1 px-1 pt-2.5 pb-1.5" : "min-h-11 gap-1.5 px-2 text-left"
            } ${pick === p.id ? "btn-primary" : "bg-fill"}`}
          >
            <Avatar id={p.id} name={p.name} size={big ? 44 : 26} />
            <span className={`max-w-full truncate text-sm ${pick === p.id ? "font-bold" : "font-medium"}`}>{p.name}</span>
            {big && (
              <span
                aria-hidden
                className={`absolute top-1.5 right-1.5 grid size-4 place-items-center rounded-full border-2 text-[10px] leading-none font-bold ${
                  pick === p.id ? "border-bg bg-bg text-accent" : "border-mute/40"
                }`}
              >
                {pick === p.id ? "✓" : ""}
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-[1fr_2fr] gap-2">
        <Button variant="soft" disabled={busy} onClick={() => cast(null)}>
          弃票
        </Button>
        <Button disabled={busy || !pick} onClick={() => cast(pick)}>
          {pick ? `投给 ${playerName(game, pick)}` : "请选择"}
        </Button>
      </div>
    </div>
  );
}

function RoundResult({ game }: { game: GameView }) {
  const rec = game.rounds[game.rounds.length - 1];
  if (!rec) return null;
  const out = game.players.find((p) => p.id === rec.eliminated);
  const votes = rec.tie?.votes ?? rec.votes ?? [];
  return (
    <div className="animate-pop flex flex-col gap-2" data-testid="round-result">
      {out?.role && <RoleArt role={out.role} height={92} className="animate-pop mx-auto" />}
      <p className="text-center text-[15px] font-semibold">
        {out ? (
          <>
            {out.name} 被淘汰，身份是
            <span className={ROLE_TONE[out.role ?? "civilian"]}>【{out.role ? ROLE_LABEL[out.role] : ""}】</span>
          </>
        ) : rec.outcome === "tie" ? (
          "再次平票，本轮无人淘汰"
        ) : (
          "全员弃票，本轮无人淘汰"
        )}
      </p>
      {rec.guess && (
        <p className="text-mute text-center text-xs" data-testid="guess-result">
          {rec.guess.text === null ? "白板没有猜词" : `白板猜平民的词语是「${rec.guess.text}」，猜错了`}
        </p>
      )}
      <VoteList game={game} votes={votes} />
    </div>
  );
}

export function VoteList({ game, votes }: { game: GameView; votes: { voter: string; target: string | null }[] }) {
  return (
    <ul className="text-mute grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
      {votes.map((v) => (
        <li key={v.voter} className="truncate">
          {playerName(game, v.voter)} → {v.target ? <span className="text-ink">{playerName(game, v.target)}</span> : "弃票"}
        </li>
      ))}
    </ul>
  );
}
