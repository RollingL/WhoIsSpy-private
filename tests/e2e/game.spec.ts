import type { Page } from "@playwright/test";
import { composer, expect, phase, playToVoting, say, startGame, test, wordOf } from "./fixtures";

test("完整对局：进入、准备、看词、描述、讨论、投票、结算、再来一局 @smoke", async ({ join }) => {
  const names = ["小明", "阿强", "莉莉", "大卫"];
  const watcher = await join("观众");
  const pages = await startGame(join, names);
  const [a, b, c, d] = pages as [typeof watcher, typeof watcher, typeof watcher, typeof watcher];

  // 人数统计与旁观者列表
  await expect(a.getByTestId("counts")).toHaveText("在线 5 · 参与 4/12 · 旁观 1");
  await expect(a.getByTestId("watchers")).toContainText("观众");

  // 每人看到自己的词：恰好两种词，3 人相同（平民）1 人不同（卧底）；旁观者没有词语卡片
  const words = await Promise.all(pages.map(wordOf));
  const counts = new Map<string, number>();
  for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1);
  expect([...counts.values()].sort()).toEqual([1, 3]);
  await expect(watcher.getByTestId("word-card")).toHaveCount(0);
  const spyIndex = words.findIndex((w) => counts.get(w) === 1);
  const civilianWord = words.find((w) => counts.get(w) === 3)!;
  const spyWord = words[spyIndex]!;
  for (const w of [civilianWord, spyWord]) expect(await watcher.content()).not.toContain(w);

  // 看词阶段不能聊天
  await expect(composer(a)).toBeDisabled();
  for (const p of pages) await p.getByRole("button", { name: "已查看", exact: true }).click();
  await expect(phase(a)).toContainText("第 1 轮 · 轮流描述");

  // 描述：只有当前发言人有输入框，其他人被禁言；描述实时同步给所有人
  let described = 0;
  for (let turn = 0; turn < 4; turn++) {
    // 换人的消息到各个页面有先后，等所有页面都更新完再数
    let speakers: typeof pages = [];
    await expect(async () => {
      speakers = [];
      for (const p of pages) if (await p.getByLabel("描述", { exact: true }).isVisible()) speakers.push(p);
      expect(speakers).toHaveLength(1);
    }).toPass({ timeout: 3000 });
    const speaker = speakers[0]!;
    await expect(speaker.getByTestId("speaker")).toContainText("轮到你描述了");
    for (const p of pages) if (p !== speaker) await expect(composer(p)).toBeDisabled();
    const text = `描述内容${turn + 1}`;
    await speaker.getByLabel("描述", { exact: true }).fill(text);
    await speaker.getByLabel("描述", { exact: true }).press("Enter");
    described++;
    await expect(watcher.getByTestId("chat-log")).toContainText(text);
    await expect(a.getByTestId("chat-log")).toContainText(text);
  }
  expect(described).toBe(4);

  // 讨论：玩家聊天；旁观者的话只有旁观者能看到
  await expect(phase(a)).toContainText("自由讨论");
  await expect(phase(b)).toContainText("自由讨论"); // 等发言的那个页面自己也切到讨论阶段再打字
  await say(b, "我怀疑有人在装");
  await expect(c.getByTestId("chat-log")).toContainText("我怀疑有人在装");
  await say(watcher, "旁观悄悄话");
  await expect(watcher.getByTestId("chat-log")).toContainText("旁观悄悄话");
  await a.waitForTimeout(300);
  for (const p of pages) await expect(p.getByTestId("chat-log")).not.toContainText("旁观悄悄话");

  for (const p of pages) await p.getByRole("button", { name: /^结束讨论/ }).click();
  await expect(phase(a)).toContainText("投票");

  // 投票：不能投自己（列表里没有自己），聊天暂停；把卧底投出去
  await expect(composer(a)).toBeDisabled();
  await expect(a.getByTestId("vote-小明")).toHaveCount(0);
  await expect(watcher.getByTestId("vote-panel")).toHaveCount(0);
  const spy = pages[spyIndex]!;
  const spyName = names[spyIndex]!;
  await spy.getByRole("button", { name: "弃票" }).click();
  await expect(spy.getByTestId("stage")).toContainText("你已弃票");
  await expect(watcher.getByTestId("stage")).toContainText("已投票 1/4");
  for (const p of pages) {
    if (p === spy) continue;
    await p.getByTestId(`vote-${spyName}`).click();
    await p.getByRole("button", { name: `投给 ${spyName}` }).click();
  }

  // 结算页
  for (const p of [...pages, watcher]) {
    await expect(p.getByTestId("result")).toBeVisible();
    await expect(p.getByTestId("winner")).toHaveText("平民获胜");
    await expect(p.getByTestId("word-civilian")).toHaveText(civilianWord);
    await expect(p.getByTestId("word-undercover")).toHaveText(spyWord);
  }
  await expect(a.getByTestId("result")).toContainText(`${spyName} 被淘汰`);
  await expect(a.getByTestId("result")).toContainText("描述内容1");
  await expect(a.getByTestId("result")).toContainText("总耗时");
  await expect(watcher.getByRole("button", { name: "你在旁观" })).toBeDisabled();

  // 再来一局 → 所有人回到大厅，座位保留、准备清空
  await a.getByTestId("result").getByRole("button", { name: "再来一局" }).click();
  await expect(a.getByTestId("result")).toBeHidden();
  await expect(phase(a)).toHaveText("等待准备");
  await d.getByTestId("result").getByRole("button", { name: "返回大厅" }).click();
  await expect(d.getByTestId("hint")).toContainText("已准备 0/4");
  await expect(d.getByRole("button", { name: "准备", exact: true })).toBeVisible();
  await watcher.getByRole("button", { name: "返回大厅" }).click();
  await expect(watcher.getByRole("button", { name: "加入游戏" })).toBeVisible();
  // 上一局结果仍可回看
  await d.getByRole("button", { name: "查看上一局结果" }).click();
  await expect(d.getByTestId("winner")).toHaveText("平民获胜");
});

