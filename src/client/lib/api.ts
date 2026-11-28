import type { SessionInfo } from "../../shared/protocol";

export async function getSession(): Promise<SessionInfo> {
  const res = await fetch("/api/session", { credentials: "same-origin", cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as SessionInfo;
}

export type NameError = "name_invalid" | "name_taken" | "passcode_invalid" | "rate_limited" | "not_allowed" | "network";

/** 设置昵称（没有会话时会同时创建会话） */
export async function postSession(name: string, passcode?: string): Promise<{ ok: true; name: string } | { ok: false; err: NameError }> {
  try {
    const res = await fetch("/api/session", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, passcode }),
    });
    const body = (await res.json()) as { name?: string; error?: NameError };
    if (res.ok && body.name) return { ok: true, name: body.name };
    return { ok: false, err: body.error ?? "network" };
  } catch {
    return { ok: false, err: "network" };
  }
}

export const ERROR_TEXT: Record<string, string> = {
  name_invalid: "昵称需为 1～12 个字，只能包含文字、数字和下划线",
  name_taken: "这个昵称已经有人在用了，换一个吧",
  passcode_invalid: "访问口令不正确",
  rate_limited: "操作太频繁，请稍后再试",
  not_allowed: "现在不能这样操作",
  text_invalid: "内容不能为空，也不能太长",
  stale: "慢了一步，状态已经变化",
  full: "人数已满",
  bad_request: "请求有误",
  offline: "网络未连接，请稍后重试",
  timeout: "发送超时，请重试",
  network: "网络异常，请稍后重试",
};

export const errorText = (code: string): string => ERROR_TEXT[code] ?? "操作失败";
