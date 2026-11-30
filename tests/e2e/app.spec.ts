import { readFileSync, writeFileSync } from "node:fs";
import { composer, enter, expect, newPage, phase, say, startGame, test } from "./fixtures";

test("昵称：校验、重复提示、记住昵称、在设置里修改 @smoke", async ({ join, browser, server, errors, contextOptions }) => {
  const a = await join("老王");
  const b = await newPage(browser, contextOptions, server, errors);
  await expect(b.getByRole("button", { name: "进入游戏" })).toBeDisabled();
  await b.getByLabel("昵称").fill("老王");
  await b.getByRole("button", { name: "进入游戏" }).click();
  await expect(b.getByRole("alert")).toContainText("已经有人在用");
  await b.getByLabel("昵称").fill("a b");
  await b.getByRole("button", { name: "进入游戏" }).click();
  await expect(b.getByRole("alert")).toContainText("1～12 个字");
  await enter(b, "小李");
  await expect(a.getByTestId("watchers")).toContainText("小李");

  // 在设置里改名：重名被拒绝，成功后其他人实时看到
  await b.getByRole("button", { name: "设置" }).click();
  await b.getByRole("button", { name: /昵称/ }).click();
  await b.getByLabel("新昵称").fill("老王");
  await b.getByRole("button", { name: "保存" }).click();
  await expect(b.getByRole("alert")).toContainText("已经有人在用");
  await b.getByLabel("新昵称").fill("小李飞刀");
  await b.getByRole("button", { name: "保存" }).click();
  await expect(a.getByTestId("watchers")).toContainText("小李飞刀");
  await expect.poll(() => b.evaluate(() => localStorage.getItem("nickname"))).toBe("小李飞刀");
  await b.context().close();
});

