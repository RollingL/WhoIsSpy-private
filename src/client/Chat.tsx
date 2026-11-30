/** 聊天与对局动态：公共聊天、正式描述、系统消息、旁观频道都汇成一条时间线 */
import { useContext, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { LIMITS, visibleLength, type ChatMessage, type Phase } from "../shared/protocol";
import { errorText } from "./lib/api";
import { formatTime } from "./lib/labels";
import type { RoomProps } from "./Room";
import { Avatar, SeatContext } from "./ui/kit";

const MUTED_HINT: Partial<Record<Phase, string>> = {
  WORD_REVEAL: "请先查看词语",
  DESCRIBING: "描述阶段，只有当前发言人可以发言",
  TIE_DESCRIBING: "平票补充描述中，只有当前发言人可以发言",
  BLANK_GUESS: "白板正在猜词，聊天已暂停",
  VOTING: "投票中，聊天已暂停",
  TIE_VOTING: "投票中，聊天已暂停",
  ROUND_RESULT: "正在公布本轮结果",
};

export function Chat({ conn, view, chat }: RoomProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastId = useRef(0);
  const [unread, setUnread] = useState(0);

  const game = view.game?.active ? view.game : null;
  const describing = (view.phase === "DESCRIBING" || view.phase === "TIE_DESCRIBING") && game?.queue[0] === view.me;
  // 被投出的白板在这里输入猜的词
  const guessing = view.phase === "BLANK_GUESS" && game?.guesser === view.me;
  const max = guessing ? LIMITS.guessMax : describing ? LIMITS.descMax : LIMITS.chatMax;
  const canSend = describing || guessing || view.chat !== null;

  const toBottom = (smooth = false) => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    stick.current = true;
    setUnread(0);
  };

  // 新消息：停在底部时自动跟随；用户在翻看历史时不打扰，只累计未读数
  useLayoutEffect(() => {
    const fresh = chat.filter((m) => m.id > lastId.current);
    lastId.current = chat[chat.length - 1]?.id ?? 0;
    if (fresh.length === 0) return;
    if (stick.current || fresh.some((m) => m.uid === view.me)) toBottom();
    else setUnread((n) => n + fresh.length);
  }, [chat, view.me]);

  // 可用高度变化（键盘弹出 / 收起、舞台区变高）时保持贴底
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => stick.current && el.scrollTo({ top: el.scrollHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const onScroll = () => {
    const el = listRef.current!;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    if (stick.current) setUnread(0);
  };

  let placeholder: string;
  if (guessing) placeholder = "猜平民的词语，只有一次机会";
  else if (describing) placeholder = "描述你的词语，提交后不能修改";
  else if (view.chat === "spectator") placeholder = "旁观频道（存活玩家看不到）";
  else if (view.chat === "public") placeholder = game ? "参与讨论…" : "说点什么…";
  else placeholder = MUTED_HINT[view.phase] ?? "暂时不能发言";

  return (
    <section className="bg-card relative mb-2 flex min-h-16 flex-1 basis-32 flex-col rounded-2xl" aria-label="聊天">
      <div ref={listRef} onScroll={onScroll} className="scroll-y fade-top min-h-0 flex-1 px-3 pt-4 pb-2" role="log" aria-live="polite" data-testid="chat-log">
        {chat.length === 0 && <p className="text-mute py-6 text-center text-sm">还没有消息</p>}
        {chat.map((m) => (
          <Message key={m.id} m={m} mine={m.uid === view.me} />
        ))}
      </div>
      {unread > 0 && (
        <button
          type="button"
          onClick={() => toBottom(true)}
          className="bg-accent animate-pop absolute right-3 bottom-16 text-bg rounded-full px-3 py-1.5 text-xs font-semibold shadow-lg"
          data-testid="unread"
        >
          {unread} 条新消息 ↓
        </button>
      )}
      <Composer
        key={guessing ? "guess" : describing ? "describe" : "chat"}
        conn={conn}
        max={max}
        placeholder={placeholder}
        disabled={!canSend}
        highlight={describing || guessing}
        label={guessing ? "猜词" : describing ? "描述" : "聊天输入"}
        action={(text) =>
          guessing ? { a: "guess", g: game!.id, seq: game!.seq, text } : describing ? { a: "describe", g: game!.id, seq: game!.seq, text } : { a: "chat", text }
        }
      />
    </section>
  );
}

function Message({ m, mine }: { m: ChatMessage; mine: boolean }) {
  if (m.kind === "system") {
    return (
      <p className="text-mute my-1.5 text-center text-xs" data-kind="system">
        {m.text}
      </p>
    );
  }
  const name = m.name ?? "";
  const seat = useContext(SeatContext).get(m.uid ?? "");
  const desc = m.kind === "desc";
  const spectator = m.ch === "spectator";
  return (
    <div className={`my-1.5 flex items-end gap-2 ${mine ? "flex-row-reverse" : ""}`} data-kind={m.kind} data-ch={m.ch}>
      <Avatar id={m.uid ?? ""} name={name} size={28} />
      <div className={`flex max-w-[78%] min-w-0 flex-col ${mine ? "items-end" : "items-start"}`}>
        <span className={`text-mute mb-0.5 flex items-center gap-1.5 px-1 text-[11px] ${mine ? "flex-row-reverse" : ""}`}>
          <span className="max-w-32 truncate">
            {seat !== undefined && `${seat}号 `}
            {name}
          </span>
          {desc && <span className="text-accent font-semibold">描述</span>}
          {spectator && <span className="bg-fill rounded px-1">旁观</span>}
          <time>{formatTime(m.ts)}</time>
        </span>
        {/* 文本一律作为纯文本节点渲染，由 React 自动转义，不使用 innerHTML */}
        <p
          className={`rounded-2xl px-3 py-1.5 text-[15px] leading-snug break-words whitespace-pre-wrap ${
            desc
              ? "bg-accent-soft border-accent/40 border font-medium"
              : mine
                ? "bubble-mine"
                : "bg-fill"
          } ${spectator ? "opacity-80" : ""}`}
        >
          {m.text}
        </p>
      </div>
    </div>
  );
}

function Composer({
  conn,
  max,
  placeholder,
  disabled,
  highlight,
  label,
  action,
}: {
  conn: RoomProps["conn"];
  max: number;
  placeholder: string;
  disabled: boolean;
  highlight: boolean;
  label: string;
  action: (text: string) => Parameters<RoomProps["conn"]["act"]>[0];
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // 发送失败后重试沿用同一个请求 ID，避免服务端其实已收到时出现重复消息
  const retryId = useRef<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const length = visibleLength(text.trim());
  const over = length > max;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (disabled || busy || length === 0 || over) return;
    setBusy(true);
    setError("");
    const id = (retryId.current ??= conn.newRequestId());
    const sent = text;
    const res = await conn.act(action(sent), id);
    setBusy(false);
    if (res.ok) {
      // 等确认的这段时间里玩家可能已经在打下一条：只有输入框还是刚发出去的那条时才清空
      setText((current) => (current === sent ? "" : current));
      if (retryId.current === id) retryId.current = null;
    } else {
      if (res.err !== "timeout" && res.err !== "offline" && retryId.current === id) retryId.current = null;
      setError(`发送失败：${errorText(res.err)}`);
    }
    inputRef.current?.focus();
  };

  return (
    <form onSubmit={submit} className="border-line shrink-0 border-t px-2 py-2">
      {error && (
        <p role="alert" className="text-accent px-2 pb-1.5 text-xs" data-testid="send-error">
          {error}
        </p>
      )}
      <div className={`flex items-center gap-2 rounded-full pr-1 pl-4 ${highlight ? "bg-accent-soft ring-accent ring-2" : "bg-fill"}`}>
        <input
          ref={inputRef}
          className="placeholder:text-mute h-10 min-w-0 flex-1 bg-transparent outline-none disabled:opacity-60"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError("");
            retryId.current = null;
          }}
          placeholder={placeholder}
          disabled={disabled}
          enterKeyHint="send"
          autoComplete="off"
          aria-label={label}
          data-testid="composer"
        />
        {(highlight || length > max * 0.8) && (
          <span className={`tnum text-xs ${over ? "text-accent font-semibold" : "text-mute"}`}>
            {length}/{max}
          </span>
        )}
        <button
          type="submit"
          disabled={disabled || busy || length === 0 || over}
          className="btn-primary grid size-8 shrink-0 place-items-center rounded-full disabled:opacity-30"
          aria-label="发送"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
        </button>
      </div>
    </form>
  );
}
