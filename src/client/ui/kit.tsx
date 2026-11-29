/** 基础 UI 组件：按钮、底部面板、头像等 */
import { createContext, useContext, useEffect, type ButtonHTMLAttributes, type ReactNode } from "react";
import { AVATAR_COLORS, AVATAR_EMOJIS, type AvatarChoice } from "../../shared/protocol";

type Variant = "primary" | "soft" | "plain" | "danger";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-accent text-white active:opacity-80",
  soft: "bg-fill text-ink active:opacity-70",
  plain: "text-accent active:opacity-60",
  danger: "bg-accent-soft text-accent active:opacity-70",
};

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      {...props}
      className={`min-h-11 rounded-xl px-4 text-[15px] font-semibold disabled:opacity-40 ${VARIANTS[variant]} ${className}`}
    />
  );
}

/** 底部弹出面板（iOS 风格 sheet） */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="关闭" className="animate-fade absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="animate-rise bg-bg relative flex max-h-[88%] flex-col rounded-t-2xl shadow-2xl">
        <div className="flex shrink-0 items-center justify-between px-4 pt-3 pb-2">
          <h2 className="text-[17px] font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="bg-fill text-mute grid size-8 place-items-center rounded-full text-lg leading-none" aria-label="关闭">
            ×
          </button>
        </div>
        <div className="scroll-y pb-safe px-4">{children}</div>
      </div>
    </div>
  );
}

/** 居中的确认对话框 */
export function Confirm({
  title,
  body,
  confirmText,
  onConfirm,
  onCancel,
}: {
  title: string;
  body: string;
  confirmText: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="absolute inset-0 z-50 grid place-items-center px-8" role="alertdialog" aria-modal="true" aria-label={title}>
      <div className="animate-fade absolute inset-0 bg-black/40" onClick={onCancel} />
      <div className="animate-pop bg-card relative w-full max-w-xs rounded-2xl p-5 text-center shadow-2xl">
        <h2 className="text-[17px] font-semibold">{title}</h2>
        <p className="text-mute mt-2 text-sm leading-relaxed">{body}</p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <Button variant="soft" onClick={onCancel}>
            取消
          </Button>
          <Button onClick={onConfirm}>{confirmText}</Button>
        </div>
      </div>
    </div>
  );
}

/** 房间里每个人自选的头像（用户 ID → 选择）。由 Room 提供，Avatar 组件按 ID 自己查，调用处不用关心 */
export const AvatarContext = createContext<ReadonlyMap<string, AvatarChoice>>(new Map());

/** 没选底色时，按用户 ID 固定分配一个颜色 */
export function autoColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % 8]!;
}

/** 玩家序号（用户 ID → 几号），由房间提供；头像右上角会显示 */
export const SeatContext = createContext<ReadonlyMap<string, number>>(new Map());

export function Avatar({
  id,
  name,
  size = 36,
  dim = false,
  choice,
}: {
  id: string;
  name: string;
  size?: number;
  dim?: boolean;
  /** 直接指定头像（预览用）；不传则按 ID 查房间里的选择 */
  choice?: AvatarChoice | null;
}) {
  const chosen = useContext(AvatarContext).get(id);
  const seat = useContext(SeatContext).get(id);
  const avatar = choice === undefined ? chosen : choice;
  const emoji = avatar?.emoji != null ? AVATAR_EMOJIS[avatar.emoji] : undefined;
  const color = avatar?.color != null ? AVATAR_COLORS[avatar.color] : undefined;
  return (
    <span
      aria-hidden
      className={`relative grid shrink-0 place-items-center rounded-full font-semibold text-white ${dim ? "opacity-35 grayscale" : ""}`}
      style={{ width: size, height: size, fontSize: size * (emoji ? 0.58 : 0.44), lineHeight: 1, background: color ?? autoColor(id) }}
    >
      {emoji ?? Array.from(name)[0]}
      {seat !== undefined && choice === undefined && (
        <span
          data-testid="seat-no"
          className="bg-ink text-bg border-card tnum absolute -top-1 -left-1.5 grid place-items-center rounded-full border font-bold"
          style={{ minWidth: Math.max(14, size * 0.42), height: Math.max(14, size * 0.42), fontSize: Math.max(9, size * 0.28), padding: "0 2px" }}
        >
          {seat}
        </span>
      )}
    </span>
  );
}

export function Card({ className = "", children }: { className?: string; children: ReactNode }) {
  return <section className={`bg-card rounded-2xl ${className}`}>{children}</section>;
}

/** 分组列表里的一行（设置面板用） */
export function Row({ label, value, onClick }: { label: string; value?: ReactNode; onClick?: () => void }) {
  const inner = (
    <>
      <span>{label}</span>
      <span className="text-mute flex items-center gap-1 text-sm">
        {value}
        {onClick && <span aria-hidden>›</span>}
      </span>
    </>
  );
  const cls = "border-line flex min-h-12 w-full items-center justify-between border-b px-4 text-left text-[15px] last:border-b-0";
  return onClick ? (
    <button type="button" className={`${cls} active:bg-fill`} onClick={onClick}>
      {inner}
    </button>
  ) : (
    <div className={cls}>{inner}</div>
  );
}
