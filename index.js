/**
 * Host bridge and authenticated settings API for the Feishu client plugin.
 *
 * Everything durable (bindings, inbox, completions, outbox) belongs to this fiber.
 * The bot runtime starts only when configured AND enabled, so the settings page
 * always mounts and can report what is missing. Settings mutations reach the Host
 * through authenticated Web routes (`lib/settings.js`); no agent tool can bind an
 * app, change the directory allowlist or enable the bot.
 */
import Schema from '@deepseek-ai/schemastery'
import { homedir } from 'node:os'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isAbsolute } from 'node:path'
import { bridgeDomain } from './lib/storage.js'
import { projectionDefinition, userMessageAt } from './lib/projection.js'
import { FeishuTransport } from './lib/transport.js'
import { FeishuBridge } from './lib/bridge.js'
import { SetupService, UserBindingError, credentialRefFor } from './lib/setup.js'
import { createBridge, BRIDGE_PREFIX } from './lib/settings.js'
import { randomUUID } from 'node:crypto'
import { configRevision } from './lib/config-state.js'
import { validOpenId } from './lib/security.js'
import { permissionCatalog } from './lib/permissions.js'
import { createLogBuffer } from './lib/logs.js'
import { DEFAULT_MENU_COMMANDS, MENU_OPTIONS } from './lib/menu.js'

export const name = 'feishu-bot'
export const inject = ['credentials', 'storageDomain', 'sessionProjections', 'sessionController', 'sessionQuery', 'workingDirectory']

/** Mount the settings page even while the bot is disabled; the runtime waits for a valid config. */
export const optional = ['webServer', 'connection', 'connection.authentication', 'configEditor', 'workspaceRegistry', 'userQuestions', 'permissionPresets', 'sessions', 'attachments', 'fileUploads', 'agents', 'commands', 'planMode', 'agentPresets']

export const Config = Schema.object({
  enabled: Schema.boolean().default(false).description('接入飞书后开启；未填 App ID 或缺少 App Secret 时保持关闭，设置页会提示缺什么。'),
  appId: Schema.string().default('').description('飞书企业自建应用 App ID（cli_ 开头）。推荐在设置页扫码一键创建。'),
  credentialRevision: Schema.string().default('').description('内部凭据修订号；绑定或更新 Secret 时自动变更，以触发插件重载。'),
  appSecretRef: Schema.string().default('DSH_FEISHU_APP_SECRET').description('App Secret 的 DSH 凭据引用名；密钥保存在 DSH 凭据中，不要填在这里。'),
  domain: Schema.union(['feishu', 'lark']).default('feishu').description('国内飞书选择 feishu；国际版选择 lark。'),
  allowedOpenIds: Schema.array(Schema.string()).default([]).description('允许操作的用户 open_id。推荐在设置页扫码授权自己；为空时仅响应身份命令。'),
  lastUserBinding: Schema.object({ scanId: Schema.string().default(''), openId: Schema.string().default('') }).default({}).description('内部扫码授权回执，用于重载后核对本次用户授权是否已保存。'),
  bootstrapBound: Schema.boolean().default(false).description('内部标记：快速绑定已完成，防止清空白名单后被陌生用户重新抢占。'),
  allowedChatIds: Schema.array(Schema.string()).default([]).description('为空时仅允许白名单用户私聊；非空时仅允许列出的聊天，包括仍需使用的私聊 chat_id。'),
  workspaceRoots: Schema.array(Schema.string()).default([]).description('允许选择及访问的现有工作目录根路径。支持绝对路径与 ~/；子目录也允许，符号链接须位于允许范围内。'),
  defaultPermissionMode: Schema.string().default('').description('飞书新建会话的权限模式。留空沿用 DSH 默认；从设置页选择当前 DSH 支持的模式。已有会话通过 /dsh mode 修改。'),
  menuCommands: Schema.array(Schema.union(MENU_OPTIONS.map(option => option.key))).default([...DEFAULT_MENU_COMMANDS]).description('飞书原生命令菜单中显示的命令。空列表关闭菜单；在设置页选择后保存，再安装或更新菜单并发布应用版本。'),
  defaultNotify: Schema.union(['watched', 'all', 'off']).default('all').description('新聊天默认订阅：all 为授权目录内全部普通会话（默认），watched 为选择或提交过的会话，off 为关闭；已有聊天用飞书菜单或 /dsh notify 修改。'),
  includeResult: Schema.boolean().default(true).description('任务完成时同步最终助手回答，并允许全文查看和下载。'),
  includeArtifacts: Schema.boolean().default(false).description('自动回传会话明确交付的文件或图片产物；默认关闭，与最终助手回答同步独立。'),
  notifyFailures: Schema.boolean().default(true).description('任务出错、停止、受阻或达到输出上限时也通知。'),
  maxPromptChars: Schema.number().step(1).min(100).max(20000).default(12000).description('入站消息最大字符数，超出时忽略。'),
  maxReplyChars: Schema.number().step(1).min(1000).max(6000).default(4000).description('单条推送最大字符数，长结果截断并提示在 DSH 查看。'),
  maxMessageAgeMinutes: Schema.number().step(1).min(1).max(1440).default(30).description('忽略超过此时长的飞书事件，防止上线时执行陈旧消息。'),
  retentionDays: Schema.number().step(1).min(1).max(90).default(7).description('已处理消息与通知引用映射保留天数；当前绑定持续保留。'),
})

