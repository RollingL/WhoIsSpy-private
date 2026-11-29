/** 头像挑选面板：从素材里的 12 张头像中选一张。昵称页与设置面板共用 */
import { AVATAR_COUNT, type AvatarChoice } from "../shared/protocol";
import { Avatar, avatarSrc } from "./ui/kit";

export function AvatarChooser({
  id,
  value,
  busy = false,
  hint,
  onChange,
}: {
  /** 用户 ID：决定「自动」分到哪一张；还没有身份时传空字符串 */
  id: string;
  value: AvatarChoice;
  busy?: boolean;
  hint: string;
  onChange: (next: AvatarChoice) => void;
}) {
  const cell = (on: boolean) =>
    `grid aspect-square place-items-center rounded-2xl border-2 p-1.5 transition-transform active:scale-95 ${on ? "border-accent bg-accent-soft" : "bg-fill border-transparent"}`;

  return (
    <div className="flex flex-col gap-3 pb-3">
      <div className="flex flex-col items-center gap-1.5 pt-1">
        <Avatar id={id} size={84} choice={value} />
        <span className="text-mute text-xs">{hint}</span>
      </div>
      <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="头像图案">
        {Array.from({ length: AVATAR_COUNT }, (_, i) => (
          <button
            key={i}
            type="button"
            role="radio"
            aria-checked={value.emoji === i}
            aria-label={`头像 ${i + 1}`}
            disabled={busy}
            onClick={() => onChange({ emoji: i, color: null })}
            className={cell(value.emoji === i)}
          >
            <img src={avatarSrc(i)} alt="" draggable={false} className="size-full rounded-full" />
          </button>
        ))}
      </div>
      <button
        type="button"
        role="radio"
        aria-checked={value.emoji === null}
        disabled={busy}
        onClick={() => onChange({ emoji: null, color: null })}
        className={`min-h-11 rounded-2xl border-2 text-sm ${value.emoji === null ? "border-accent bg-accent-soft text-accent font-semibold" : "bg-fill text-mute border-transparent"}`}
      >
        不挑了，随机分一张
      </button>
    </div>
  );
}
