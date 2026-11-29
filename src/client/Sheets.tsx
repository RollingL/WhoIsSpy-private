/** 设置面板：改名、头像、游戏设置、规则、添加到主屏幕说明、版本信息 */
import { useState, type FormEvent } from "react";
import {
  formatDuration,
  GAME_MODES,
  GAME_OPTIONS,
  LIMITS,
  MODE_KEYS,
  UNDERCOVER_CHOICES,
  OPTION_KEYS,
  SKIN_KEYS,
  SKINS,
  type Action,
  type AvatarChoice,
  type GameSettings,
  type OptionKey,
  type Skin,
} from "../shared/protocol";
import { errorText } from "./lib/api";
import { saveNickname } from "./lib/hooks";
import { setThemePref, useThemePref, type ThemePref } from "./lib/skin";
import type { RoomProps } from "./Room";
import { AvatarChooser } from "./AvatarChooser";
import { Avatar, Button, Card, RoleArt, Row, Sheet } from "./ui/kit";

declare const __APP_VERSION__: string;

type Page = "main" | "rename" | "avatar" | "rules" | "install" | "clear";

export function SettingsSheet({
  conn,
  view,
  toast,
  canLeaveGame,
  onLeaveGame,
  onClose,
}: RoomProps & { canLeaveGame: boolean; onLeaveGame: () => void; onClose: () => void }) {
  const [page, setPage] = useState<Page>("main");
  const theme = useThemePref();
  const me = view.users.find((u) => u.id === view.me)!;
  const inGame = Boolean(view.game?.active && view.game.players.some((p) => p.id === view.me));
  const canClear = me.seat && (view.phase === "LOBBY" || view.phase === "GAME_RESULT");

  if (page === "rules") {
    return (
      <Sheet title="游戏规则" onClose={onClose}>
        <Rules settings={view.settings} />
      </Sheet>
    );
  }
  if (page === "install") {
    return (
      <Sheet title="添加到主屏幕" onClose={onClose}>
        <Install />
      </Sheet>
    );
  }
  if (page === "avatar") {
    return (
      <Sheet title="选择头像" onClose={onClose}>
        <AvatarPicker conn={conn} view={view} toast={toast} />
      </Sheet>
    );
  }
  if (page === "clear") {
    return (
      <Sheet title="清空聊天记录" onClose={onClose}>
        <div className="flex flex-col gap-3 pb-2">
          <p className="text-[15px] leading-relaxed">
            会把<strong>所有人</strong>屏幕上的聊天和对局消息全部清掉，清掉后找不回来。
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="soft" onClick={() => setPage("main")}>
              取消
            </Button>
            <Button
              variant="danger"
              onClick={async () => {
                const res = await conn.act({ a: "clear_chat" });
                if (!res.ok) return toast(errorText(res.err));
                toast("聊天记录已清空");
                onClose();
              }}
            >
              清空
            </Button>
          </div>
        </div>
      </Sheet>
    );
  }
  if (page === "rename") {
    return (
      <Sheet title="修改昵称" onClose={onClose}>
        <Rename
          current={me.name}
          onSubmit={async (name) => {
            const res = await conn.act({ a: "rename", name });
            if (!res.ok) return errorText(res.err);
            saveNickname(name);
            toast("昵称已修改");
            onClose();
            return "";
          }}
        />
      </Sheet>
    );
  }

  const themes: [ThemePref, string][] = [
    ["system", "跟随系统"],
    ["light", "浅色"],
    ["dark", "深色"],
  ];
  return (
    <Sheet title="设置" onClose={onClose}>
      <div className="flex flex-col gap-3 pb-2">
        <Card>
          <Row label="昵称" value={inGame ? `${me.name}（对局中不能修改）` : me.name} onClick={inGame ? undefined : () => setPage("rename")} />
          <Row label="头像" value={<Avatar id={me.id} name={me.name} size={28} />} onClick={() => setPage("avatar")} />
          {view.skin === "classic" && (
            <div className="flex min-h-12 items-center justify-between px-4 text-[15px]">
              <span>明暗</span>
              <div className="bg-fill flex rounded-lg p-0.5" role="radiogroup" aria-label="明暗">
                {themes.map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={theme === value}
                    onClick={() => setThemePref(value)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium ${theme === value ? "bg-raised shadow-sm" : "text-mute"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </Card>
        <SkinPicker conn={conn} view={view} toast={toast} />
        <GameOptions conn={conn} view={view} toast={toast} />
        <Card>
          <Row
            label="清空聊天记录"
            value={canClear ? undefined : view.game?.active || view.phase === "COUNTDOWN" ? "游戏开始后不能使用" : "入座后才能使用"}
            onClick={canClear ? () => setPage("clear") : undefined}
          />
          <Row label="游戏规则" onClick={() => setPage("rules")} />
          <Row label="添加到主屏幕" onClick={() => setPage("install")} />
          <Row label="版本" value={`v${__APP_VERSION__}`} />
        </Card>
        {canLeaveGame && (
          <Button variant="danger" onClick={onLeaveGame}>
            退出本局游戏
          </Button>
        )}
      </div>
    </Sheet>
  );
}

/** 头像挑选：点一下立即生效，其他人马上能看到 */
function AvatarPicker({ conn, view, toast }: Pick<RoomProps, "conn" | "view" | "toast">) {
  const me = view.users.find((u) => u.id === view.me)!;
  const current: AvatarChoice = me.avatar ?? { emoji: null, color: null };
  const [busy, setBusy] = useState(false);

  const set = async (next: AvatarChoice) => {
    setBusy(true);
    const res = await conn.act({ a: "set_avatar", ...next });
    setBusy(false);
    if (!res.ok) toast(errorText(res.err));
  };

  return <AvatarChooser id={me.id} name={me.name} value={current} busy={busy} hint="点一下就会换上，大家马上能看到" onChange={(v) => void set(v)} />;
}

/** 皮肤：全房间共用，有人换了所有人的界面一起变。权限和游戏设置一样 */
function SkinPicker({ conn, view, toast }: Pick<RoomProps, "conn" | "view" | "toast">) {
  const [busy, setBusy] = useState(false);
  const me = view.users.find((u) => u.id === view.me)!;
  const open = view.phase === "LOBBY" || view.phase === "GAME_RESULT";
  const canEdit = open && me.seat;
  const pick = async (skin: Skin) => {
    setBusy(true);
    const res = await conn.act({ a: "set_skin", skin });
    setBusy(false);
    if (!res.ok) toast(errorText(res.err));
  };
  return (
    <Card className="px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[15px]">皮肤</h3>
        <span className="text-mute text-right text-xs">{canEdit ? "换了以后所有人一起变" : open ? "入座后才能更换" : "对局中不能更换"}</span>
      </div>
      <div className="bg-fill mt-2 flex rounded-lg p-0.5" role="radiogroup" aria-label="皮肤">
        {SKIN_KEYS.map((key) => {
          const on = view.skin === key;
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={!canEdit || busy}
              onClick={() => void pick(key)}
              className={`min-h-9 flex-1 rounded-md px-1 text-[13px] font-medium ${on ? "bg-raised shadow-sm" : "text-mute"} ${canEdit ? "" : "opacity-60"}`}
            >
              {SKINS[key].label}
            </button>
          );
        })}
      </div>
      <p className="text-mute mt-2 text-xs" data-testid="skin-desc">
        {SKINS[view.skin].desc}
      </p>
    </Card>
  );
}

/** 游戏设置：所有人共用一份，入座玩家在大厅里可以修改 */
function GameOptions({ conn, view, toast }: Pick<RoomProps, "conn" | "view" | "toast">) {
  const [busy, setBusy] = useState(false);
  const me = view.users.find((u) => u.id === view.me)!;
  const open = view.phase === "LOBBY" || view.phase === "GAME_RESULT";
  const canEdit = open && me.seat;
  let hint: string;
  if (canEdit) hint = "所有人共用，改动会通知大家";
  else if (view.phase === "COUNTDOWN") hint = "即将开始，暂时不能修改";
  else if (!open) hint = "对局中不能修改";
  else hint = "加入游戏（入座）后才能修改";

  const send = async (action: Action) => {
    setBusy(true);
    const res = await conn.act(action);
    setBusy(false);
    if (!res.ok) toast(errorText(res.err));
  };
  const set = (key: OptionKey, value: number) => send({ a: "set_option", key, value });

  return (
    <Card className="px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[15px]">游戏设置</h3>
        <span className="text-mute text-right text-xs" data-testid="options-hint">
          {hint}
        </span>
      </div>
      <div className="mt-3">
        <p className="text-mute mb-1.5 text-xs">玩法</p>
        <div className="bg-fill flex rounded-lg p-0.5" role="radiogroup" aria-label="玩法">
          {MODE_KEYS.map((mode) => {
            const on = view.mode === mode;
            return (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={!canEdit || busy}
                onClick={() => void send({ a: "set_mode", mode })}
                className={`min-h-9 flex-1 rounded-md px-1 text-[13px] font-medium ${on ? "bg-raised shadow-sm" : "text-mute"} ${canEdit ? "" : "opacity-60"}`}
              >
                {GAME_MODES[mode].label}
              </button>
            );
          })}
        </div>
        <p className="text-mute mt-1.5 text-xs leading-relaxed" data-testid="mode-desc">
          {GAME_MODES[view.mode].desc}
        </p>
      </div>
      <div className="mt-3">
        <p className="text-mute mb-1.5 text-xs">卧底人数</p>
        <div className="bg-fill flex rounded-lg p-0.5" role="radiogroup" aria-label="卧底人数">
          {UNDERCOVER_CHOICES.map((count) => {
            const on = view.undercover === count;
            return (
              <button
                key={count}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={!canEdit || busy}
                onClick={() => void send({ a: "set_undercover", count })}
                className={`min-h-9 flex-1 rounded-md px-1 text-[13px] font-medium ${on ? "bg-raised shadow-sm" : "text-mute"} ${canEdit ? "" : "opacity-60"}`}
              >
                {count === 0 ? "自动" : `${count} 人`}
              </button>
            );
          })}
        </div>
        <p className="text-mute mt-1.5 text-xs leading-relaxed" data-testid="undercover-desc">
          {view.undercover === 0
            ? "按参加人数自动安排（见游戏规则）。"
            : "参加的人太少、放不下这么多卧底时，开局会自动减少。"}
        </p>
      </div>
      {OPTION_KEYS.map((key) => (
        <div key={key} className="mt-3">
          <p className="text-mute mb-1.5 text-xs">{GAME_OPTIONS[key].label}</p>
          <div className="bg-fill flex rounded-lg p-0.5" role="radiogroup" aria-label={GAME_OPTIONS[key].label}>
            {GAME_OPTIONS[key].choices.map((value) => {
              const on = view.settings[key] === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={!canEdit || busy}
                  onClick={() => void set(key, value)}
                  className={`min-h-9 flex-1 rounded-md px-1 text-[13px] font-medium ${on ? "bg-raised shadow-sm" : "text-mute"} ${canEdit ? "" : "opacity-60"}`}
                >
                  {formatDuration(value)}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </Card>
  );
}

function Rename({ current, onSubmit }: { current: string; onSubmit: (name: string) => Promise<string> }) {
  const [name, setName] = useState(current);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(await onSubmit(name));
    setBusy(false);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 pb-2">
      <input
        className="bg-card focus:ring-accent h-12 w-full rounded-xl px-4 outline-none focus:ring-2"
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={LIMITS.nameMax * 2}
        autoFocus
        autoCapitalize="off"
        autoCorrect="off"
        aria-label="新昵称"
      />
      <p role="alert" className="text-accent min-h-5 text-sm">
        {error}
      </p>
      <Button type="submit" disabled={busy || !name.trim() || name.trim() === current}>
        保存
      </Button>
    </form>
  );
}

function Rules({ settings }: { settings: GameSettings }) {
  const sections: [string, string[]][] = [
    [
      "基本玩法",
      [
        "每局 3～12 人。大多数人是「平民」，拿到同一个词；少数人是「卧底」，拿到一个相近但不同的词。",
        "你只知道自己的词，不知道自己是平民还是卧底——要靠别人的描述来判断。",
        "3～6 人局有 1 名卧底，7～10 人局有 2 名卧底，11～12 人局有 3 名卧底。",
      ],
    ],
    [
      "一轮的流程",
      [
        `轮流描述：每轮按新的随机顺序，每人用一句话（最多 100 字）描述自己的词，限时 ${formatDuration(settings.describe)}，超时跳过。别说得太直白，也别让同伴认不出你。`,
        `自由讨论：存活玩家文字聊天 ${formatDuration(settings.discuss)}，所有人点「结束讨论」可提前投票。`,
        `投票：每人投一票选出心中的卧底，限时 ${formatDuration(settings.vote)}，可以弃票，不能投自己。得票最多的人被淘汰并公开身份。`,
      ],
    ],
    [
      "平票怎么办",
      [
        "第一次平票：平票玩家各补充一次描述，然后所有人只能在他们之中重新投票。",
        "再次平票或全员弃票：本轮无人淘汰，直接进入下一轮。",
        "连续 3 轮无人淘汰：本局平局。",
      ],
    ],
    [
      "胜负",
      [
        "平民获胜：所有卧底都被淘汰。",
        "卧底获胜：3 人局中剩下 1 卧底对 1 平民；4 人以上的局中平民只剩 2 人或更少；或投票轮数用完后仍有卧底存活（8 人及以下最多 5 轮；9 人以上是「人数 − 3」轮；带白板的局不限轮数）。",
      ],
    ],
    [
      "白板与随机模式（在「设置」里选）",
      [
        "白板模式：6 人及以上时，有 1 名玩家是「白板」，拿不到词语，要靠听别人的描述蒙混过关。白板自成一派，不帮平民也不帮卧底。",
        "带白板的局不限投票轮数。平民获胜：把卧底和白板都投出去。卧底获胜：平民人数不比「卧底 + 白板」多。",
        "白板怎么赢：一直没被淘汰、撑到卧底获胜，就和卧底一起算赢；卧底都出局后撑到平民人数不比自己多，白板独自获胜；被投票淘汰时有一次机会猜平民的词语，猜中也是白板独自获胜、游戏立刻结束。主动退出或掉线不能猜词。",
        "带白板时的人数：6～10 人局是 1 卧底 1 白板，11～12 人局是 2 卧底 1 白板，其余都是平民。不足 6 人时按经典玩法进行。",
        "随机模式：每局随机抽一种配置，开局时不公布，结束后才揭晓——可能是经典玩法，可能带白板（6 人及以上），还有约一成的机会碰上彩蛋局「平民都没有词，只有卧底有词」。所以没拿到词的人，不确定自己是白板还是平民；拿到词的人，也不确定自己是不是卧底。",
        "卧底人数可以在「设置」里自己指定（1～3 人）；人太少放不下时会自动减少。",
      ],
    ],
    [
      "其他",
      [
        "没有房主：所有入座玩家都点「准备」后，5 秒倒计时自动开始。其他人都准备好后，迟迟不准备的玩家会在 60 秒后转为旁观。",
        "游戏开始后进来的人只能旁观。旁观者和被淘汰的玩家在单独的旁观频道聊天，存活玩家看不到。",
        "描述、讨论、投票的时间可以在「设置」里调整：入座玩家在大厅里都能改，改动对所有人生效。",
        "掉线后有 2 分钟时间重新连接，期间计时不会暂停。中途主动退出视为放弃，不能再加入本局。",
      ],
    ],
  ];
  return (
    <div className="flex flex-col gap-4 pb-2 text-[15px] leading-relaxed">
      <div className="grid grid-cols-3 gap-2 text-center text-xs" aria-hidden>
        {(
          [
            ["civilian", "平民", "拿到同一个词"],
            ["undercover", "卧底", "词语略有不同"],
            ["blank", "白板", "什么词都没有"],
          ] as const
        ).map(([role, name, note]) => (
          <div key={role} className="flex flex-col items-center gap-1">
            <RoleArt role={role} height={96} />
            <span className="text-ink text-sm font-semibold">{name}</span>
            <span className="text-mute">{note}</span>
          </div>
        ))}
      </div>
      {sections.map(([title, items]) => (
        <section key={title}>
          <h3 className="mb-1 font-semibold">{title}</h3>
          <ul className="text-mute flex list-disc flex-col gap-1 pl-5">
            {items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Install() {
  return (
    <div className="text-mute flex flex-col gap-4 pb-2 text-[15px] leading-relaxed">
      <section>
        <h3 className="text-ink mb-1 font-semibold">iPhone / iPad（Safari）</h3>
        <ol className="flex list-decimal flex-col gap-1 pl-5">
          <li>用 Safari 打开本页面（微信等 App 内置浏览器不支持）。</li>
          <li>点击底部工具栏的「分享」按钮（方框加向上箭头）。</li>
          <li>向下滑动，选择「添加到主屏幕」，再点「添加」。</li>
          <li>之后从主屏幕图标打开，就是全屏的 App 体验。</li>
        </ol>
      </section>
      <section>
        <h3 className="text-ink mb-1 font-semibold">Android（Chrome）</h3>
        <ol className="flex list-decimal flex-col gap-1 pl-5">
          <li>用 Chrome 打开本页面。</li>
          <li>点击右上角「⋮」菜单，选择「安装应用」或「添加到主屏幕」。</li>
        </ol>
      </section>
      <p className="text-xs">锁屏或切到其他 App 时连接会暂时断开，回来后会自动重连并恢复对局。</p>
    </div>
  );
}
