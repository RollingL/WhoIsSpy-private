# Cloudflare 部署指南

> **状态说明：已于 2026-11-28 部署到 <https://whoisspy.arislin.workers.dev>。**
> 部署方式是 Cloudflare Workers Builds：Cloudflare 关联了 GitHub 仓库，`main` 分支每次有新提交就自动执行
> `npm run build` 和 `npx wrangler deploy`。**所以日常更新只需要把代码合入 `main`，不需要手动部署。**
> 构建记录在 Cloudflare 控制台 → Workers & Pages → whoisspy → Deployments / Builds 里查看。
> 下面第 2 节的手动部署步骤仍然可用（例如想在自己电脑上部署时）。配置文件里没有填写任何账户 ID 或凭证。

## 1. 你需要准备

- 一个 Cloudflare 账户（免费套餐即可，**不需要绑定信用卡，不需要开通任何付费服务**）。
- 电脑上装有 Node.js 22 或更新版本。

## 2. 首次部署（约 5 分钟）

```bash
npm install
npx wrangler login     # 会打开浏览器让你登录并授权
npm run deploy         # 类型检查 → 构建 → 上传
```

成功后终端会打印访问地址，形如：

```
https://whoisspy.<你的账户子域>.workers.dev
```

用手机打开这个地址就能玩。以后更新代码，再运行一次 `npm run deploy` 即可；正在玩的人会在合适的时机看到「有新版本」提示，不会被强制刷新。

如果是第一次使用 Workers，Cloudflare 可能会让你先在控制台里设置一个 `workers.dev` 子域名，按提示操作即可。

### 部署时自动完成的事

`wrangler.jsonc` 已经配置好：

- 静态资源托管（单页应用模式；只有 `/api/*` 会执行 Worker 代码）。
- Durable Object 绑定 `ROOM → GameRoom`。
- 迁移 `v1`：`new_sqlite_classes: ["GameRoom"]`，即 **SQLite 存储的 Durable Object**（免费套餐只支持这一种）。
- 日志观测（observability）开启。

## 3. 环境变量与 Secret

| 名称 | 类型 | 默认 | 作用 |
|---|---|---|---|
| `MAX_ONLINE` | 普通变量（`wrangler.jsonc` 的 `vars`） | `32` | 同时在线人数上限（含旁观者） |
| `ALLOWED_ORIGINS` | 普通变量 | 空 | 额外允许的来源，逗号分隔。同域名访问始终允许，一般不用填 |
| `ACCESS_PASSCODE` | **Secret** | 未设置 | 访问口令。设置后，新用户必须输入口令才能进入 |
| `TEST_TIMINGS` | 普通变量 | 未设置 | 仅供自动化测试缩短阶段时长，**生产环境不要设置** |

### 启用访问口令（建议）

没有口令时，**任何知道网址的人都能进入房间**。只想和朋友玩的话：

```bash
npx wrangler secret put ACCESS_PASSCODE
# 按提示输入口令，回车
```

- 口令保存在 Cloudflare，不在代码仓库里。
- 之后改口令：再执行一次同样的命令。**改口令后所有人需要重新输入新口令**。
- 取消口令：`npx wrangler secret delete ACCESS_PASSCODE`。

本地开发要测试口令，在项目根目录建 `.dev.vars` 文件（已被 Git 忽略），写一行 `ACCESS_PASSCODE=你的口令`。

## 4. 使用自己的域名（可选）

前提：域名已经托管在 Cloudflare（在同一个账户里）。

打开 `wrangler.jsonc`，把文件末尾这一行的注释去掉，并换成你的域名：

```jsonc
"routes": [{ "pattern": "spy.example.com", "custom_domain": true }]
```

再运行 `npm run deploy`。Cloudflare 会自动创建 DNS 记录和证书。不想保留 `workers.dev` 地址的话，再加一行 `"workers_dev": false`。

域名本身的注册 / 续费是要花钱的，这笔费用与本项目无关。

## 5. 免费套餐够不够用

