import { describe, expect, it } from "vitest";
import { cacheName } from "../../scripts/vite-sw-plugin";

describe("Service Worker 缓存版本号", () => {
  const assets = ["/", "/art/style1/bg.webp", "/assets/index-abc123.js", "/theme.js"];
  const contents = () =>
    new Map<string, string | Uint8Array>([
      ["/", "<html></html>"],
      ["/art/style1/bg.webp", new Uint8Array([1, 2, 3])],
      ["/theme.js", "var a = 1;"],
    ]);

  it("内容和清单都没变：版本号不变", () => {
    expect(cacheName("1.0.0", assets, contents())).toBe(cacheName("1.0.0", assets, contents()));
    expect(cacheName("1.0.0", assets, contents())).toMatch(/^shell-1\.0\.0-[0-9a-f]{8}$/);
  });

  it("只替换同名文件的内容（图片、theme.js、页面）：版本号改变", () => {
    const base = cacheName("1.0.0", assets, contents());
    for (const [path, body] of [
      ["/art/style1/bg.webp", new Uint8Array([1, 2, 4])],
      ["/theme.js", "var a = 2;"],
      ["/", "<html lang='zh'></html>"],
    ] as const) {
      expect(cacheName("1.0.0", assets, contents().set(path, body)), path).not.toBe(base);
    }
  });

  it("资源清单或应用版本变了：版本号改变", () => {
    const base = cacheName("1.0.0", assets, contents());
    expect(cacheName("1.0.0", [...assets, "/icons/new.png"], contents())).not.toBe(base);
    expect(cacheName("1.0.1", assets, contents())).not.toBe(base);
  });
});
