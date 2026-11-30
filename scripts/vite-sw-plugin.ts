/**
 * 构建时生成 Service Worker（dist/client/sw.js）。
 * 把本次构建产生的静态资源清单与版本号写入 src/client/sw.js 模板，
 * 这样无需引入 Workbox 等依赖，也能做到「只缓存应用外壳」。
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import type { Plugin } from "vite";

/**
 * 缓存版本号：资源清单或其中任何一个文件的内容变了，版本号就跟着变。
 * 这样只替换同名的图片、图标或 theme.js 时，已安装的应用也能收到更新。
 */
export function cacheName(version: string, assets: readonly string[], contents: ReadonlyMap<string, string | Uint8Array>): string {
  const hash = createHash("sha256");
  for (const path of assets) {
    hash.update(`${path}|`);
    const body = contents.get(path);
    if (body !== undefined) hash.update(createHash("sha256").update(body).digest("hex"));
    hash.update("\n");
  }
  return `shell-${version}-${hash.digest("hex").slice(0, 8)}`;
}

export function serviceWorker(version: string): Plugin {
  return {
    name: "whoisspy-sw",
    apply: "build",
    applyToEnvironment: (env) => env.name === "client",
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle)
        .filter((f) => /\.(js|css)$/.test(f))
        // 词库管理后台（admin.html）不属于游戏外壳，不缓存
        .filter((f) => !f.startsWith("assets/admin-"))
        .map((f) => `/${f}`);
      const icons = readdirSync("public/icons").filter((f) => /\.(png|svg)$/.test(f)).map((f) => `/icons/${f}`);
      const art = readdirSync("public/art").flatMap((skin) =>
        readdirSync(`public/art/${skin}`).filter((f) => f.endsWith(".webp")).map((f) => `/art/${skin}/${f}`),
      );
      const assets = ["/", "/manifest.webmanifest", "/theme.js", ...icons, ...art, ...built].sort();
      // 打包出的脚本和样式文件名里自带内容哈希；public/ 下的文件和页面本身名字不变，要读内容。
      // 页面读的是源文件：打包时只会往里填脚本和样式的文件名，那部分已经算在清单里了
      const contents = new Map<string, string | Uint8Array>([["/", readFileSync("index.html")]]);
      for (const path of assets) if (path !== "/" && !built.includes(path)) contents.set(path, readFileSync(`public${path}`));
      const source = readFileSync("src/client/sw.js", "utf8")
        .replace("__CACHE__", cacheName(version, assets, contents))
        .replace('"__ASSETS__"', JSON.stringify(assets));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}
