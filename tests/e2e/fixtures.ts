import { test as base, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import type { Timings } from "../../src/game/config";
import { startServer, type TestServer } from "../integration/server";

interface Fixtures {
  timings: Partial<Timings>;
  server: TestServer;
  /** 打开一个独立的浏览器身份（相当于另一台手机），设置昵称并进入房间 */
  join: (name: string) => Promise<Page>;
  /** 页面上出现的脚本错误（每个测试结束时应为空） */
  errors: string[];
}

export const test = base.extend<Fixtures>({
  timings: [{}, { option: true }],
  errors: async ({}, use) => {
    const errors: string[] = [];
    await use(errors);
    expect(errors, "页面不应有脚本错误").toEqual([]);
  },
  server: async ({ timings }, use) => {
    const server = await startServer({ timings });
    await use(server);
    await server.stop();
  },
  join: async ({ browser, server, errors, contextOptions }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async (name) => {
      const page = await newPage(browser, contextOptions, server, errors, contexts);
      await enter(page, name);
      return page;
    });
    for (const c of contexts) await c.close();
  },
});

export async function newPage(
  browser: Browser,
  options: object,
  server: TestServer,
  errors: string[],
  contexts: BrowserContext[] = [],
): Promise<Page> {
  const context = await browser.newContext({ ...options, baseURL: server.url });
  contexts.push(context);
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    // 断网类测试中的资源加载失败属于预期
    if (m.type() === "error" && !/Failed to load resource|WebSocket|net::ERR/.test(m.text())) errors.push(m.text());
  });
  await page.goto("/");
  return page;
}

export async function enter(page: Page, name: string): Promise<void> {
  await page.getByLabel("昵称").fill(name);
  await page.getByRole("button", { name: "进入游戏" }).click();
  await expect(page.getByTestId("stage")).toBeVisible();
}

export const phase = (page: Page) => page.getByTestId("phase");
export const composer = (page: Page) => page.getByTestId("composer");

export async function say(page: Page, text: string): Promise<void> {
  await composer(page).fill(text);
  await composer(page).press("Enter");
  await expect(composer(page)).toHaveValue("");
}

/** n 名玩家进入、入座、准备，直到进入看词阶段 */
export async function startGame(join: Fixtures["join"], names: string[]): Promise<Page[]> {
  const pages: Page[] = [];
  for (const n of names) pages.push(await join(n));
  for (const p of pages) await p.getByRole("button", { name: "加入游戏" }).click();
  for (const p of pages) await p.getByRole("button", { name: "准备", exact: true }).click();
  for (const p of pages) await expect(phase(p)).toContainText("查看词语");
  return pages;
}

/** 读取某个页面上自己的词语 */
export async function wordOf(page: Page): Promise<string> {
  const card = page.getByTestId("word-card");
  const word = page.getByTestId("word");
  if ((await word.textContent()) === "••••") await card.click();
  await expect(word).not.toHaveText("••••");
  return (await word.textContent())!;
}

/** 从看词阶段推进到投票阶段（所有人确认、依次描述、结束讨论） */
export async function playToVoting(pages: Page[]): Promise<void> {
  for (const p of pages) {
    const btn = p.getByRole("button", { name: "已查看", exact: true });
    if (await btn.isVisible().catch(() => false)) await btn.click();
  }
  await expect(phase(pages[0]!)).toContainText("轮流描述");
  for (let turn = 0; turn < pages.length; turn++) {
    for (const p of pages) {
      const input = p.getByLabel("描述", { exact: true });
      if (await input.isVisible().catch(() => false)) {
        await input.fill(`第 ${turn + 1} 个描述`);
        await input.press("Enter");
        await expect(input).toBeHidden();
        break;
      }
    }
    if ((await phase(pages[0]!).textContent())?.includes("自由讨论")) break;
  }
  await expect(phase(pages[0]!)).toContainText("自由讨论");
  for (const p of pages) {
    const btn = p.getByRole("button", { name: /^结束讨论/ });
    if (await btn.isVisible().catch(() => false)) await btn.click();
  }
  await expect(phase(pages[0]!)).toContainText("投票");
}

export { expect };