const SECRET_REF = /^[A-Za-z_][A-Za-z0-9_]*$/

/** Display-only versions for /dsh diagnostics; never used for behavior. */
function versionInfo() {
  const require = createRequire(import.meta.url)
  const read = file => {
    try { return JSON.parse(readFileSync(file, 'utf8')).version } catch { return undefined }
  }
  const packageVersion = packageName => {
    try { return read(require.resolve(`${packageName}/package.json`)) } catch { return undefined }
  }
  let dsh = packageVersion('@deepseek-ai/dsh')
  if (!dsh && process.env.DSH_INSTALL_DIR) dsh = read(join(process.env.DSH_INSTALL_DIR, 'package.json'))
  let plugin
  try { plugin = read(require.resolve('./package.json')) } catch { plugin = undefined }
  return { plugin: plugin ?? '0.0.0', dsh }
}

/**
 * Normalize the projection registration result across DSH releases.
 *
 * DSH before 0.2.1-rc.2 returned a synchronous disposer and exposed the
 * registry-level stateOf(session, key). Newer releases return an awaited
 * ProjectionHandle with stateOf(session) and dispose().
 */
export async function resolveProjectionRegistration(registry, registration) {
  const resolved = await registration
  if (resolved && typeof resolved.stateOf === 'function') {
    return {
      stateOf: session => resolved.stateOf(session),
      dispose: typeof resolved.dispose === 'function' ? () => resolved.dispose() : () => {},
    }
  }
  if (typeof resolved === 'function' && typeof registry?.stateOf === 'function') {
    return {
      stateOf: session => registry.stateOf(session, projectionDefinition.key),
      dispose: () => resolved(),
    }
  }
  throw new Error('当前 DSH 的 Session 投影注册接口不受此版本支持。')
}

const ready = config => Boolean(config.enabled) && /^cli_[0-9a-f]{16}$/i.test(config.appId) && SECRET_REF.test(config.appSecretRef)

/** Lowercase, dedupe, and make absolute (a relative root would silently fail every allowlist check). */
function cleanRoots(roots) {
  const out = []
  for (const raw of roots) {
    const value = typeof raw === 'string' ? raw.trim() : ''
    if (!value) continue
    const absolute = value.startsWith('~/') ? `${homedir()}/${value.slice(2)}` : value
    if (!isAbsolute(absolute)) continue
    const normalized = absolute.length > 1 ? absolute.replace(/\/+$/, '') : absolute
    if (!out.includes(normalized)) out.push(normalized)
  }
  return out.slice(0, 50)
}

/**
 * Cordis does not validate Schema defaults, so a sloppy config would reach the bridge
 * as e.g. undefined arrays and throw on the first message. Normalize once, here.
 */
