import { composer, expect, playToVoting, startGame, test } from "./fixtures";

/** 常见 iPhone 逻辑分辨率（竖屏） */
const SCREENS = [
  { name: "iPhone SE (320×568)", width: 320, height: 568 },
  { name: "iPhone SE 2/3 (375×667)", width: 375, height: 667 },
  { name: "iPhone 13 mini (375×812)", width: 375, height: 812 },
  { name: "iPhone 14/15 (390×844)", width: 390, height: 844 },
  { name: "iPhone 15 Pro (393×852)", width: 393, height: 852 },
  { name: "iPhone 15 Pro Max (430×932)", width: 430, height: 932 },
  { name: "iPad mini 竖屏 (744×1133)", width: 744, height: 1133 },
];

test("各种屏幕尺寸下布局完整：无横向溢出，输入框与主要按钮始终在可视区域内", async ({ join }) => {
  const names = ["一号玩家名字很长很长啊", "乙", "丙", "丁", "戊", "己", "庚", "辛"];
  const pages = await startGame(join, names);
  const page = pages[0]!;

  const check = async (label: string) => {
    for (const s of SCREENS) {
      await page.setViewportSize({ width: s.width, height: s.height });
      await page.waitForTimeout(80);
      const where = `${label} @ ${s.name}`;
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${where} 横向溢出`).toBeLessThanOrEqual(0);
      const box = (await composer(page).boundingBox())!;
      expect(box.y + box.height, `${where} 输入框超出屏幕`).toBeLessThanOrEqual(s.height);
      expect(box.y, `${where} 输入框位置`).toBeGreaterThan(0);
      // 页面本身不滚动
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      // 舞台区的按钮都在屏幕内
      for (const btn of await page.getByTestId("stage").getByRole("button").all()) {
        const b = await btn.boundingBox();
        if (b) expect(b.y + b.height, `${where} 按钮超出屏幕`).toBeLessThanOrEqual(s.height);
      }
    }
  };

  await check("看词");
  await playToVoting(pages);
  await check("投票（8 人）");

  // 模拟键盘弹出后的可视高度（屏幕下半部分被键盘占据）
  await page.setViewportSize({ width: 390, height: 844 - 336 });
  const box = (await composer(page).boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(844 - 336);
});

test("结算页在小屏上可滚动且底部按钮固定可见", async ({ join }) => {
  const pages = await startGame(join, ["甲", "乙", "丙", "丁"]);
  const page = pages[0]!;
  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByRole("button", { name: "设置" }).click();
  await page.getByRole("button", { name: "退出本局游戏" }).click();
  await page.getByRole("button", { name: "退出", exact: true }).click();
  await expect(page.getByTestId("result")).toBeVisible();
  const btn = (await page.getByRole("button", { name: "返回大厅" }).boundingBox())!;
  expect(btn.y + btn.height).toBeLessThanOrEqual(568);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("输入框字号不小于 16px（避免 iOS Safari 聚焦时自动缩放），并尊重「减少动态效果」", async ({ join }) => {
  const page = await join("细节控");
  expect(await composer(page).evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "设置" }).click();
  const duration = await page.getByRole("dialog").locator("div").nth(0).evaluate((el) => getComputedStyle(el).animationDuration);
  expect(parseFloat(duration)).toBeLessThan(0.01);
});
