# 谁是卧底 · 在线版

一个手机上就能玩的多人在线「谁是卧底」文字游戏。打开网页、起个昵称就能进，不用注册账号。

- 全站只有**一个永久公共房间**，没有房主，没有管理员。
- 每局 3～8 人参赛，其他人可以旁观；纯文字描述、聊天、投票。
- 所有流程（发词、计时、计票、判胜负）都由服务器决定，客户端作不了弊。
- 可以「添加到主屏幕」当作 App 使用（PWA），重点适配 iPhone。
- 运行在 Cloudflare 上：Workers + 一个 SQLite Durable Object，免费套餐即可。

> **当前状态：已于 2026-11-28 部署上线：<https://whoisspy.arislin.workers.dev>**
> 之后 `main` 分支每次更新，Cloudflare 会自动重新构建并部署（Workers Builds）。
> 线上地址尚未经过真人试玩和 iPhone 实机验收，见 [docs/IPHONE_CHECKLIST.md](docs/IPHONE_CHECKLIST.md)。

## 快速开始

需要 Node.js 22 或更新版本。

```bash
npm install        # 安装依赖
npm run dev        # 本地开发：http://localhost:5173 （含本地模拟的 Durable Object）
npm run test       # 词库检查 + 单元测试 + 集成测试
npm run test:e2e   # 浏览器端到端测试（Playwright）
npm run build      # 类型检查 + 生产构建，产物在 dist/
npm run deploy     # 构建并部署到 Cloudflare（首次需要先 npx wrangler login）
```

### 在本地多人联机测试

每个「玩家」需要一份独立的 Cookie，所以：

- 同一台电脑：用不同的浏览器，或者多开几个**无痕/隐私窗口**（注意：同一个浏览器的多个普通标签页算同一个人）。
- 同一 Wi-Fi 下的手机：`npx vite dev --host`，然后手机访问电脑的局域网地址（如 `http://192.168.1.10:5173`）。
  局域网 http 地址下浏览器不允许注册 Service Worker，所以这种方式不能测试「离线缓存 / 更新提示」，其余功能都正常。

想把各阶段时间调短方便测试，可以在项目根目录建一个 `.dev.vars` 文件（不会提交到 Git）：

```
TEST_TIMINGS={"reveal":5000,"describe":15000,"discuss":20000,"vote":10000}
```

## 目录结构

```
src/client      前端（React + Tailwind），PWA 外壳
src/server      Cloudflare Worker 入口 + GameRoom Durable Object
src/game        游戏核心状态机（纯 TypeScript，不依赖 React / Cloudflare）
src/shared      前后端共用的类型与通信协议
src/word-bank   服务端词库：初始词库 JSON、在线词库存储、按分类权重抽词（不会打包进前端）
src/admin       词库管理后台页面（/admin）
public          图标、Manifest、响应头配置
scripts         词库检查、图标生成、Service Worker 构建插件
tests/unit          游戏逻辑单元测试
tests/integration   针对真实本地 Worker 的集成测试
tests/e2e           真实浏览器端到端测试
docs            文档
wrangler.jsonc  Cloudflare 部署配置
```

## 文档

| 文档 | 内容 |
|---|---|
| [docs/GAME_RULES.md](docs/GAME_RULES.md) | 游戏规则与各种边界情况的处理方式 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 架构、数据存储、关键设计决策 |
| [docs/PROTOCOL.md](docs/PROTOCOL.md) | HTTP 与 WebSocket 通信协议 |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Cloudflare 部署指南、环境变量、免费额度与费用说明 |
| [docs/IPHONE_CHECKLIST.md](docs/IPHONE_CHECKLIST.md) | iPhone 实机验收清单 |
| [docs/REVIEW_AND_TEST_REPORT.md](docs/REVIEW_AND_TEST_REPORT.md) | 最终代码审查与测试报告 |
| [PROJECT_STATUS.md](PROJECT_STATUS.md) | 项目进度与技术决策记录 |

## 常用配置

| 想改什么 | 改哪里 |
|---|---|
| 人数、卧底数量、各阶段时长、轮数上限 | `src/game/config.ts` |
| 昵称 / 描述 / 聊天长度上限 | `src/shared/protocol.ts` 里的 `LIMITS` |
| 总在线人数上限（默认 32） | `wrangler.jsonc` 的 `MAX_ONLINE` |
| 访问口令（可选） | `npx wrangler secret put ACCESS_PASSCODE` |
| 词库 | 线上以管理后台 `/admin` 里的为准（存在房间对象的数据库里，每次保存留历史版本）。`src/word-bank/data/*.json` 只是第一次启动时导入的初始词库，上线后改它不会影响线上 |
| 管理后台密码 | Secret `ADMIN_PASSWORD`（`npx wrangler secret put ADMIN_PASSWORD`），不设置则后台不可用 |

## 需要知道的限制

- **任何知道网址的人都能进入房间**。只想和朋友玩的话，请启用访问口令（见部署指南）。
- 没有账号体系：身份保存在浏览器 Cookie 里，换浏览器或清除数据就是一个新身份。
  iPhone 上 Safari 和「主屏幕 App」的 Cookie 是分开的，会被当成两个人。
- 同一个人用两个浏览器可以同时「参赛 + 旁观」，从而看到旁观频道。这是「免注册」设计的固有局限，朋友局靠自觉。
- 自动化测试使用 Chromium 模拟手机尺寸，**没有**在真实 iPhone 上运行过。上线前请按实机清单走一遍。