function normalize(value) {
  const input = value ?? {}
  const roots = cleanRoots(Array.isArray(input.workspaceRoots) ? input.workspaceRoots : [])
  return {
    ...input,
    enabled: input.enabled === true,
    appId: typeof input.appId === 'string' ? input.appId.trim() : '',
    appSecretRef: typeof input.appSecretRef === 'string' && SECRET_REF.test(input.appSecretRef) ? input.appSecretRef : 'DSH_FEISHU_APP_SECRET',
    domain: input.domain === 'lark' ? 'lark' : 'feishu',
    allowedOpenIds: (Array.isArray(input.allowedOpenIds) ? input.allowedOpenIds : []).filter(id => typeof id === 'string' && id.trim()).map(id => id.trim()),
    bootstrapBound: input.bootstrapBound === true,
    lastUserBinding: {
      scanId: typeof input.lastUserBinding?.scanId === 'string' ? input.lastUserBinding.scanId : '',
      openId: validOpenId(input.lastUserBinding?.openId) ? input.lastUserBinding.openId : '',
    },
    allowedChatIds: (Array.isArray(input.allowedChatIds) ? input.allowedChatIds : []).filter(id => typeof id === 'string' && id.trim()).map(id => id.trim()),
    workspaceRoots: roots.length > 0 ? roots : input.allowHome === true ? [homedir()] : [],
    defaultPermissionMode: typeof input.defaultPermissionMode === 'string' ? input.defaultPermissionMode.trim() : '',
    menuCommands: Array.isArray(input.menuCommands) ? [...input.menuCommands] : [...DEFAULT_MENU_COMMANDS],
    defaultNotify: ['watched', 'all', 'off'].includes(input.defaultNotify) ? input.defaultNotify : 'all',
    includeResult: input.includeResult !== false,
    includeArtifacts: input.includeArtifacts === true,
    notifyFailures: input.notifyFailures !== false,
    maxPromptChars: Number.isSafeInteger(input.maxPromptChars) ? Math.min(Math.max(input.maxPromptChars, 100), 20000) : 12000,
    maxReplyChars: Number.isSafeInteger(input.maxReplyChars) ? Math.min(Math.max(input.maxReplyChars, 1000), 6000) : 4000,
    maxMessageAgeMinutes: Number.isSafeInteger(input.maxMessageAgeMinutes) ? Math.min(Math.max(input.maxMessageAgeMinutes, 1), 1440) : 30,
    retentionDays: Number.isSafeInteger(input.retentionDays) ? Math.min(Math.max(input.retentionDays, 1), 90) : 7,
  }
}

/** The minimum a Host context must offer before the settings surface can mount. */
const REQUIRED_SERVICES = ['credentials', 'storageDomain', 'sessionProjections', 'sessionController', 'sessionQuery', 'workingDirectory']
function assertServices(ctx) {
  for (const name of REQUIRED_SERVICES) {
    if (ctx?.[name] === undefined) throw new Error('飞书机器人插件需要 DSH 会话与存储服务；请确认它们已启用。')
  }
}

export async function apply(ctx, rawConfig) {
  const config = normalize(rawConfig)
  assertServices(ctx)
  return start(ctx, config)
}

