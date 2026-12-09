<div align="center">

<img src="./icon.svg" width="88" height="88" alt="DSH Feishu Bot icon" />

# DSH Feishu Bot

**Continue your DSH conversations in Feishu.**

Choose a session, send a task, approve an action, and receive the result from your phone.

[![DSH](https://img.shields.io/badge/DSH-0.2.2--rc.5%20%E2%80%93%20%3C0.3.0-0-238DAD)](https://github.com/deepseek-ai/deepseek-harness)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A524.9-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Feishu / Lark](https://img.shields.io/badge/Feishu%20%2F%20Lark-WebSocket-31B9AD)](https://open.feishu.cn/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

[简体中文](./README.md) · **English**

[Features](#features) · [Quick start](#quick-start) · [Commands](#commands) · [FAQ](#faq) · [Detailed guide (Chinese)](./docs/guide.zh-CN.md)

</div>

---

DSH Feishu Bot is a local plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). It connects Feishu / Lark chats to DSH sessions on your computer through an enterprise app's **persistent WebSocket connection**. Follow tasks from your phone while keeping their conversations in DSH.

**No public domain, tunnel, or separate callback server is required.** Keep DSH Host running and online, and use only one receiver instance per Feishu app.

## Features

| Capability | What you can do |
| --- | --- |
| 📱 Sessions and workspaces | Select an existing session, create one in an allowed folder, or quote your own task card to continue a conversation |
| 🪄 QR setup | Create an enterprise app, request permissions, and save credentials by scanning a code; manual App ID / Secret setup is also available |
| 🟢 Task progress | Follow thinking, tool execution, approvals, completion, and errors in one card, with turn count, tool count, and elapsed time |
| ✋ Remote approvals | Answer DSH permission requests and user questions, and inspect or change the current session's permission mode |
| 📎 Images and files | Send attachments to a session and receive files explicitly delivered by DSH as native Feishu attachments |
| 📖 Full answers | Read Markdown summaries, browse complete answers, download Markdown, and revisit recent results |
| 🔔 Completion notifications | Follow all sessions in allowed folders or only watched sessions, set quiet hours, and receive results for tasks started in the Web GUI |
| 🎛️ Session controls | Stop the current turn, manage queued messages, select models / reasoning effort / new-session presets, and use plan mode or context compaction |
| ☑️ Custom menus | Choose visible commands in plugin settings, preview the structure and node count, then save and update the Feishu menu |
| 🔒 Access controls | Authorize users, chats, and folders separately; store secrets in DSH credentials and retain DSH tool permissions for execution |

> Feishu receives assistant-visible answers and explicitly delivered artifacts. Progress cards show execution status and information such as tool names; they **exclude tool output, tool arguments, command logs, presentation metadata, and reasoning content**.

```mermaid
flowchart LR
    A[Feishu / Lark] <-->|Messages · Buttons · Attachments| B[Persistent WebSocket]
    B <--> C[DSH Feishu Bot]
    C <-->|Sessions · Approvals · Results| D[Local DSH Host]
    D <--> E[Allowed project folders]
```

## Quick start

### 1. Prepare and install

- **DSH**: `>=0.2.2-rc.5 <0.3.0-0`, with the Web GUI.
- **Node.js**: version 24.9 or later.
- **Feishu / Lark**: an account that can create or manage an enterprise app.

```sh
git clone https://github.com/charlie-captain/dsh-feishu-bot.git
cd dsh-feishu-bot
npm ci --ignore-scripts
```

In DSH, open **Plugin management → Add plugin** and select the cloned folder. Alternatively, ask your DSH agent to install the absolute folder path with the official `plugin_manager` tool's `install_bundle` action.

The package name is `@chavezayne/dsh-feishu-bot`. An installation result of `application: applied` means it has been applied; if it reports `restart-required`, restart the current DSH Host. No frontend build or extra server is needed. Keep the source folder in place because a local installation may link directly to it.

### 2. Create the Feishu app by scanning a code

Open **Home sidebar → Feishu Bot** and select **Generate QR code**. Scan and confirm in Feishu. The plugin creates an enterprise app, requests permissions, subscribes to message and card events, saves the App ID / Secret locally, and adds the scanning user to the user allowlist. The code is valid for about 10 minutes.

**You must still publish an app version in the developer console and include yourself in its availability scope.** If QR setup is unavailable or you already have an app, use [manual setup](#manual-setup). For international Lark, select the `lark` platform in the settings page.

### 3. Authorize a project and save

Select allowed project folders in the settings page, or choose **Select another folder…**, then click **Save settings**. Selecting a folder alone does not grant remote access. Enable the connection and check its status on the page.

Folders must exist; absolute paths and `~/` are supported. The filesystem root and your entire home directory cannot be authorized. Saving settings automatically reloads the plugin, and the page reads back the new state. If activation is still awaiting verification, use **Retry** to check again.

For an existing manually configured app, use **Scan to authorize yourself** under **Users and directories** after saving its credentials. The QR targets the saved App ID; the plugin verifies the returned app and user identity, appends the scanner to the user allowlist, and confirms the durable result after reload without replacing the saved secret. If the Feishu authorization page cannot identify a valid user, use `/dsh whoami` and enter the returned `open_id` manually. The one-time `/dsh whoami bind` bootstrap remains available for an empty allowlist. Group chats and configured chat restrictions still require chat allowlist entries; see [Access and synchronization](#access-and-synchronization).

### 4. Send your first task

Send each line as a separate message in a private chat with the bot:

```text
/dsh sessions
/dsh use 1
Explain this project's directory structure.
```

You can also select a session with the list's buttons. To create one, send `/dsh dirs` and click **New** on a folder card, then send your first task after the session is selected.

The task updates one progress card. Approvals and questions appear in separate interactive cards. When it finishes, read the full answer, download Markdown, or receive explicitly delivered images and files.

## Manual setup

Create an **enterprise app** in the [Feishu developer console](https://open.feishu.cn/) or [Lark Developer](https://open.larksuite.com/), enable its **Bot** capability, and configure the following:

| Setting | Value |
| --- | --- |
| Base permissions | `im:message:send_as_bot`, `im:message.p2p_msg:readonly`, `im:message.reactions:write_only`, `im:message:readonly`, `im:resource` |
| Group chat permission, if needed | `im:message.group_at_msg:readonly` |
| Menu configuration permission, if needed | `application:application:patch`, used by **Install or update Feishu command menu** in the settings page |
| Event subscriptions | **Receive events through a persistent connection**: `im.message.receive_v1`, `application.bot.menu_v6` |
| Card callback | **Persistent connection**: `card.action.trigger`; use this current callback name |

Save the App ID and App Secret under **Manual setup** in the plugin settings, then select **Scan to authorize yourself** in the Users and directories step. The flow is restricted to that saved App ID and does not replace its secret or app configuration. No callback URL, Verification Token, or Encrypt Key is required. Publish an app version, set its availability scope, and keep the chat and folder restrictions configured as needed.

For the native menu at the bottom of private chats, choose the commands in step 4 of plugin settings and select **Save settings**. The preview counts all nodes, including groups, against Feishu's limit of 10; a group with one selected command becomes a top-level item. Then select **Install / update Feishu command menu**, confirm the subscriptions in the developer console, and publish the version. This replaces the app's existing bot menu. Saving alone does not update Feishu. Deselecting all commands, saving, and updating turns off the menu while retaining bot messages and card callbacks. Older configurations keep the current default commands. Menu visibility does not change typed-command permissions. After upgrading a local installation, older apps also need the event subscriptions and card callback above.

The App Secret is written only to DSH credentials. Configuration stores an `appSecretRef` reference, and settings responses and logs do not return the secret. The [detailed configuration guide](./docs/guide.zh-CN.md#配置飞书应用) covers the full procedure and menu event keys in Chinese.

## Commands

Most actions are also available through native menus or card buttons. In a private chat, send **菜单** or **面板** to open the control panel, or `/dsh help` for help. Bot command replies and interaction prompts currently use Chinese. In the table, square brackets indicate optional arguments, and angle brackets indicate values to replace.

| Task | Command | Behavior |
| --- | --- | --- |
| Identity | `/dsh whoami` | Return the sender's own `open_id` and the current `chat_id` |
| Bootstrap identity | `/dsh whoami bind` | In a private chat, claim an empty allowlist once; does not authorize group chats |
| Choose a session | `/dsh sessions [keyword]` → `/dsh use <number-or-ID>` | List and select an existing session |
| Create a session | `/dsh dirs [path]` → `/dsh new <number-or-path>` | Create and select an empty session in an allowed folder, then send a task |
| Send a task | Plain text, `/dsh ask <task>`, `/dsh reply <number-or-ID> <task>` | Continue the selected session or send a task to a specified session |
| Status | `/dsh status`, `/dsh mode` | Inspect status or choose the current session's permission mode |
| Stop and queue | `/dsh stop [session]`, `/dsh queue [session]` | Stop the current turn or inspect queued messages |
| Remove a queued message | `/dsh queue remove <exact-message-ID>` | Remove the specified message before execution starts |
| Notifications | `/dsh notify all`, `/dsh notify watched`, `/dsh notify off` | Follow all allowed sessions, watched sessions, or disable automatic notifications |
| Quiet hours | `/dsh notify quiet 22:00-08:00`, `/dsh notify quiet off` | Defer completion and failure notifications during the specified interval |
| Results | `/dsh results`, `/dsh result`, `/dsh result download` | Browse recent results, read the current full answer, or download Markdown |
| Model and reasoning | `/dsh model`, `/dsh effort`, `/dsh effort auto` | Select options exposed by the current deployment, or clear the reasoning effort override |
| New-session preset | `/dsh preset`, `/dsh preset <number-or-ID>`, `/dsh preset default` | Choose the preset for sessions created from Feishu |
| Plan and compact | `/dsh plan on`, `/dsh plan off`, `/dsh compact` | Use the current DSH deployment's plan mode and context compaction capabilities |
| Troubleshooting | `/dsh diagnostics`, `/dsh help` | Return diagnostics with sensitive identifiers masked, or usage help |

Lists have pagination buttons. See [Using the bot](./docs/guide.zh-CN.md#从飞书使用) for selection rules, quoted replies, and approval cards; this extended guide is in Chinese.

Control commands such as listing sessions, switching, browsing folders, checking status, and changing settings are handled directly by the plugin without a model request. Task text, `ask`, `reply`, and task replies quoting a card are submitted to DSH. Approval and question cards answer the original pending request directly.

## Access and synchronization

- **Users**: `allowedOpenIds` identifies trusted operators of this DSH instance. They can access ordinary sessions in allowed folders. The list starts empty; QR setup adds the scanning user.
- **Chats**: an empty `allowedChatIds` permits only private chats from allowed users. Once populated, only listed chats are allowed, including any private chat you still want to use. In groups, use **@bot + an explicit command**, or quote your own task card from that group to continue.
- **Folders and execution**: `workspaceRoots` limits selectable remote folders and sessions. DSH tool permissions govern actual task execution. Removing a folder and saving rechecks authorization for subsequent operations and notifications.
- **Notifications**: new bindings default to `all`, including ordinary sessions started in the Web GUI within allowed folders. `watched` follows sessions recently selected or used in this chat. `off` stops new automatic notifications; receipts for your submitted tasks and already delivered active cards continue updating.
- **Results**: `includeResult: true` synchronizes assistant-visible answers and enables full answers and downloads. `includeArtifacts` independently controls automatic delivery of explicitly presented files and images, and is off by default. Turning either option off leaves status notifications as applicable. Tool output, reasoning, tool arguments, and presentation metadata are always excluded from notifications.

## Attachments and full answers

| Direction | Supported content and limits |
| --- | --- |
| Feishu → DSH | Up to 10 attachments per message; each file and the combined total must be at most 30 MiB. Images support PNG / JPEG / GIF / WebP and require a model with image support |
| DSH → Feishu | Only artifacts explicitly delivered through `present`, up to 4 per call. Files must be nonempty, at most 30 MiB each, and resolve to real paths within allowed folders |
| Long answers | Card summaries default to 4,000 characters. The original answer is stored separately and can be paged through or downloaded as Markdown using card buttons or `result` |

Local file links, external image URLs, and images inside tool results are not uploaded automatically. Copy artifacts from temporary folders into an allowed project folder before delivery. See [attachment input](./docs/guide.zh-CN.md#图片与文件输入) and [artifact delivery](./docs/guide.zh-CN.md#产物原生回传) in the Chinese guide for detailed rules.

## Configuration

Use the **Feishu Bot** settings page to save configuration; profile editing is not required. New installations start with the connection disabled and empty user, chat, and folder allowlists.

| Option | Default | Description |
| --- | --- | --- |
| `enabled` | `false` | Start or stop the connection |
| `appId` | Empty | Enterprise app ID |
| `appSecretRef` | `DSH_FEISHU_APP_SECRET` | Credential reference; binding creates a reference with an App ID hash suffix |
| `domain` | `feishu` | `feishu` or `lark` |
| `allowedOpenIds` | `[]` | Trusted operators' `open_id` values |
| `allowedChatIds` | `[]` | Empty permits private chats only; a nonempty list permits only those chats |
| `workspaceRoots` | `[]` | Allowed project folders |
| `defaultPermissionMode` | Empty | Permission mode for sessions created from Feishu; empty inherits the DSH default |
| `defaultNotify` | `all` | Notification mode for new bindings: `all` / `watched` / `off`; existing bindings stay as configured |
| `includeResult` | `true` | Synchronize assistant answers and enable full answers / downloads; task artifacts are controlled separately by `includeArtifacts` |
| `includeArtifacts` | `false` | Automatically return final task artifacts; off by default, and when enabled only explicitly delivered files and images inside allowed folders are sent |
| `notifyFailures` | `true` | Also notify on errors, stops, blocked tasks, and output limits |
| `maxPromptChars` | `12000` | Incoming text beyond this limit is ignored |
| `maxReplyChars` | `4000` | Character limit for a card summary; the stored answer remains complete |
| `maxMessageAgeMinutes` | `30` | Reject stale Feishu events |
| `retentionDays` | `7` | Retention for processed messages and reply mappings, from 1 to 90 days |

## FAQ

**The app is configured, but no messages arrive.** Check that DSH Host is online, the connection is enabled, the app version is published, its availability includes you, and user / chat allowlists permit access. Inspect connection status and the last error in settings. **Check credentials and bot API** validates credentials and bot profile access; it does not verify the WebSocket, event subscriptions, or message delivery.

**The menu or card buttons do not respond.** Verify that `application.bot.menu_v6` and `card.action.trigger` use persistent connections. The older `card.action.trigger_v1` is unsupported. Publish a new app version after updating menus or subscriptions; a successful configuration API call does not confirm that the menu is visible in the client.

**The session list is empty.** Select and save allowed folders first. Only ordinary sessions in those folders are listed. A newly created empty session may not appear in the DSH Web GUI until it receives its first task.

**Will notifications arrive while my computer is off?** DSH Host must stay online. Existing queues persist and retry during Feishu network outages. Events that occur while the Host is offline or the plugin is disabled are not backfilled. Bindings and queues use DSH storage; unconfirmed sends may be marked failed after their retry window, while full results remain in DSH. See [Reliability and storage](./docs/guide.zh-CN.md#可靠性与存储) in the Chinese guide for recovery and deduplication details.

## Development and contributions

```sh
npm ci --ignore-scripts
npm run check
npm test
npm pack --dry-run --ignore-scripts
```

Local syntax checks and tests need no Feishu credentials. Coverage includes routing, folder and permission checks, cards, notifications and retries, attachments and full answers, model settings, and client configuration. Feishu SDK calls use mock endpoints; actual QR authorization, persistent connections, and bidirectional messaging still require a real app integration test.

| Location | Contents |
| --- | --- |
| [index.js](./index.js) | Host plugin entry and configuration |
| [client.js](./client.js) | Web settings page and sidebar entry |
| [lib/](./lib/) | Message bridge, Feishu API, persistence, authorization, and interactions |
| [test/](./test/) | Local regression tests |
| [docs/guide.zh-CN.md](./docs/guide.zh-CN.md) | Detailed configuration and usage reference in Chinese |

Report problems through [Issues](https://github.com/charlie-captain/dsh-feishu-bot/issues) or submit a pull request. For connection issues, include the masked output of `/dsh diagnostics`; do not include App Secrets, access tokens, or private session content.

## Acknowledgments and license

Built on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) and the [official Feishu Node.js SDK](https://github.com/larksuite/node-sdk). The README structure and language navigation take inspiration from [dsh-im](https://github.com/xmanrui/dsh-im).

The code and the plugin's original icon are available under the [MIT License](./LICENSE).
