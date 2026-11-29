import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { MAX_PLAYERS, type AvatarChoice, type ChatMessage, type GameView, type RoomView } from "../shared/protocol";
import { Chat } from "./Chat";
import { errorText } from "./lib/api";
import type { RoomConnection, Snapshot } from "./lib/connection";
import { applyUpdate, useCountdown, useUpdateReady } from "./lib/hooks";
import { ART_AVATAR_COUNT, hasArt, rememberSkin } from "./lib/skin";
import { PHASE_LABEL, ROLE_LABEL, seatNumbers } from "./lib/labels";
import { ResultView } from "./Result";
import { SettingsSheet } from "./Sheets";
import { Stage } from "./Stage";
import { autoAvatar, Avatar, AvatarContext, Confirm, Hero, SeatContext } from "./ui/kit";

export interface RoomProps {
  conn: RoomConnection;
  view: RoomView;
  chat: ChatMessage[];
  clockOffset: number;
  /** 显示一条短暂的提示 */
  toast: (text: string) => void;
}

export function Room({ conn, snap }: { conn: RoomConnection; snap: Snapshot }) {
  const view = snap.view!;
  const game = view.game;
  const [settings, setSettings] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [toastText, setToastText] = useState("");
  // 结算页：对局结束时自动弹出，之后一直保留到用户自己关闭
  //（别人点了「再来一局」也不会打断正在看结果的人）；也可以在大厅里手动回看
  const [resultOpen, setResultOpen] = useState(false);
  const endedGameId = game?.result ? game.id : null;
  useEffect(() => setResultOpen(endedGameId !== null && view.phase === "GAME_RESULT"), [endedGameId]);
  const remaining = useCountdown(view.endsAt, snap.clockOffset);
  // 皮肤由房间决定：收到后立刻应用，并记在本机供下次打开时先用
  const skin = view.skin;
  useLayoutEffect(() => rememberSkin(skin), [skin]);
  // 每个人的头像。图片皮肤下没挑头像的人自动分一张，并尽量避开别人已经在用的
  const avatars = useMemo(() => {
    const map = new Map<string, AvatarChoice>();
    for (const u of view.users) if (u.avatar) map.set(u.id, u.avatar);
    if (!hasArt(skin)) return map;
    const used = new Set<number>();
    for (const a of map.values()) if (a.emoji !== null) used.add(a.emoji % ART_AVATAR_COUNT);
    for (const u of view.users) {
      if (map.get(u.id)?.emoji != null) continue;
      let index = autoAvatar(u.id);
      for (let i = 0; i < ART_AVATAR_COUNT && used.has(index); i++) index = (index + 1) % ART_AVATAR_COUNT;
      used.add(index);
      map.set(u.id, { emoji: index, color: null });
    }
    return map;
  }, [view.users, skin]);
  const seats = useMemo(() => seatNumbers(view), [view]);
  const updateReady = useUpdateReady();

  useEffect(() => {
    if (!toastText) return;
    const timer = window.setTimeout(() => setToastText(""), 2600);
    return () => window.clearTimeout(timer);
  }, [toastText]);

  const props: RoomProps = { conn, view, chat: snap.chat, clockOffset: snap.clockOffset, toast: setToastText };
  const meAlive = Boolean(game?.active && game.players.find((p) => p.id === view.me)?.alive);
  const showResult = resultOpen && Boolean(game?.result);
  const online = snap.status === "online";

  const leaveGame = async () => {
    setConfirmLeave(false);
    const res = await conn.act({ a: "leave" });
    if (!res.ok) setToastText(errorText(res.err));
  };

  return (
    <AvatarContext.Provider value={avatars}>
    <SeatContext.Provider value={seats}>
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* 有弹层时，底下的界面对触摸与读屏都不可操作 */}
      <div className="flex min-h-0 flex-1 flex-col" inert={showResult || settings || confirmLeave}>
      <header className="pt-safe px-safe flex shrink-0 items-center gap-2 pb-2">
        <Hero size={36} className="kbd-hide" />
        <h1 className="text-grad font-display text-[20px] font-black">谁是卧底</h1>
        <span className="bg-accent-soft text-accent rounded-full px-2.5 py-1 text-xs font-bold" data-testid="phase">
          {game?.active && game.round > 0 ? `第 ${game.round} 轮 · ` : ""}
          {PHASE_LABEL[view.phase]}
        </span>
        <span className="flex-1" />
        {remaining !== null && view.phase !== "GAME_RESULT" && (
          <span
            className={`tnum flex items-center gap-1 rounded-full px-2.5 py-1 text-sm font-bold ${remaining <= 5 ? "btn-primary animate-pop" : "bg-card text-accent"}`}
            role="timer"
            aria-label={`剩余 ${remaining} 秒`}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v5l3 2" />
            </svg>
            {remaining}s
          </span>
        )}
        <button
          type="button"
          onClick={() => setSettings(true)}
          className="bg-card text-accent grid size-9 place-items-center rounded-full"
          aria-label="设置"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        </button>
      </header>

      {!online && (
        <div role="status" className="bg-warn text-bg px-4 py-1.5 text-center text-xs font-medium">
          网络连接中断，正在重新连接…
        </div>
      )}
      {updateReady && (
        <div role="status" className="bg-fill flex items-center justify-center gap-3 px-4 py-1.5 text-xs">
          {meAlive ? (
            "有新版本，本局结束后可以更新"
          ) : (
            <>
              有新版本可用
              <button type="button" className="text-accent font-semibold" onClick={applyUpdate}>
                立即更新
              </button>
            </>
          )}
        </div>
      )}

      <div className="px-safe flex min-h-0 flex-1 flex-col gap-2">
        <Players view={view} />
        <Stage {...props} onShowResult={() => setResultOpen(true)} />
        <Chat {...props} />
      </div>
      </div>

      {showResult && (
        <ResultView
          {...props}
          game={game as GameView}
          onClose={() => setResultOpen(false)}
        />
      )}
      {settings && (
        <SettingsSheet
          {...props}
          canLeaveGame={meAlive}
          onLeaveGame={() => {
            setSettings(false);
            setConfirmLeave(true);
          }}
          onClose={() => setSettings(false)}
        />
      )}
      {confirmLeave && (
        <Confirm
          title="确定退出本局？"
          body="退出后视为放弃参赛，将转为旁观者，不能重新加入这一局。"
          confirmText="退出"
          onCancel={() => setConfirmLeave(false)}
          onConfirm={() => void leaveGame()}
        />
      )}
      {toastText && (
        <div role="status" className="animate-pop pointer-events-none absolute inset-x-0 top-16 z-[60] flex justify-center px-6">
          <span className="bg-ink text-bg rounded-full px-4 py-2 text-sm shadow-lg">{toastText}</span>
        </div>
      )}
    </div>
    </SeatContext.Provider>
    </AvatarContext.Provider>
  );
}