test("刷新页面恢复身份、座位与词语；游戏中进入的新用户只能旁观", async ({ join }) => {
  const pages = await startGame(join, ["甲", "乙", "丙"]);
  const a = pages[0]!;
  const word = await wordOf(a);
  await a.reload();
  await expect(a.getByTestId("stage")).toBeVisible(); // 不需要重新输入昵称
  await expect(phase(a)).toContainText("查看词语");
  expect(await wordOf(a)).toBe(word);
  await expect(a.getByTestId("player-甲")).toBeVisible();

  const late = await join("迟到者");
  await expect(late.getByRole("button", { name: "加入游戏" })).toHaveCount(0);
  await expect(late.getByTestId("word-card")).toHaveCount(0);
  await expect(late.getByTestId("stage")).toContainText("玩家正在查看各自的词语");
  await expect(composer(late)).toHaveAttribute("placeholder", /旁观频道/);
});

test("对局中主动退出需要二次确认，退出后转为旁观且对局按规则结算", async ({ join }) => {
  const pages = await startGame(join, ["甲", "乙", "丙", "丁"]);
  const a = pages[0]!;
  await a.getByRole("button", { name: "设置" }).click();
  await a.getByRole("button", { name: "退出本局游戏" }).click();
  await expect(a.getByRole("alertdialog")).toContainText("不能重新加入这一局");
  await a.getByRole("button", { name: "取消" }).click();
  await expect(phase(a)).toContainText("查看词语");

  await a.getByRole("button", { name: "设置" }).click();
  await a.getByRole("button", { name: "退出本局游戏" }).click();
  await a.getByRole("button", { name: "退出", exact: true }).click();
  // 4 人局任何一人退出都会立刻分出胜负（卧底退出 → 平民胜；平民退出 → 只剩 2 平民 → 卧底胜）
  await expect(pages[1]!.getByTestId("result")).toBeVisible();
  await expect(pages[1]!.getByTestId("result")).toContainText(/退出或掉线/);
  await expect(pages[1]!.getByTestId("result")).toContainText("主动退出");
});

