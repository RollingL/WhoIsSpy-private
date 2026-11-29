/** 头像挑选面板：表情 + 底色。昵称页与设置面板共用 */
import { AVATAR_COLORS, AVATAR_EMOJIS, type AvatarChoice } from "../shared/protocol";
import { autoColor, Avatar } from "./ui/kit";

export function AvatarChooser({
  id,
  name,
  value,
  busy = false,
  hint,
  onChange,
}: {
  /** 用户 ID：决定「自动」底色是哪种颜色；还没有身份时传空字符串 */
  id: string;
  name: string;
  value: AvatarChoice;
  busy?: boolean;
  hint: string;
  onChange: (next: AvatarChoice) => void;
}) {
  const firstChar = Array.from(name.trim())[0] ?? "我";
  const set = (patch: Partial<AvatarChoice>) => onChange({ ...value, ...patch });
  const cell = (on: boolean) =>
    `grid aspect-square place-items-center rounded-xl border-2 ${on ? "border-accent bg-accent-soft" : "bg-fill border-transparent"}`;

  return (
    <div className="flex flex-col gap-4 pb-2">
      <div className="flex flex-col items-center gap-1.5 pt-1">
        <Avatar id={id} name={firstChar} size={72} choice={value} />
        <span className="text-mute text-xs">{hint}</span>
      </div>
      <section>
        <h3 className="text-mute mb-1.5 text-xs">图案</h3>
        <div className="grid grid-cols-6 gap-1.5" role="radiogroup" aria-label="头像图案">
          <button
            type="button"
            role="radio"
            aria-checked={value.emoji === null}
            aria-label={`文字「${firstChar}」`}
            disabled={busy}
            onClick={() => set({ emoji: null })}
            className={`${cell(value.emoji === null)} text-lg font-semibold`}
          >
            {firstChar}
          </button>
          {AVATAR_EMOJIS.map((emoji, i) => (
            <button
              key={emoji}
              type="button"
              role="radio"
              aria-checked={value.emoji === i}
              aria-label={emoji}
              disabled={busy}
              onClick={() => set({ emoji: i })}
              className={`${cell(value.emoji === i)} text-2xl leading-none`}
            >
              {emoji}
            </button>
          ))}
        </div>
      </section>
      <section>
        <h3 className="text-mute mb-1.5 text-xs">底色</h3>
        <div className="grid grid-cols-7 gap-1.5" role="radiogroup" aria-label="头像底色">
          <button
            type="button"
            role="radio"
            aria-checked={value.color === null}
            aria-label="自动"
            disabled={busy}
            onClick={() => set({ color: null })}
            className={cell(value.color === null)}
          >
            <span className="grid size-7 place-items-center rounded-full text-[10px] font-semibold text-white" style={{ background: autoColor(id) }}>
              自动
            </span>
          </button>
          {AVATAR_COLORS.map((color, i) => (
            <button
              key={color}
              type="button"
              role="radio"
              aria-checked={value.color === i}
              aria-label={`颜色 ${i + 1}`}
              disabled={busy}
              onClick={() => set({ color: i })}
              className={cell(value.color === i)}
            >
              <span className="size-7 rounded-full" style={{ background: color }} />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
