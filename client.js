window.__ModuleLoader__.load({
  id: '@chavezayne/dsh-feishu-bot',
  factory: require => {
    const React = require('react')
    const h = React.createElement

    /* ───────────────────────── copy ───────────────────────── */

    const TEXT = {
      zh: {
        name: '飞书机器人',
        backToChat: '返回对话',
        summaryIdle: '未接入飞书',
        summaryReady: '已连接飞书',
        summaryPartial: '待完成配置',
        appModule: '应用与连接',
        accessModule: '用户与聊天',
        workspaceModule: '工作目录',
        noticeModule: '完成通知',
        menuModule: '命令菜单与回复',
        advancedModule: '高级参数',
        accessSummary: '已授权 {users} 位用户 · {chats}',
        chatSummary: '限定 {n} 个聊天',
        allChats: '未限定聊天',
        workspaceSummary: '已授权 {n} 个工作目录',
        activeScan: '扫码进行中',
        reviewModule: '需要检查',
        openAccess: '前往用户与聊天',
        scanIntro: '用飞书或 Lark 扫码创建企业自建应用，并申请机器人权限与长连接配置。绑定后仍需发布应用版本、设置可用范围。',
        publishHint: '请前往开放平台发布应用版本，并将自己加入可用范围；已有应用可在「用户与聊天」模块扫码授权自己。',
        publishLink: '打开应用管理',
        scanExpired: '二维码已失效，请重新生成。',
        scanButton: '生成绑定二维码',
        scanAgain: '重新生成',
        scanCancel: '取消',
        scanWaiting: '等待扫码，约 {n} 秒后失效',
        scanDone: '应用已绑定。',
        scanManual: '已有应用？手动填写下方 App ID 与 App Secret。',
        openLink: '在飞书中打开',
        appId: 'App ID',
        appIdPlaceholder: 'cli_xxxxxxxxxxxxxxxx',
        appSecret: 'App Secret',
        appSecretPlaceholder: '粘贴应用凭证中的 App Secret',
        secretKeep: '已保存密钥，留空表示不修改。',
        domain: '开放平台',
        domainFeishu: '飞书（国内）',
        domainLark: 'Lark（国际版）',
        saveCredential: '保存应用并启用',
        testConnection: '检查凭据与机器人 API',
        testing: '正在检查飞书…',
        testOk: '凭据与机器人 API 正常：{name}',
        testOkNoName: '凭据与机器人 API 正常',
        testHint: '检查已保存的凭据与机器人资料 API，不验证长连接、事件订阅或消息收发。',
        testInactive: '凭据有效，但机器人尚未激活，请检查应用发布状态与可用范围。',
        testIpList: '应用设置了 IP 白名单，请确保本机出口 IP 持续包含在内。',
        saveAppFirst: '请先保存应用凭据，再保存其他设置。',
        refreshFail: '已保存，但刷新设置失败，请重试读取后再继续修改。',
        testFail: '连接失败：{reason}',
        whoamiHint: '也可手动填写用户 open_id；在飞书私聊机器人发送 /dsh whoami 可查询自己的标识。首次私聊还可用 /dsh whoami bind 快速绑定空白名单。',
        userScanButton: '扫码授权自己',
        userScanIntro: '扫码确认后自动加入当前机器人的用户白名单，无需复制 open_id。请使用有权管理该应用的飞书或 Lark 账号确认授权。',
        userScanSaveFirst: '请先保存应用凭据及白名单修改，再扫码授权自己。',
        userScanSaving: '正在核对身份并保存授权…',
        userScanDone: '本次扫码用户已授权，白名单已保存并生效。',
        userScanUnconfirmed: '未确认本次扫码授权已保存，请刷新设置后重试。',
        userScanChatHint: '当前已限定聊天；使用前仍需将对应的私聊或群聊 chat_id 加入聊天白名单。',
        allowedOpenIds: '允许使用的用户 open_id',
        allowedOpenIdsPlaceholder: 'ou_xxxxxxxx，每行一个',
        allowedChatIds: '限定聊天 chat_id（可留空）',
        allowedChatIdsHint: '留空时所有白名单用户都能私聊机器人。一旦填写，只允许列出的会话，群聊与私聊都必须包含在内。',
        workspaceRoots: '允许访问的工作目录',
        workspaceRootsPlaceholder: '/Users/you/dev/my-project\n~/work/another-project',
        workspaceRootsHint: '飞书里发送 /dsh dirs 只能看到这些目录下的项目；/dsh new 也只能在其中新建对话。',
        addCurrent: '添加当前项目',
        selectDirectory: '选择其他目录…',
        directoryChoices: '勾选可供飞书访问的项目',
        directorySearch: '搜索项目名称或路径',
        directorySelected: '仅看已选',
        directoryCount: '已选 {n} / {total} 个项目',
        directoryEmpty: '暂无项目，可选择其他目录或手动填写路径。',
        directoryNoMatch: '没有匹配的项目，试试其他名称或路径。',
        directoryNoSelected: '尚未选择项目，取消筛选后勾选需要授权的项目。',
        directoryClear: '清除搜索',
        directoryGrantHint: '勾选或选择目录后，点击「保存设置」才会授权。选择器可复用已有工作区；选择新文件夹时会登记为 DSH 工作区。',
        manualDirectories: '手动编辑目录路径',
        directoryPickerMissing: '目录选择器暂未加载，可勾选已有项目或填写路径。',
        directoryResolveFailed: '未找到所选工作区的路径，请重试或手动填写目录。',
        defaultNotify: '新聊天的默认完成通知',
        notifyWatched: '选择或提交过的会话',
        notifyAll: '授权目录内全部会话',
        notifyOff: '关闭通知',
        notifyHint: '新绑定按上方所选范围接收任务状态与完成回答，出厂默认授权目录内全部会话，包括网页发起的任务。已有聊天保持原设置；在机器人私聊发送 /dsh notify all 可立即开启全部会话通知。关闭通知会停止创建新自动卡片，已有活动卡片继续更新。',
        pushTest: '测试推送',
        pushTarget: '测试消息接收目标',
        pushUser: '私聊',
        pushChat: '聊天',
        pushEmpty: '请先保存白名单用户或聊天',
        pushHint: '向所选目标发送一条独立测试消息，检查实际消息推送；保持当前通知订阅。',
        pushSaveFirst: '请先保存应用凭据和用户／聊天白名单，再发送测试消息。',
        pushSend: '发送测试消息',
        pushSending: '正在发送测试消息…',
        pushSent: '飞书已接收发往 {target} 的测试消息，请在对应聊天查看。',
        pushReceipt: '消息回执：{id}',
        pushFailed: '测试消息发送未确认：{reason}。重试将沿用本次消息标识。',
        pushMissingReceipt: '未取得消息回执',
        quoteHint: '引用机器人发出的任务回执或完成通知，输入新内容即可继续对应会话。群聊请引用消息并 @机器人 回复普通文字；其他群消息使用 @机器人 /dsh ask。',
        menuInstall: '安装／更新飞书命令菜单',
        menuInstalling: '正在更新命令菜单…',
        menuSaved: '命令菜单配置已提交。请在开放平台确认菜单事件、card.action.trigger 长连接回调与发布状态，再重新进入机器人私聊查看。',
        menuHint: '勾选要显示的命令，保存设置后再更新菜单，并在开放平台发布版本。更新会替换这个应用现有的机器人菜单，同时配置菜单事件和卡片回调。',
        menuChoose: '显示哪些命令',
        menuCount: '已选 {commands} 个命令 · 菜单节点 {nodes} / {max}',
        menuLimitHint: '分组也计入最多 10 个节点；分组只选一项时会直接显示为一级菜单。',
        menuOverLimit: '当前共有 {nodes} 个菜单节点，最多 {max} 个。请减少勾选后保存。',
        menuInvalidSelection: '菜单选择包含无效或重复命令，请恢复默认后重新选择。',
        menuUnavailable: '菜单选项暂未加载，请重新读取设置。',
        menuDefaults: '恢复默认菜单', menuClear: '全部取消',
        menuPreview: '菜单结构预览',
        menuEmpty: '未选择命令：更新后将关闭飞书命令菜单。',
        menuSaveFirst: '菜单选择尚未保存，请先点击「保存设置」，再更新飞书菜单。',
        menuSaveNext: '菜单选择已保存；请继续安装／更新菜单，并在开放平台发布应用版本。',
        menuVisibility: '菜单选择仅影响显示；手动输入的命令仍按原权限执行。',
        menuCredentials: '先保存应用凭据，再更新命令菜单。',
        menuFailed: '菜单更新未全部完成：{steps}。{hint}',
        menuInvalidParameters: '飞书返回参数校验失败。菜单总节点（含主菜单和子菜单）最多 10 个；请检查节点数量、名称、层级和字段格式，或在开放平台手动配置 application.bot.menu_v6 事件、card.action.trigger 长连接回调与菜单后发布。',
        menuPermission: '请在开放平台开通 application:application:patch 权限后重试，或手动配置菜单和长连接事件、回调后发布。',
        menuRetry: '请按错误码检查开放平台配置后重试。手动配置时需添加 application.bot.menu_v6 事件与 card.action.trigger 长连接回调，并发布版本。',
        menuEventStep: '事件订阅', menuConfigStep: '菜单配置', menuSkipped: '未执行',
        includeResult: '完成通知附带回答摘要',
        includeResultHint: '控制回答摘要、全文与 Markdown 下载；关闭后回答请在 DSH 中查看。',
        includeArtifacts: '回传任务最终产物',
        includeArtifactsHint: '默认关闭。开启后，将明确交付且位于授权目录内的图片和文件发送到飞书；与回答摘要独立设置。',
        artifactDefaultOff: '默认关闭',
        advancedHint: '调整输入长度、卡片摘要和记录保留；通常保留默认值即可。',
        maxPromptChars: '任务文字上限（字符）',
        maxPromptCharsHint: '100–20,000，默认 12,000；超过上限的入站文字将被忽略。',
        maxReplyChars: '回答摘要上限（字符）',
        maxReplyCharsHint: '1,000–6,000，默认 4,000；完整回答不受此限制。',
        maxMessageAgeMinutes: '消息有效期（分钟）',
        maxMessageAgeMinutesHint: '1–1,440，默认 30；拒绝超过有效期的飞书事件。',
        retentionDays: '记录保留时间（天）',
        retentionDaysHint: '1–90，默认 7；用于已处理消息和引用映射的清理。',
        invalidNumber: '「{name}」请输入 {min}–{max} 之间的整数。',
        unsavedChanges: '有未保存的修改',
        savedState: '当前设置已保存',
        setupSummary: '应用绑定与连接检查',
        notifyFailures: '失败与中止也通知',
        enabled: '启用飞书机器人',
        enabledHint: '需要 App ID 与 App Secret 才能连接；至少添加一个白名单用户，机器人才会执行指令。',
        save: '保存设置',
        saving: '正在保存…',
        savedHint: '设置已保存并重载生效。',
        savedCurrent: '设置与当前运行配置一致，已确认生效。',
        savedPending: '设置已保存，生效待验证。请重试读取。',
        noChanges: '没有待保存的改动。',
        defaultPermissionMode: '飞书新建会话权限模式',
        permissionInherit: '沿用 DSH 默认',
        permissionHint: '仅影响此后从飞书新建的会话。已有会话在飞书发送 /dsh mode 查看和切换。',
        permissionUnavailable: 'DSH 权限模式服务暂未就绪，可稍后刷新。',
        loadFail: '读取设置失败',
        retry: '重试',
        loading: '正在读取设置…',
        missingSecret: '尚未保存 App Secret',
        counts: '绑定 {b} · 会话 {s} · 待发 {m}',
        lastError: '上次错误：{message}',
        logsTitle: '日志输出',
        logsHint: '仅显示本次运行的飞书插件日志，最多保留 {n} 条；最新记录在上方。',
        logsLive: '每 3 秒刷新', logsPaused: '已暂停刷新',
        logsPause: '暂停', logsResume: '继续刷新', logsRefresh: '刷新日志',
        logsCopy: '复制日志', logsCopied: '已复制', logsCopyFailed: '复制失败，请选中日志后手动复制。',
        logsLevel: '日志级别', logsAll: '全部级别',
        logsDebug: '调试', logsInfo: '信息', logsWarn: '警告', logsError: '错误',
        logsSearch: '搜索日志', logsCount: '显示 {n} / {total} 条',
        logsEmpty: '暂无日志，连接与运行事件将在这里显示。',
        logsNoMatch: '没有匹配的日志，请调整级别或搜索词。', logsReset: '重置筛选',
        logsLoading: '正在读取日志…', logsFailed: '日志读取失败，保留上次结果；可点击刷新重试。',
        logsInitialFailed: '日志读取失败，请点击刷新重试。', logsNotLoaded: '尚未读取到日志，可点击「刷新日志」。',
        logsUnavailable: '日志服务暂不可用，请重载飞书插件后重试。',
      },
      en: {
        name: 'Feishu bot',
        backToChat: 'Back to chat',
        summaryIdle: 'Not connected to Feishu',
        summaryReady: 'Connected to Feishu',
        summaryPartial: 'Setup incomplete',
        appModule: 'App and connection',
        accessModule: 'Users and chats',
        workspaceModule: 'Working directories',
        noticeModule: 'Completion notices',
        menuModule: 'Command menu and replies',
        advancedModule: 'Advanced parameters',
        accessSummary: '{users} authorized users · {chats}',
        chatSummary: '{n} allowed chats',
        allChats: 'No chat restrictions',
        workspaceSummary: '{n} allowed working directories',
        activeScan: 'Scan in progress',
        reviewModule: 'Needs attention',
        openAccess: 'Open users and chats',
        scanIntro: 'Scan with Feishu or Lark to create a self-built app and request bot scopes and the long connection. Publish an app version and set its availability after binding.',
        publishHint: 'Publish an app version and include yourself in its availability. For an existing app, scan to authorize yourself in Users and chats.',
        publishLink: 'Open app management',
        scanExpired: 'This QR code has expired. Generate a new one.',
        scanButton: 'Generate binding QR code',
        scanAgain: 'Regenerate',
        scanCancel: 'Cancel',
        scanWaiting: 'Waiting for scan, expires in about {n}s',
        scanDone: 'App bound.',
        scanManual: 'Already have an app? Enter its App ID and App Secret below.',
        openLink: 'Open in Feishu',
        appId: 'App ID',
        appIdPlaceholder: 'cli_xxxxxxxxxxxxxxxx',
        appSecret: 'App Secret',
        appSecretPlaceholder: 'Paste the App Secret from the app credentials',
        secretKeep: 'A secret is stored. Leave blank to keep it.',
        domain: 'Open platform',
        domainFeishu: 'Feishu',
        domainLark: 'Lark (international)',
        saveCredential: 'Save app and enable',
        testConnection: 'Check credentials and bot API',
        testing: 'Checking Feishu…',
        testOk: 'Credentials and bot API OK: {name}',
        testOkNoName: 'Credentials and bot API OK',
        testHint: 'Checks the saved credentials and bot profile API. It does not verify the long connection, event subscriptions or messaging.',
        testInactive: 'Credentials accepted, but the bot is not activated. Check app publication and availability.',
        testIpList: 'The app uses an IP allowlist. Keep this machine’s outbound IP on it.',
        saveAppFirst: 'Save the app credentials before saving other settings.',
        refreshFail: 'Saved, but could not refresh settings. Retry loading before making more changes.',
        testFail: 'Connection failed: {reason}',
        whoamiHint: 'You can also enter open_id values manually. DM the bot /dsh whoami to find yours; /dsh whoami bind can claim an empty allowlist on first use.',
        userScanButton: 'Scan to authorize yourself',
        userScanIntro: 'Scan to join the current bot’s user allowlist without copying an open_id. Confirm with a Feishu or Lark account that can manage this app.',
        userScanSaveFirst: 'Save app credentials and allowlist edits before scanning to authorize yourself.',
        userScanSaving: 'Verifying your identity and saving authorization…',
        userScanDone: 'The scanning user is authorized. The saved allowlist is active.',
        userScanUnconfirmed: 'This scan’s authorization could not be confirmed. Refresh settings and retry.',
        userScanChatHint: 'Chat restrictions are enabled. Add the relevant DM or group chat_id to the chat allowlist before use.',
        allowedOpenIds: 'Allowed user open_id values',
        allowedOpenIdsPlaceholder: 'ou_xxxxxxxx, one per line',
        allowedChatIds: 'Restrict to chat_id values (optional)',
        allowedChatIdsHint: 'Empty means every allowlisted user may DM the bot. Once set, only these chats are accepted, including the DM you keep using.',
        workspaceRoots: 'Allowed working directories',
        workspaceRootsPlaceholder: '/Users/you/dev/my-project\n~/work/another-project',
        workspaceRootsHint: 'In Feishu, /dsh dirs only lists projects under these roots and /dsh new can only start there.',
        addCurrent: 'Add current project',
        selectDirectory: 'Choose another directory…',
        directoryChoices: 'Select projects Feishu may access',
        directorySearch: 'Search project names or paths',
        directorySelected: 'Selected only',
        directoryCount: '{n} of {total} projects selected',
        directoryEmpty: 'No projects yet. Choose another directory or enter a path manually.',
        directoryNoMatch: 'No matching projects. Try another name or path.',
        directoryNoSelected: 'No projects selected. Turn off the filter to grant access.',
        directoryClear: 'Clear search',
        directoryGrantHint: 'Selected directories are granted only after Save settings. The picker reuses existing workspaces or registers a new folder as a DSH workspace.',
        manualDirectories: 'Edit directory paths manually',
        directoryPickerMissing: 'The directory picker is not loaded. Select a known project or enter its path.',
        directoryResolveFailed: 'The selected workspace path is unavailable. Retry or enter the path manually.',
        defaultNotify: 'Default completion notices for new chats',
        notifyWatched: 'Selected or submitted sessions',
        notifyAll: 'All sessions in allowed directories',
        notifyOff: 'Notifications off',
        notifyHint: 'New bindings receive task status and completed answers for the scope selected above. The factory default is all sessions in allowed directories, including Web-started tasks. Existing chats keep their settings; DM the bot /dsh notify all to enable all-session notices now. Turning notices off stops new automatic cards; existing active cards keep updating.',
        pushTest: 'Test message delivery',
        pushTarget: 'Test message recipient',
        pushUser: 'Direct message',
        pushChat: 'Chat',
        pushEmpty: 'Save an allowlisted user or chat first',
        pushHint: 'Send a separate test message to the selected recipient to check delivery. Existing subscriptions stay as configured.',
        pushSaveFirst: 'Save the app credentials and user/chat allowlists before sending a test message.',
        pushSend: 'Send test message',
        pushSending: 'Sending test message…',
        pushSent: 'Feishu accepted the test message for {target}. Check the corresponding chat.',
        pushReceipt: 'Message receipt: {id}',
        pushFailed: 'Test message delivery was not confirmed: {reason}. Retrying keeps the same message identifier.',
        pushMissingReceipt: 'No message receipt was returned',
        quoteHint: 'Quote a task receipt or completion notice and reply to continue its session. In groups, quote the message and @bot with plain text; other group prompts use @bot /dsh ask.',
        menuInstall: 'Install / update Feishu command menu',
        menuInstalling: 'Updating command menu…',
        menuSaved: 'Menu configuration submitted. Check the menu event, card.action.trigger long-connection callback and publication in the developer console, then reopen the bot DM.',
        menuHint: 'Choose the commands to display, save settings, then update the menu and publish a version in the developer console. Updating replaces this app’s bot menu and configures menu events and card callbacks.',
        menuChoose: 'Commands to display',
        menuCount: '{commands} commands selected · Menu nodes {nodes} / {max}',
        menuLimitHint: 'Groups count toward the 10-node limit. A group with one selected command becomes a top-level item.',
        menuOverLimit: 'This menu has {nodes} nodes; the limit is {max}. Deselect commands before saving.',
        menuInvalidSelection: 'The selection contains invalid or duplicate commands. Restore defaults and choose again.',
        menuUnavailable: 'Menu options have not loaded. Reload settings to retry.',
        menuDefaults: 'Restore default menu', menuClear: 'Deselect all',
        menuPreview: 'Menu structure preview',
        menuEmpty: 'No commands selected. Updating will turn off the Feishu command menu.',
        menuSaveFirst: 'Menu choices are unsaved. Select “Save settings” before updating the Feishu menu.',
        menuSaveNext: 'Menu choices saved. Install / update the menu, then publish an app version in the developer console.',
        menuVisibility: 'Menu choices control visibility. Typed commands keep their existing permission checks.',
        menuCredentials: 'Save the app credentials before updating its command menu.',
        menuFailed: 'Menu update is incomplete: {steps}. {hint}',
        menuInvalidParameters: 'Feishu rejected the configuration parameters. Menus support at most 10 total nodes, including parents and children. Check node counts, names, hierarchy and field formats, or configure application.bot.menu_v6, the card.action.trigger long-connection callback and menu in the developer console, then publish.',
        menuPermission: 'Grant application:application:patch in the developer console and retry, or configure the menu, long-connection events and callbacks manually, then publish.',
        menuRetry: 'Check the error code and developer console configuration, then retry. Manual setup requires the application.bot.menu_v6 event, the card.action.trigger long-connection callback and a published version.',
        menuEventStep: 'Event subscription', menuConfigStep: 'Menu configuration', menuSkipped: 'Not attempted',
        includeResult: 'Include the answer in completion notices',
        includeResultHint: 'Controls answer previews, full answers and Markdown downloads. Turn off to read answers in DSH.',
        includeArtifacts: 'Return final task artifacts',
        includeArtifactsHint: 'Off by default. Send explicitly delivered images and files from allowed directories to Feishu. This is independent of answer previews.',
        artifactDefaultOff: 'Off by default',
        advancedHint: 'Adjust input length, answer previews and record retention. Defaults suit most tasks.',
        maxPromptChars: 'Task text limit (characters)',
        maxPromptCharsHint: '100–20,000; default 12,000. Longer incoming prompts are ignored.',
        maxReplyChars: 'Answer preview limit (characters)',
        maxReplyCharsHint: '1,000–6,000; default 4,000. Full answers are not truncated.',
        maxMessageAgeMinutes: 'Message validity (minutes)',
        maxMessageAgeMinutesHint: '1–1,440; default 30. Older Feishu events are rejected.',
        retentionDays: 'Record retention (days)',
        retentionDaysHint: '1–90; default 7. Cleans processed messages and quoted-message mappings.',
        invalidNumber: 'Enter an integer between {min} and {max} for “{name}”.',
        unsavedChanges: 'Unsaved changes',
        savedState: 'Settings saved',
        setupSummary: 'App binding and connection checks',
        notifyFailures: 'Also notify failures and aborts',
        enabled: 'Enable the Feishu bot',
        enabledHint: 'App ID and App Secret enable the connection. Add at least one allowlisted user before the bot can execute commands.',
        save: 'Save settings',
        saving: 'Saving…',
        savedHint: 'Settings saved, reloaded and applied.',
        savedCurrent: 'Settings match the active configuration and are applied.',
        savedPending: 'Settings saved; application is awaiting verification. Retry loading.',
        noChanges: 'No changes to save.',
        defaultPermissionMode: 'Permission mode for new Feishu sessions',
        permissionInherit: 'Use the DSH default',
        permissionHint: 'Applies to sessions created from Feishu from now on. Send /dsh mode in Feishu to inspect or switch an existing session.',
        permissionUnavailable: 'The DSH permission service is not ready. Refresh later.',
        loadFail: 'Could not load settings',
        retry: 'Retry',
        loading: 'Loading settings…',
        missingSecret: 'No App Secret stored yet',
        counts: 'bindings {b} · sessions {s} · queued {m}',
        lastError: 'Last error: {message}',
        logsTitle: 'Log output',
        logsHint: 'Feishu plugin logs from this run. Keeps up to {n} entries, newest first.',
        logsLive: 'Refreshes every 3s', logsPaused: 'Refresh paused',
        logsPause: 'Pause', logsResume: 'Resume', logsRefresh: 'Refresh logs',
        logsCopy: 'Copy logs', logsCopied: 'Copied', logsCopyFailed: 'Copy failed. Select the log text and copy it manually.',
        logsLevel: 'Log level', logsAll: 'All levels',
        logsDebug: 'Debug', logsInfo: 'Info', logsWarn: 'Warning', logsError: 'Error',
        logsSearch: 'Search logs', logsCount: '{n} / {total} entries',
        logsEmpty: 'No logs yet. Connection and runtime events will appear here.',
        logsNoMatch: 'No matching logs. Change the level or search term.', logsReset: 'Reset filters',
        logsLoading: 'Loading logs…', logsFailed: 'Could not load logs. Previous entries are kept; refresh to retry.',
        logsInitialFailed: 'Could not load logs. Refresh to retry.', logsNotLoaded: 'Logs have not loaded yet. Select “Refresh logs” to retry.',
        logsUnavailable: 'Log service unavailable. Reload the Feishu plugin and retry.',
      },
    }

    const pick = key => (key === 'en' ? TEXT.en : TEXT.zh)
    const fill = (template, values) =>
      String(template).replace(/\{(\w+)\}/g, (_, name) => (values?.[name] ?? ''))

    /* ─────────────────────── host bridge ─────────────────────── */

    const ROUTE = (name, base) => {
      // `base` comes from slot props; a host that passes undefined must not crash the card.
      try {
        return new URL(`api/dsh-feishu-bot/${name}`, base ?? document.baseURI).toString()
      } catch {
        return `api/dsh-feishu-bot/${name}`
      }
    }

    async function call(name, body, base, timeout = 20_000) {
      const response = await fetch(ROUTE(name, base), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
        signal: AbortSignal.timeout(timeout),
      })
      let payload
      try {
        payload = await response.json()
      } catch {
        throw new Error(`HTTP ${response.status}`)
      }
      if (!response.ok || !payload?.ok) throw new Error(payload?.message ?? `HTTP ${response.status}`)
      return payload.value
    }

    /* ─────────────────────────── styles ─────────────────────────── */

    const css = {
      panel: {
        height: '100%', minHeight: 0, minWidth: 0, width: '100%',
        overflowY: 'auto', boxSizing: 'border-box',
        padding: 'clamp(16px, 3vw, 32px)',
        paddingTop: 'calc(clamp(16px, 3vw, 32px) + var(--dsh-frame-top-clearance, 0px))',
        background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)',
      },
      panelContent: { width: '100%', maxWidth: 960, margin: '0 auto', minWidth: 0 },
      panelBody: {
        display: 'flex', flexDirection: 'column', gap: 20,
        minWidth: 0, fontSize: 13, lineHeight: 1.55,
      },
      backButton: {
        display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 20,
        border: 0, padding: '4px 0', background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)', font: 'inherit', fontSize: 13, cursor: 'pointer',
      },
      card: {
        display: 'flex', flexDirection: 'column', gap: 14, padding: '18px 20px',
        minWidth: 0, borderRadius: 14,
        border: '1px solid var(--dsw-alias-border-l3)',
        background: 'var(--dsw-alias-settings-card-fill)', color: 'var(--dsw-alias-label-primary)',
        fontSize: 13, lineHeight: 1.55,
      },
      module: {
        minWidth: 0, borderRadius: 12,
        border: '1px solid var(--dsw-alias-border-l3)',
        background: 'var(--dsw-alias-settings-card-fill)',
      },
      moduleSummary: { padding: '14px 18px', cursor: 'pointer', color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' },
      moduleHeader: { display: 'inline-flex', flexDirection: 'column', gap: 4, width: 'calc(100% - 22px)', verticalAlign: 'top' },
      moduleTitle: { margin: 0, fontSize: 14, lineHeight: 1.5, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
      moduleBody: { display: 'flex', flexDirection: 'column', gap: 14, padding: '4px 18px 18px', minWidth: 0 },
      header: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
      title: { fontSize: 15, fontWeight: 600, margin: 0, letterSpacing: '.01em' },
      badge: (tone) => ({
        display: 'inline-flex', alignItems: 'center', gap: 6, padding: '2px 9px',
        borderRadius: 999, fontSize: 11, fontWeight: 500, border: '1px solid currentColor',
        color: tone === 'ok' ? 'var(--dsw-alias-state-success-primary)' : tone === 'warn' ? 'var(--dsw-alias-state-warn-primary)' : 'var(--dsw-alias-label-tertiary)',
        opacity: tone === 'muted' ? 0.8 : 1,
      }),
      dot: (tone) => ({
        width: 6, height: 6, borderRadius: 999,
        background: tone === 'ok' ? 'var(--dsw-alias-state-success-primary)' : tone === 'warn' ? 'var(--dsw-alias-state-warn-primary)' : 'var(--dsw-alias-label-tertiary)',
      }),
      stepTitle: { fontWeight: 600, fontSize: 13 },
      hint: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12, margin: 0, overflowWrap: 'anywhere' },
      row: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' },
      field: { display: 'flex', flexDirection: 'column', gap: 5, flex: '1 1 auto', minWidth: 0 },
      label: { fontSize: 12, fontWeight: 500, color: 'var(--dsw-alias-label-secondary)' },
      input: {
        font: 'inherit', padding: '7px 10px', borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l3)', background: 'var(--dsw-alias-bg-layer-1)',
        color: 'inherit', width: '100%', boxSizing: 'border-box',
      },
      textarea: { minHeight: 62, resize: 'vertical', fontFamily: 'inherit' },
      button: (primary) => ({
        font: 'inherit', fontWeight: 500, padding: '7px 14px', borderRadius: 8, cursor: 'pointer',
        maxWidth: '100%', overflowWrap: 'anywhere',
        border: '1px solid var(--dsw-alias-border-l3)',
        background: primary ? 'var(--dsw-alias-state-business-primary)' : 'transparent',
        color: primary ? 'var(--dsw-alias-label-primary-foreground)' : 'inherit',
      }),
      link: { color: 'var(--dsw-alias-state-business-primary)', fontSize: 12, textDecoration: 'none' },
      // A QR code needs a white quiet zone in either theme.
      qr: { background: '#fff', padding: 12, borderRadius: 12, lineHeight: 0, width: 176, height: 176 },
      qrWrap: { display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' },
      switchRow: { display: 'flex', gap: 10, alignItems: 'flex-start', cursor: 'pointer' },
      projectToolbar: { display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' },
      projectList: {
        maxHeight: 288, overflowY: 'auto', overscrollBehavior: 'contain',
        scrollbarGutter: 'stable', border: '1px solid var(--dsw-alias-border-l3)', borderRadius: 8,
      },
      projectRow: {
        display: 'flex', gap: 10, alignItems: 'center', padding: '9px 12px', minWidth: 0,
        cursor: 'pointer',
      },
      numberGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '16px 20px' },
      error: { color: 'var(--dsw-alias-state-error-primary)', fontSize: 12, margin: 0, overflowWrap: 'anywhere' },
      ok: { color: 'var(--dsw-alias-state-success-primary)', fontSize: 12, margin: 0, overflowWrap: 'anywhere' },
      footer: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' },
    }

    const lines = value =>
      String(value ?? '')
        .split(/[\n,，;；]/)
        .map(item => item.trim())
        .filter(Boolean)

    const numericSettings = [
      { key: 'maxPromptChars', min: 100, max: 20000, initial: 12000 },
      { key: 'maxReplyChars', min: 1000, max: 6000, initial: 4000 },
      { key: 'maxMessageAgeMinutes', min: 1, max: 1440, initial: 30 },
      { key: 'retentionDays', min: 1, max: 90, initial: 7 },
    ]

    /* ───────────────────────── components ───────────────────────── */

    function Switch(props) {
      return h(
        'label',
        { style: css.switchRow, title: props.title },
        h('input', { type: 'checkbox', checked: Boolean(props.checked), disabled: props.disabled, onChange: e => props.onChange(e.target.checked) }),
        h(
          'span',
          null,
          h('div', { style: { fontSize: 13 } }, props.label),
          props.hint ? h('div', { style: css.hint }, props.hint) : null,
        ),
      )
    }

    function DirectoryGrants(props) {
      const { t } = props
      const [open, setOpen] = React.useState(false)
      const [picked, setPicked] = React.useState([])
      const [query, setQuery] = React.useState('')
      const [selectedOnly, setSelectedOnly] = React.useState(false)
      const [error, setError] = React.useState('')
      const anchorRef = React.useRef(null)
      const lifecycle = React.useRef({ alive: true, disabled: props.disabled, generation: 0 })
      if (props.disabled && !lifecycle.current.disabled) lifecycle.current.generation += 1
      lifecycle.current.disabled = props.disabled
      const pickGeneration = lifecycle.current.generation
      React.useEffect(() => {
        lifecycle.current.alive = true
        return () => { lifecycle.current.alive = false }
      }, [])
      React.useEffect(() => { if (props.disabled) setOpen(false) }, [props.disabled])
      const selected = [...new Set(lines(props.value))]
      const choices = new Map()
      for (const choice of props.choices) choices.set(choice.path, choice.name)
      for (const path of [...picked, ...selected]) if (!choices.has(path)) choices.set(path, path.split(/[\\/]/).filter(Boolean).at(-1) || path)
      const choose = workspaceId => {
        setOpen(false)
        if (!lifecycle.current.alive || lifecycle.current.disabled || lifecycle.current.generation !== pickGeneration) return
        const path = props.resolveDirectory?.(workspaceId)
        if (!path) { setError(t.directoryResolveFailed); return }
        setError('')
        setPicked(current => [...new Set([...current, path])])
        setQuery('')
        props.onChange([...new Set([...selected, path])].join('\n'))
      }
      const needle = query.trim().toLocaleLowerCase()
      const visible = [...choices].filter(([path, name]) =>
        (!selectedOnly || selected.includes(path)) && (!needle || `${name}\n${path}`.toLocaleLowerCase().includes(needle)))
      const empty = !choices.size ? t.directoryEmpty : selectedOnly && !selected.length ? t.directoryNoSelected : t.directoryNoMatch
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
        h('div', { style: { ...css.header, justifyContent: 'space-between' } },
          h('div', { style: css.label }, t.directoryChoices),
          h('span', { style: css.hint, role: 'status', 'aria-live': 'polite' }, fill(t.directoryCount, { n: selected.length, total: choices.size }))),
        h('div', { style: css.projectToolbar },
          h('input', { type: 'search', 'aria-label': t.directorySearch, placeholder: t.directorySearch,
            style: { ...css.input, flex: '1 1 200px', width: 'auto', minWidth: 0 }, value: query,
            disabled: props.disabled, onChange: event => setQuery(event.target.value) }),
          query ? h('button', { type: 'button', style: css.button(false), disabled: props.disabled, onClick: () => setQuery('') }, t.directoryClear) : null,
          h('label', { style: { ...css.switchRow, alignItems: 'center', flexShrink: 0 } },
            h('input', { type: 'checkbox', checked: selectedOnly, disabled: props.disabled, onChange: event => setSelectedOnly(event.target.checked) }),
            h('span', { style: css.label }, t.directorySelected))),
        h('div', { style: css.projectList, role: 'group', 'aria-label': t.directoryChoices, tabIndex: 0 },
          visible.length ? visible.map(([path, name], index) => h('label', {
            key: path, style: { ...css.projectRow,
              ...(index ? { borderTop: '1px solid var(--dsw-alias-border-l3)' } : {}),
              background: selected.includes(path) ? 'var(--dsw-alias-bg-layer-2)' : 'transparent' },
          },
          h('input', { type: 'checkbox', checked: selected.includes(path), disabled: props.disabled,
            onChange: event => props.onChange((event.target.checked ? [...new Set([...selected, path])] : selected.filter(item => item !== path)).join('\n')) }),
          h('span', { style: { minWidth: 0, overflowWrap: 'anywhere' } },
            h('span', { style: { display: 'block', fontWeight: 500 } }, name),
            h('span', { style: css.hint }, path))))
          : h('p', { style: { ...css.hint, padding: '12px', margin: 0 }, role: 'status' }, empty)),
        h('div', null, h('button', { type: 'button', ref: anchorRef, style: css.button(false),
          disabled: props.disabled || typeof props.renderFactorySlot !== 'function',
          'aria-haspopup': 'menu', 'aria-expanded': open,
          onClick: () => { setError(''); setOpen(current => !current) },
        }, t.selectDirectory)),
        props.disabled ? null : typeof props.renderFactorySlot === 'function'
          ? props.renderFactorySlot('workspace.picker', { open, anchorRef, onPick: choose, onClose: () => setOpen(false) }, { fallback: h('p', { style: css.hint }, t.directoryPickerMissing) })
          : h('p', { style: css.hint }, t.directoryPickerMissing),
        h('p', { style: css.hint }, t.directoryGrantHint),
        error ? h('p', { style: css.error, role: 'alert' }, error) : null)
    }

    function useSettings(base) {
      const [state, setState] = React.useState({ status: 'loading', data: null, error: '' })
      const load = React.useCallback(async expected => {
        setState(current => ({ ...current, status: current.data ? 'stale' : 'loading' }))
        try {
          let failure
          for (let attempt = 0; attempt < (expected?.revision ? 10 : 1); attempt++) {
            try {
              const data = await call('describe', {}, base, expected ? 2000 : 20_000)
              if (!expected?.revision || (data.application?.revision === expected.revision &&
                  (expected.changed === false || data.application.instanceId !== expected.previousInstanceId))) {
                setState({ status: 'ready', data, error: '' })
                return data
              }
              failure = new Error('Settings read-back pending')
            } catch (error) { failure = error }
            if (attempt < 9 && expected?.revision) await new Promise(resolve => setTimeout(resolve, 300))
          }
          throw failure
        } catch (error) {
          setState(current => ({ ...current, status: 'error', error: String(error.message ?? error) }))
          return null
        }
      }, [base])
      React.useEffect(() => { void load() }, [load])
      return { ...state, reload: load }
    }

    function useT(hostLocale) {
      const [locale, setLocale] = React.useState(hostLocale)
      React.useEffect(() => { setLocale(hostLocale) }, [hostLocale])
      return pick(locale)
    }

    function Banner(props) {
      const style = props.tone === 'error' ? css.error : props.tone === 'warn' ? { ...css.hint, color: 'var(--dsw-alias-state-warn-primary)' } : css.ok
      return h('p', { style, role: 'status' }, props.message)
    }

    function QrPanel(props) {
      const t = props.t
      const user = props.purpose === 'user'
      const setup = props.setup?.domain === props.domain && (props.setup.purpose ?? 'app') === (user ? 'user' : 'app') &&
        (!user || props.setup.appId === props.appId) ? props.setup : { state: 'idle' }
      const [pending, setPending] = React.useState(['waiting', 'scanning', 'saving'].includes(setup.state) ? setup : null)
      const [expireIn, setExpireIn] = React.useState(setup.expireIn ?? 0)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const [bound, setBound] = React.useState(null)
      const active = Boolean(pending) || busy
      React.useEffect(() => {
        props.onActiveChange?.(active)
      }, [active, props.onActiveChange])

      // Keep the poll loop mounted on the scan, not on every parent render: `t` and
      // the callbacks change identity, and re-running the effect would restart the
      // expiry window each time the settings card re-renders.
      const latest = React.useRef({ t, base: props.base, onBound: props.onBound })
      latest.current = { t, base: props.base, onBound: props.onBound, user }
      const sessionId = pending?.sessionId

      React.useEffect(() => {
        if (sessionId === undefined) return undefined
        let alive = true
        let inFlight = false
        let processing = ['scanning', 'saving'].includes(pending.state)
        const deadline = Date.now() + Math.max(0, pending.expireIn ?? 600) * 1000
        const timer = setInterval(async () => {
          if (!alive || inFlight) return
          const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
          setExpireIn(remaining)
          if (remaining === 0 && !processing) {
            alive = false
            clearInterval(timer)
            setPending(null)
            setError(latest.current.t.scanExpired)
            return
          }
          inFlight = true
          try {
            const next = await call('scan/status', {}, latest.current.base)
            if (!alive) return
            if (latest.current.user && next.sessionId && next.sessionId !== sessionId) {
              alive = false
              clearInterval(timer)
              setPending(null)
              setError(latest.current.t.userScanUnconfirmed)
            } else if (next.state === 'bound' || next.state === 'idle') {
              // A reload loses the in-memory scan. User authorization is only
              // successful when the status still identifies this target and its
              // durable scan receipt can be read back.
              if (latest.current.user && (next.appId !== undefined && next.appId !== props.appId ||
                  next.domain !== undefined && next.domain !== props.domain ||
                  !next.receipt)) {
                alive = false
                clearInterval(timer)
                setPending(null)
                setError(latest.current.t.userScanUnconfirmed)
                return
              }
              alive = false
              clearInterval(timer)
              setPending(null)
              try {
                if (latest.current.user) await latest.current.onBound(pending, next.receipt)
                else await latest.current.onBound?.(next.receipt)
                setBound(next)
              } catch (bindError) {
                setError(String(bindError.message ?? bindError))
              }
            } else if (next.state === 'scanning' || next.state === 'saving') {
              processing = true
              setPending(current => current ? { ...current, state: next.state } : null)
            } else if (next.state === 'failed' || next.state === 'cancelled') {
              alive = false
              clearInterval(timer)
              setPending(null)
              if (next.state !== 'cancelled') setError(next.error || latest.current.t.scanExpired)
            }
          } catch (pollError) {
            if (!alive) setError(String(pollError.message ?? pollError))
            // A transient poll failure is retried until the QR code expires.
          } finally {
            inFlight = false
          }
        }, 2000)
        return () => { alive = false; clearInterval(timer) }
      }, [sessionId])

      const start = async () => {
        if (busy || props.disabled) return
        setBusy(true)
        setError('')
        setBound(null)
        try {
          const next = await call('scan/start', { domain: props.domain,
            ...(user ? { purpose: 'user', appId: props.appId } : {}) }, props.base)
          setPending(next)
          setExpireIn(next.expireIn ?? 0)
        } catch (scanError) {
          setError(String(scanError.message ?? scanError))
        } finally {
          setBusy(false)
        }
      }

      const cancel = async () => {
        setBusy(true)
        try {
          const next = await call('scan/cancel', {}, props.base)
          if (next.state === 'saving') setPending(current => current ? { ...current, state: 'saving' } : null)
          else setPending(null)
        } catch (cancelError) {
          setError(String(cancelError.message ?? cancelError))
        } finally {
          setBusy(false)
        }
      }

      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
        h('p', { style: css.hint }, user ? t.userScanIntro : t.scanIntro),
        user && props.disabled && !active ? h('p', { style: css.hint }, t.userScanSaveFirst) : null,
        user && props.chatRestricted ? h('p', { style: css.hint }, t.userScanChatHint) : null,
        pending
          ? h(
            'div',
            { style: css.qrWrap },
            h('div', { style: css.qr }, h(QrCode, { svg: pending.svg, size: 152, fallback: t.scanButton })),
            h(
              'div',
              { style: { display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 260 } },
              h('div', { style: css.hint, role: 'status', 'aria-live': 'polite' },
                ['scanning', 'saving'].includes(pending.state) ? t.userScanSaving : fill(t.scanWaiting, { n: expireIn })),
              h('a', { href: pending.url, target: '_blank', rel: 'noreferrer noopener', style: css.link }, t.openLink),
              h('button', { type: 'button', style: css.button(false), disabled: busy || pending.state === 'saving', onClick: cancel }, t.scanCancel),
            ),
          )
          : h(
            'div',
            { style: css.row },
            h('button', { type: 'button', style: css.button(true), disabled: busy || props.disabled, onClick: start },
              busy ? t.testing : (bound ? t.scanAgain : user ? t.userScanButton : t.scanButton)),
          ),
        bound ? h(Banner, { tone: 'ok', message: user ? t.userScanDone : t.scanDone }) : null,
        error ? h(Banner, { tone: 'error', message: error }) : null,
      )
    }

    /**
     * Renders the QR code the Host generated (`qrcode.toString` → inline SVG).
     * The browser never encodes the registration URL itself, and nothing is
     * fetched from a third party, so the symbol cannot silently rot.
     */
    function QrCode(props) {
      if (!props.svg) {
        return React.createElement('div', {
          style: { ...css.hint, width: props.size ?? 168, height: props.size ?? 168, display: 'grid', placeItems: 'center' },
        }, props.fallback ?? '…')
      }
      return React.createElement('div', {
        style: { width: props.size ?? 168, height: props.size ?? 168, lineHeight: 0 },
        // The SVG comes from the Host's own qrcode encoder and contains no script.
        dangerouslySetInnerHTML: { __html: props.svg },
      })
    }

    /* ───────────────────────── settings card ───────────────────────── */

    function TestMessage(props) {
      const { t, config } = props
      const [selected, setSelected] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [result, setResult] = React.useState(null)
      const inFlight = React.useRef(false)
      const request = React.useRef(null)
      const receiveIdType = config.allowedChatIds?.length ? 'chat_id' : 'open_id'
      const choices = [...new Set((receiveIdType === 'chat_id' ? config.allowedChatIds : config.allowedOpenIds) ?? [])]
      const receiveId = choices.includes(selected) ? selected : choices[0] ?? ''
      const context = JSON.stringify([config.appId, config.domain, config.appSecretRef, receiveIdType, receiveId])
      const unavailable = props.disabled || !receiveId || !config.allowedOpenIds?.length
      const visibleResult = result?.context === context ? result : null

      const send = async () => {
        if (unavailable || inFlight.current) return
        inFlight.current = true
        setBusy(true)
        props.onBusyChange(true)
        setResult(null)
        if (request.current?.context !== context) {
          request.current = { context, id: globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}` }
        }
        try {
          const response = await call('message/test', { receiveIdType, receiveId, requestId: request.current.id }, props.base)
          if (typeof response?.messageId !== 'string' || !response.messageId) throw new Error(t.pushMissingReceipt)
          setResult({ context, tone: 'ok', text: fill(t.pushSent, { target: receiveId }), messageId: response.messageId })
          request.current = null
        } catch (error) {
          setResult({ context, tone: 'error', text: fill(t.pushFailed, { reason: String(error.message ?? error) }) })
        } finally {
          inFlight.current = false
          setBusy(false)
          props.onBusyChange(false)
        }
      }

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 9, padding: 14, marginTop: 2,
        border: '1px solid var(--dsw-alias-border-l3)', borderRadius: 10, background: 'var(--dsw-alias-bg-layer-1)' } },
        h('div', { style: css.stepTitle }, t.pushTest),
        h('p', { style: css.hint }, t.pushHint),
        h('div', { style: css.row },
          h('label', { style: { ...css.field, flex: '1 1 240px' } },
            h('span', { style: css.label }, t.pushTarget),
            h('select', { style: css.input, value: receiveId, disabled: busy || unavailable,
              onChange: event => { setSelected(event.target.value); setResult(null) } },
              !choices.length ? h('option', { value: '' }, t.pushEmpty) : null,
              ...choices.map(id => h('option', { key: id, value: id }, `${receiveIdType === 'open_id' ? t.pushUser : t.pushChat} · ${id}`)))),
          h('button', { type: 'button', style: css.button(false), disabled: busy || unavailable,
            'aria-busy': busy, onClick: send }, busy ? t.pushSending : t.pushSend)),
        props.needsSave || !choices.length || !config.allowedOpenIds?.length ? h('p', { style: css.hint }, t.pushSaveFirst) : null,
        visibleResult ? h('div', { role: visibleResult.tone === 'error' ? 'alert' : 'status', 'aria-live': 'polite' },
          h('p', { style: visibleResult.tone === 'error' ? css.error : css.ok }, visibleResult.text),
          visibleResult.messageId ? h('p', { style: { ...css.hint, marginTop: 4 } }, fill(t.pushReceipt, { id: visibleResult.messageId })) : null) : null)
    }

    function LogOutput({ t, base, defaultOpen = false }) {
      const [snapshot, setSnapshot] = React.useState(null)
      const [loading, setLoading] = React.useState(true)
      const [error, setError] = React.useState('')
      const [paused, setPaused] = React.useState(false)
      const [level, setLevel] = React.useState('all')
      const [query, setQuery] = React.useState('')
      const [copyState, setCopyState] = React.useState('')
      const [revision, setRevision] = React.useState(0)
      const manual = React.useRef(false)

      React.useEffect(() => {
        if (paused && !manual.current) { setLoading(false); return }
        manual.current = false
        let alive = true
        let inFlight = false
        const load = async () => {
          if (!alive || inFlight) return
          inFlight = true
          setLoading(true)
          try {
            const next = await call('logs', {}, base, 10_000)
            if (alive) { setSnapshot(next); setError('') }
          } catch {
            if (alive) setError('load')
          } finally {
            inFlight = false
            if (alive) setLoading(false)
          }
        }
        void load()
        const timer = paused ? null : setInterval(() => {
          if (document.visibilityState !== 'hidden') return load()
        }, 3000)
        return () => { alive = false; if (timer !== null) clearInterval(timer) }
      }, [base, paused, revision])

      const entries = snapshot?.entries ?? []
      const search = query.trim().toLocaleLowerCase()
      const visible = entries.filter(entry => (level === 'all' || entry.level === level) && entry.message.toLocaleLowerCase().includes(search)).slice().reverse()
      const time = value => new Intl.DateTimeFormat(t === TEXT.en ? 'en-GB' : 'zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(value)
      const labels = { debug: t.logsDebug, info: t.logsInfo, warn: t.logsWarn, error: t.logsError }
      const copy = async () => {
        try {
          await navigator.clipboard.writeText(visible.map(entry => `[${time(entry.time)}] ${entry.level.toUpperCase()} ${entry.message}`).join('\n'))
          setCopyState('ok')
        } catch { setCopyState('error') }
      }
      const reset = () => { setLevel('all'); setQuery(''); setCopyState('') }
      return h(SettingsModule, { title: t.logsTitle, defaultOpen, reveal: defaultOpen ? 1 : 0,
        description: paused ? t.logsPaused : t.logsLive,
        status: error || snapshot?.available === false ? t.reviewModule : null },
        h('p', { style: css.hint }, fill(t.logsHint, { n: snapshot?.capacity ?? 500 })),
        h('div', { style: css.row },
          h('label', { style: { ...css.field, flex: '0 1 140px' } },
            h('span', { style: css.label }, t.logsLevel),
            h('select', { style: css.input, value: level, onChange: event => { setLevel(event.target.value); setCopyState('') } },
              h('option', { value: 'all' }, t.logsAll),
              ...Object.entries(labels).map(([value, label]) => h('option', { key: value, value }, label)))),
          h('label', { style: { ...css.field, flex: '1 1 200px' } },
            h('span', { style: css.label }, t.logsSearch),
            h('input', { type: 'search', style: css.input, placeholder: t.logsSearch, value: query, onChange: event => { setQuery(event.target.value); setCopyState('') } })),
          h('button', { type: 'button', style: css.button(false), onClick: () => setPaused(value => !value) }, paused ? t.logsResume : t.logsPause),
          h('button', { type: 'button', style: css.button(false), disabled: loading, 'aria-busy': loading,
            onClick: () => { manual.current = true; setRevision(value => value + 1) } }, t.logsRefresh),
          h('button', { type: 'button', style: css.button(false), disabled: !visible.length, onClick: copy }, t.logsCopy)),
        copyState === 'ok' ? h('p', { role: 'status', style: css.ok }, t.logsCopied) : null,
        error || snapshot?.available === false ? h('p', { role: 'alert', style: css.error }, error ? snapshot ? t.logsFailed : t.logsInitialFailed : t.logsUnavailable) : null,
        copyState === 'error' ? h('p', { role: 'alert', style: css.error }, t.logsCopyFailed) : null,
        h('div', { role: 'log', 'aria-label': t.logsTitle, 'aria-live': 'off', tabIndex: 0,
          style: { minHeight: 160, maxHeight: 360, overflowY: 'auto', overscrollBehavior: 'contain', border: '1px solid var(--dsw-alias-border-l3)', borderRadius: 8,
            background: 'var(--dsw-alias-bg-layer-1)', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 12, lineHeight: 1.7 } },
          visible.length ? visible.map(entry => h('div', { key: entry.id, style: { display: 'flex', flexWrap: 'wrap', columnGap: 10, padding: '7px 12px', borderBottom: '1px solid var(--dsw-alias-border-l3)' } },
            h('span', { style: { color: 'var(--dsw-alias-label-tertiary)', fontVariantNumeric: 'tabular-nums' } }, time(entry.time)),
            h('span', { style: { width: '5ch', fontWeight: 600, color: entry.level === 'error' ? 'var(--dsw-alias-state-error-primary)' : entry.level === 'warn' ? 'var(--dsw-alias-state-warn-primary)' : 'var(--dsw-alias-label-secondary)' } }, entry.level.toUpperCase()),
            h('span', { style: { flex: '1 1 200px', minWidth: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, entry.message)))
            : h('p', { style: { ...css.hint, padding: '24px 16px' } }, !snapshot || snapshot.available === false ? loading ? t.logsLoading : t.logsNotLoaded : entries.length ? t.logsNoMatch : t.logsEmpty)),
        h('div', { style: { ...css.header, justifyContent: 'space-between' } },
          h('span', { style: css.hint, role: 'status' }, fill(t.logsCount, { n: visible.length, total: entries.length })),
          level !== 'all' || query ? h('button', { type: 'button', style: { ...css.button(false), padding: '3px 10px' }, onClick: reset }, t.logsReset) : null))
    }

    function menuLayout(catalog, value) {
      const keys = Array.isArray(value) ? value : []
      const selected = new Set(keys)
      const options = catalog?.options ?? []
      const groups = (catalog?.groups ?? []).map(group => ({ ...group,
        selected: options.filter(item => item.group === group.id && selected.has(item.key)),
      })).filter(group => group.selected.length)
      return {
        groups, count: groups.reduce((count, group) => count + group.selected.length + (group.selected.length > 1 ? 1 : 0), 0),
        invalid: !Array.isArray(value) || selected.size !== keys.length || keys.some(key => !options.some(item => item.key === key)),
      }
    }

    function MenuChoices({ t, catalog, value, layout, error, dirty, disabled, onChange }) {
      const label = item => item.i18n_name?.[t === TEXT.en ? 'en_us' : 'zh_cn'] ?? item.default_name
      const selected = new Set(Array.isArray(value) ? value : [])
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
        h('div', { style: { ...css.header, justifyContent: 'space-between' } },
          h('span', { style: css.label }, t.menuChoose),
          h('span', { role: 'status', 'aria-live': 'polite', style: error ? css.error : css.hint },
            fill(t.menuCount, { commands: selected.size, nodes: layout.count, max: catalog.maxNodes }))),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))', gap: 10 } },
          ...catalog.groups.map(group => h('fieldset', { key: group.id, disabled,
            style: { margin: 0, padding: '10px 12px 12px', minWidth: 0, border: '1px solid var(--dsw-alias-border-l3)', borderRadius: 8 } },
            h('legend', { style: { ...css.label, padding: '0 4px' } }, label(group)),
            ...catalog.options.filter(item => item.group === group.id).map(item => h('label', { key: item.key,
              style: { ...css.switchRow, padding: '7px 0' } },
              h('input', { type: 'checkbox', checked: selected.has(item.key), disabled,
                onChange: event => {
                  const next = new Set(selected)
                  if (event.target.checked) next.add(item.key)
                  else next.delete(item.key)
                  onChange(catalog.options.filter(option => next.has(option.key)).map(option => option.key))
                } }),
              h('span', { style: { minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 } },
                h('span', null, label(item)),
                h('code', { style: { ...css.hint, fontSize: 11 } }, item.command))))))),
        h('div', { style: css.row },
          h('button', { type: 'button', style: css.button(false), disabled,
            onClick: () => onChange([...catalog.defaultCommands]) }, t.menuDefaults),
          h('button', { type: 'button', style: css.button(false), disabled: disabled || !selected.size,
            onClick: () => onChange([]) }, t.menuClear)),
        h('p', { style: css.hint }, t.menuLimitHint),
        error ? h('p', { role: 'alert', style: css.error }, error) : null,
        h('section', { 'aria-label': t.menuPreview, style: { border: '1px solid var(--dsw-alias-border-l3)', borderRadius: 8,
          background: 'var(--dsw-alias-bg-layer-1)', padding: 12 } },
          h('div', { style: css.label }, t.menuPreview),
          layout.groups.length ? h('div', { style: { display: 'flex', gap: '12px 24px', flexWrap: 'wrap', marginTop: 8 } },
            ...layout.groups.map(group => h('div', { key: group.id, style: { minWidth: 0 } },
              h('span', { style: { fontWeight: 500 } }, label(group.selected.length === 1 ? group.selected[0] : group)),
              group.selected.length > 1 ? h('ul', { style: { margin: '4px 0 0', paddingLeft: 18, color: 'var(--dsw-alias-label-secondary)' } },
                ...group.selected.map(item => h('li', { key: item.key }, label(item)))) : null)))
            : h('p', { role: 'status', style: { ...css.hint, marginTop: 8 } }, t.menuEmpty)),
        dirty ? h('p', { role: 'status', style: css.hint }, t.menuSaveFirst) : null,
        h('p', { style: css.hint }, t.menuVisibility))
    }

    function SettingsModule({ title, description, defaultOpen = false, active = false, reveal = 0, status, tone = 'warn', children }) {
      const [open, setOpen] = React.useState(defaultOpen || active)
      const ref = React.useRef(null)
      React.useEffect(() => { if (active || reveal) setOpen(true) }, [active, reveal])
      React.useEffect(() => {
        if (reveal) ref.current?.scrollIntoView?.({ behavior: 'auto', block: 'nearest' })
      }, [reveal])
      return h('section', { ref, style: css.module, 'aria-label': title, 'data-feishu-module': true },
        h('details', { open, onToggle: event => setOpen(event.currentTarget.open) },
          h('summary', { style: css.moduleSummary, onClick: event => { if (active) event.preventDefault() } },
            h('span', { style: css.moduleHeader },
              h('span', { style: { ...css.header, justifyContent: 'space-between' } },
                h('h2', { style: css.moduleTitle }, title),
                status ? h('span', { style: css.badge(tone) }, status) : null),
              description ? h('span', { style: css.hint }, description) : null)),
          // Native disclosure hides content without unmounting drafts, scans or picker state.
          h('div', { style: css.moduleBody }, children)))
    }

    function FeishuSettings(props) {
      const t = useT(props.locale)
      const containerStyle = props.view === 'panel' ? css.panelBody : css.card
      const { status, data, error, reload } = useSettings(props.base)
      // Only local edits live in state. Every refresh supplies the authoritative
      // saved values, so a binding can never be overwritten by an old full form.
      const [draft, setDraft] = React.useState({})
      const [secret, setSecret] = React.useState('')
      const [message, setMessage] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [testing, setTesting] = React.useState(false)
      const [menuBusy, setMenuBusy] = React.useState(false)
      const [pushBusy, setPushBusy] = React.useState(false)
      const [appScanActive, setAppScanActive] = React.useState(false)
      const [userScanActive, setUserScanActive] = React.useState(false)
      const scanActive = appScanActive || userScanActive
      const userBindingPending = React.useRef(null)
      const [testResult, setTestResult] = React.useState(null)
      const bindingRefreshPending = React.useRef(false)
      const savedPending = React.useRef(null)
      const [moduleRequest, setModuleRequest] = React.useState({ id: '', revision: 0 })
      const revealModule = id => setModuleRequest(current => ({ id, revision: current.revision + 1 }))

      const cfg = data?.config
      const form = cfg ? {
        appId: cfg.appId ?? '',
        domain: cfg.domain ?? 'feishu',
        allowedOpenIds: (cfg.allowedOpenIds ?? []).join('\n'),
        allowedChatIds: (cfg.allowedChatIds ?? []).join('\n'),
        workspaceRoots: (cfg.workspaceRoots ?? []).join('\n'),
        defaultPermissionMode: cfg.defaultPermissionMode ?? '',
        defaultNotify: cfg.defaultNotify ?? 'all',
        menuCommands: cfg.menuCommands ?? data.menu?.defaultCommands ?? [],
        includeResult: cfg.includeResult !== false,
        includeArtifacts: cfg.includeArtifacts === true,
        ...Object.fromEntries(numericSettings.map(({ key, initial }) => [key, cfg[key] ?? initial])),
        notifyFailures: cfg.notifyFailures !== false,
        enabled: Boolean(cfg.enabled),
        ...draft,
      } : null

      if (status === 'error' && !form) {
        return h('div', { style: containerStyle },
          h('p', { style: css.error, role: 'alert' }, `${t.loadFail}：${error}`),
          h('button', { type: 'button', style: css.button(false), onClick: reload }, t.retry),
          props.view !== 'summary' ? h(LogOutput, { key: 'logs', t, base: props.base, defaultOpen: true }) : null,
        )
      }
      if (!form) {
        return h('div', { style: containerStyle }, h('p', { style: css.hint, role: 'status' }, t.loading),
          props.view !== 'summary' ? h(LogOutput, { key: 'logs', t, base: props.base }) : null)
      }

      const readiness = data.readiness
      const stateLabel = !readiness.configured ? t.summaryIdle
        : readiness.connected ? t.summaryReady
          : t.summaryPartial
      const tone = !readiness.configured ? 'muted' : readiness.connected ? 'ok' : 'warn'
      const locked = busy || menuBusy || pushBusy || status !== 'ready'
      const credentialsChanged = form.appId.trim() !== (cfg.appId ?? '') || form.domain !== (cfg.domain ?? 'feishu') || Boolean(secret)
      const recipientsChanged = ['allowedOpenIds', 'allowedChatIds'].some(key =>
        JSON.stringify([...new Set(lines(form[key]))]) !== JSON.stringify([...new Set(cfg[key] ?? [])]))
      const menuAvailable = Boolean(data.menu?.options?.length && data.menu?.groups?.length)
      const layout = menuLayout(data.menu, form.menuCommands)
      const menuChanged = JSON.stringify([...(Array.isArray(form.menuCommands) ? form.menuCommands : [])].sort()) !==
        JSON.stringify([...(cfg.menuCommands ?? data.menu?.defaultCommands ?? [])].sort())
      const menuError = !menuAvailable ? '' : layout.invalid ? t.menuInvalidSelection
        : layout.count > data.menu.maxNodes ? fill(t.menuOverLimit, { nodes: layout.count, max: data.menu.maxNodes }) : ''
      const canKeepSecret = readiness.secretSet && form.appId.trim() === cfg.appId
      const update = patch => setDraft(current => ({ ...current, ...patch }))

      const refreshBinding = async expected => {
        bindingRefreshPending.current = true
        setBusy(true)
        try {
          if (!await reload(expected)) throw new Error(t.refreshFail)
          setDraft(current => {
            const { appId, domain, enabled, allowedOpenIds, ...remaining } = current
            return remaining
          })
          bindingRefreshPending.current = false
          setSecret('')
          setTestResult(null)
        } finally {
          setBusy(false)
        }
      }
      const refreshUserBinding = async (scan, receipt) => {
        userBindingPending.current = { scan, receipt }
        setBusy(true)
        setMessage(null)
        try {
          const next = await reload(receipt)
          if (!next) throw new Error(t.refreshFail)
          const saved = next.config
          const binding = saved.lastUserBinding
          if (saved.appId !== scan.appId || saved.domain !== scan.domain ||
              binding?.scanId !== scan.sessionId || !saved.allowedOpenIds?.includes(binding?.openId)) {
            userBindingPending.current = null
            throw new Error(t.userScanUnconfirmed)
          }
          setDraft(current => { const { allowedOpenIds, ...remaining } = current; return remaining })
          userBindingPending.current = null
          setMessage({ tone: 'ok', text: t.userScanDone })
        } finally { setBusy(false) }
      }
      const verifySaved = async pending => {
        savedPending.current = pending
        try {
          if (pending.kind === 'credentials') await refreshBinding(pending.receipt)
          else {
            if (!await reload(pending.receipt)) throw new Error(t.refreshFail)
            setDraft({})
          }
          savedPending.current = null
          setMessage({ tone: pending.receipt?.revision ? 'ok' : 'warn',
            text: `${pending.receipt?.revision ? pending.receipt.changed === false ? t.savedCurrent : t.savedHint : t.savedPending}${pending.menuChanged ? ` ${t.menuSaveNext}` : ''}` })
        } catch {
          setMessage({ tone: 'warn', text: t.savedPending })
        }
      }
      const retry = async () => {
        try {
          if (savedPending.current) {
            setBusy(true)
            try { await verifySaved(savedPending.current) } finally { setBusy(false) }
          } else if (userBindingPending.current) {
            const pending = userBindingPending.current
            await refreshUserBinding(pending.scan, pending.receipt)
          } else if (bindingRefreshPending.current) await refreshBinding()
          else await reload()
        } catch (refreshError) {
          setMessage({ tone: 'error', text: String(refreshError.message ?? refreshError) })
        }
      }

      const installMenu = async () => {
        if (!menuAvailable || menuError || menuChanged) {
          setMessage({ tone: 'error', text: !menuAvailable ? t.menuUnavailable : menuError || t.menuSaveFirst })
          return
        }
        if (credentialsChanged || !readiness.configured || !readiness.secretSet) {
          setMessage({ tone: 'error', text: t.menuCredentials })
          return
        }
        setMenuBusy(true)
        setMessage(null)
        try {
          const result = await call('menu/install', {}, props.base)
          if (result?.ok === true) setMessage({ tone: 'ok', text: t.menuSaved })
          else {
            const steps = [[t.menuEventStep, result?.eventSubscription], [t.menuConfigStep, result?.menu]]
              .map(([label, state]) => `${label}: ${state?.ok ? 'OK' : state?.code === 'not-attempted' ? t.menuSkipped : String(state?.code ?? result?.code ?? 'unknown')}`).join('; ')
            const codes = [result?.code, result?.eventSubscription?.code, result?.menu?.code].map(Number)
            const hint = result?.code === 'invalid-menu-selection' ? t.menuInvalidSelection
              : codes.some(code => code === 99992402 || code === 210011) ? t.menuInvalidParameters
              : codes.includes(99991672) ? t.menuPermission : t.menuRetry
            setMessage({ tone: 'warn', text: fill(t.menuFailed, { steps, hint }) })
          }
        } catch (menuError) {
          setMessage({ tone: 'error', text: String(menuError.message ?? menuError) })
        } finally { setMenuBusy(false) }
      }

      const save = async () => {
        if (menuError) {
          revealModule('menu')
          setMessage({ tone: 'error', text: menuError })
          return
        }
        if (credentialsChanged) {
          revealModule('app')
          setMessage({ tone: 'error', text: t.saveAppFirst })
          return
        }
        setBusy(true)
        setMessage(null)
        try {
          for (const { key, min, max } of numericSettings) {
            if (!Object.hasOwn(draft, key)) continue
            const value = Number(draft[key])
            if (!Number.isInteger(value) || value < min || value > max) {
              revealModule('advanced')
              throw new Error(fill(t.invalidNumber, { name: t[key], min, max }))
            }
          }
          const patch = Object.fromEntries(Object.entries(draft)
            .filter(([key]) => key !== 'appId' && key !== 'domain')
            .map(([key, value]) => [key,
              ['allowedOpenIds', 'allowedChatIds', 'workspaceRoots'].includes(key) ? lines(value)
                : numericSettings.some(setting => setting.key === key) ? Number(value) : value]))
          if (Object.keys(patch).length === 0) {
            setMessage({ tone: 'ok', text: t.noChanges })
            return
          }
          const receipt = await call('save', patch, props.base)
          await verifySaved({ kind: 'settings', receipt, menuChanged })
        } catch (saveError) {
          setMessage({ tone: 'error', text: String(saveError.message ?? saveError) })
        } finally {
          setBusy(false)
        }
      }

      const submitCredential = async () => {
        if (!form.appId.trim() || (secret.trim() ? secret.trim().length < 16 : !canKeepSecret)) {
          setMessage({ tone: 'error', text: `${t.appId} / ${t.appSecret}` })
          return
        }
        setBusy(true)
        setMessage(null)
        try {
          const receipt = await call('confirm', { appId: form.appId.trim(), appSecret: secret.trim(), domain: form.domain }, props.base)
          await verifySaved({ kind: 'credentials', receipt })
        } catch (confirmError) {
          setMessage({ tone: 'error', text: String(confirmError.message ?? confirmError) })
        } finally {
          setBusy(false)
        }
      }

      const test = async () => {
        setTesting(true)
        setTestResult(null)
        try {
          const result = await call('test', {}, props.base)
          const text = result.activated === false ? t.testInactive
            : result.botName ? fill(t.testOk, { name: result.botName }) : t.testOkNoName
          setTestResult(result.ok
            ? { tone: result.activated === false ? 'warn' : 'ok', text: `${text}${result.ipWhiteList ? ` ${t.testIpList}` : ''}` }
            : { tone: 'error', text: fill(t.testFail, { reason: result.message }) })
        } catch (testError) {
          setTestResult({ tone: 'error', text: fill(t.testFail, { reason: String(testError.message ?? testError) }) })
        } finally {
          setTesting(false)
        }
      }

      const addCurrent = () => {
        const current = data.project?.path
        if (!current) return
        if (lines(form.workspaceRoots).includes(current)) return
        update({ workspaceRoots: [...lines(form.workspaceRoots), current].join('\n') })
      }

      const summary = h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
        h(
          'div',
          { style: css.header },
          h(props.view === 'panel' ? 'h1' : 'h3', { style: props.view === 'panel' ? { ...css.title, fontSize: 22 } : css.title }, t.name),
          h('span', { style: css.badge(tone) }, h('span', { style: css.dot(tone) }), stateLabel),
        ),
        h('p', { style: css.hint }, fill(t.counts, { b: readiness.bindings, s: readiness.subscriptions, m: readiness.pendingMessages + readiness.pendingNotifications })),
        !readiness.secretSet && readiness.configured ? h(Banner, { tone: 'error', message: t.missingSecret }) : null,
        readiness.lastError ? h(Banner, { tone: 'error', message: fill(t.lastError, { message: readiness.lastError }) }) : null,
      )

      if (props.view === 'summary') return h('div', { style: { ...css.card, gap: 8 } }, summary)

      const numericError = numericSettings.some(({ key, min, max }) =>
        Object.hasOwn(draft, key) && (!Number.isInteger(Number(form[key])) || Number(form[key]) < min || Number(form[key]) > max))
      const hasDraft = keys => keys.some(key => Object.hasOwn(draft, key))
      const module = (id, title, options, ...children) => h(SettingsModule, {
        key: id, title, ...options, reveal: moduleRequest.id === id ? moduleRequest.revision : 0,
      }, ...children)
      const pendingScan = purpose => data.setup?.domain === (purpose === 'user' ? cfg.domain : form.domain) &&
        (data.setup.purpose ?? 'app') === purpose && ['waiting', 'scanning', 'saving'].includes(data.setup.state) &&
        (purpose !== 'user' || data.setup.appId === cfg.appId)

      return h(
        'div',
        { style: containerStyle },
        summary,
        status === 'error' ? h('div', null,
          h(Banner, { tone: 'error', message: `${t.loadFail}：${error}` }),
          h('button', { type: 'button', style: css.button(false), onClick: retry }, t.retry)) : null,

        h('fieldset', { disabled: locked, style: { display: 'flex', flexDirection: 'column', gap: 14, border: 0, margin: 0, padding: 0, minWidth: 0 } },
        module('app', t.appModule, {
          description: cfg.appId || t.setupSummary,
          defaultOpen: !readiness.configured || !readiness.secretSet || pendingScan('app'), active: appScanActive || pushBusy,
          status: appScanActive ? t.activeScan : credentialsChanged || hasDraft(['enabled']) ? t.unsavedChanges : null,
        },
          h(Switch, { label: t.enabled, hint: t.enabledHint, checked: form.enabled, onChange: value => update({ enabled: value }) }),
          h('label', { style: { ...css.field, flex: '0 1 auto', maxWidth: 240 } },
            h('span', { style: css.label }, t.domain),
            h('select', { style: css.input, disabled: scanActive, value: form.domain, onChange: e => update({ domain: e.target.value }) },
              h('option', { value: 'feishu' }, t.domainFeishu),
              h('option', { value: 'lark' }, t.domainLark)),
          ),
          h(QrPanel, { key: form.domain, t, base: props.base, domain: form.domain, setup: data.setup,
            disabled: userScanActive || locked, onBound: refreshBinding, onActiveChange: setAppScanActive }),
          cfg.appId ? h('div', { style: css.hint }, t.publishHint, ' ',
            h('a', { style: css.link, href: `https://${cfg.domain === 'lark' ? 'open.larksuite.com' : 'open.feishu.cn'}/app/${encodeURIComponent(cfg.appId)}`, target: '_blank', rel: 'noreferrer noopener' }, t.publishLink)) : null,
          h('p', { style: css.hint }, t.scanManual),
          h('label', { style: css.field },
            h('span', { style: css.label }, t.appId),
            h('input', { style: css.input, value: form.appId, placeholder: t.appIdPlaceholder, autoComplete: 'off', spellCheck: false, onChange: e => update({ appId: e.target.value }) }),
          ),
          h('div', { style: css.row },
            h('label', { style: css.field },
              h('span', { style: css.label }, t.appSecret),
              h('input', {
                style: css.input, type: 'password', value: secret, placeholder: t.appSecretPlaceholder,
                autoComplete: 'new-password', spellCheck: false, onChange: e => setSecret(e.target.value),
              }),
              canKeepSecret ? h('span', { style: css.hint }, t.secretKeep) : null,
            ),
          ),
          h('div', { style: css.row },
            h('button', { type: 'button', style: css.button(true), disabled: locked || scanActive, onClick: submitCredential }, t.saveCredential),
            h('button', { type: 'button', style: css.button(false), disabled: locked || scanActive || testing || credentialsChanged || !readiness.configured, onClick: test }, testing ? t.testing : t.testConnection),
          ),
          h('p', { style: css.hint }, t.testHint),
          testResult ? h(Banner, { tone: testResult.tone, message: testResult.text }) : null,
          h(TestMessage, { t, config: cfg, base: props.base,
            disabled: locked || scanActive || credentialsChanged || recipientsChanged || !readiness.configured || !readiness.secretSet,
            needsSave: credentialsChanged || recipientsChanged || !readiness.configured || !readiness.secretSet,
            onBusyChange: setPushBusy }),
          !cfg.allowedOpenIds?.length || recipientsChanged ? h('div', null,
            h('button', { type: 'button', style: css.button(false), onClick: () => revealModule('access') }, t.openAccess)) : null,
        ),

        module('access', t.accessModule, {
          description: fill(t.accessSummary, { users: lines(form.allowedOpenIds).length,
            chats: lines(form.allowedChatIds).length ? fill(t.chatSummary, { n: lines(form.allowedChatIds).length }) : t.allChats }),
          defaultOpen: readiness.configured && readiness.secretSet && !cfg.allowedOpenIds?.length || pendingScan('user'), active: userScanActive,
          status: userScanActive ? t.activeScan : hasDraft(['allowedOpenIds', 'allowedChatIds']) ? t.unsavedChanges : null,
        },
          h(QrPanel, { key: `user:${cfg.domain}:${cfg.appId}`, t, base: props.base, purpose: 'user',
            domain: cfg.domain, appId: cfg.appId, setup: data.setup, chatRestricted: Boolean(cfg.allowedChatIds?.length),
            disabled: locked || appScanActive || credentialsChanged || recipientsChanged || !readiness.configured || !readiness.secretSet,
            onBound: refreshUserBinding, onActiveChange: setUserScanActive }),
          h('p', { style: css.hint }, t.whoamiHint),
          h('label', { style: css.field },
            h('span', { style: css.label }, t.allowedOpenIds),
            h('textarea', {
              style: { ...css.input, ...css.textarea }, value: form.allowedOpenIds,
              placeholder: t.allowedOpenIdsPlaceholder, spellCheck: false,
              onChange: e => update({ allowedOpenIds: e.target.value }),
            }),
          ),
          h('label', { style: css.field },
            h('span', { style: css.label }, t.allowedChatIds),
            h('textarea', {
              style: { ...css.input, ...css.textarea }, value: form.allowedChatIds,
              spellCheck: false, onChange: e => update({ allowedChatIds: e.target.value }),
            }),
            h('span', { style: css.hint }, t.allowedChatIdsHint),
          ),
        ),

        module('directories', t.workspaceModule, {
          description: fill(t.workspaceSummary, { n: lines(form.workspaceRoots).length }),
          defaultOpen: Boolean(readiness.configured && readiness.secretSet && cfg.allowedOpenIds?.length && !cfg.workspaceRoots?.length),
          status: hasDraft(['workspaceRoots', 'defaultPermissionMode']) ? t.unsavedChanges : null,
        },
          h(DirectoryGrants, {
            t, value: form.workspaceRoots, choices: data.project?.choices ?? [],
            onChange: value => update({ workspaceRoots: value }),
            renderFactorySlot: props.renderFactorySlot, resolveDirectory: props.resolveDirectory, disabled: locked,
          }),
          h('details', null,
          h('summary', { style: css.label }, t.manualDirectories),
          h('label', { style: css.field },
            h('span', { style: css.label }, t.workspaceRoots),
            h('textarea', {
              style: { ...css.input, ...css.textarea }, value: form.workspaceRoots,
              placeholder: t.workspaceRootsPlaceholder, spellCheck: false,
              onChange: e => update({ workspaceRoots: e.target.value }),
            }),
            h('span', { style: css.hint }, t.workspaceRootsHint),
          ),
          h('div', { style: css.row },
            h('button', { type: 'button', style: css.button(false), onClick: addCurrent }, `${t.addCurrent}${data.project?.path ? ` · ${data.project.path}` : ''}`),
          )),
          h('label', { style: css.field },
            h('span', { style: css.label }, t.defaultPermissionMode),
            h('select', { style: css.input, value: form.defaultPermissionMode,
              disabled: !data.permissions?.available,
              onChange: event => update({ defaultPermissionMode: event.target.value }) },
              h('option', { value: '' }, t.permissionInherit),
              ...(form.defaultPermissionMode && !data.permissions?.defaultOptions?.some(option => option.value === form.defaultPermissionMode)
                ? [h('option', { key: form.defaultPermissionMode, value: form.defaultPermissionMode, disabled: true }, form.defaultPermissionMode)] : []),
              ...(data.permissions?.defaultOptions ?? []).map(option => h('option', { key: option.value, value: option.value }, option.name))),
            h('span', { style: css.hint }, t.permissionHint),
            !data.permissions?.available ? h('span', { style: css.hint }, t.permissionUnavailable) : null),
        ),

        module('notices', t.noticeModule, {
          description: ({ watched: t.notifyWatched, all: t.notifyAll, off: t.notifyOff })[form.defaultNotify],
          status: hasDraft(['defaultNotify', 'includeResult', 'includeArtifacts', 'notifyFailures']) ? t.unsavedChanges : null,
        },
          h('label', { style: css.field },
            h('span', { style: css.label }, t.defaultNotify),
            h('select', { style: css.input, value: form.defaultNotify, onChange: e => update({ defaultNotify: e.target.value }) },
              h('option', { value: 'watched' }, t.notifyWatched),
              h('option', { value: 'all' }, t.notifyAll),
              h('option', { value: 'off' }, t.notifyOff))),
          h('p', { style: css.hint }, t.notifyHint),
          h(Switch, { label: t.includeResult, hint: t.includeResultHint, checked: form.includeResult, onChange: value => update({ includeResult: value }) }),
          h(Switch, { label: t.includeArtifacts, hint: t.includeArtifactsHint, checked: form.includeArtifacts, onChange: value => update({ includeArtifacts: value }) }),
          h(Switch, { label: t.notifyFailures, checked: form.notifyFailures, onChange: value => update({ notifyFailures: value }) }),
        ),
        module('menu', t.menuModule, {
          description: fill(t.menuCount, { commands: Array.isArray(form.menuCommands) ? form.menuCommands.length : 0, nodes: layout.count, max: data.menu?.maxNodes ?? 10 }),
          defaultOpen: Boolean(menuError), active: menuBusy,
          status: menuError ? t.reviewModule : menuChanged ? t.unsavedChanges : null,
        },
          h('p', { style: css.hint }, t.menuHint),
          menuAvailable ? h(MenuChoices, { t, catalog: data.menu, value: form.menuCommands, layout,
            error: menuError, dirty: menuChanged, disabled: locked || scanActive,
            onChange: value => { update({ menuCommands: value }); setMessage(null) } })
            : h('p', { role: 'alert', style: css.error }, t.menuUnavailable),
          h('button', { type: 'button', style: css.button(false), disabled: locked || scanActive || credentialsChanged || !menuAvailable || Boolean(menuError) || menuChanged || !readiness.configured || !readiness.secretSet,
            onClick: installMenu }, menuBusy ? t.menuInstalling : t.menuInstall),
          h('p', { style: css.hint }, t.quoteHint),
        ),
        module('advanced', t.advancedModule, {
          description: t.advancedHint,
          status: numericError ? t.reviewModule : hasDraft(numericSettings.map(({ key }) => key)) ? t.unsavedChanges : null,
        },
          h('div', { style: css.numberGrid }, ...numericSettings.map(({ key, min, max }) => h('label', { key, style: css.field },
            h('span', { style: css.label }, t[key]),
            h('input', { style: css.input, type: 'number', min, max, step: 1, value: form[key], onChange: event => update({ [key]: event.target.value }) }),
            h('span', { style: css.hint }, t[`${key}Hint`])))),
        )),

        message ? h(Banner, { tone: message.tone, message: message.text }) : null,
        menuError ? h('div', { style: css.header },
          h('p', { style: css.error, role: 'alert' }, menuError),
          h('button', { type: 'button', style: css.button(false), onClick: () => revealModule('menu') }, t.menuModule)) : null,
        h('div', { style: { ...css.footer, justifyContent: 'space-between', borderTop: '1px solid var(--dsw-alias-border-l3)', paddingTop: 12 } },
           h('span', { style: css.hint, role: 'status' }, Object.keys(draft).length || secret ? t.unsavedChanges : t.savedState),
           h('button', { type: 'button', style: css.button(true), disabled: locked || scanActive || Boolean(menuError), onClick: save }, busy ? t.saving : t.save)),
        h(LogOutput, { key: 'logs', t, base: props.base }),
      )
    }

    /* ─────────────────────────── plugin ─────────────────────────── */

    function PanelIcon({ size = 20 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 36 36', fill: 'none',
        'aria-hidden': true, focusable: false, style: { display: 'block', flexShrink: 0 },
      },
      h('path', { d: 'M8 9h15a4 4 0 0 1 4 4v7a4 4 0 0 1-4 4h-7l-6 4v-5a4 4 0 0 1-4-4v-6a4 4 0 0 1 2-4Z', stroke: 'currentColor', strokeWidth: 2, strokeLinejoin: 'round' }),
      h('path', { d: 'm14 14 9-3-3 9-2-4-4-2Z', stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round' }),
      h('path', { d: 'm23 24 2 2 4-5', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    const inject = ['slots']

    function apply(ctx) {
      let locale = 'zh'
      let face
      const labelForCurrentLocale = () => {
        const active = face?.getSnapshot?.()?.active ?? face?.getLocale?.() ?? locale
        const current = String(active).toLowerCase().startsWith('en') ? 'en' : 'zh'
        return pick(current).name
      }
      // Declared before the locale injection: that callback runs synchronously and calls notify().
      const listeners = new Set()
      function notify() { for (const listener of listeners) listener() }
      ctx.inject(['locale'], sctx => {
        sctx.effect(() => {
          face = sctx.get('locale')
          const read = () => {
            const active = face?.getSnapshot?.()?.active ?? face?.getLocale?.() ?? ''
            locale = String(active).toLowerCase().startsWith('en') ? 'en' : 'zh'
            notify()
          }
          const unsubscribe = typeof face?.subscribe === 'function' ? face.subscribe(read) : sctx.on('locale/change', read)
          read()
          return () => unsubscribe?.()
        })
      })
      const Page = (props = {}) => {
        const [, force] = React.useReducer(value => value + 1, 0)
        React.useEffect(() => {
          listeners.add(force)
          return () => { listeners.delete(force) }
        }, [])
        const settings = h(FeishuSettings, { ...props, locale, base: props.base ?? document.baseURI,
          resolveDirectory: workspaceId => {
            try { return ctx.get('workspaces')?.list?.getSnapshot?.()?.items?.find(item => item.workspaceId === workspaceId)?.path } catch { return undefined }
          },
        })
        if (props.view !== 'panel') return settings
        return h('section', { style: css.panel, 'aria-label': pick(locale).name },
          h('div', { style: css.panelContent },
            h('button', { type: 'button', style: css.backButton, onClick: () => ctx.get('layout')?.selectPanel(null) },
              h('span', { 'aria-hidden': true }, '←'), pick(locale).backToChat),
            settings))
      }
      const widget = slotProps => h(Page, { ...slotProps, view: slotProps?.view })
      // Keep the embedded configuration cards in Plugin Manager.
      for (const slot of ['plugins.row.config', 'plugins.bundle.config']) {
        ctx.slots.inject(slot, () =>
          ctx.slots.register({ name: slot, key: slot === 'plugins.row.config' ? '@chavezayne/dsh-feishu-bot#local-feishu-bot' : '@chavezayne/dsh-feishu-bot' }, widget))
      }
      // DSH owns selection, collapse, tooltips and navigation; both seats share one id.
      const panelId = 'feishu-bot'
      ctx.slots.inject('main', () =>
        ctx.slots.register({ name: 'main', key: panelId }, slotProps => h(Page, { ...slotProps, view: 'panel' })))
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register({ name: 'sidebar.panellist', id: panelId, order: 60, label: labelForCurrentLocale }, PanelIcon))
    }

    return { inject, apply }
  },
})
