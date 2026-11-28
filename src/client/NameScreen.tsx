import { useState, type FormEvent } from "react";
import { LIMITS, normalizeName } from "../shared/protocol";
import { errorText, postSession } from "./lib/api";
import { isIOS, isStandalone, savedNickname } from "./lib/hooks";
import { Button } from "./ui/kit";

export function NameScreen({ passcode, onDone }: { passcode: boolean; onDone: (name: string) => void }) {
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
    if (res.ok) onDone(res.name);
    else setError(errorText(res.err));
  };

  return (
    <main className="pt-safe pb-safe px-safe scroll-y flex min-h-0 flex-1 flex-col">
      <form onSubmit={submit} className="mx-auto flex w-full max-w-sm my-auto flex-col gap-4 px-3 py-4">
        <div className="mb-4 flex flex-col items-center gap-3">
          <img src="/icons/icon.svg" alt="" width={84} height={84} className="kbd-hide rounded-[22px] shadow-lg" />
          <h1 className="text-[28px] font-bold tracking-tight">谁是卧底</h1>
          <p className="text-mute text-sm">取个昵称，马上和朋友开一局</p>
        </div>
        <label className="block">
          <span className="sr-only">昵称</span>
          <input
            className="bg-card placeholder:text-mute focus:ring-accent h-12 w-full rounded-xl px-4 outline-none focus:ring-2"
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
            className="bg-card placeholder:text-mute focus:ring-accent h-12 w-full rounded-xl px-4 outline-none focus:ring-2"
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
    </main>
  );
}
