/**
 * Settings bridge: the only path from the Web settings page to Host operations.
 *
 * Every route is admitted by DSH's `connection` service (the same check the Host
 * applies to `/api`), so an unauthenticated page cannot drive the bot at all.
 *
 * Wiring a Feishu app grants the bot authority over DSH sessions, so the Plugins
 * settings page is the only surface that can bind an app, edit the directory
 * allowlist or flip the enable switch: no agent tool exposes these mutations.
 */
import { credentialRefFor } from './setup.js'
import { isAbsolute, resolve } from 'node:path'
import { homedir } from 'node:os'
import { existsSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { canonicalDirectory, directoryChoices } from './directories.js'
import { stableUuid } from './security.js'
import { publicConfig } from './config-state.js'
import { DEFAULT_MENU_COMMANDS, MENU_GROUPS, MENU_OPTIONS, MENU_NODE_LIMIT, validateMenuCommands, MenuConfigurationError } from './menu.js'
import { randomUUID } from 'node:crypto'

export const BRIDGE_PREFIX = '/api/dsh-feishu-bot'

const MAX_BODY = 64 * 1024

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function writeJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) throw new HttpError(413, '请求体过大')
    chunks.push(chunk)
  }
  if (size === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, '请求体不是合法 JSON')
  }
}