/** 玩家与旁观者列表。键盘弹出时自动收起，把空间留给聊天 */
function Players({ view }: { view: RoomView }) {
  const game = view.game?.active ? view.game : null;
  const online = new Map(view.users.map((u) => [u.id, u.online]));
  const seated = view.users.filter((u) => u.seat);
  const watchers = game
    ? view.users.filter((u) => !game.players.some((p) => p.id === u.id && p.alive))
    : view.users.filter((u) => !u.seat);
  const speaker = view.phase === "DESCRIBING" || view.phase === "TIE_DESCRIBING" ? game?.queue[0] : undefined;
  const voting = view.phase === "VOTING" || view.phase === "TIE_VOTING";

  const tiles = game
    ? game.players.map((p) => ({
        id: p.id,
        name: p.name,
        dim: !p.alive,
        offline: p.alive && online.get(p.id) === false,
        active: p.id === speaker,
        badge: !p.alive
          ? p.role
            ? ROLE_LABEL[p.role]
            : "出局"
          : (voting ? game.voted : game.confirmed).includes(p.id)
            ? "✓"
            : "",
      }))
    : seated.map((u) => ({ id: u.id, name: u.name, dim: false, offline: !u.online, active: false, badge: u.ready ? "已准备" : "" }));

  return (
    <section className={`bg-card kbd-hide shrink-0 rounded-2xl px-3 py-2.5 ${voting && game ? "short-hide" : ""}`} aria-label="玩家列表">
      <div className="text-mute mb-1.5 flex items-center justify-between text-xs">
        <span data-testid="counts">
          在线 {view.users.filter((u) => u.online).length} · 参与 {game ? game.players.length : seated.length}/{MAX_PLAYERS} · 旁观 {watchers.length}
        </span>
        {game && <span>存活 {game.players.filter((p) => p.alive).length}</span>}
      </div>
      {tiles.length === 0 ? (
        <p className="text-mute py-2 text-center text-sm">还没有人入座，点击下方「加入游戏」</p>
      ) : (
        <ul className={`grid gap-x-1.5 gap-y-2 ${tiles.length > 8 ? "grid-cols-6" : "grid-cols-4"}`} data-testid="players">
          {tiles.map((t) => (
            <li
              key={t.id}
              data-testid={`player-${t.name}`}
              data-active={t.active || undefined}
              className={`flex min-w-0 flex-col items-center gap-0.5 rounded-xl py-1 ${t.active ? "bg-accent-soft" : ""}`}
            >
              <span className="relative">
                <Avatar id={t.id} name={t.name} size={34} dim={t.dim} />
                {t.offline && <span className="border-card bg-mute absolute -top-0.5 -right-0.5 size-3 rounded-full border-2" title="离线" />}
              </span>
              <span className={`max-w-full truncate text-[11px] leading-tight ${t.id === view.me ? "font-bold" : ""} ${t.dim ? "text-mute" : ""}`}>
                {t.name}
              </span>
              <span className={`h-3.5 text-[10px] leading-none ${t.dim ? "text-mute" : "text-good font-semibold"}`}>
                {t.offline ? <span className="text-mute font-normal">离线</span> : t.badge}
              </span>
            </li>
          ))}
        </ul>
      )}
      {watchers.length > 0 && (
        <p className="text-mute border-line mt-1.5 truncate border-t pt-1.5 text-xs" data-testid="watchers">
          旁观：{watchers.map((u) => u.name + (u.online ? "" : "（离线）")).join("、")}
        </p>
      )}
    </section>
  );
}
