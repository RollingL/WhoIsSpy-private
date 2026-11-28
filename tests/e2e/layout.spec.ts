import { composer, expect, newPage, phase, playToVoting, startGame, test } from "./fixtures";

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
  // 应用高度由脚本在 resize 事件后更新，所以要等布局跟上再量
  await expect
    .poll(async () => {
      const box = (await composer(page).boundingBox())!;
      return box.y + box.height;
    })
    .toBeLessThanOrEqual(844 - 336);
});

/** 键盘弹出后剩下的可见高度：从宽裕到极端（小屏手机 + 带候选栏的中文输入法 + 浏览器工具栏） */
const KEYBOARD_HEIGHTS = [508, 420, 360, 300, 250];

test("键盘把页面压矮时（Android 等），各阶段输入框始终完整可见", async ({ join }) => {
  const names = ["一号玩家名字很长很长啊", "乙", "丙", "丁", "戊", "己", "庚", "辛"];
  const pages: Awaited<ReturnType<typeof join>>[] = [];
  for (const n of names) pages.push(await join(n));
  for (const p of pages) await p.getByRole("button", { name: "加入游戏" }).click();
  const page = pages[0]!;

  const check = async (label: string) => {
    for (const width of [390, 320]) {
      for (const height of KEYBOARD_HEIGHTS) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(80);
        const box = (await composer(page).boundingBox())!;
        expect(box.y + box.height, `${label} @ ${width}×${height} 输入框被挡住`).toBeLessThanOrEqual(height);
        expect(box.y, `${label} @ ${width}×${height} 输入框位置`).toBeGreaterThan(0);
        // 聊天记录至少还露出一点，能看到自己刚发的内容
        if (height >= 300) expect((await page.getByTestId("chat-log").boundingBox())!.height).toBeGreaterThan(40);
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
  };

  await check("大厅（8 人）");
  for (const p of pages) await p.getByRole("button", { name: "准备", exact: true }).click();
  await expect(phase(page)).toContainText("查看词语");
  await check("看词");
  for (const p of pages) await p.getByRole("button", { name: "已查看", exact: true }).click();
  await expect(phase(page)).toContainText("轮流描述");
  await check("描述");
});

test("键盘盖在页面上时（iPhone），界面收缩到可见区域，输入框贴在键盘上方", async ({ join }) => {
  const page = await join("打字的人");
  // Chromium 没有真正的虚拟键盘：换成可控的 visualViewport，模拟 iOS「窗口高度不变、可见高度变小」
  await page.addInitScript(() => {
    const vv = Object.assign(new EventTarget(), { height: window.innerHeight, width: window.innerWidth, offsetTop: 0 });
    Object.defineProperty(window, "visualViewport", { get: () => vv });
    (window as unknown as { setKeyboard: (h: number) => void }).setKeyboard = (h) => {
      vv.height = window.innerHeight - h;
      vv.dispatchEvent(new Event("resize"));
    };
  });
  await page.reload();
  await page.getByRole("button", { name: "加入游戏" }).click();
  const setKeyboard = (h: number) => page.evaluate((v) => (window as unknown as { setKeyboard: (h: number) => void }).setKeyboard(v), h);

  for (const keyboard of [336, 420, 520]) {
    await setKeyboard(keyboard);
    const visible = 844 - keyboard;
    await expect(page.locator("html")).toHaveClass(/kbd/);
    const box = (await composer(page).boundingBox())!;
    expect(box.y + box.height, `键盘高 ${keyboard} 时输入框被挡住`).toBeLessThanOrEqual(visible);
    await expect(page.getByLabel("玩家列表")).toBeHidden();
  }
  await setKeyboard(0);
  await expect(page.locator("html")).not.toHaveClass(/kbd/);
  await expect(page.getByLabel("玩家列表")).toBeVisible();
});

test("昵称页在键盘弹出后输入框与按钮仍然可见", async ({ browser, server, errors, contextOptions }) => {
  const page = await newPage(browser, contextOptions, server, errors);
  const input = page.getByLabel("昵称");
  await input.focus();
  for (const height of KEYBOARD_HEIGHTS) {
    await page.setViewportSize({ width: 320, height });
    await page.waitForTimeout(80);
    const box = (await input.boundingBox())!;
    expect(box.y, `高度 ${height} 输入框顶部`).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, `高度 ${height} 输入框底部`).toBeLessThanOrEqual(height);
  }
  await page.setViewportSize({ width: 320, height: 300 });
  const btn = (await page.getByRole("button", { name: "进入游戏" }).boundingBox())!;
  expect(btn.y + btn.height).toBeLessThanOrEqual(300);
  await page.context().close();
});

test("12 人局在小屏上布局完整：大厅与投票阶段输入框和按钮都在屏幕内", async ({ join }) => {
  const names = ["一号名字很长很长", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"];
  const pages = await startGame(join, names);
  const page = pages[0]!;
  const check = async (label: string) => {
    for (const s of [SCREENS[0]!, SCREENS[1]!, SCREENS[3]!]) {
      await page.setViewportSize({ width: s.width, height: s.height });
      await page.waitForTimeout(80);
      const where = `${label} @ ${s.name}`;
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${where} 横向溢出`).toBeLessThanOrEqual(0);
      const box = (await composer(page).boundingBox())!;
      expect(box.y + box.height, `${where} 输入框超出屏幕`).toBeLessThanOrEqual(s.height);
    }
    await page.setViewportSize({ width: 390, height: 844 });
  };
  await expect(page.getByTestId("players").locator("li")).toHaveCount(12);
  await check("看词（12 人）");
  await playToVoting(pages);
  await check("投票（12 人）");
  // 11 个投票对象都能点到（面板内可滚动）
  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByTestId("vote-十二").click();
  await expect(page.getByTestId("vote-十二")).toBeChecked();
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
