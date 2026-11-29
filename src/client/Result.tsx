/** 游戏结算页：胜负、词语、身份、每轮描述与投票、淘汰顺序、耗时 */
import { VARIANT_LABEL, type GameView } from "../shared/protocol";
import { errorText } from "./lib/api";
import { endReasonText, formatDuration, OUT_LABEL, playerName, ROLE_LABEL, ROLE_TONE, WINNER_LABEL } from "./lib/labels";
import type { RoomProps } from "./Room";
import { VoteList } from "./Stage";
import { useSkin } from "./lib/skin";
import { Avatar, Button, Card, Mascot, Ornament, RoleArt, SeatContext } from "./ui/kit";

export function ResultView({ conn, view, game, toast, onClose }: RoomProps & { game: GameView; onClose: () => void }) {
  const result = game.result!;
  const skin = useSkin();
  const me = view.users.find((u) => u.id === view.me);
  const mine = game.players.find((p) => p.id === view.me);
  const outOrder = game.players.filter((p) => p.out).sort((a, b) => a.out!.round - b.out!.round);
  const decided = result.winner === "civilian" || result.winner === "undercover" || result.winner === "blank";
  const winnerRole = decided ? (result.winner as "civilian" | "undercover" | "blank") : null;
  const tone = winnerRole ? ROLE_TONE[winnerRole] : "text-ink";
  // 白板是独立的一方：活到终局或猜中平民词才算赢
  const iWon = mine?.role === "blank" ? result.blankWon : mine?.role !== undefined && mine.role === result.winner;

  const playAgain = async () => {
    // 结算阶段由任意一位参赛者点击即可回到大厅；已经回到大厅时直接关闭
    if (view.phase === "GAME_RESULT") {
      const res = await conn.act({ a: "play_again" });
      if (!res.ok && res.err !== "stale") return toast(errorText(res.err));
    }
    onClose();
  };

  // 结算页始终按这一局的参赛名单编号（回到大厅后大厅的序号可能已经变了）
  const seats = new Map(game.players.map((p, i) => [p.id, i + 1]));

  return (
    <SeatContext.Provider value={seats}>
    <div className="app-bg animate-fade absolute inset-0 z-30 flex flex-col" role="dialog" aria-label="游戏结算" data-testid="result">
      <div className="scroll-y pt-safe px-safe flex-1">
        <div className="mx-auto flex max-w-lg flex-col gap-3 pb-4">
          <header className="pt-5 pb-2 text-center">
            {skin === "classic" ? <Mascot size={84} className="animate-bob mx-auto mb-1" /> : winnerRole && <RoleArt role={winnerRole} height={168} className="animate-pop mx-auto mb-2" />}
            <p className="text-mute text-xs tracking-widest">游戏结束</p>
            <h2 className={`font-display mt-1 text-[38px] font-black ${tone}`} data-testid="winner">
              {WINNER_LABEL[result.winner]}
            </h2>
            <Ornament className="mx-auto mt-1 mb-2" />
            <p className="text-mute mt-1 text-sm">{endReasonText(result.reason, result.forfeit, game.rounds.length)}</p>
            {result.blankWon && result.winner !== "blank" && (
              <p className="text-accent mt-1 text-sm font-medium" data-testid="blank-won">
                白板活到了最后，也算获胜
              </p>
            )}
            {game.mode === "random" && game.variant && (
              <p className="text-mute mt-1 text-xs" data-testid="variant">
                随机模式 · 本局配置：{VARIANT_LABEL[game.variant]}
              </p>
            )}
            {mine && decided && (
              <p className="mt-2 text-sm font-medium" data-testid="my-result">
                {mine.role === "blank" ? (iWon ? "🎉 你赢了" : "你输了") : iWon ? "🎉 你所在的阵营赢了" : "你所在的阵营输了"}
              </p>
            )}
          </header>

          <div className="grid grid-cols-2 gap-3">
            <Card className={`flex items-center gap-2.5 p-2.5 ${skin === "classic" ? "justify-center py-3 text-center" : ""}`}>
              <RoleArt role="civilian" height={56} />
              <div className="min-w-0">
                <p className="text-good text-xs font-semibold">平民词语</p>
                <p className="mt-0.5 text-xl font-bold break-words" data-testid="word-civilian">
                  {result.words.civilian || "（没有词）"}
                </p>
              </div>
            </Card>
            <Card className={`flex items-center gap-2.5 p-2.5 ${skin === "classic" ? "justify-center py-3 text-center" : ""}`}>
              <RoleArt role="undercover" height={56} />
              <div className="min-w-0">
                <p className="text-spy text-xs font-semibold">卧底词语</p>
                <p className="mt-0.5 text-xl font-bold break-words" data-testid="word-undercover">
                  {result.words.undercover}
                </p>
              </div>
            </Card>
          </div>

          <Card className="p-3">
            <h3 className="text-mute mb-2 text-xs font-semibold">玩家身份</h3>
            <ul className="flex flex-col gap-2">
              {game.players.map((p) => (
                <li key={p.id} className="flex items-center gap-2.5">
                  <Avatar id={p.id} name={p.name} size={30} />
                  <span className={`min-w-0 flex-1 truncate text-[15px] ${p.id === view.me ? "font-bold" : ""}`}>
                    <span className="text-mute font-normal">{seats.get(p.id)}号 </span>
                    {p.name}
                  </span>
                  {p.out && (
                    <span className="text-mute text-xs">
                      第 {Math.max(1, p.out.round)} 轮{OUT_LABEL[p.out.reason]}
                    </span>
                  )}
                  <span
                    className={`bg-fill rounded-full px-2 py-0.5 text-xs font-semibold ${p.role ? ROLE_TONE[p.role] : ""}`}
                  >
                    {p.role ? ROLE_LABEL[p.role] : ""}
                  </span>
                </li>
              ))}
            </ul>
          </Card>

          {game.rounds.map((r) => (
            <Card key={r.n} className="p-3">
              <h3 className="text-mute mb-2 text-xs font-semibold">
                第 {r.n} 轮 ·{" "}
                {r.eliminated
                  ? `${playerName(game, r.eliminated)} 被淘汰`
                  : r.outcome === "tie"
                    ? "两次平票，无人淘汰"
                    : r.outcome === "abstain"
                      ? "全员弃票，无人淘汰"
                      : "未完成"}
              </h3>
              <ul className="flex flex-col gap-1 text-sm">
                {r.descs.map((d, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="text-mute w-20 shrink-0 truncate">
                      {playerName(game, d.pid)}
                      {d.tie ? "（补充）" : ""}
                    </span>
                    <span className={d.text === null ? "text-mute" : ""}>{d.text ?? "未描述"}</span>
                  </li>
                ))}
              </ul>
              {r.guess && (
                <p className="text-mute mt-2 text-xs">
                  白板 {playerName(game, r.guess.pid)}
                  {r.guess.text === null ? " 没有猜词" : ` 猜平民的词语是「${r.guess.text}」，${r.guess.correct ? "猜对了" : "猜错了"}`}
                </p>
              )}
              {r.votes && (
                <div className="border-line mt-2 border-t pt-2">
                  <VoteList game={game} votes={r.votes} />
                </div>
              )}
              {r.tie?.votes && (
                <div className="border-line mt-2 border-t pt-2">
                  <p className="text-mute mb-1 text-xs">平票重投（{r.tie.candidates.map((id) => playerName(game, id)).join("、")}）</p>
                  <VoteList game={game} votes={r.tie.votes} />
                </div>
              )}
            </Card>
          ))}

          <p className="text-mute text-center text-xs">
            {outOrder.length > 0 && <>出局顺序：{outOrder.map((p) => p.name).join(" → ")} · </>}
            总耗时 {formatDuration((game.endedAt ?? game.startedAt) - game.startedAt)}
          </p>
        </div>
      </div>
      <div className="border-line pb-safe px-safe shrink-0 border-t pt-2">
        <div className="mx-auto grid max-w-lg grid-cols-2 gap-2">
          <Button variant="soft" onClick={onClose}>
            返回大厅
          </Button>
          {me?.seat ? (
            <Button onClick={() => void playAgain()}>再来一局</Button>
          ) : (
            <Button disabled>你在旁观</Button>
          )}
        </div>
      </div>
    </div>
    </SeatContext.Provider>
  );
}