/** Kept separate so the exported `apply` stays a plain (Cordis-visible) function. */
async function start(ctx, config) {
  const instanceId = randomUUID()
  const logs = createLogBuffer(ctx)
  ctx.logger.info('飞书机器人插件已加载。')
  let stopped = false
  let transport, bridge, projection
  let running = false
  let lastError = ''
  const setup = new SetupService({ logger: ctx.logger })

  const domain = await ctx.storageDomain.open(bridgeDomain)
  ctx.effect(() => () => domain.close())

  /** Non-secret operational state for the settings page. */
  function domainState() {
    const observed = { openIds: [], chatIds: [] }
    let bindingCount = 0
    try {
      const sessions = domain.table('bindings')
      for (const key of sessions.keys()) {
        const binding = sessions.get(key)
        if (!binding) continue
        if (!binding.canonicalChatId) bindingCount += 1
        if (binding.userId && !observed.openIds.includes(binding.userId)) observed.openIds.push(binding.userId)
        const chatId = binding.canonicalChatId || binding.chatId
        if (typeof chatId === 'string' && chatId.startsWith('oc_') && !observed.chatIds.includes(chatId)) observed.chatIds.push(chatId)
      }
    } catch { /* observation only; never break the page */ }
    const pending = (table, status) => {
      try {
        let total = 0
        for (const key of domain.table(table).keys()) if (domain.table(table).get(key)?.status === status) total += 1
        return total
      } catch { return 0 }
    }
    const failure = transport?.failure?.()
    return {
      connected: transport?.status() === 'connected',
      connectionFailure: failure,
      subscriptions: running ? 1 : 0,
      bindings: bindingCount,
      pendingMessages: pending('inbox', 'pending'),
      pendingNotifications: pending('outbox', 'pending'),
      lastError: failure
        ? (failure.stage === 'credentials' ? '飞书连接缺少 App Secret，正在等待凭据。' : `飞书连接失败（${failure.code}），正在自动重试。`)
        : lastError,
      observed,
    }
  }

  const versions = versionInfo()
  const bridgeEnv = {
    config,
    version: () => versions.plugin,
    dshVersion: () => versions.dsh || '未知',
    credentials: ctx.credentials,
    logger: ctx.logger,
    logs,
    setup,
    domainState,
    project: () => {
      try {
        return ctx.get('workspaceRegistry')?.list?.()?.[0]?.path ?? process.cwd()
      } catch {
        return process.cwd()
      }
    },
    workspaces: () => {
      try { return ctx.get('workspaceRegistry')?.list?.() ?? [] } catch { return [] }
    },
    liveConfig: () => config,
    application: () => ({ instanceId, revision: configRevision(config) }),
    permissions: () => permissionCatalog(ctx),
    connection: () => null,
    applyPatch,
    bootstrapOpenId,
    storeSecret,
  }

  /** Persist through DSH's config editor; the profile patch file is never rewritten by hand. */
  async function applyPatch(patch) {
    const editor = ctx.get('configEditor')
    if (!editor || !ctx.fiber?.entry) throw new Error('DSH 配置编辑器不可用，请在插件配置中手动修改。')
    const entry = ctx.fiber.entry
    let next
    await editor.edit(entry, (current = {}) => {
      next = normalize({ ...current, ...patch })
      return { ...current, ...patch }
    })
    return {
      enabled: next.enabled, autoReload: true, restartRequired: false,
      previousInstanceId: instanceId, revision: configRevision(next),
      changed: configRevision(next) !== configRevision(config),
    }
  }

  /** Atomically claim the empty user allowlist for the first private-chat binder. */
  async function bootstrapOpenId(openId) {
    if (!validOpenId(openId)) throw new Error('飞书 open_id 格式无效。')
    const editor = ctx.get('configEditor')
    if (!editor || !ctx.fiber?.entry) throw new Error('DSH 配置编辑器不可用，请在插件设置中手动填写白名单。')
    let outcome = 'already-configured'
    let next
    await editor.edit(ctx.fiber.entry, (current = {}) => {
      const normalized = normalize(current)
      if (normalized.bootstrapBound || normalized.allowedOpenIds.length > 0) {
        next = normalized
        return current
      }
      outcome = 'bound'
      next = normalize({ ...current, allowedOpenIds: [openId], bootstrapBound: true })
      return { ...current, allowedOpenIds: [openId], bootstrapBound: true }
    })
    return {
      outcome,
      enabled: next.enabled,
      autoReload: outcome === 'bound',
      restartRequired: false,
      previousInstanceId: instanceId,
      revision: configRevision(next),
      changed: outcome === 'bound' && configRevision(next) !== configRevision(config),
    }
  }

  /**
   * Stored as a DSH credential *reference* (the same space the transport resolves
   * at every send), never in config, logs or the settings page. `set` is the only
   * write path for a reference; it rejects empty values and throws when the
   * deployment's credential store is read-only.
   */
  async function storeSecret(ref, value) {
    const info = await Promise.resolve(ctx.credentials.describe(ref)).catch(() => undefined)
    if (info && info.writable === false) {
      throw new Error(`当前 DSH 部署的凭据存储为只读，请改为设置环境变量 ${ref} 后重启。`)
    }
    await ctx.credentials.set(ref, value)
  }

  /** Add a scanned user only to the captured app, merging the editor's current config. */
  setup.onUserBound = async (result, target) => {
    if (result?.client_id !== target.appId) throw new UserBindingError('app-mismatch')
    const openId = result?.user_info?.open_id
    if (!validOpenId(openId)) throw new UserBindingError('invalid-user')
    const brand = result?.user_info?.tenant_brand
    // The SDK's brand is optional; a supplied value must agree with the fixed
    // App ID and authentication host. Never switch platforms from this flow.
    if (brand !== undefined && brand !== target.domain) throw new UserBindingError('platform-mismatch')
    const editor = ctx.get('configEditor')
    if (!editor || !ctx.fiber?.entry) throw new UserBindingError('unavailable')
    let next
    await editor.edit(ctx.fiber.entry, (current = {}) => {
      if (!target.isActive()) throw new UserBindingError('inactive')
      const live = normalize(current)
      if (live.appId !== target.appId || live.domain !== target.domain ||
          live.appSecretRef !== target.appSecretRef || (live.credentialRevision ?? '') !== target.credentialRevision) {
        throw new UserBindingError('app-changed')
      }
      const users = [...new Set(live.allowedOpenIds)]
      if (!users.includes(openId)) {
        if (users.length >= 100) throw new UserBindingError('allowlist-full')
        users.push(openId)
      }
      const patch = { allowedOpenIds: users, bootstrapBound: true,
        lastUserBinding: { scanId: target.sessionId, openId } }
      next = normalize({ ...current, ...patch })
      target.commit()
      return { ...current, ...patch }
    })
    ctx.logger.info('飞书扫码用户授权已保存，配置已提交自动重载。')
    return {
      autoReload: true, restartRequired: false, previousInstanceId: instanceId,
      revision: configRevision(next), changed: configRevision(next) !== configRevision(config),
    }
  }

  setup.onBound = async (result, { domain = config.domain } = {}) => {
    const appId = String(result?.client_id ?? '')
    const appSecret = String(result?.client_secret ?? '')
    if (!/^cli_[0-9a-f]{16}$/i.test(appId) || appSecret.length < 16) throw new Error('飞书返回的应用信息不完整')
    // Must be the same derivation the manual path uses, or binding the same app twice
    // leaves one stale secret behind under a second name.
    const ref = credentialRefFor(appId)
    const openId = String(result?.user_info?.open_id ?? '')
    await storeSecret(ref, appSecret)
    const patch = {
      appId,
      appSecretRef: ref,
      credentialRevision: randomUUID(),
      domain: ['feishu', 'lark'].includes(result?.user_info?.tenant_brand) ? result.user_info.tenant_brand : domain,
      enabled: true,
    }
    if (/^ou_[0-9a-f]+$/i.test(openId) && !(config.allowedOpenIds ?? []).includes(openId)) {
      patch.allowedOpenIds = [...(config.allowedOpenIds ?? []), openId].slice(0, 100)
    }
    await applyPatch(patch)
    ctx.logger.info('飞书应用已通过扫码绑定，配置已提交自动重载。')
  }
  ctx.effect(() => () => setup.dispose())

  // Settings routes are Host-level; they must be registered exactly once per fiber.
  // The admission check lives in a context that injected `connection.authentication`
  // (DSH >= #8266 calls it inside admit()); the outer webServer context is the fallback.
  let connectionContext = null
  ctx.inject(['webServer'], scope => {
    const injectAuth = typeof scope.inject === 'function' ? scope.inject.bind(scope) : ctx.inject.bind(ctx)
    injectAuth(['connection.authentication'], authScope => {
      connectionContext = authScope
      authScope.effect(() => () => { if (connectionContext === authScope) connectionContext = null }, 'feishu-bot: bridge auth context')
    })
    scope.effect(() => {
      const settings = createBridge({
        ...bridgeEnv,
        connection: () => (connectionContext ?? scope).get('connection') ?? null,
      })
      const offs = settings.routes.map(route => scope.get('webServer').register(route))
      scope.logger.debug(`飞书设置接口已注册：${BRIDGE_PREFIX}`)
      return () => { for (const off of offs) off() }
    }, 'feishu-bot: settings routes')
  })

  // The bot runtime: only with a usable configuration, and fully reversible.
  const stopRuntime = async () => {
    if (!running) return
    running = false
    // Clear transient message reactions while the transport still accepts requests.
    try { await bridge?.close() } finally { await transport?.close() }
    projection?.dispose?.()
    transport = undefined
    bridge = undefined
    projection = undefined
  }
  ctx.effect(() => () => stopRuntime())

  if (!ready(config)) {
    if (config.enabled) ctx.logger.info('飞书机器人已启用但配置不完整，请打开插件设置完成扫码绑定或填写应用信息。')
    return
  }

  try {
    projection = await resolveProjectionRegistration(ctx.sessionProjections, ctx.sessionProjections.register(projectionDefinition))
    if (stopped) return
    transport = new FeishuTransport(config, ctx.credentials, ctx.logger)
    bridge = new FeishuBridge(ctx, config, domain, transport, Date.now, projection, bridgeEnv)
    bridge.interactions.install(ctx)
    ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
      if (running && message.source?.kind === 'user') {
        bridge.claimed({ sessionId: agent.id, requestId: message.source.rpcId, turn })
      }
    })
    ctx.on('agent/inbox/discarded', ({ agent, message }) => {
      if (running && message.source?.kind === 'user') {
        bridge.discarded({ sessionId: agent.id, requestId: message.source.rpcId })
      }
    })
    ctx.on('session/event', (session, event) => {
      if (!running) return
      // Snapshot synchronously: after an await this Session may already have advanced.
      const state = projection.stateOf(session)
      const userMessage = userMessageAt(state, event.seq)
      const base = { sessionId: session.id, seq: event.seq, cwd: ctx.workingDirectory.get(session), origin: session.header.origin,
        userText: userMessage?.text }
      if (event.type === 'turn/end') {
        const answer = state.completed.find(item => item.seq === event.seq)
        void bridge.completed({ ...base, turn: event.data.turn, reason: event.data.reason.kind, text: answer?.text ?? '' })
          .catch(() => ctx.logger.warn('飞书完成通知入队失败，请在 DSH 查看本次结果。'))
      } else if (event.type === 'deliverables/presented' && config.includeArtifacts) {
        void bridge.presented({ ...base, turn: event.data.turn, files: event.data.files })
          .catch(() => ctx.logger.warn('飞书产物回传入队失败，请在 DSH 查看已交付文件。'))
      } else if (event.type === 'user/message' && userMessage?.seq === event.seq && Number.isSafeInteger(userMessage.turn)) {
        void bridge.progress({ ...base, type: event.type, turn: userMessage.turn })
          .catch(() => ctx.logger.warn('飞书状态卡片暂未更新，稍后事件会继续同步。'))
      } else if (['turn/start', 'step/start', 'tool/call', 'tool/result', 'approval/asked', 'approval/decided'].includes(event.type)) {
        const toolName = typeof event.data.name === 'string' ? event.data.name.replace(/[^\w.:/-]/g, '').slice(0, 100) : ''
        void bridge.progress({ ...base, type: event.type, turn: event.data.turn,
          callId: event.data.callId ?? event.data.message?.toolCallId, toolName, approvalId: event.data.id,
        }).catch(() => ctx.logger.warn('飞书状态卡片暂未更新，稍后事件会继续同步。'))
      }
    })
    running = true
    bridge.start()
    await transport.start(data => bridge.accept(data), data => bridge.acceptMenu(data), data => bridge.acceptCard(data))
    lastError = ''
  } catch {
    await stopRuntime()
    // Never throw: an exception here would deactivate this entry and take the
    // settings page down with it, exactly when the user needs it to recover.
    // The raw SDK error is dropped because it may carry the app secret or a token.
    lastError = '飞书连接初始化失败，请检查 App ID、App Secret 与事件订阅，然后点击“测试连接”。'
    ctx.logger.warn('飞书机器人初始化失败；设置页仍可用。')
  }
}
