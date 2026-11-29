/** 基础 UI 组件：按钮、底部面板、头像等 */
import { createContext, useContext, useEffect, type ButtonHTMLAttributes, type ReactNode } from "react";
import { AVATAR_COUNT, type AvatarChoice, type Role } from "../../shared/protocol";

type Variant = "primary" | "soft" | "plain" | "danger";

const VARIANTS: Record<Variant, string> = {
  primary: "btn-primary active:opacity-80",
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
      className={`min-h-11 rounded-2xl px-4 text-[15px] font-semibold disabled:opacity-40 ${VARIANTS[variant]} ${className}`}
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
      <button type="button" aria-label="关闭" className="animate-fade absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="animate-rise sheet-bg relative flex max-h-[88%] flex-col rounded-t-3xl shadow-2xl">
        <div className="flex shrink-0 items-center justify-between px-4 pt-3 pb-2">
          <h2 className="text-[17px] font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="bg-fill text-mute grid size-8 place-items-center rounded-full text-lg leading-none" aria-label="关闭">
            ×
          </button>
        </div>
        {/* key：换页（如设置 → 规则）时滚动位置回到顶部 */}
        <div key={title} className="scroll-y pb-safe px-4">{children}</div>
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
      <div className="animate-fade absolute inset-0 bg-black/60" onClick={onCancel} />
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

/** 没挑头像时，按用户 ID 固定分配一张 */
export function autoAvatar(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return hash % AVATAR_COUNT;
}

export function avatarSrc(index: number): string {
  return `/art/avatar-${String(index + 1).padStart(2, "0")}.webp`;
}

/** 玩家序号（用户 ID → 几号），由房间提供；头像右下角会显示 */
export const SeatContext = createContext<ReadonlyMap<string, number>>(new Map());

export function Avatar({
  id,
  size = 36,
  dim = false,
  choice,
}: {
  id: string;
  /** 昵称：头像是装饰性的图片，这里只是让调用处读起来清楚 */
  name?: string;
  size?: number;
  dim?: boolean;
  /** 直接指定头像（预览用）；不传则按 ID 查房间里的选择 */
  choice?: AvatarChoice | null;
}) {
  const chosen = useContext(AvatarContext).get(id);
  const seat = useContext(SeatContext).get(id);
  const avatar = choice === undefined ? chosen : choice;
  // 还没有身份（昵称页）又没挑头像时，显示一个问号占位
  const index = avatar?.emoji ?? (id ? autoAvatar(id) : null);
  return (
    <span
      aria-hidden
      data-avatar={index === null ? "auto" : index + 1}
      className={`relative grid shrink-0 place-items-center rounded-full ${dim ? "opacity-40 grayscale" : ""}`}
      style={{ width: size, height: size }}
    >
      {index === null ? (
        <span
          className="border-accent/60 text-accent bg-raised grid size-full place-items-center rounded-full border font-semibold"
          style={{ fontSize: size * 0.46, lineHeight: 1 }}
        >
          ?
        </span>
      ) : (
        <img src={avatarSrc(index)} alt="" width={size} height={size} draggable={false} className="size-full rounded-full" />
      )}
      {seat !== undefined && choice === undefined && (
        <span
          data-testid="seat-no"
          className="bg-bg text-accent border-accent/50 tnum absolute -right-1 -bottom-0.5 grid place-items-center rounded-full border font-semibold"
          style={{ minWidth: Math.max(14, size * 0.38), height: Math.max(14, size * 0.38), fontSize: Math.max(9, size * 0.25), padding: "0 2px" }}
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

/** 身份图：卧底、平民、白板三张拱形徽章（素材图）。纯装饰，读屏忽略 */
export function RoleArt({ role, height, className = "" }: { role: Role; height: number; className?: string }) {
  return <img src={`/art/role-${role}.webp`} alt="" aria-hidden draggable={false} height={height} style={{ height, width: "auto" }} className={`shrink-0 ${className}`} />;
}

/** 金色的小分隔线，中间一颗四角星，和身份图底部的花纹呼应 */
export function Ornament({ className = "" }: { className?: string }) {
  return (
    <svg aria-hidden className={className} width="150" height="14" viewBox="0 0 150 14" fill="var(--accent)">
      <path d="M75 0l2.4 4.6L82 7l-4.6 2.4L75 14l-2.4-4.6L68 7l4.6-2.4z" />
      <path d="M62 7L18 5.6v2.8zM88 7l44-1.4v2.8z" />
      <circle cx="10" cy="7" r="1.8" />
      <circle cx="140" cy="7" r="1.8" />
    </svg>
  );
}