test("皮肤：入座玩家切换后所有人一起变，刷新后保持；经典皮肤可以选明暗和表情头像", async ({ join }) => {
  const a = await join("主题君");
  const b = await join("旁观君");
  // 默认是「夜色」，背景图能正常加载
  for (const p of [a, b]) await expect(p.locator("html")).toHaveAttribute("data-skin", "style1");
  await expect(a.locator("body")).toHaveCSS("background-image", /art\/style1\/bg\.webp/);
  expect((await a.request.get("/art/style1/bg.webp")).ok()).toBe(true);

  // 旁观者不能换；入座后可以
  await b.getByRole("button", { name: "设置" }).click();
  await expect(b.getByRole("radiogroup", { name: "皮肤" }).getByRole("radio", { name: "经典" })).toBeDisabled();
  await b.getByRole("button", { name: "关闭" }).last().click();
  await a.getByRole("button", { name: "加入游戏" }).click();
  await a.getByRole("button", { name: "设置" }).click();
  await a.getByRole("radiogroup", { name: "皮肤" }).getByRole("radio", { name: "派对" }).click();
  for (const p of [a, b]) {
    await expect(p.locator("html")).toHaveAttribute("data-skin", "style2");
    await expect(p.locator("html")).toHaveAttribute("data-theme", "light");
  }
  await expect(b.locator("body")).toHaveCSS("background-image", /art\/style2\/bg\.webp/);
  await expect(b.getByTestId("chat-log")).toContainText("主题君 把皮肤换成了「派对」");

  // 换成经典：所有人回到紫色界面，头像变回文字 / 表情
  await a.getByRole("radiogroup", { name: "皮肤" }).getByRole("radio", { name: "经典" }).click();
  for (const p of [a, b]) await expect(p.locator("html")).toHaveAttribute("data-skin", "classic");
  await expect(b.locator("body")).not.toHaveCSS("background-image", /art\//);
  await expect(b.getByTestId("player-主题君").locator("span[aria-hidden]").first()).toHaveText("主1");
  const html = a.locator("html");
  await expect(html).toHaveAttribute("data-theme", "light");
  await a.getByRole("radio", { name: "深色" }).click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(b.locator("html")).toHaveAttribute("data-theme", "light"); // 明暗是各人自己的
  await a.reload();
  await expect(html).toHaveAttribute("data-skin", "classic"); // 刷新后保持
  await expect(html).toHaveAttribute("data-theme", "dark");
  await a.getByRole("button", { name: "设置" }).click();
  await a.getByRole("radio", { name: "跟随系统" }).click();
  await a.emulateMedia({ colorScheme: "dark" });
  await expect(html).toHaveAttribute("data-theme", "dark");
  await a.emulateMedia({ colorScheme: "light" });
  await expect(html).toHaveAttribute("data-theme", "light");
  // 经典皮肤的头像：表情 + 底色
  await a.getByRole("button", { name: /^头像/ }).click();
  await a.getByRole("radiogroup", { name: "头像图案" }).getByRole("radio", { name: "🦊" }).click();
  await a.getByRole("radiogroup", { name: "头像底色" }).getByRole("radio", { name: "颜色 5" }).click();
  const onB = b.getByTestId("player-主题君").locator("span[aria-hidden]").first();
  await expect(onB).toHaveText("🦊1");
  await expect(onB).toHaveCSS("background-color", "rgb(59, 111, 181)");
  await a.getByRole("button", { name: "关闭" }).last().click();
  // 换回夜色：同一个选择显示成那套素材里对应的头像图（🦊 是第 4 个）
  await a.getByRole("button", { name: "设置" }).click();
  await a.getByRole("radiogroup", { name: "皮肤" }).getByRole("radio", { name: "夜色" }).click();
  await expect(onB).toHaveAttribute("data-avatar", "4");
  await expect(html).toHaveAttribute("data-theme", "dark");
  await a.getByRole("button", { name: "关闭" }).last().click();


  // 规则说明、添加到主屏幕
  await a.getByRole("button", { name: "设置" }).click();
  await a.getByRole("button", { name: "游戏规则" }).click();
  await expect(a.getByRole("dialog", { name: "游戏规则" })).toContainText("连续 3 轮无人淘汰");
  await a.keyboard.press("Escape");
  await a.getByRole("button", { name: "设置" }).click();
  await a.getByRole("button", { name: "添加到主屏幕" }).click();
  await expect(a.getByRole("dialog", { name: "添加到主屏幕" })).toContainText("分享");
});

test.describe("游戏设置", () => {
  // 测试服务默认把各阶段缩短到几秒，这里换回正式时长
  test.use({ timings: { describe: 60_000, discuss: 180_000, vote: 30_000 } });

  test("游戏设置：入座玩家在大厅修改时长，所有人同步看到；旁观者与对局中不能改", async ({ join }) => {
    const a = await join("阿设");
    const b = await join("阿看");
    const c = await join("阿三");
    await expect(a.getByTestId("options")).toHaveText("描述 60 秒 · 讨论 3 分钟 · 投票 30 秒");

    // 旁观者：能看到当前设置，但不能改
    await a.getByRole("button", { name: "设置" }).click();
    await expect(a.getByTestId("options-hint")).toContainText("入座");
    const describeA = a.getByRole("radiogroup", { name: "描述时间" });
    await expect(describeA.getByRole("radio", { name: "60 秒" })).toBeChecked();
    await expect(describeA.getByRole("radio", { name: "90 秒" })).toBeDisabled();
    await a.getByRole("button", { name: "关闭" }).last().click();

    // 入座后可以改，其他人立刻看到，并有系统消息
    await a.getByRole("button", { name: "加入游戏" }).click();
    await a.getByRole("button", { name: "设置" }).click();
    await describeA.getByRole("radio", { name: "90 秒" }).click();
    await expect(describeA.getByRole("radio", { name: "90 秒" })).toBeChecked();
    await a.getByRole("radiogroup", { name: "讨论时间" }).getByRole("radio", { name: "5 分钟" }).click();
    await a.getByRole("radiogroup", { name: "投票时间" }).getByRole("radio", { name: "15 秒" }).click();
    await expect(b.getByTestId("options")).toHaveText("描述 90 秒 · 讨论 5 分钟 · 投票 15 秒");
    await expect(b.getByTestId("chat-log")).toContainText("阿设 把描述时间改成了 90 秒");
    // 规则说明里的时间跟着变
    await b.getByRole("button", { name: "设置" }).click();
    await b.getByRole("button", { name: "游戏规则" }).click();
    await expect(b.getByRole("dialog")).toContainText("限时 90 秒");
    await b.getByRole("button", { name: "关闭" }).last().click();
    await a.getByRole("button", { name: "关闭" }).last().click();

    // 开局后：描述阶段按新时长计时，对局中不能再改
    for (const p of [b, c]) await p.getByRole("button", { name: "加入游戏" }).click();
    for (const p of [a, b, c]) await p.getByRole("button", { name: "准备", exact: true }).click();
    for (const p of [a, b, c]) await p.getByRole("button", { name: "已查看", exact: true }).click();
    await expect(phase(a)).toContainText("轮流描述");
    const left = Number((await a.getByRole("timer").textContent())!.replace("s", ""));
    expect(left).toBeGreaterThan(80);
    expect(left).toBeLessThanOrEqual(90);
    await a.getByRole("button", { name: "设置" }).click();
    await expect(a.getByTestId("options-hint")).toHaveText("对局中不能修改");
    await expect(describeA.getByRole("radio", { name: "60 秒" })).toBeDisabled();
  });
});

test("座位满 12 人后只能旁观", async ({ join }) => {
  const names = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"];
  const pages = [];
  for (const n of names) pages.push(await join(n));
  for (const p of pages) await p.getByRole("button", { name: "加入游戏" }).click();
  const ninth = await join("十三");
  await expect(ninth.getByRole("button", { name: "座位已满，只能旁观" })).toBeDisabled();
  await expect(ninth.getByTestId("counts")).toHaveText("在线 13 · 参与 12/12 · 旁观 1");
  await pages[11]!.getByRole("button", { name: "转为旁观" }).click();
  await expect(ninth.getByRole("button", { name: "加入游戏" })).toBeEnabled();
});

test("聊天：自动滚动、翻看历史时不跳动并提示未读、XSS 内容按纯文本显示", async ({ join }) => {
  const a = await join("发言人");
  const b = await join("听众");
  for (let i = 1; i <= 5; i++) {
    await say(a, `第${i}条消息 `.repeat(12));
    if (i === 3) await a.waitForTimeout(1200); // 避开聊天限速
  }
  const log = b.getByTestId("chat-log");
  await expect(log).toContainText("第5条消息");
  // 新消息到达时自动滚到底部
  const atBottom = () => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 4);
  await expect.poll(atBottom).toBe(true);

  // 往上翻看历史后，新消息不强制拉回底部，而是显示未读提示
  await log.evaluate((el) => el.scrollTo({ top: 0 }));
  await b.waitForTimeout(1500);
  await say(a, "新的一条");
  await expect(b.getByTestId("unread")).toHaveText("1 条新消息 ↓");
  expect(await log.evaluate((el) => el.scrollTop)).toBe(0);
  await b.getByTestId("unread").click();
  await expect(b.getByTestId("unread")).toBeHidden();
  await expect.poll(atBottom).toBe(true);

  // XSS：脚本与事件属性不会被执行，只会原样显示
  let dialog = false;
  b.on("dialog", () => (dialog = true));
  await a.waitForTimeout(1200);
  const evil = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
  await say(a, evil);
  await expect(log).toContainText(evil);
  // 聊天里唯一允许出现的图片是头像（都在 /art/<皮肤>/ 下）
  expect(await log.locator('img:not([src^="/art/style1/avatar-"]), script').count()).toBe(0);
  expect(dialog).toBe(false);

  // 系统消息与用户消息在结构上有区分；消息带有昵称与时间
  const last = log.locator('[data-kind="user"]').last();
  await expect(last).toContainText("发言人");
  await expect(last.locator("time")).toHaveText(/^\d\d:\d\d$/);

  // 超长消息：发送按钮禁用并显示字数
  await composer(a).fill("长".repeat(201));
  await expect(a.getByRole("button", { name: "发送" })).toBeDisabled();
  await expect(a.getByText("201/200")).toBeVisible();
});

