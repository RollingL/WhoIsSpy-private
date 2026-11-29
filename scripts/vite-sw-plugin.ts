/**
 * 构建时生成 Service Worker（dist/client/sw.js）。
 * 把本次构建产生的静态资源清单与版本号写入 src/client/sw.js 模板，
 * 这样无需引入 Workbox 等依赖，也能做到「只缓存应用外壳」。
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import type { Plugin } from "vite";

export function serviceWorker(version: string): Plugin {
  return {
    name: "whoisspy-sw",
    apply: "build",
    applyToEnvironment: (env) => env.name === "client",
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle)
        .filter((f) => /\.(js|css)$/.test(f))
        .map((f) => `/${f}`);
      const icons = readdirSync("public/icons").filter((f) => /\.(png|svg)$/.test(f)).map((f) => `/icons/${f}`);
      const art = readdirSync("public/art").flatMap((skin) =>
        readdirSync(`public/art/${skin}`).filter((f) => f.endsWith(".webp")).map((f) => `/art/${skin}/${f}`),
      );
      const assets = ["/", "/manifest.webmanifest", "/theme.js", ...icons, ...art, ...built].sort();
      const hash = createHash("sha256").update(assets.join("|")).digest("hex").slice(0, 8);
      const source = readFileSync("src/client/sw.js", "utf8")
        .replace("__CACHE__", `shell-${version}-${hash}`)
        .replace('"__ASSETS__"', JSON.stringify(assets));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}