test("白板模式：在设置里切换玩法，6 人局里有一名白板拿不到词；白板被投出后猜中平民词获胜", async ({ join }) => {
  const names = ["甲", "乙", "丙", "丁", "戊", "己"];
  const pages: Page[] = [];
  for (const n of names) pages.push(await join(n));
  for (const p of pages) await p.getByRole("button", { name: "加入游戏" }).click();
  const [a, b] = pages as [Page, Page];
  await expect(b.getByTestId("mode")).toHaveText("经典模式");

  await a.getByRole("button", { name: "设置" }).click();
  await a.getByRole("radiogroup", { name: "玩法" }).getByRole("radio", { name: "白板" }).click();
  await expect(a.getByTestId("mode-desc")).toContainText("6 人及以上时加入 1 名白板");
  // 卧底人数：指定 3 人，但 6 人白板局放不下，开局时自动减到 1 人
  await a.getByRole("radiogroup", { name: "卧底人数" }).getByRole("radio", { name: "3 人" }).click();
  await expect(a.getByTestId("undercover-desc")).toContainText("自动减少");
  await a.getByRole("button", { name: "关闭" }).last().click();
  await expect(b.getByTestId("mode")).toHaveText("白板模式 · 卧底 3 人");
  await expect(b.getByTestId("chat-log")).toContainText("甲 把玩法改成了「白板模式」");

  for (const p of pages) await p.getByRole("button", { name: "准备", exact: true }).click();
  for (const p of pages) await expect(phase(p)).toContainText("查看词语");
  await expect(a.getByTestId("chat-log")).toContainText("本局 6 人，其中卧底 1 人、白板 1 人");

  // 恰好一个人没有词，并且看到白板的说明
  const words = await Promise.all(pages.map((p) => p.getByTestId("word").textContent()));
  expect(words.filter((w) => w === "没有词语")).toHaveLength(1);
  const blank = pages[words.indexOf("没有词语")]!;
  await expect(blank.getByTestId("word-note")).toContainText("你是白板");
  for (const p of pages) if (p !== blank) await expect(p.getByTestId("word-note")).toHaveCount(0);

  const civilianWord = words.find((w) => words.filter((x) => x === w).length === 4)!;

  // 所有人把白板投出去 → 进入猜词阶段：白板身份公开，只有白板能输入
  await playToVoting(pages);
  const others = pages.filter((p) => p !== blank);
  const blankName = names[pages.indexOf(blank)]!;
  for (const p of others) {
    await p.getByTestId(`vote-${blankName}`).click();
    await p.getByRole("button", { name: `投给 ${blankName}` }).click();
  }
  await blank.getByRole("button", { name: "弃票" }).click();
  await expect(phase(others[0]!)).toContainText("白板猜词");
  await expect(others[0]!.getByTestId("guess-note")).toContainText(`${blankName} 是白板，正在猜平民的词语`);
  await expect(composer(others[0]!)).toBeDisabled();
  await expect(blank.getByTestId("guess-note")).toContainText("你被投出了");
  await expect(blank.getByTestId("chat-log")).not.toContainText(civilianWord);

  // 白板猜中平民词：独自获胜
  await blank.getByLabel("猜词", { exact: true }).fill(civilianWord);
  await blank.getByLabel("猜词", { exact: true }).press("Enter");
  for (const p of [blank, others[0]!]) await expect(p.getByTestId("winner")).toHaveText("白板获胜");
  await expect(blank.getByTestId("my-result")).toContainText("你赢了");
  await expect(others[0]!.getByTestId("my-result")).toContainText("输了");
  await expect(others[0]!.getByTestId("result")).toContainText(`猜平民的词语是「${civilianWord}」，猜对了`);
});

test.describe("平票与超时", () => {
  test.use({ timings: { describe: 1500, vote: 3000, roundResult: 1500 } });

  test("平票 → 补充描述 → 重投；超时自动跳过与弃票", async ({ join }) => {
    const names = ["甲", "乙", "丙", "丁", "戊", "己"];
    const pages = await startGame(join, names);
    for (const p of pages) await p.getByRole("button", { name: "已查看", exact: true }).click();
    // 所有人都不描述：每人 1.5 秒后被跳过
    await expect(phase(pages[0]!)).toContainText("自由讨论", { timeout: 15_000 });
    await expect(pages[0]!.getByTestId("chat-log")).toContainText("未在限时内描述，已跳过");
    for (const p of pages) await p.getByRole("button", { name: /^结束讨论/ }).click();
    await expect(phase(pages[0]!)).toContainText("投票");

    // 甲、乙互投，其余人不投 → 3 秒后超时弃票 → 甲乙平票
    await pages[0]!.getByTestId("vote-乙").click();
    await pages[0]!.getByRole("button", { name: "投给 乙" }).click();
    await pages[1]!.getByTestId("vote-甲").click();
    await pages[1]!.getByRole("button", { name: "投给 甲" }).click();
    await expect(pages[2]!.getByTestId("stage")).toContainText("已投票 2/6");
    await expect(phase(pages[2]!)).toContainText("平票补充描述");
    await expect(pages[2]!.getByTestId("chat-log")).toContainText("出现平票");

    // 平票重投：只能投甲或乙
    await expect(phase(pages[2]!)).toContainText("平票重投", { timeout: 10_000 });
    await expect(pages[2]!.getByTestId("vote-甲")).toBeVisible();
    await expect(pages[2]!.getByTestId("vote-乙")).toBeVisible();
    await expect(pages[2]!.getByTestId("vote-丁")).toHaveCount(0);
    await expect(pages[0]!.getByTestId("vote-甲")).toHaveCount(0);
    for (const p of pages.slice(2)) {
      await p.getByTestId("vote-甲").click();
      await p.getByRole("button", { name: "投给 甲" }).click();
    }
    await expect(pages[2]!.getByTestId("chat-log")).toContainText("甲 被投票淘汰", { timeout: 10_000 });
    // 被淘汰者转入旁观频道（如果甲恰好是唯一的卧底，对局此时已结束，恢复公共聊天）
    await expect(composer(pages[0]!)).toHaveAttribute("placeholder", /旁观频道|说点什么/);
  });
});
