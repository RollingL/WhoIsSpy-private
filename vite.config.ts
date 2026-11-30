import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import pkg from "./package.json" with { type: "json" };
import { serviceWorker } from "./scripts/vite-sw-plugin.ts";

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [react(), tailwindcss(), cloudflare(), serviceWorker(pkg.version)],
  build: { target: "es2022" },
  environments: {
    // 前端两个页面：游戏（index.html）和词库管理后台（admin.html，访问 /admin）
    client: { build: { rollupOptions: { input: { main: "index.html", admin: "admin.html" } } } },
  },
});
