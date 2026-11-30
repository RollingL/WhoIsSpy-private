import type { AdminBank, AdminOp, AdminResponse } from "../shared/admin";

const TOKEN_KEY = "whoisspy-admin-token";

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* 隐私模式等情况下存不了，只是下次要重新登录 */
  }
}

const NETWORK: AdminResponse = { ok: false, error: "bad_request", message: "网络异常，请稍后重试" };

async function call(path: string, init: RequestInit = {}): Promise<AdminResponse> {
  try {
    const res = await fetch(path, {
      ...init,
      cache: "no-store",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${getToken() ?? ""}`, ...init.headers },
    });
    return ((await res.json().catch(() => null)) as AdminResponse | null) ?? NETWORK;
  } catch {
    return NETWORK;
  }
}

export async function login(password: string): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const res = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    const body = (await res.json()) as { ok: boolean; token?: string; message?: string };
    if (body.ok && body.token) {
      setToken(body.token);
      return { ok: true };
    }
    return { ok: false, message: body.message ?? "登录失败" };
  } catch {
    return { ok: false, message: "网络异常，请稍后重试" };
  }
}

export const loadBank = (): Promise<AdminResponse> => call("/api/admin/bank");

export const runOp = (bank: AdminBank, op: AdminOp): Promise<AdminResponse> =>
  call("/api/admin/op", { method: "POST", body: JSON.stringify({ ...op, base: bank.version }) });
