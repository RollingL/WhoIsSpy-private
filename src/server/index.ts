/**
 * Worker 入口。静态资源由 Cloudflare 直接返回（见 wrangler.jsonc 的 assets），
 * 只有 /api/* 会进到这里；这里做来源校验后，全部转交给唯一的房间对象。
 */
export { GameRoom } from "./room";

/** 固定名称 → 全局唯一的房间实例，永久存在 */
const ROOM_NAME = "main";

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
    if (!originAllowed(request, url, env)) return new Response("Forbidden origin", { status: 403 });
    return env.ROOM.getByName(ROOM_NAME).fetch(request);
  },
} satisfies ExportedHandler<Env>;

/**
 * 来源校验：防止其他网站的页面借用玩家的 Cookie 连接房间（跨站 WebSocket 劫持 / CSRF）。
 * 浏览器发起的 WebSocket 与 POST 请求一定带 Origin 头，必须与本站一致。
 */
function originAllowed(request: Request, url: URL, env: Env): boolean {
  const origin = request.headers.get("Origin");
  const sensitive = request.method !== "GET" || request.headers.has("Upgrade");
  if (origin === null) return !sensitive;
  if (origin === url.origin) return true;
  const extra = (env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return extra.includes(origin);
}