test("自己发的消息和别人的一样显示昵称与头像", async ({ join }) => {
  const a = await join("小明");
  const b = await join("小红");
  await say(a, "我说的话");
  for (const page of [a, b]) {
    const msg = page.getByTestId("chat-log").locator('[data-kind="user"]').last();
    await expect(msg).toContainText("小明");
    await expect(msg).toContainText("我说的话");
    // 没挑头像时自动分到一张头像图
    await expect(msg.locator("span[aria-hidden]").first()).toHaveAttribute("data-avatar", /^\d+$/);
    await expect(msg.locator("img")).toHaveJSProperty("complete", true);
    expect(await msg.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  }
});

test.describe("头像", () => {
  // 掉线 1 秒后就被移出房间，用来验证头像是跟着身份保存的
  test.use({ timings: { offlineGrace: 1000 } });

  test("在设置里挑选头像，其他人立刻看到；离开房间再回来头像还在", async ({ join }) => {
    const a = await join("小明");
    const b = await join("小红");
    await say(a, "换头像之前");
    const mineOnB = b.getByTestId("chat-log").locator('[data-kind="user"]').last().locator("span[aria-hidden]").first();
    await expect(mineOnB).toHaveAttribute("data-avatar", /^\d+$/);

    await a.getByRole("button", { name: "设置" }).click();
    await a.getByRole("button", { name: /^头像/ }).click();
    // 先随便点一张，再换成第 8 张（保证和自动分到的那张不是同一个状态）
    await a.getByRole("radiogroup", { name: "头像图案" }).getByRole("radio", { name: "头像 3", exact: true }).click();
    await a.getByRole("radiogroup", { name: "头像图案" }).getByRole("radio", { name: "头像 8", exact: true }).click();
    await expect(a.getByRole("radiogroup", { name: "头像图案" }).getByRole("radio", { name: "头像 8", exact: true })).toBeChecked();
    await a.getByRole("button", { name: "关闭" }).last().click();

    // 别人看到的聊天头像马上变了（包括之前发的消息）
    await expect(mineOnB).toHaveAttribute("data-avatar", "8");
    await expect(mineOnB.locator("img")).toHaveAttribute("src", "/art/style1/avatar-08.webp");
    await a.getByRole("button", { name: "加入游戏" }).click();
    // 入座后头像角上多了序号
    await expect(b.getByTestId("player-小明").locator("span[aria-hidden]").first()).toHaveAttribute("data-avatar", "8");
    await expect(b.getByTestId("player-小明").getByTestId("seat-no")).toHaveText("1");

    // 离开足够久被移出房间，再回来：头像还在
    await a.goto("about:blank");
    await expect(b.getByTestId("player-小明")).toBeHidden();
    await expect(b.getByTestId("counts")).toHaveText("在线 1 · 参与 0/12 · 旁观 1");
    await a.goto("/");
    await expect(a.getByTestId("stage")).toBeVisible();
    await say(a, "我回来了");
    await expect(mineOnB).toHaveAttribute("data-avatar", "8");
  });
});

test("消息发送失败时有提示，且保留输入内容", async ({ join }) => {
  const a = await join("刷屏侠");
  for (let i = 0; i < 5; i++) await say(a, `快速消息${i}`);
  await composer(a).fill("第六条");
  await composer(a).press("Enter");
  await expect(a.getByTestId("send-error")).toContainText("太频繁");
  await expect(composer(a)).toHaveValue("第六条");
});

test("等上一条消息确认时打的下一条不会被清空", async ({ join }) => {
  const a = await join("手快侠");
  // 让服务器发来的消息晚 400 毫秒到，模拟网络慢
  await a.routeWebSocket(/\/api\//, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => void setTimeout(() => ws.send(m), 400));
  });
  await a.reload();
  await expect(a.getByTestId("stage")).toBeVisible();
  await composer(a).fill("第一条");
  await composer(a).press("Enter");
  await composer(a).fill("第二条还没打完");
  await expect(a.getByText("第一条", { exact: true })).toBeVisible();
  await expect(composer(a)).toHaveValue("第二条还没打完");
  // 没有再打字的话，照常清空
  await composer(a).press("Enter");
  await expect(composer(a)).toHaveValue("");
  await expect(a.getByText("第二条还没打完", { exact: true })).toBeVisible();
});

