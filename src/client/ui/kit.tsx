/** 基础 UI 组件：按钮、底部面板、头像等 */
import { createContext, useContext, useEffect, type ButtonHTMLAttributes, type ReactNode } from "react";
import { AVATAR_COLORS, AVATAR_EMOJIS, type AvatarChoice, type Role } from "../../shared/protocol";
import { ART_AVATAR_COUNT, artSrc, hasArt, useSkin } from "../lib/skin";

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

function hashId(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return hash;
}
/** 经典皮肤：没选底色时，按用户 ID 固定分配一个颜色 */
export function autoColor(id: string): string {
  return AVATAR_COLORS[hashId(id) % 8]!;
}
/** 图片皮肤：没挑头像时，按用户 ID 固定分配一张 */
export function autoAvatar(id: string): number {
  return hashId(id) % ART_AVATAR_COUNT;
}

/** 玩家序号（用户 ID → 几号），由房间提供；头像右下角会显示 */
export const SeatContext = createContext<ReadonlyMap<string, number>>(new Map());

/**
 * 头像。玩家保存的是一个下标（外加经典皮肤用的底色）：
 * 经典皮肤把它显示成表情，图片皮肤显示成那套素材里的第几张头像，所以换皮肤后每个人的头像会跟着换一套。
 */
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
  const skin = useSkin();
  const chosen = useContext(AvatarContext).get(id);
  const seat = useContext(SeatContext).get(id);
  const avatar = choice === undefined ? chosen : choice;
  const badge = seat !== undefined && choice === undefined && (
    <span
      data-testid="seat-no"
      className={`text-accent tnum absolute -right-1 -bottom-0.5 grid place-items-center rounded-full font-semibold ${hasArt(skin) ? "bg-bg border-accent/50 border" : "bg-raised"}`}
      style={{ minWidth: Math.max(14, size * 0.38), height: Math.max(14, size * 0.38), fontSize: Math.max(9, size * 0.25), padding: "0 2px" }}
    >
      {seat}
    </span>
  );

  if (hasArt(skin)) {
    // 还没有身份（昵称页）又没挑头像时，显示一个问号占位
    const index = avatar?.emoji != null ? avatar.emoji % ART_AVATAR_COUNT : id ? autoAvatar(id) : null;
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
          <img src={artSrc(skin, `avatar-${String(index + 1).padStart(2, "0")}`)} alt="" width={size} height={size} draggable={false} className="size-full rounded-full" />
        )}
        {badge}
      </span>
    );
  }

  const emoji = avatar?.emoji != null ? AVATAR_EMOJIS[avatar.emoji] : undefined;
  const color = avatar?.color != null ? AVATAR_COLORS[avatar.color] : undefined;
  return (
    <span
      aria-hidden
      className={`avatar relative grid shrink-0 place-items-center rounded-full font-semibold text-white ${dim ? "opacity-35 grayscale" : ""}`}
      style={{ width: size, height: size, fontSize: size * (emoji ? 0.58 : 0.44), lineHeight: 1, background: color ?? autoColor(id) }}
    >
      {emoji ?? Array.from(name)[0]}
      {badge}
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

/** 身份图：卧底、平民、白板三张徽章（素材图）。经典皮肤没有图，什么都不显示。纯装饰，读屏忽略 */
export function RoleArt({ role, height, className = "" }: { role: Role; height: number; className?: string }) {
  const skin = useSkin();
  if (!hasArt(skin)) return null;
  return <img src={artSrc(skin, `role-${role}`)} alt="" aria-hidden draggable={false} height={height} style={{ height, width: "auto" }} className={`shrink-0 ${className}`} />;
}

/** 首页和顶栏的主视觉：经典皮肤是吉祥物，图片皮肤是卧底的身份图 */
export function Hero({ size, className = "" }: { size: number; className?: string }) {
  const skin = useSkin();
  if (hasArt(skin)) return <RoleArt role="undercover" height={size} className={className} />;
  return <Mascot size={size > 60 ? size * 0.75 : size * 0.95} friends={size > 60} className={`${className} ${size > 60 ? "animate-bob" : ""}`} />;
}

/** 小分隔线，中间一颗四角星，和身份图里的花纹呼应。经典皮肤不显示 */
export function Ornament({ className = "" }: { className?: string }) {
  const skin = useSkin();
  if (!hasArt(skin)) return null;
  return (
    <svg aria-hidden className={className} width="150" height="14" viewBox="0 0 150 14" fill="var(--accent)">
      <path d="M75 0l2.4 4.6L82 7l-4.6 2.4L75 14l-2.4-4.6L68 7l4.6-2.4z" />
      <path d="M62 7L18 5.6v2.8zM88 7l44-1.4v2.8z" />
      <circle cx="10" cy="7" r="1.8" />
      <circle cx="140" cy="7" r="1.8" />
    </svg>
  );
}

/**
 * 吉祥物：戴礼帽和墨镜的小卧底，旁边两个看热闹的小团子。原创矢量图，随主题色变化。
 * 纯装饰，读屏忽略。
 */
export function Mascot({ size = 96, friends = true, className = "" }: { size?: number; friends?: boolean; className?: string }) {
  return (
    <svg
      aria-hidden
      className={className}
      width={friends ? size * 1.5 : size}
      height={size}
      viewBox={friends ? "0 0 180 120" : "30 0 120 120"}
      fill="none"
    >
      {friends && (
        <>
          <g>
            <ellipse cx="34" cy="86" rx="24" ry="22" fill="#5aa2ff" />
            <circle cx="26" cy="82" r="3" fill="#1d2a55" />
            <circle cx="42" cy="82" r="3" fill="#1d2a55" />
            <path d="M27 91q7 7 14 0" stroke="#1d2a55" strokeWidth="2.6" strokeLinecap="round" />
            <path d="M16 56l-5-9M27 52l-1-10M38 54l4-9" stroke="#ffc83d" strokeWidth="4" strokeLinecap="round" />
          </g>
          <g>
            <ellipse cx="150" cy="88" rx="22" ry="20" fill="#ff7b86" />
            <path d="M140 84l7 3-7 3M160 84l-7 3 7 3" stroke="#5b1a26" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M144 95q6 5 12 0" stroke="#5b1a26" strokeWidth="2.4" strokeLinecap="round" />
            <path d="M160 60l5-8M148 57l1-9" stroke="#ffc83d" strokeWidth="4" strokeLinecap="round" />
          </g>
        </>
      )}
      {/* 风衣 */}
      <path d="M52 120c0-24 14-38 38-38s38 14 38 38z" fill="#2e2a44" />
      <path d="M72 86l18 22 18-22-6-6H78z" fill="#3d3860" />
      <path d="M66 92l12-12 12 28zM114 92l-12-12-12 28z" fill="#262238" />
      {/* 脸 */}
      <ellipse cx="90" cy="62" rx="27" ry="25" fill="#ffd9bd" />
      <path d="M82 78q8 5 16 0" stroke="#8a4b3a" strokeWidth="2.6" strokeLinecap="round" />
      {/* 墨镜 */}
      <rect x="64" y="52" width="23" height="15" rx="7" fill="#15131f" />
      <rect x="93" y="52" width="23" height="15" rx="7" fill="#15131f" />
      <path d="M86 57h8" stroke="#15131f" strokeWidth="3" />
      <path d="M69 56l6-2M98 56l6-2" stroke="#fff" strokeOpacity=".55" strokeWidth="2.4" strokeLinecap="round" />
      {/* 礼帽 */}
      <ellipse cx="90" cy="42" rx="44" ry="9" fill="#2e2a44" />
      <path d="M60 42c0-22 8-34 30-34s30 12 30 34z" fill="#3d3860" />
      <path d="M60 34h60v8H60z" fill="var(--accent-2, #8b6bff)" />
      {/* 问号 */}
      <path d="M134 22c0-8 14-9 14 0 0 6-7 6-7 13" stroke="var(--accent-2, #8b6bff)" strokeWidth="5" strokeLinecap="round" />
      <circle cx="141" cy="44" r="3.2" fill="var(--accent-2, #8b6bff)" />
    </svg>
  );
}
