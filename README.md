<div align="center">

<img src="./icon.svg" width="88" height="88" alt="DSH 飞书机器人图标" />

# DSH 飞书机器人

**在飞书里继续你的 DSH 对话。**

选会话、发任务、确认权限、收取结果，让本机 AI 工作流随身可用。

[![DSH](https://img.shields.io/badge/DSH-0.2.2--rc.5%20%E2%80%93%20%3C0.3.0-0-238DAD)](https://github.com/deepseek-ai/deepseek-harness)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A524.9-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Feishu / Lark](https://img.shields.io/badge/Feishu%20%2F%20Lark-WebSocket-31B9AD)](https://open.feishu.cn/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**简体中文** · [English](./README.en.md)

[功能亮点](#功能亮点) · [快速开始](#快速开始) · [常用命令](#常用命令) · [常见问题](#常见问题) · [详细指南](./docs/guide.zh-CN.md)

</div>

---

DSH 飞书机器人是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的本地插件，通过飞书 / Lark 企业自建应用的 **WebSocket 长连接**，把飞书聊天接到本机 DSH 会话。电脑上的任务可以在手机里继续跟进，飞书发起的任务也保留在 DSH 原会话中。

**无需公网域名、内网穿透或额外回调服务器。** DSH Host 需要保持运行并联网；同一飞书应用只运行一个接收实例。

## 功能亮点

| 能力 | 你可以做什么 |
| --- | --- |
| 📱 会话与工作区 | 用按钮选择已有会话，在授权目录新建会话，引用自己的任务卡片继续追问 |
| 🪄 扫码绑定 | 扫码创建企业自建应用、申请权限并保存凭据，也支持手动填写 App ID / Secret |
| 🟢 任务进度 | 在同一张卡片跟进思考、工具执行、等待确认、完成或出错，查看轮次、工具次数和耗时 |
| ✋ 远程确认 | 在飞书处理 DSH 权限审批和用户询问，查看或切换当前会话的权限模式 |
| 📎 图片与文件 | 向会话发送图片 / 文件，把 DSH 明确交付的产物作为原生附件接收 |
| 📖 完整回答 | Markdown 摘要、全文分页、下载 Markdown，以及最近完成结果列表 |
| 🔔 完成通知 | 订阅授权目录中的全部会话或已选会话，设置静默时段，接收从 Web 发起的任务结果 |
| 🎛️ 会话控制 | 停止当前轮次、管理待执行队列、选择模型 / 推理强度 / 新建预设，使用计划模式与上下文压缩 |
| ☑️ 自定义菜单 | 在插件设置勾选要显示的命令，预览菜单结构与节点数，保存后更新飞书菜单 |
| 🔒 访问边界 | 用户、聊天、目录分别授权；密钥保存到 DSH 凭据库，任务沿用 DSH 工具权限 |

> 飞书同步助手可见回答和明确交付产物。任务卡片只展示执行状态与工具名称等进度信息；**不包含工具输出、工具参数、命令日志、展示元数据或推理内容**。

```mermaid
flowchart LR
    A[飞书 / Lark] <-->|消息 · 按钮 · 附件| B[WebSocket 长连接]
    B <--> C[DSH 飞书机器人]
    C <-->|会话 · 权限 · 结果| D[本机 DSH Host]
    D <--> E[授权项目目录]
```

## 快速开始

### 1. 准备环境并安装

- **DSH**：`>=0.2.2-rc.5 <0.3.0-0`，使用 Web GUI。
- **Node.js**：24.9 或更新版本。
- **飞书 / Lark**：能够创建或管理企业自建应用的账号。

```sh
git clone https://github.com/charlie-captain/dsh-feishu-bot.git
cd dsh-feishu-bot
npm ci --ignore-scripts
```

在 DSH 的 **插件管理 → 添加插件** 中选择刚克隆的本地目录，也可以让当前 DSH agent 使用官方 `plugin_manager` 的 `install_bundle` 安装该目录的绝对路径。

插件包名为 `@chavezayne/dsh-feishu-bot`。安装结果为 `application: applied` 时已应用；若返回 `restart-required`，重启当前 DSH Host。无需构建前端或运行额外服务器；本地安装可能直接链接源码目录，请保留它。

### 2. 扫码创建飞书应用

打开 **首页左侧边栏 → 飞书机器人**，点击 **生成二维码**，使用飞书扫码确认。插件会创建企业自建应用、申请所需权限、订阅消息与卡片事件，将 App ID / Secret 保存到本机，并自动加入扫码者的用户白名单。二维码约 10 分钟内有效。

**扫码后仍需到开放平台发布应用版本，并设置包含自己的可用范围。** 扫码不可用或已有应用时，按下方[手动配置](#手动配置已有应用)操作。国际版 Lark 可在配置页选择 `lark` 平台。

### 3. 授权项目并保存

在配置页勾选允许访问的项目目录，或使用 **选择其他目录…**，然后点击 **保存设置**。选择目录本身不会授予飞书访问权限。开启连接后，检查页面中的连接状态。

目录必须存在，支持绝对路径和 `~/`；不能授权根目录或整个用户主目录。配置保存会自动重载插件，页面会回读确认；显示“生效待验证”时，可点击“重试”重新核对。

手动配置已有应用时，保存凭据后，在 **授权与工作目录 → 扫码授权自己** 中生成二维码，用有权管理该应用的飞书 / Lark 账号确认。插件会核对当前 App ID，将扫码者自动加入用户白名单，并在重载后回读确认；无需复制 open_id，也不会替换本机已保存的应用凭据。飞书仍需完成应用授权确认；不具备应用管理权限时，可发送 `/dsh whoami` 查询标识后手动添加。首次私聊也可用 `/dsh whoami bind` 绑定空白名单。群聊及已限定的私聊仍需配置聊天白名单，见[权限与同步范围](#权限与同步范围)。

### 4. 发出第一条任务

在机器人私聊中依次发送以下消息，每行单独发送：

```text
/dsh sessions
/dsh use 1
帮我梳理一下这个项目的目录结构
```

也可以直接点击会话列表中的按钮。还没有会话时，发送 `/dsh dirs`，选择目录卡片上的 **新建** 按钮；创建并选中后，再发送任务文字。

任务会更新同一张状态卡片。需要权限或回答问题时会出现独立交互卡片；完成后可查看全文、下载 Markdown，或接收明确交付的图片和文件。

## 手动配置已有应用

在[飞书开放平台](https://open.feishu.cn/)或 [Lark Developer](https://open.larksuite.com/) 创建 **企业自建应用**，启用 **机器人** 能力。然后完成以下设置：

| 项目 | 配置内容 |
| --- | --- |
| 基础权限 | `im:message:send_as_bot`、`im:message.p2p_msg:readonly`、`im:message.reactions:write_only`、`im:message:readonly`、`im:resource` |
| 群聊权限（按需） | `im:message.group_at_msg:readonly` |
| 菜单配置权限（按需） | `application:application:patch`，用于配置页的“安装或更新飞书命令菜单” |
| 事件订阅 | **使用长连接接收事件**：`im.message.receive_v1`、`application.bot.menu_v6` |
| 卡片回调 | **使用长连接**：`card.action.trigger`，注意使用新版名称 |

在插件配置页的 **手动填写** 中保存 App ID 与 App Secret，再点击第二步的 **扫码授权自己**，自动加入用户白名单。二维码只针对当前已保存应用；扫码确认的应用不符或缺少有效用户身份时，不会修改本机授权。此流程使用飞书的应用授权确认页，请核对目标应用；无需填写回调 URL、Verification Token 或 Encrypt Key。发布应用版本并设置包含自己的可用范围后即可使用，聊天和工作目录仍按原有授权限制执行。

需要私聊底部的原生命令菜单时，点击 **安装或更新飞书命令菜单**，确认开放平台中的订阅并发布版本。此操作会替换该应用原有机器人菜单。旧应用升级本地代码后，也需要补齐上述事件和卡片回调。

App Secret 只写入 DSH 凭据库，配置保留 `appSecretRef` 引用，不会通过设置回读或日志返回。完整步骤及菜单事件键见[配置与使用指南](./docs/guide.zh-CN.md#配置飞书应用)。

## 常用命令

大部分操作都可以通过飞书原生菜单或卡片按钮完成。私聊发送 **菜单** 或 **面板** 可打开控制面板，`/dsh help` 查看帮助。机器人命令回复和交互提示目前以中文为主。下表的方括号表示可选参数，尖括号表示需要替换的值。

| 场景 | 命令 | 作用 |
| --- | --- | --- |
| 身份 | `/dsh whoami` | 查询发送者自己的 `open_id` 和当前 `chat_id` |
| 选择会话 | `/dsh sessions [关键词]` → `/dsh use <编号或ID>` | 列出并选中已有会话 |
| 新建会话 | `/dsh dirs [路径]` → `/dsh new <编号或路径>` | 在授权目录创建并选中空会话，再发送首条任务 |
| 提交任务 | 普通文字、`/dsh ask <任务>`、`/dsh reply <编号或ID> <任务>` | 继续当前会话，或向指定会话提交任务 |
| 当前状态 | `/dsh status`、`/dsh mode` | 查看状态、选择当前会话的权限模式 |
| 停止与队列 | `/dsh stop [会话]`、`/dsh queue [会话]` | 停止当前轮次，或查看待执行消息 |
| 移除排队消息 | `/dsh queue remove <精确消息ID>` | 移除尚未开始执行的指定消息 |
| 通知范围 | `/dsh notify all`、`/dsh notify watched`、`/dsh notify off` | 全部授权会话、已选会话、关闭自动通知 |
| 静默时段 | `/dsh notify quiet 22:00-08:00`、`/dsh notify quiet off` | 延后时段内的完成 / 失败通知 |
| 查看结果 | `/dsh results`、`/dsh result`、`/dsh result download` | 最近结果、当前完整回答、下载 Markdown |
| 模型与推理 | `/dsh model`、`/dsh effort`、`/dsh effort auto` | 选择当前部署可用选项，或清除推理强度覆盖 |
| 新建预设 | `/dsh preset`、`/dsh preset <编号或ID>`、`/dsh preset default` | 设置从飞书新建会话时使用的预设 |
| 计划与压缩 | `/dsh plan on`、`/dsh plan off`、`/dsh compact` | 使用当前 DSH 提供的计划模式和上下文压缩能力 |
| 排查问题 | `/dsh diagnostics`、`/dsh help` | 输出脱敏诊断或使用帮助 |

列表支持按钮分页；会话编号和 ID 前缀的解析规则、引用续接、权限卡片等细节见[从飞书使用](./docs/guide.zh-CN.md#从飞书使用)。

会话列表、切换、目录、状态和设置等控制命令直接由插件处理，不调用模型。普通任务、`ask`、`reply` 及引用任务卡片的任务文字会提交到 DSH；审批和询问卡片直接回答原请求。

## 权限与同步范围

- **用户**：`allowedOpenIds` 中的用户是这台 DSH 的受信任操作者，可访问授权目录内的普通会话。默认列表为空；扫码绑定会加入扫码者。
- **聊天**：`allowedChatIds` 为空时仅允许白名单用户私聊；填入后只允许列表内的聊天，仍需使用的私聊 `chat_id` 也要加入。群里使用 **@机器人 + 显式命令**，或引用自己在当前群中的任务卡片继续追问。
- **目录与执行**：`workspaceRoots` 限制远程可选会话和目录；实际执行沿用 DSH 的工具权限设置。移除目录并保存后，后续操作和通知会重新检查授权。
- **通知**：新绑定默认使用 `all`，包括授权目录中从 Web 发起的普通会话。`watched` 只跟进本聊天最近选择或提交过的会话。`off` 停止新自动通知，自己提交的任务回执与已经送达的活动卡片仍会更新。
- **结果**：`includeResult: true` 仅同步助手可见回答与明确交付产物，开放全文和下载；关闭后只发状态。工具输出、推理、工具参数和展示元数据始终不进入通知。

## 附件与完整回答

| 方向 | 支持范围与限制 |
| --- | --- |
| 飞书 → DSH | 每条消息最多 10 个附件，单个及合计均不超过 30 MiB；图片支持 PNG / JPEG / GIF / WebP，图片理解还需模型支持 |
| DSH → 飞书 | 仅回传 `present` 明确交付的产物，每次最多 4 个；文件非空、单个不超过 30 MiB，真实路径必须位于授权目录内 |
| 长回答 | 卡片摘要默认最多 4,000 字符；原回答单独保留，可通过卡片按钮或 `result` 分页查看、下载 Markdown |

本地文件链接、外部图片链接和工具结果中的图片不会自动上传。临时目录中的交付文件需先复制到授权项目目录。具体处理规则见[图片与文件输入](./docs/guide.zh-CN.md#图片与文件输入)与[产物原生回传](./docs/guide.zh-CN.md#产物原生回传)。

## 配置项

优先在 **飞书机器人** 配置页保存，无需手工编辑 profile。新安装默认关闭连接，用户、聊天和目录白名单均为空。

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `false` | 开始或停止连接 |
| `appId` | 空 | 企业自建应用 ID |
| `appSecretRef` | `DSH_FEISHU_APP_SECRET` | 凭据引用；绑定后使用带 App ID 摘要的引用名 |
| `domain` | `feishu` | 可选 `feishu` / `lark` |
| `allowedOpenIds` | `[]` | 受信任操作者的 `open_id` |
| `allowedChatIds` | `[]` | 空值仅允许私聊；非空只允许指定聊天 |
| `workspaceRoots` | `[]` | 授权项目目录 |
| `defaultPermissionMode` | 空 | 从飞书新建会话时的权限模式，空值沿用 DSH 默认 |
| `defaultNotify` | `all` | 新绑定的通知模式：`all` / `watched` / `off`，不改已有绑定 |
| `includeResult` | `true` | 同步助手回答，开放全文 / 下载；任务产物由 `includeArtifacts` 独立控制 |
| `includeArtifacts` | `false` | 是否自动回传任务最终产物；默认关闭，开启后仅发送授权目录内明确交付的文件和图片 |
| `notifyFailures` | `true` | 出错、停止、受阻、达到输出上限时也通知 |
| `maxPromptChars` | `12000` | 超过此长度的入站文字被忽略 |
| `maxReplyChars` | `4000` | 单张卡片摘要字符上限，不限制保存的回答原文 |
| `maxMessageAgeMinutes` | `30` | 拒绝过旧的飞书事件 |
| `retentionDays` | `7` | 已处理消息与引用映射保留天数，范围 1–90 |

## 常见问题

**保存了应用，为什么没有消息？** 先确认 DSH Host 在线、连接已开启、版本已发布、可用范围包含自己，并检查用户 / 聊天白名单。再看配置页连接状态与“上次错误”。“检查凭据与机器人 API”仅验证凭据和机器人资料接口，不能证明长连接、事件订阅或收发正常。

**菜单或卡片按钮没反应？** 检查 `application.bot.menu_v6` 和 `card.action.trigger` 是否以长连接方式配置。旧版 `card.action.trigger_v1` 不适用。更新菜单或订阅后还需发布应用版本；配置接口成功不代表菜单已显示在客户端。

**会话列表为空？** 先选择并保存授权目录。只展示授权范围内的普通会话；新建的空会话在收到第一条任务前，可能尚未出现在 DSH 网页列表。

**关掉电脑后还能收通知吗？** DSH Host 必须在线。飞书断网期间已有队列可保存并重试；Host 关闭或插件停用期间的会话事件不会补发。绑定和队列通过 DSH 存储持久化；未确认发送超过重试窗口时可能标为失败，完整结果仍可在 DSH 查看。恢复与去重边界见[可靠性与存储](./docs/guide.zh-CN.md#可靠性与存储)。

## 开发与贡献

```sh
npm ci --ignore-scripts
npm run check
npm test
npm pack --dry-run --ignore-scripts
```

语法检查与测试无需飞书凭据。测试覆盖消息路由、目录与权限校验、卡片交互、通知与重试、附件和全文、模型设置及客户端配置；飞书 SDK 调用使用模拟接口。真实扫码、长连接与双向收发仍需实际应用联调。

| 位置 | 内容 |
| --- | --- |
| [index.js](./index.js) | Host 插件入口与配置 |
| [client.js](./client.js) | Web 配置页与侧边栏入口 |
| [lib/](./lib/) | 消息桥接、飞书 API、持久化、授权与交互 |
| [test/](./test/) | 本地回归测试 |
| [docs/guide.zh-CN.md](./docs/guide.zh-CN.md) | 完整配置与使用说明 |

欢迎通过 [Issues](https://github.com/charlie-captain/dsh-feishu-bot/issues) 反馈问题，或提交 Pull Request。反馈连接问题时可附 `/dsh diagnostics` 的脱敏输出，请勿提交 App Secret、访问令牌或私有会话内容。

## 致谢与许可证

基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 与[飞书官方 Node.js SDK](https://github.com/larksuite/node-sdk) 构建。README 的结构与双语入口参考 [dsh-im](https://github.com/xmanrui/dsh-im)。

代码与本插件原创图标采用 [MIT License](./LICENSE)。