### 我查证过的限制

以下来自开发期间查阅的 Cloudflare 官方文档（2026 年 11 月）。**额度可能调整，请以官网定价页为准**：
<https://developers.cloudflare.com/durable-objects/platform/pricing/>、<https://developers.cloudflare.com/workers/platform/limits/>

| 项目 | 免费额度 |
|---|---|
| Durable Objects 请求数 | 每天 100,000 次 |
| Durable Objects 运行时长 | 每天 13,000 GB·秒 |
| Durable Objects 存储后端 | 免费套餐只能用 SQLite 存储（本项目正是如此） |
| Workers 请求数 | 每天 100,000 次 |

### 我没能查证的部分（请自行确认）

- **SQLite 存储的每日读 / 写行数和总存储量上限**：我没有拿到可靠的当前数值，不在这里写数字。
  本项目的用量很小——每次状态变化写 1 行，每条聊天写 1 行并顺带清理旧记录，总数据量是 KB 级——但请在官网定价页确认具体额度。
- **WebSocket 消息如何折算成请求数**：我记得的规则是「客户端发来的消息按 20 条折算 1 次请求，服务端发出的消息不计」，
  但这一条没有在本次开发中重新核实，下面的估算以它为前提。

### 用量估算（估算，不是实测账单）

本地规模测试中（8 名玩家 + 8 名旁观者打完一整局），每个客户端一共收到约 145～205 条消息；客户端发出的消息更少。
按上面的折算规则，一局游戏大约消耗几十次 Durable Object 请求（建立连接、会话接口、消息折算合计）。
即使每天玩上百局，离每天 100,000 次也很远。

运行时长方面：使用了 WebSocket Hibernation，没有人操作时对象会休眠，休眠期间不计时长；
心跳由运行时自动应答，不会唤醒对象。

### 什么情况下可能产生费用

- **只要你不主动升级到付费套餐（Workers Paid），就不会被扣费**。免费套餐超出额度后的表现是当天的请求开始报错，而不是自动收费。
- 如果你的账户**已经是付费套餐**，超出套餐内含额度的请求、时长、存储会按量计费。
- 自定义域名的注册 / 续费。
- 本项目没有使用 D1、KV、R2、Queues 等其他产品，不会在这些地方产生费用。

### 被人恶意刷流量怎么办

网址是公开的。有人恶意大量请求的话，可能耗尽当天的免费额度，导致游戏当天不可用（不会产生费用）。缓解办法：

1. 启用 `ACCESS_PASSCODE`（没有口令建不了会话，也就连不上房间）。
2. 不公开传播网址。
3. 需要更强的保护时，在 Cloudflare 控制台为 `/api/*` 配置速率限制规则（自定义域名下可用）。

## 6. 部署后请检查

1. 用手机打开网址，能设置昵称并进入房间。
2. 找两位朋友（或再用两台设备 / 两个无痕窗口）凑满 3 人，完整玩一局。
3. 按 [IPHONE_CHECKLIST.md](IPHONE_CHECKLIST.md) 在真实 iPhone 上走一遍。
4. 在 Cloudflare 控制台 → Workers & Pages → whoisspy → Logs 里确认没有持续报错。

## 7. 常用运维操作

| 想做什么 | 怎么做 |
|---|---|
| 看线上日志 | `npx wrangler tail` |
| 回滚到上一个版本 | `npx wrangler rollback` |
| 调整在线人数上限 | 改 `wrangler.jsonc` 的 `MAX_ONLINE`，重新部署 |
| 清空房间所有数据 | 没有提供后门接口。所有人离开 24 小时后会自动清理上一局和聊天记录 |
| 下线整个项目 | `npx wrangler delete` |

## 8. 关于数据迁移的提醒

`wrangler.jsonc` 里的 `migrations` 记录了 Durable Object 类的创建历史。**已经部署过之后不要修改或删除 `v1` 这一条**；
将来如果要改类名或新增类，应该在后面追加新的迁移条目。
