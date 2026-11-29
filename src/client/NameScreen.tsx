import { useState, type FormEvent } from "react";
import { LIMITS, normalizeName, type AvatarChoice } from "../shared/protocol";
import { AvatarChooser } from "./AvatarChooser";
import { errorText, postSession } from "./lib/api";
import { isIOS, isStandalone, savedNickname } from "./lib/hooks";
import { Avatar, Button, Ornament, RoleArt, Sheet } from "./ui/kit";

export function NameScreen({
  passcode,
  onDone,
}: {
  passcode: boolean;
  /** avatar 为 null 表示没有挑头像（沿用之前的或自动分配） */
  onDone: (name: string, avatar: AvatarChoice | null) => void;
}) {
  const [avatar, setAvatar] = useState<AvatarChoice | null>(null);
  const [picking, setPicking] = useState(false);
  const [name, setName] = useState(savedNickname);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!normalizeName(name)) return setError(errorText("name_invalid"));
    setBusy(true);
    setError("");
    const res = await postSession(name, passcode ? code : undefined);
    setBusy(false);
    if (res.ok) onDone(res.name, avatar);
    else setError(errorText(res.err));
  };

  return (
    <main className="pt-safe pb-safe px-safe scroll-y flex min-h-0 flex-1 flex-col">
      <form onSubmit={submit} className="mx-auto flex w-full max-w-sm my-auto flex-col gap-4 px-3 py-4">
        <div className="mb-3 flex flex-col items-center gap-2">
          <RoleArt role="undercover" height={176} className="kbd-hide animate-pop drop-shadow-[0_14px_24px_rgba(0,0,0,0.6)]" />
          <h1 className="text-grad font-display mt-1 text-[38px] font-black">谁是卧底</h1>
          <Ornament className="kbd-hide" />
          <p className="text-mute kbd-hide mt-1 text-sm">取个昵称，马上和朋友开一局</p>
        </div>
        <button
          type="button"
          onClick={() => setPicking(true)}
          className="bg-card kbd-hide flex h-14 w-full shrink-0 items-center gap-3 rounded-2xl px-4 text-left"
          data-testid="pick-avatar"
        >
          <Avatar id="" size={38} choice={avatar ?? { emoji: null, color: null }} />
          <span className="flex-1 text-[15px]">{avatar?.emoji != null ? "头像已选好" : "选个头像"}</span>
          <span className="text-mute text-sm">{avatar?.emoji != null ? "更换 ›" : "不选就随机 ›"}</span>
        </button>
        <label className="block">
          <span className="sr-only">昵称</span>
          <input
            className="bg-card placeholder:text-mute focus:ring-accent h-12 w-full rounded-2xl px-4 outline-none focus:ring-2"
            placeholder="你的昵称（最多 12 个字）"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={LIMITS.nameMax * 2}
            autoComplete="nickname"
            autoCapitalize="off"
            autoCorrect="off"
            enterKeyHint="go"
            aria-label="昵称"
          />
        </label>
        {passcode && (
          <input
            className="bg-card placeholder:text-mute focus:ring-accent h-12 w-full rounded-2xl px-4 outline-none focus:ring-2"
            placeholder="访问口令"
            type="password"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoComplete="off"
            aria-label="访问口令"
          />
        )}
        <p role="alert" className="text-accent min-h-5 text-center text-sm">
          {error}
        </p>
        <Button type="submit" disabled={busy || !name.trim()} className="h-12 text-base">
          {busy ? "进入中…" : "进入游戏"}
        </Button>
        {isIOS() && !isStandalone() && (
          <p className="text-mute kbd-hide mt-2 text-center text-xs leading-relaxed">
            小提示：点击 Safari 底部的「分享」按钮，选择「添加到主屏幕」，就能像 App 一样全屏使用。
          </p>
        )}
      </form>
      {picking && (
        <Sheet title="选择头像" onClose={() => setPicking(false)}>
          <AvatarChooser
            id=""
            value={avatar ?? { emoji: null, color: null }}
            hint="进入后也可以在「设置」里更换"
            onChange={setAvatar}
          />
          <Button className="mb-2 w-full" onClick={() => setPicking(false)}>
            选好了
          </Button>
        </Sheet>
      )}
    </main>
  );
}