/** A cross-site page must never drive the bridge (confused deputy). */
function sameOrigin(req) {
  const host = req.headers.host
  if (typeof host !== 'string' || host === '') return false
  if (req.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = req.headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

/** Fail closed: reuse DSH's own admission decision, or refuse when unavailable. */
function admission(req, connection) {
  if (!connection) return 503
  if (typeof connection.admit === 'function') {
    try {
      const result = connection.admit(req)
      if (result && typeof result === 'object' && 'rejection' in result) return result.rejection ?? undefined
      if (result && typeof result === 'object' && 'peer' in result) return undefined
      return 503
    } catch {
      return 503
    }
  }
  if (typeof connection.requestRejection !== 'function') return 503
  try {
    return connection.requestRejection(req) ?? undefined
  } catch {
    return 503
  }
}

const str = (value, limit) => (typeof value === 'string' ? value.trim().slice(0, limit) : '')
const list = (value, limit, itemLimit = 512) =>
  Array.isArray(value) ? [...new Set(value.map(item => str(item, itemLimit)).filter(Boolean))].slice(0, limit) : []

/** Turn a user-entered directory into an absolute path we can store. */
export function normalizeDirectory(input, base) {
  const raw = str(input, 1024)
  if (!raw) return ''
  if (raw === '~') return homedir()
  if (raw.startsWith('~/')) return resolve(homedir(), raw.slice(2))
  if (isAbsolute(raw)) return resolve(raw)
  // The settings page has no working directory of its own; the active project is the base.
  return base ? resolve(base, raw) : raw
}

/**
 * Settings snapshot. Never returns the App Secret or any credential value, and
 * reports only whether the configured reference resolves.
 */
export async function describe(env) {
  const { config, credentials, setup } = env
  const state = env.domainState()
  const secretSet = config.appSecretRef
    ? Boolean((await Promise.resolve().then(() => credentials.resolve(config.appSecretRef)).catch(() => undefined))?.value)
    : false
  const project = env.project()
  let workspaces = []
  try { workspaces = env.workspaces?.() ?? []; if (!Array.isArray(workspaces)) workspaces = [] } catch { /* Optional workspace service. */ }
  const choices = await directoryChoices([project, ...workspaces.map(item => typeof item === 'string' ? item : item.path), ...(config.workspaceRoots ?? [])])
  return {
    config: publicConfig(config),
    menu: { groups: MENU_GROUPS, options: MENU_OPTIONS, defaultCommands: DEFAULT_MENU_COMMANDS, maxNodes: MENU_NODE_LIMIT },
    application: env.application?.(),
    permissions: env.permissions?.() ?? { available: false, options: [], defaultOptions: [], defaultPreset: '' },
    readiness: {
      configured: Boolean(config.appId),
      secretSet,
      needsBindings: (config.allowedOpenIds?.length ?? 0) === 0,
      needsRoots: (config.workspaceRoots?.length ?? 0) === 0,
      connected: state.connected,
      subscriptions: state.subscriptions,
      bindings: state.bindings,
      pendingMessages: state.pendingMessages,
      pendingNotifications: state.pendingNotifications,
      lastError: state.lastError,
    },
    setup: setup.status(),
    project: { path: project, exists: Boolean(project) && existsSync(project), home: homedir(), choices },
  }
}

export function createBridge(env) {
  const selectedDomain = input => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, '缺少设置内容')
    if (!Object.hasOwn(input, 'domain')) return env.config.domain ?? 'feishu'
    if (input.domain !== 'feishu' && input.domain !== 'lark') throw new HttpError(400, '开放平台仅支持 feishu 或 lark')
    return input.domain
  }

  /**
   * Validate and persist a partial settings patch through the DSH config editor.
   * Ordinary fields automatically reload through Loader; the client verifies read-back.
   */
  async function save(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, '缺少设置内容')
    const patch = {}
    if ('appId' in input) {
      const appId = str(input.appId, 64)
      if (appId && !/^cli_[0-9a-f]{16}$/i.test(appId)) throw new HttpError(400, 'App ID 应为 cli_ 加 16 位十六进制字符')
      patch.appId = appId
    }
    if ('appSecretRef' in input) {
      const ref = str(input.appSecretRef, 100)
      if (ref && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(ref)) throw new HttpError(400, '凭据引用名只能包含字母、数字和下划线')
      patch.appSecretRef = ref || 'DSH_FEISHU_APP_SECRET'
    }
    if ('domain' in input) patch.domain = selectedDomain(input)
    if ('allowedOpenIds' in input) {
      const ids = list(input.allowedOpenIds, 100, 128)
      for (const id of ids) if (!/^ou_[0-9a-f]+$/i.test(id)) throw new HttpError(400, `open_id 格式无效：${id}`)
      patch.allowedOpenIds = ids
    }
    if ('allowedChatIds' in input) {
      const ids = list(input.allowedChatIds, 100, 128)
      for (const id of ids) if (!/^oc_[0-9a-z]+$/i.test(id)) throw new HttpError(400, `chat_id 格式无效：${id}`)
      patch.allowedChatIds = ids
    }
    if ('workspaceRoots' in input) {
      if (!Array.isArray(input.workspaceRoots) || input.workspaceRoots.length > 50 || input.workspaceRoots.some(value => typeof value !== 'string' || value.length > 1024)) throw new HttpError(400, '工作目录应为最多 50 项的路径列表')
      const roots = list(input.workspaceRoots, 50, 1024).map(value => normalizeDirectory(value, env.project()))
      const home = await realpath(homedir())
      const canonical = []
      for (const root of roots) {
        if (!isAbsolute(root)) throw new HttpError(400, `工作目录必须是绝对路径：${root}`)
        let current
        try { current = await canonicalDirectory(root) } catch { throw new HttpError(400, `目录不存在或不可访问：${root}`) }
        if (current === '/' || current === home) throw new HttpError(400, `${root} 范围过大，请指定具体项目目录`)
        if (!canonical.includes(current)) canonical.push(current)
      }
      patch.workspaceRoots = canonical
    }
    if ('defaultPermissionMode' in input) {
      if (typeof input.defaultPermissionMode !== 'string') throw new HttpError(400, '权限模式格式无效')
      const mode = input.defaultPermissionMode
      if (mode && !env.permissions?.().defaultOptions.some(option => option.value === mode)) {
        throw new HttpError(400, '该权限模式当前不可用于新会话，请刷新可选模式')
      }
      patch.defaultPermissionMode = mode
    }
    if ('menuCommands' in input) {
      // Validate the complete menu before persisting any part of this patch.
      if (input.menuCommands === undefined) throw new HttpError(400, '缺少菜单命令列表')
      try { patch.menuCommands = validateMenuCommands(input.menuCommands) } catch (error) {
        if (error instanceof MenuConfigurationError) throw new HttpError(400, error.message)
        throw error
      }
    }
    if ('defaultNotify' in input) {
      if (!['watched', 'all', 'off'].includes(input.defaultNotify)) throw new HttpError(400, '通知策略仅支持 watched、all 或 off')
      patch.defaultNotify = input.defaultNotify
    }
    for (const name of ['includeResult', 'includeArtifacts', 'notifyFailures', 'enabled']) {
      if (!(name in input)) continue
      if (typeof input[name] !== 'boolean') throw new HttpError(400, `${name} 必须是布尔值`)
      patch[name] = input[name]
    }
    for (const [name, min, max] of [
      ['maxPromptChars', 100, 20000], ['maxReplyChars', 1000, 6000],
      ['maxMessageAgeMinutes', 1, 1440], ['retentionDays', 1, 90],
    ]) {
      if (!(name in input)) continue
      if (!Number.isSafeInteger(input[name]) || input[name] < min || input[name] > max) {
        throw new HttpError(400, `${name} 必须是 ${min} 到 ${max} 之间的整数`)
      }
      patch[name] = input[name]
    }
    if (Object.keys(patch).length === 0) throw new HttpError(400, '没有可保存的字段')
    const next = await env.applyPatch(patch)
    return { enabled: Boolean(patch.enabled ?? next?.enabled ?? env.config.enabled), ...next }
  }

  /** Manual credential entry: store the secret in DSH credentials, never in config. */
  async function confirm(body) {
    const domain = selectedDomain(body)
    const appId = str(body.appId, 64)
    if (!/^cli_[0-9a-f]{16}$/i.test(appId)) throw new HttpError(400, 'App ID 格式无效')
    if (body.appSecret !== undefined && typeof body.appSecret !== 'string') throw new HttpError(400, 'App Secret 格式无效')
    const appSecret = typeof body.appSecret === 'string' ? body.appSecret.trim() : ''
    let ref
    if (appSecret) {
      if (appSecret.length < 16 || appSecret.length > 200 || /\s/.test(appSecret)) throw new HttpError(400, 'App Secret 格式无效')
      ref = credentialRefFor(appId)
      await env.storeSecret(ref, appSecret)
    } else {
      // A blank value means "keep" only for this exact configured app/reference.
      // Never reuse another app's secret or silently switch a legacy reference.
      ref = env.config.appSecretRef
      const credential = appId === env.config.appId && ref
        ? await Promise.resolve().then(() => env.credentials.resolve(ref)).catch(() => undefined)
        : undefined
      if (typeof credential?.value !== 'string' || !credential.value.trim()) {
        throw new HttpError(400, '请填写 App Secret；仅同一应用且已保存的密钥可用时才能留空')
      }
    }
    const next = await env.applyPatch({ appId, appSecretRef: ref, domain, enabled: true,
      ...(appSecret ? { credentialRevision: randomUUID() } : {}),
    })
    return { appId, appSecretRef: ref, domain, enabled: true, ...next }
  }

  // Coalesce overlapping requests while retaining the UUID across uncertain retries.
  const testSends = new Map()
  async function sendTestMessage(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, '缺少测试消息参数')
    const config = { ...(env.liveConfig?.() ?? env.config) }
    if (!/^cli_[0-9a-f]{16}$/i.test(config.appId ?? '') || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(config.appSecretRef ?? '')) {
      throw new HttpError(400, '请先保存有效的应用凭据')
    }
    const { receiveIdType, receiveId, requestId } = body
    if (!['open_id', 'chat_id'].includes(receiveIdType) || typeof receiveId !== 'string' || receiveId.length > 128) {
      throw new HttpError(400, '请选择已保存白名单中的测试消息目标')
    }
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(requestId)) throw new HttpError(400, '测试消息标识无效，请刷新页面后重试')
    const users = config.allowedOpenIds ?? []
    const chats = config.allowedChatIds ?? []
    if (!users.length) throw new HttpError(400, '请先保存至少一个允许使用的用户 open_id')
    if (receiveIdType === 'open_id') {
      if (chats.length || !/^ou_[A-Za-z0-9_-]+$/.test(receiveId) || !users.includes(receiveId)) {
        throw new HttpError(400, '测试私聊目标须在用户白名单内；已限定聊天时请改选对应 chat_id')
      }
    } else if (!/^oc_[A-Za-z0-9_-]+$/.test(receiveId) || !chats.includes(receiveId)) {
      throw new HttpError(400, '测试聊天目标须在已保存的聊天白名单内')
    }
    const uuid = stableUuid(`${config.appId}:message/test:${requestId}:${receiveIdType}:${receiveId}`)
    if (testSends.has(uuid)) return testSends.get(uuid)
    const record = {
      chatId: receiveIdType === 'chat_id' ? receiveId : `menu:${receiveId}`,
      userId: receiveIdType === 'open_id' ? receiveId : '',
      chatType: receiveIdType === 'open_id' ? 'p2p' : 'group',
      receiveIdType, receiveId,
      text: 'DSH 飞书推送测试\n这是一条由配置页手动发送的测试消息。看到本消息即表示消息推送链路可达。',
    }
    const operation = (async () => {
      let transport
      try {
        let result
        if (env.sendTestMessage) result = await env.sendTestMessage(record, uuid)
        else {
          const { FeishuTransport } = await import('./transport.js')
          transport = new FeishuTransport(config, env.credentials, env.logger)
          result = await transport.send(record, uuid)
        }
        const messageId = typeof result === 'string' ? result : result?.messageId
        if (typeof messageId !== 'string' || !messageId) throw new Error('Missing test message receipt')
        return { messageId, receiveIdType, receiveId,
          ...(typeof result?.chatId === 'string' ? { chatId: result.chatId } : {}) }
      } catch (error) {
        const code = typeof error?.code === 'number' && Number.isFinite(error.code) ? `（错误码 ${error.code}）` : ''
        throw new HttpError(502, `测试消息发送未确认${code}，请检查应用发布状态、可用范围与消息权限后重试`)
      } finally {
        await transport?.close().catch(() => {})
      }
    })()
    testSends.set(uuid, operation)
    try { return await operation } finally { testSends.delete(uuid) }
  }

  async function startScan(body) {
    const domain = selectedDomain(body)
    const purpose = Object.hasOwn(body, 'purpose') ? body.purpose : 'app'
    if (purpose === 'app') return env.setup.begin({ domain })
    if (purpose !== 'user') throw new HttpError(400, '无效的扫码用途')
    const config = env.liveConfig?.() ?? env.config
    if (body.appId !== config.appId || domain !== config.domain) throw new HttpError(409, '应用已变更，请先保存凭据并刷新设置后重新扫码')
    if (!/^cli_[0-9a-f]{16}$/i.test(config.appId ?? '')) throw new HttpError(400, '请先保存有效的应用凭据')
    const credential = config.appSecretRef
      ? await Promise.resolve().then(() => env.credentials.resolve(config.appSecretRef)).catch(() => undefined)
      : undefined
    if (typeof credential?.value !== 'string' || !credential.value.trim()) throw new HttpError(400, '请先保存 App Secret，再扫码授权自己')
    return env.setup.begin({ purpose, domain: config.domain, appId: config.appId,
      appSecretRef: config.appSecretRef, credentialRevision: config.credentialRevision ?? '' })
  }

  const handlers = {
    describe: () => describe(env),
    logs: () => env.logs?.() ?? { available: false, capacity: 500, entries: [] },
    'message/test': body => sendTestMessage(body),
    save: body => save(body),
    confirm: body => confirm(body),
    'scan/start': body => startScan(body),
    'scan/status': () => env.setup.status(),
    'scan/cancel': () => env.setup.cancel(),
    test: async () => {
      const { FeishuTransport } = await import('./transport.js')
      const transport = new FeishuTransport(env.liveConfig(), env.credentials, env.logger)
      try {
        return await transport.probe()
      } finally {
        await transport.close().catch(() => {})
      }
    },
    'menu/install': async () => {
      if (!/^cli_[0-9a-f]{16}$/i.test(env.config.appId ?? '')) throw new HttpError(400, '请先保存有效的应用凭据')
      if (env.installMenu) return env.installMenu()
      const { FeishuTransport } = await import('./transport.js')
      const transport = new FeishuTransport(env.liveConfig(), env.credentials, env.logger)
      try { return await transport.installMenu() } finally { await transport.close().catch(() => {}) }
    },
    'observed/ids': () => env.domainState().observed,
  }

  const routes = Object.entries(handlers).map(([name, handler]) => ({
    kind: 'exact',
    path: `${BRIDGE_PREFIX}/${name}`,
    async handler(req, res) {
      if (!sameOrigin(req)) return writeJson(res, 403, { ok: false, message: '请求来源不可信' })
      const rejection = admission(req, env.connection())
      if (rejection !== undefined) return writeJson(res, rejection, { ok: false, message: '需要登录 DSH 才能修改飞书设置' })
      if (req.method !== 'POST') return writeJson(res, 405, { ok: false, message: '只支持 POST' })
      try {
        const body = await readJson(req)
        return writeJson(res, 200, { ok: true, value: await handler(body) })
      } catch (error) {
        const status = error instanceof HttpError ? error.status : 500
        // Never echo an upstream error: it may carry credentials in headers or bodies.
        const message = error instanceof HttpError ? error.message : '操作失败，请查看 DSH 日志'
        if (!(error instanceof HttpError)) env.logger.warn(`飞书设置操作失败：${name}`)
        return writeJson(res, status, { ok: false, message })
      }
    },
  }))

  return {
    routes,
    save,
    status: () => env.setup.status(),
  }
}