test("同一身份开第 4 个窗口：最旧的窗口提示已在别处打开，可以点回来继续", async ({ join }) => {
  const first = await join("多开侠");
  await first.getByRole("button", { name: "加入游戏" }).click();
  const others = [];
  for (let i = 0; i < 3; i++) {
    const page = await first.context().newPage();
    await page.goto("/");
    await expect(page.getByTestId("stage")).toBeVisible();
    others.push(page);
  }
  await expect(first.getByText("已在其他窗口打开")).toBeVisible();
  await expect(first.getByTestId("stage")).toBeHidden();
  await first.getByRole("button", { name: "在此处继续" }).click();
  await expect(first.getByTestId("stage")).toBeVisible();
  await expect(first.getByText("已在其他窗口打开")).toBeHidden();
  for (const p of others) await p.close();
});

test("浏览器禁用本地存储时，换皮肤照样生效", async ({ browser, server, errors, contextOptions }) => {
  const contexts: import("@playwright/test").BrowserContext[] = [];
  const context = await browser.newContext({ ...contextOptions, baseURL: server.url });
  contexts.push(context);
  await context.addInitScript(() => {
    const blocked = () => {
      throw new DOMException("denied", "SecurityError");
    };
    Storage.prototype.getItem = blocked;
    Storage.prototype.setItem = blocked;
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await enter(page, "无存储");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-skin", "style1");
  await page.getByRole("button", { name: "加入游戏" }).click();
  await page.getByRole("button", { name: "设置" }).click();
  await page.getByRole("radiogroup", { name: "皮肤" }).getByRole("radio", { name: "派对" }).click();
  await expect(html).toHaveAttribute("data-skin", "style2");
  await page.getByRole("radiogroup", { name: "皮肤" }).getByRole("radio", { name: "经典" }).click();
  await expect(html).toHaveAttribute("data-skin", "classic");
  await page.getByRole("radio", { name: "深色" }).click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await context.close();
});

test("断网提示与自动重连；回到前台时重新同步 @smoke", async ({ join }) => {
  const pages = await startGame(join, ["甲", "乙", "丙"]);
  const a = pages[0]!;
  const b = pages[1]!;
  await a.context().setOffline(true);
  await expect(a.getByText("网络连接中断，正在重新连接…")).toBeVisible();
  await expect(b.getByTestId("player-甲")).toContainText("离线");
  // 断线期间对局继续
  await b.getByRole("button", { name: "已查看", exact: true }).click();

  await a.context().setOffline(false);
  await a.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(a.getByText("网络连接中断，正在重新连接…")).toBeHidden({ timeout: 15_000 });
  await expect(b.getByTestId("player-甲")).not.toContainText("离线");
  await expect(a.getByTestId("word-card")).toBeVisible();
  await expect(phase(a)).toContainText("查看词语");

  // 模拟 iOS 后台挂起：连接被系统悄悄掐断，页面回到前台（visibilitychange）后应立刻恢复
  await a.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await a.context().setOffline(true);
  await expect(b.getByTestId("player-甲")).toContainText("离线", { timeout: 15_000 });
  await a.context().setOffline(false);
  await a.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(b.getByTestId("player-甲")).not.toContainText("离线", { timeout: 15_000 });
  await a.getByRole("button", { name: "已查看", exact: true }).click();
  await expect(a.getByTestId("stage")).toContainText("已查看，等待其他人（2/3）");
});

test("同一身份在多个标签页打开：状态同步", async ({ join }) => {
  const a = await join("双开");
  const tab2 = await a.context().newPage();
  await tab2.goto("/");
  await expect(tab2.getByTestId("stage")).toBeVisible();
  await tab2.getByRole("button", { name: "加入游戏" }).click();
  await expect(a.getByRole("button", { name: "准备", exact: true })).toBeVisible();
  await expect(a.getByTestId("counts")).toHaveText("在线 1 · 参与 1/12 · 旁观 0");
});

test.describe("PWA", () => {
  test("Manifest、图标与 iOS 元信息齐全 @smoke", async ({ join, request, server }) => {
    const page = await join("安装者");
    const manifestUrl = await page.locator('link[rel="manifest"]').getAttribute("href");
    const manifest = await (await request.get(server.url + manifestUrl)).json();
    expect(manifest).toMatchObject({ display: "standalone", start_url: "/", lang: "zh-CN", name: "谁是卧底" });
    expect(manifest.icons.some((i: { purpose: string }) => i.purpose === "maskable")).toBe(true);
    for (const icon of manifest.icons) {
      const res = await request.get(server.url + icon.src);
      expect(res.status()).toBe(200);
      expect(res.headers()["content-type"]).toBe("image/png");
    }
    const touch = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
    expect((await request.get(server.url + touch)).status()).toBe(200);
    await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute("content", "yes");
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
    // 安全响应头
    const res = await request.get(server.url + "/");
    expect(res.headers()["content-security-policy"]).toContain("default-src 'self'");
    expect(res.headers()["x-frame-options"]).toBe("DENY");
  });

  test("Service Worker 只缓存应用外壳；离线可打开外壳；发现新版本时提示而不强制刷新", async ({ join, browserName }) => {
    test.skip(browserName !== "chromium", "Service Worker 的缓存检查依赖 Chromium");
    const page = await join("缓存君");
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect(page.getByTestId("stage")).toBeVisible();
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    const cached = await page.evaluate(async () => {
      const out: string[] = [];
      for (const name of await caches.keys()) for (const req of await (await caches.open(name)).keys()) out.push(new URL(req.url).pathname);
      return out;
    });
    expect(cached).toContain("/");
    expect(cached.some((p) => p.startsWith("/assets/"))).toBe(true);
    expect(cached.filter((p) => p.startsWith("/api"))).toEqual([]);
    // 词库管理后台不属于游戏外壳：不缓存，装了游戏的浏览器也能正常打开后台
    expect(cached.filter((p) => p.includes("admin"))).toEqual([]);
    await page.goto("/admin");
    await expect(page.getByText("管理员登录")).toBeVisible();
    await page.goto("/");
    await expect(page.getByTestId("stage")).toBeVisible();

    // 发布新版本：sw.js 内容变化 → 页面出现更新提示，但不会自己刷新
    const file = "dist/client/sw.js";
    const original = readFileSync(file, "utf8");
    try {
      writeFileSync(file, original.replace(/const CACHE = "([^"]+)"/, 'const CACHE = "$1-next"'));
      await page.evaluate(() => (window as unknown as { __marker: number }).__marker = 1);
      await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())!.update());
      await expect(page.getByText("有新版本可用")).toBeVisible({ timeout: 15_000 });
      expect(await page.evaluate(() => (window as unknown as { __marker?: number }).__marker)).toBe(1);
      // 用户点击后才切换并刷新
      await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: "立即更新" }).click()]);
      await expect(page.getByTestId("stage")).toBeVisible();
      expect(await page.evaluate(() => (window as unknown as { __marker?: number }).__marker)).toBeUndefined();
      await expect.poll(() => page.evaluate(() => caches.keys())).toEqual([expect.stringMatching(/-next$/)]);
    } finally {
      writeFileSync(file, original);
    }

    // 断网后重新打开：应用外壳来自缓存，能渲染出界面（提示无法连接），而不是浏览器的离线错误页
    await page.context().setOffline(true);
    await page.reload();
    await expect(page.getByText("无法连接服务器")).toBeVisible();
    await page.context().setOffline(false);
    await page.getByRole("button", { name: "重试" }).click();
    await expect(page.getByTestId("stage")).toBeVisible();
  });
});

