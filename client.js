window.__ModuleLoader__.load({
  id: '@local/dsh-feishu-bot',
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
        step1: '扫码创建并绑定飞书应用',
        step2: '授权与工作目录',
        step3: '完成通知',
        scanIntro: '用飞书或 Lark 扫码创建企业自建应用，并申请机器人权限与长连接配置。绑定后仍需发布应用版本、设置可用范围。',
        publishHint: '请前往开放平台发布应用版本，并将自己加入可用范围；之后私聊机器人发送 /dsh whoami 验证接收。',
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
        whoamiHint: '在飞书私聊机器人发送 /dsh whoami，即可拿到自己的 open_id；填入下方白名单后，机器人才会执行你的指令。',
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
        step4: '飞书命令菜单与引用回复',
        menuInstall: '安装／更新飞书命令菜单',
        menuInstalling: '正在更新命令菜单…',
        menuSaved: '命令菜单配置已提交。请在开放平台确认菜单事件、card.action.trigger 长连接回调与发布状态，再重新进入机器人私聊查看。',
        menuHint: '提供会话、状态、目录、通知按钮，并配置卡片操作回调。旧应用升级后请更新一次并发布版本。更新会替换这个应用现有的机器人菜单。',
        menuCredentials: '先保存应用凭据，再更新命令菜单。',
        menuFailed: '菜单更新未全部完成：{steps}。请在开放平台申请 application:application:patch 权限，或手动配置 application.bot.menu_v6 事件、card.action.trigger 长连接回调与菜单后发布。',
        menuEventStep: '事件订阅', menuConfigStep: '菜单配置',
        includeResult: '完成通知附带回答摘要',
        includeResultHint: '关闭后只推送任务结束状态，结果请在 DSH 中查看。',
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
      },
      en: {
        name: 'Feishu bot',
        backToChat: 'Back to chat',
        summaryIdle: 'Not connected to Feishu',
        summaryReady: 'Connected to Feishu',
        summaryPartial: 'Setup incomplete',
        step1: 'Create and bind a Feishu app',
        step2: 'Users and directories',
        step3: 'Completion notices',
        scanIntro: 'Scan with Feishu or Lark to create a self-built app and request bot scopes and the long connection. Publish an app version and set its availability after binding.',
        publishHint: 'Publish an app version in the developer console and include yourself in its availability. Then DM the bot /dsh whoami to verify reception.',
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
        whoamiHint: 'Message the bot /dsh whoami to get your open_id, then allowlist it below. Until then the bot ignores you.',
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
        step4: 'Feishu command menu and quoted replies',
        menuInstall: 'Install / update Feishu command menu',
        menuInstalling: 'Updating command menu…',
        menuSaved: 'Menu configuration submitted. Check the menu event, card.action.trigger long-connection callback and publication in the developer console, then reopen the bot DM.',
        menuHint: 'Adds session, status, directory and notification buttons, and configures card callbacks. Update existing apps once after upgrading, then publish a version. This replaces this app’s existing bot menu.',
        menuCredentials: 'Save the app credentials before updating its command menu.',
        menuFailed: 'Menu update is incomplete: {steps}. Grant application:application:patch, or configure application.bot.menu_v6, the card.action.trigger long-connection callback and menu in the developer console, then publish.',
        menuEventStep: 'Event subscription', menuConfigStep: 'Menu configuration',
        includeResult: 'Include the answer in completion notices',
        includeResultHint: 'Turn off to send only the final status; read the result in DSH.',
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
      step: { display: 'flex', gap: 12, paddingTop: 16, borderTop: '1px solid var(--dsw-alias-border-l3)' },
      stepIndex: {
        flex: '0 0 auto', width: 22, height: 22, borderRadius: 999,
        display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 600,
        background: 'var(--dsw-alias-bg-layer-2)',
      },
      stepBody: { display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0, flex: 1 },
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
      switchRow: { display: 'flex', gap: 8, alignItems: 'flex-start' },
      error: { color: 'var(--dsw-alias-state-error-primary)', fontSize: 12, margin: 0, overflowWrap: 'anywhere' },
      ok: { color: 'var(--dsw-alias-state-success-primary)', fontSize: 12, margin: 0, overflowWrap: 'anywhere' },
      footer: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' },
    }

    const lines = value =>
      String(value ?? '')
        .split(/[\n,，;；]/)
        .map(item => item.trim())
        .filter(Boolean)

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
        props.onChange([...new Set([...selected, path])].join('\n'))
      }
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
        h('div', { style: css.label }, t.directoryChoices),
        ...[...choices].map(([path, name]) => h('label', {
          key: path, style: { ...css.switchRow, alignItems: 'center', padding: '7px 10px', border: '1px solid var(--dsw-alias-border-l3)', borderRadius: 8 },
        },
        h('input', { type: 'checkbox', checked: selected.includes(path), disabled: props.disabled,
          onChange: event => props.onChange((event.target.checked ? [...new Set([...selected, path])] : selected.filter(item => item !== path)).join('\n')) }),
        h('span', { style: { minWidth: 0, overflowWrap: 'anywhere' } },
          h('span', { style: { display: 'block', fontWeight: 500 } }, name),
          h('span', { style: css.hint }, path)))),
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
      const setup = props.setup?.domain === props.domain ? props.setup : { state: 'idle' }
      const [pending, setPending] = React.useState(setup.state === 'waiting' ? setup : null)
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
      latest.current = { t, base: props.base, onBound: props.onBound }
      const sessionId = pending?.sessionId

      React.useEffect(() => {
        if (sessionId === undefined) return undefined
        let alive = true
        let inFlight = false
        const deadline = Date.now() + Math.max(0, pending.expireIn ?? 600) * 1000
        const timer = setInterval(async () => {
          if (!alive || inFlight) return
          const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
          setExpireIn(remaining)
          if (remaining === 0) {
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
            if (next.state === 'bound') {
              alive = false
              clearInterval(timer)
              setPending(null)
              setBound(next)
              await latest.current.onBound?.()
            } else if (next.state === 'idle') {
              // Applying the binding restarts the Host plugin and loses its
              // in-memory scan. Refresh saved config even without a final status.
              alive = false
              clearInterval(timer)
              setPending(null)
              await latest.current.onBound?.()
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
        setBusy(true)
        setError('')
        setBound(null)
        try {
          const next = await call('scan/start', { domain: props.domain }, props.base)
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
          await call('scan/cancel', {}, props.base)
          setPending(null)
        } catch (cancelError) {
          setError(String(cancelError.message ?? cancelError))
        } finally {
          setBusy(false)
        }
      }

      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
        h('p', { style: css.hint }, t.scanIntro),
        pending
          ? h(
            'div',
            { style: css.qrWrap },
            h('div', { style: css.qr }, h(QrCode, { svg: pending.svg, size: 152, fallback: t.scanButton })),
            h(
              'div',
              { style: { display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 260 } },
              h('div', { style: css.hint }, fill(t.scanWaiting, { n: expireIn })),
              h('a', { href: pending.url, target: '_blank', rel: 'noreferrer noopener', style: css.link }, t.openLink),
              h('button', { type: 'button', style: css.button(false), disabled: busy, onClick: cancel }, t.scanCancel),
            ),
          )
          : h(
            'div',
            { style: css.row },
            h('button', { type: 'button', style: css.button(true), disabled: busy, onClick: start }, busy ? t.testing : (bound ? t.scanAgain : t.scanButton)),
          ),
        bound ? h(Banner, { tone: 'ok', message: fill(t.scanDone, {}) }) : null,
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
      const [scanActive, setScanActive] = React.useState(false)
      const [testResult, setTestResult] = React.useState(null)
      const bindingRefreshPending = React.useRef(false)
      const savedPending = React.useRef(null)

      const cfg = data?.config
      const form = cfg ? {
        appId: cfg.appId ?? '',
        domain: cfg.domain ?? 'feishu',
        allowedOpenIds: (cfg.allowedOpenIds ?? []).join('\n'),
        allowedChatIds: (cfg.allowedChatIds ?? []).join('\n'),
        workspaceRoots: (cfg.workspaceRoots ?? []).join('\n'),
        defaultPermissionMode: cfg.defaultPermissionMode ?? '',
        defaultNotify: cfg.defaultNotify ?? 'all',
        includeResult: cfg.includeResult !== false,
        notifyFailures: cfg.notifyFailures !== false,
        enabled: Boolean(cfg.enabled),
        ...draft,
      } : null

      if (status === 'error' && !form) {
        return h('div', { style: containerStyle },
          h('p', { style: css.error, role: 'alert' }, `${t.loadFail}：${error}`),
          h('button', { type: 'button', style: css.button(false), onClick: reload }, t.retry),
        )
      }
      if (!form) {
        return h('div', { style: containerStyle }, h('p', { style: css.hint, role: 'status' }, t.loading))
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
            text: pending.receipt?.revision ? pending.receipt.changed === false ? t.savedCurrent : t.savedHint : t.savedPending })
        } catch {
          setMessage({ tone: 'warn', text: t.savedPending })
        }
      }
      const retry = async () => {
        try {
          if (savedPending.current) {
            setBusy(true)
            try { await verifySaved(savedPending.current) } finally { setBusy(false) }
          } else if (bindingRefreshPending.current) await refreshBinding()
          else await reload()
        } catch (refreshError) {
          setMessage({ tone: 'error', text: String(refreshError.message ?? refreshError) })
        }
      }

      const installMenu = async () => {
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
              .map(([label, state]) => `${label}: ${state?.ok ? 'OK' : String(state?.code ?? result?.code ?? 'unknown')}`).join('; ')
            setMessage({ tone: 'warn', text: fill(t.menuFailed, { steps }) })
          }
        } catch (menuError) {
          setMessage({ tone: 'error', text: String(menuError.message ?? menuError) })
        } finally { setMenuBusy(false) }
      }

      const save = async () => {
        if (credentialsChanged) {
          setMessage({ tone: 'error', text: t.saveAppFirst })
          return
        }
        setBusy(true)
        setMessage(null)
        try {
          const patch = Object.fromEntries(Object.entries(draft)
            .filter(([key]) => key !== 'appId' && key !== 'domain')
            .map(([key, value]) => [key, ['allowedOpenIds', 'allowedChatIds', 'workspaceRoots'].includes(key) ? lines(value) : value]))
          if (Object.keys(patch).length === 0) {
            setMessage({ tone: 'ok', text: t.noChanges })
            return
          }
          const receipt = await call('save', patch, props.base)
          await verifySaved({ kind: 'settings', receipt })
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

      const step = (index, title, ...children) =>
        h(
          'section',
          { style: css.step },
          h('div', { style: css.stepIndex }, index),
          h('div', { style: css.stepBody }, h('div', { style: css.stepTitle }, title), ...children),
        )

      return h(
        'div',
        { style: containerStyle },
        summary,
        status === 'error' ? h('div', null,
          h(Banner, { tone: 'error', message: `${t.loadFail}：${error}` }),
          h('button', { type: 'button', style: css.button(false), onClick: retry }, t.retry)) : null,

        h('fieldset', { disabled: locked, style: { display: 'flex', flexDirection: 'column', gap: 14, border: 0, margin: 0, padding: 0, minWidth: 0 } },
        step(1, t.step1,
          h('label', { style: { ...css.field, flex: '0 1 auto', maxWidth: 240 } },
            h('span', { style: css.label }, t.domain),
            h('select', { style: css.input, disabled: scanActive, value: form.domain, onChange: e => update({ domain: e.target.value }) },
              h('option', { value: 'feishu' }, t.domainFeishu),
              h('option', { value: 'lark' }, t.domainLark)),
          ),
          h(QrPanel, { key: form.domain, t, base: props.base, domain: form.domain, setup: data.setup, onBound: refreshBinding, onActiveChange: setScanActive }),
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
        ),

        step(2, t.step2,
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

        step(3, t.step3,
          h('label', { style: css.field },
            h('span', { style: css.label }, t.defaultNotify),
            h('select', { style: css.input, value: form.defaultNotify, onChange: e => update({ defaultNotify: e.target.value }) },
              h('option', { value: 'watched' }, t.notifyWatched),
              h('option', { value: 'all' }, t.notifyAll),
              h('option', { value: 'off' }, t.notifyOff))),
          h('p', { style: css.hint }, t.notifyHint),
          h(TestMessage, { t, config: cfg, base: props.base,
            disabled: locked || scanActive || credentialsChanged || recipientsChanged || !readiness.configured || !readiness.secretSet,
            needsSave: credentialsChanged || recipientsChanged || !readiness.configured || !readiness.secretSet,
            onBusyChange: setPushBusy }),
          h(Switch, { label: t.includeResult, hint: t.includeResultHint, checked: form.includeResult, onChange: value => update({ includeResult: value }) }),
          h(Switch, { label: t.notifyFailures, checked: form.notifyFailures, onChange: value => update({ notifyFailures: value }) }),
          h('div', { style: { height: 4 } }),
          h(Switch, { label: t.enabled, hint: t.enabledHint, checked: form.enabled, onChange: value => update({ enabled: value }) }),
        ),
        step(4, t.step4,
          h('p', { style: css.hint }, t.menuHint),
          h('button', { type: 'button', style: css.button(false), disabled: scanActive || menuBusy || credentialsChanged || !readiness.configured || !readiness.secretSet, onClick: installMenu }, menuBusy ? t.menuInstalling : t.menuInstall),
          h('p', { style: css.hint }, t.quoteHint),
        )),

        message ? h(Banner, { tone: message.tone, message: message.text }) : null,
        h('div', { style: css.footer }, h('button', { type: 'button', style: css.button(true), disabled: locked || scanActive, onClick: save }, busy ? t.saving : t.save)),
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
          ctx.slots.register({ name: slot, key: slot === 'plugins.row.config' ? '@local/dsh-feishu-bot#local-feishu-bot' : '@local/dsh-feishu-bot' }, widget))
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
