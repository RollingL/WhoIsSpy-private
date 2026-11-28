// 用 Playwright 把 public/icons/icon.svg 渲染成各尺寸 PNG。图标有改动时运行：npm run icons
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const svg = readFileSync("public/icons/icon.svg", "utf8");
// maskable 图标四周要留安全边距，且背景必须铺满
const variants = [
  { file: "apple-touch-icon.png", size: 180, pad: 0, square: true },
  { file: "icon-192.png", size: 192, pad: 0, square: false },
  { file: "icon-512.png", size: 512, pad: 0, square: false },
  { file: "icon-maskable-512.png", size: 512, pad: 0.1, square: true },
];

const browser = await chromium.launch();
for (const v of variants) {
  const page = await browser.newPage({ viewport: { width: v.size, height: v.size } });
  const inner = Math.round(v.size * (1 - v.pad * 2));
  const art = v.square ? svg.replace('rx="112"', 'rx="0"') : svg;
  await page.setContent(
    `<style>html,body{margin:0;background:${v.square ? "#1c1c1e" : "transparent"}}
     body{width:${v.size}px;height:${v.size}px;display:grid;place-items:center}
     svg{width:${inner}px;height:${inner}px;display:block}</style>${art}`,
  );
  await page.screenshot({ path: `public/icons/${v.file}`, omitBackground: !v.square });
  await page.close();
}
await browser.close();
console.log("已生成", variants.map((v) => v.file).join("、"));