test("玩家序号与清空聊天记录", async ({ join }) => {
  const a = await join("小明");
  const b = await join("阿强");
  const w = await join("观众");
  await a.getByRole("button", { name: "加入游戏" }).click();
  await b.getByRole("button", { name: "加入游戏" }).click();

  // 入座后头像上有序号；聊天里昵称前带序号，旁观者没有
  await expect(w.getByTestId("player-小明").getByTestId("seat-no")).toHaveText("1");
  await expect(w.getByTestId("player-阿强").getByTestId("seat-no")).toHaveText("2");
  await say(b, "我是二号");
  await say(w, "我在旁观");
  await expect(a.getByTestId("chat-log")).toContainText("2号 阿强");
  await expect(a.getByTestId("chat-log")).not.toContainText("号 观众");

  // 旁观者不能清空
  await w.getByRole("button", { name: "设置" }).click();
  await expect(w.getByText("入座后才能使用")).toBeVisible();
  await w.getByRole("button", { name: "关闭" }).last().click();

  // 入座玩家清空：所有人的记录都没了，只留下提示
  await a.getByRole("button", { name: "设置" }).click();
  await a.getByRole("button", { name: "清空聊天记录" }).click();
  await a.getByRole("button", { name: "清空", exact: true }).click();
  for (const p of [a, b, w]) {
    await expect(p.getByTestId("chat-log")).toContainText("小明 清空了聊天记录");
    await expect(p.getByTestId("chat-log")).not.toContainText("我是二号");
  }
  // 刷新后也不会回来
  await b.reload();
  await expect(b.getByTestId("chat-log")).toContainText("小明 清空了聊天记录");
  await expect(b.getByTestId("chat-log")).not.toContainText("我是二号");
});

test("昵称页可以先挑头像，进入后大家都能看到", async ({ join, browser, server, errors, contextOptions }) => {
  const other = await join("阿强");
  const page = await newPage(browser, contextOptions, server, errors);
  await page.getByTestId("pick-avatar").click();
  await page.getByRole("radiogroup", { name: "头像图案" }).getByRole("radio", { name: "头像 5", exact: true }).click();
  await page.getByRole("button", { name: "选好了" }).click();
  await expect(page.getByTestId("pick-avatar")).toContainText("头像已选好");
  await enter(page, "小明");
  await say(page, "我带着头像来了");
  const onOther = other.getByTestId("chat-log").locator('[data-kind="user"]').last().locator("span[aria-hidden]").first();
  await expect(onOther).toHaveAttribute("data-avatar", "5");
  await page.context().close();
});
