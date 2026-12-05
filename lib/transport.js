import * as lark from '@larksuiteoapi/node-sdk'
import { createHash } from 'node:crypto'
import { botMenuConfiguration, MENU_EVENT_TYPE } from './menu.js'
import { messageCard } from './cards.js'
import { MAX_MEDIA_BYTES, validAttachment } from './security.js'
import { imageMediaType } from './media.js'

// SDK errors may contain request headers or secrets. Never forward their objects to logs.
const quietLogger = Object.fromEntries(['error', 'warn', 'info', 'debug', 'trace'].map(name => [name, () => {}]))

function httpFor(signal) {
  const request = options => lark.defaultHttpInstance.request({ ...options, timeout: 15_000, signal })
  const http = { request }
  for (const method of ['get', 'delete', 'head', 'options']) {
    http[method] = (url, options) => request({ ...options, url, method })
  }
  for (const method of ['post', 'put', 'patch']) {
    http[method] = (url, data, options) => request({ ...options, url, data, method })
  }
  return http
}

export class DeliveryError extends Error {
  constructor(code) {
    super(`飞书发送失败（${Number.isFinite(code) ? code : 'network'}）`)
    this.code = Number.isFinite(code) ? code : undefined
  }
}

// Both identifiers become URL path segments. Bound them and reject path/query delimiters.
function validReactionPathId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[^A-Za-z0-9_-]/.test(value)
}

export const CARD_EVENT_TYPE = 'card.action.trigger'

/** Build the real SDK dispatcher separately so event wiring is testable offline. */
export function createFeishuDispatcher(onMessage, onMenu, isActive = () => true, warn = () => {}, onCard) {
  return new lark.EventDispatcher({ logger: quietLogger, loggerLevel: lark.LoggerLevel.error }).register({
    'im.message.receive_v1': async data => {
      if (!isActive()) return
      try { await onMessage?.(data) } catch {
        warn('飞书消息落盘失败，等待飞书重投。')
        throw new Error('DSH Feishu durable message admission failed')
      }
    },
    [MENU_EVENT_TYPE]: async data => {
      if (!isActive()) return
      try { await onMenu?.(data) } catch {
        warn('飞书菜单事件落盘失败，等待飞书重投。')
        throw new Error('DSH Feishu durable menu admission failed')
      }
    },
    [CARD_EVENT_TYPE]: async data => {
      if (!isActive()) return
      try { return await onCard?.(data) } catch {
        warn('飞书卡片操作落盘失败，请稍后重试。')
        throw new Error('DSH Feishu durable card admission failed')
      }
    },
  })
}

export class FeishuTransport {
  constructor(config, credentials, logger) {
    this.config = config
    this.credentials = credentials
    this.logger = logger
    this.closed = false
    this.state = 'waiting-for-credentials'
    this.operation = new AbortController()
    // Safe, structured diagnosis of the last connection failure. It carries a
    // stage and a short code only: SDK errors may embed the app secret or a token.
    this.lastFailure = undefined
  }

  get domain() { return this.config.domain === 'lark' ? lark.Domain.Lark : lark.Domain.Feishu }

  async secret() {
    const credential = await this.credentials.resolve(this.config.appSecretRef)
    const value = credential?.value
    const fingerprint = value ? createHash('sha256').update(value).digest('hex') : undefined
    if (fingerprint !== this.tokenFingerprint) {
      // SDK's default token cache is process-global and keyed by App ID alone.
      // Isolate this instance and discard its tokens whenever the credential changes.
      this.tokenCache?.values.clear()
      this.tokenCache = value ? new lark.DefaultCache() : undefined
      this.tokenFingerprint = fingerprint
    }
    return value
  }

  async start(onMessage, onMenu, onCard) {
    this.onMessage = onMessage
    this.onMenu = onMenu
    this.onCard = onCard
    await this.refresh()
    if (this.closed) return
    this.timer = setInterval(() => { void this.refresh().catch(() => this.warn('飞书连接检查失败，将自动重试。')) }, 60_000)
    this.timer.unref?.()
  }

  warn(message) {
    // Avoid flooding the Host log while disconnected.
    if (message === this.lastWarning && Date.now() - this.lastWarningAt < 300_000) return
    this.lastWarning = message
    this.lastWarningAt = Date.now()
    this.logger.warn(message)
  }

  refresh() {
    if (this.refreshing) return this.refreshing
    this.refreshing = this.connect().finally(() => { this.refreshing = undefined })
    return this.refreshing
  }

  async connect() {
    if (this.closed) return
    const appSecret = await this.secret()
    if (this.closed) return
    if (!appSecret) {
      this.ws?.close({ force: true })
      this.connectionAbort?.abort()
      this.ws = undefined
      this.fingerprint = undefined
      this.state = 'waiting-for-credentials'
      this.fail('credentials', 'missing-secret')
      this.warn(`请在 DSH 凭据设置中配置 ${this.config.appSecretRef}，插件会自动重试。`)
      return
    }
    const fingerprint = createHash('sha256').update(appSecret).digest('hex')
    const status = this.ws?.getConnectionStatus().state
    if (fingerprint === this.fingerprint && status && status !== 'failed' && status !== 'idle') return
    this.ws?.close({ force: true })
    this.connectionAbort?.abort()
    const connectionAbort = this.connectionAbort = new AbortController()
    const dispatcher = createFeishuDispatcher(
      this.onMessage, this.onMenu,
      () => !this.closed && !connectionAbort.signal.aborted,
      message => this.warn(message),
      this.onCard,
    )
    this.state = 'connecting'
    const ws = new lark.WSClient({
      appId: this.config.appId, appSecret, domain: this.domain,
      logger: quietLogger, loggerLevel: lark.LoggerLevel.error,
      httpInstance: httpFor(connectionAbort.signal), autoReconnect: true,
      handshakeTimeoutMs: 15_000, wsConfig: { pingTimeout: 15 }, source: 'dsh-feishu-bot',
      onReady: () => { this.recovered(); if (!this.closed) this.logger.info('飞书机器人长连接已建立。') },
      onReconnected: () => { this.recovered(); if (!this.closed) this.logger.info('飞书机器人长连接已恢复。') },
      onError: () => {
        this.fail('websocket', 'socket-error')
        this.warn('飞书长连接失败，请检查应用凭据、长连接配置与网络；稍后自动重试。')
      },
    })
    this.ws = ws
    this.fingerprint = fingerprint
    try { await ws.start({ eventDispatcher: dispatcher }) } catch {
      ws.close({ force: true })
      this.state = 'failed'
      this.warn('飞书长连接启动失败，将自动重试。')
    }
  }

  status() { return this.ws?.getConnectionStatus().state ?? this.state }

  /** Record one safe failure marker; repeated identical failures keep their first time. */
  fail(stage, code) {
    if (this.lastFailure?.stage === stage && this.lastFailure?.code === code) return
    this.lastFailure = { stage, code, at: Date.now() }
  }

  /** Clear the marker once a connection is actually established. */
  recovered() {
    this.lastFailure = undefined
  }

  /** Structured diagnosis for /dsh diagnostics and the settings page. */
  failure() {
    return this.lastFailure ? { ...this.lastFailure } : undefined
  }

  /**
   * Liquid connection check for the settings page: exchanges the App Secret for a
   * tenant token and reads the bot's own profile. Returns only a safe code, never
   * an SDK error object.
   */
  async probe() {
    const appSecret = await this.secret()
    if (!appSecret) return { ok: false, code: 'missing-secret', message: '尚未配置 App Secret' }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15_000)
    const client = new lark.Client({
      appId: this.config.appId, appSecret, domain: this.domain, appType: lark.AppType.SelfBuild,
      cache: this.tokenCache,
      logger: quietLogger, loggerLevel: lark.LoggerLevel.error,
      httpInstance: httpFor(controller.signal), source: 'dsh-feishu-bot',
    })
    try {
      const response = await client.request({ method: 'GET', url: '/open-apis/bot/v3/info' })
      if (response.code !== 0) return { ok: false, code: Number(response.code) || 'api', message: `飞书返回错误码 ${Number(response.code) || '未知'}` }
      const bot = response.data?.bot ?? {}
      return {
        ok: true,
        botName: typeof bot.app_name === 'string' ? bot.app_name.slice(0, 64) : '',
        activated: bot.activate_status === 2,
        ipWhiteList: Array.isArray(bot.ip_white_list) ? bot.ip_white_list.length > 0 : false,
      }
    } catch (error) {
      const code = error?.response?.data?.code
      if (error?.name === 'AbortError' || controller.signal.aborted) return { ok: false, code: 'timeout', message: '连接飞书超时' }
      if (Number.isFinite(code)) {
        const message = code === 10003
          ? 'App Secret 不正确'
          : code === 10014 || code === 99991663
            ? 'IP 不在应用白名单内'
            : `飞书返回错误码 ${code}`
        return { ok: false, code, message }
      }
      return { ok: false, code: 'network', message: '无法连接飞书，请检查网络' }
    } finally {
      clearTimeout(timer)
    }
  }

  async installMenu() {
    if (typeof this.config.appId !== 'string' || !this.config.appId) {
      return { ok: false, code: 'missing-app-id', publishRequired: false, restartRequired: false }
    }
    let menuConfiguration
    try { menuConfiguration = botMenuConfiguration(this.config.menuCommands) } catch {
      return { ok: false, code: 'invalid-menu-selection', publishRequired: false, restartRequired: false }
    }
    let appSecret
    try { appSecret = await this.secret() } catch {
      return { ok: false, code: 'credentials-unavailable', publishRequired: false, restartRequired: false }
    }
    if (!appSecret || this.closed) {
      return { ok: false, code: 'missing-secret', publishRequired: false, restartRequired: false }
    }
    const client = new lark.Client({
      appId: this.config.appId, appSecret, domain: this.domain, appType: lark.AppType.SelfBuild,
      cache: this.tokenCache, logger: quietLogger, loggerLevel: lark.LoggerLevel.error,
      httpInstance: httpFor(this.operation.signal), source: 'dsh-feishu-bot',
    })
    const step = async action => {
      try {
        const response = await action()
        const body = response?.data?.code !== undefined ? response.data : response
        const rawCode = body?.code
        const code = typeof rawCode === 'number' ? rawCode : typeof rawCode === 'string' && rawCode.trim() !== '' ? Number(rawCode) : NaN
        return Number.isFinite(code) ? { ok: code === 0, code } : { ok: false, code: 'invalid-response' }
      } catch (error) {
        const rawCode = error?.response?.data?.code
        const code = typeof rawCode === 'number' ? rawCode : typeof rawCode === 'string' && rawCode.trim() !== '' ? Number(rawCode) : NaN
        return Number.isFinite(code) ? { ok: false, code } : { ok: false, code: 'network' }
      }
    }
    const eventSubscription = await step(() => client.application.v7.applicationConfig.patch({
      path: { app_id: this.config.appId },
      data: {
        event: { subscription_type: 'websocket', add_events: [MENU_EVENT_TYPE] },
        callback: { callback_type: 'websocket', add_callbacks: [CARD_EVENT_TYPE] },
      },
    }))
    const menu = eventSubscription.ok
      ? await step(() => client.application.v7.applicationAbility.patch({
        path: { app_id: this.config.appId },
        data: { bot: { enable: true, ...menuConfiguration } },
      }))
      : { ok: false, code: 'not-attempted' }
    const codes = [eventSubscription.code, menu.code]
    const developerConsoleRequired = codes.some(code => [210014, 210015, 210021, 210034, 210035, 210043].includes(code))
    return {
      ok: eventSubscription.ok && menu.ok,
      eventSubscription,
      menu,
      publishRequired: eventSubscription.ok || menu.ok,
      restartRequired: false,
      requiredScope: 'application:application:patch',
      developerConsoleRequired,
      menuOverwritesExisting: true,
    }
  }

  /** Read the signed message's resource through the real SDK, with a hard byte cap. */
  async downloadResource(messageId, attachment) {
    let stream
    const signal = this.operation.signal
    const abort = () => stream?.destroy()
    try {
      if (this.closed || !validReactionPathId(messageId) || !validAttachment(attachment)) throw new DeliveryError()
      const appSecret = await this.secret()
      if (!appSecret || this.closed || signal.aborted) throw new DeliveryError()
      const client = new lark.Client({
        appId: this.config.appId, appSecret, domain: this.domain, appType: lark.AppType.SelfBuild,
        cache: this.tokenCache, logger: quietLogger, loggerLevel: lark.LoggerLevel.error,
        httpInstance: httpFor(signal), source: 'dsh-feishu-bot',
      })
      const response = await client.im.messageResource.get({
        path: { message_id: messageId, file_key: attachment.key }, params: { type: attachment.kind },
      })
      stream = response.getReadableStream()
      signal.addEventListener('abort', abort, { once: true })
      if (this.closed || signal.aborted) throw new DeliveryError()
      const rawLength = response.headers?.get?.('content-length') ?? response.headers?.['content-length']
      if (rawLength !== undefined && (!/^\d+$/.test(String(rawLength)) || Number(rawLength) > MAX_MEDIA_BYTES)) throw new DeliveryError()
      const chunks = []
      let total = 0
      for await (const chunk of stream) {
        if (this.closed || signal.aborted || !(chunk instanceof Uint8Array)) throw new DeliveryError()
        total += chunk.byteLength
        if (total > MAX_MEDIA_BYTES) throw new DeliveryError()
        chunks.push(Buffer.from(chunk))
      }
      if (this.closed || signal.aborted || !total) throw new DeliveryError()
      return Buffer.concat(chunks, total)
    } catch (error) {
      if (error instanceof DeliveryError) throw error
      throw new DeliveryError(error?.response?.data?.code)
    } finally {
      signal.removeEventListener('abort', abort)
      stream?.destroy()
    }
  }

  /** Upload bytes once; the durable outbox stores the returned key before send. */
  async uploadMedia({ kind, name, bytes } = {}) {
    try {
      if (this.closed || !['image', 'file'].includes(kind) || !(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > MAX_MEDIA_BYTES
        || typeof name !== 'string' || !name || name.length > 255 || /[\x00-\x1f\x7f/\\]/.test(name)) throw new DeliveryError()
      // The image API is capped at 10 MB. Keep larger images and formats outside
      // DSH's supported set intact by uploading them as ordinary native files.
      if (kind === 'image' && (bytes.byteLength > 10 * 1024 * 1024 || !imageMediaType(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)))) kind = 'file'
      const appSecret = await this.secret()
      if (!appSecret || this.closed || this.operation.signal.aborted) throw new DeliveryError()
      const client = new lark.Client({
        appId: this.config.appId, appSecret, domain: this.domain, appType: lark.AppType.SelfBuild,
        cache: this.tokenCache, logger: quietLogger, loggerLevel: lark.LoggerLevel.error,
        httpInstance: httpFor(this.operation.signal), source: 'dsh-feishu-bot',
      })
      const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      const response = kind === 'image'
        ? await client.im.image.create({ data: { image_type: 'message', image: data } })
        : await client.im.file.create({ data: { file_type: 'stream', file_name: name, file: data } })
      // SDK create(image/file) unwraps res.data, while some HTTP adapters retain
      // the API wrapper. Accept only an explicit key, never an implicit success.
      const body = response?.data && (response.code !== undefined || response.data.code !== undefined) ? response.data : response
      if (this.closed || this.operation.signal.aborted || (response?.code !== undefined && response.code !== 0)) throw new DeliveryError(response?.code)
      const result = { kind, key: body?.[kind === 'image' ? 'image_key' : 'file_key'], name }
      if (!validAttachment(result)) throw new DeliveryError(body?.code)
      return result
    } catch (error) {
      if (error instanceof DeliveryError) throw error
      throw new DeliveryError(error?.response?.data?.code)
    }
  }

  async send(record, uuid) {
    try {
      if (this.closed) throw new DeliveryError()
      // Resolve every send, so replacing a managed secret affects the next operation.
      const appSecret = await this.secret()
      if (!appSecret || this.closed) throw new DeliveryError()
      const client = new lark.Client({
        appId: this.config.appId, appSecret, domain: this.domain, appType: lark.AppType.SelfBuild,
        cache: this.tokenCache,
        logger: quietLogger, loggerLevel: lark.LoggerLevel.error,
        httpInstance: httpFor(this.operation.signal), source: 'dsh-feishu-bot',
      })
      const receiveIdType = record.receiveIdType === 'open_id' ? 'open_id' : 'chat_id'
      const receiveId = record.receiveId ?? record.chatId
      if (receiveIdType === 'open_id' && (typeof receiveId !== 'string' || receiveId.length === 0 || typeof record.userId !== 'string' || record.userId.length === 0 || record.chatType !== 'p2p' || receiveId !== record.userId)) throw new DeliveryError()
      let msgType = 'interactive'
      let content
      if (record.media !== undefined) {
        if (!validAttachment(record.media)) throw new DeliveryError()
        msgType = record.media.kind
        content = { [msgType === 'image' ? 'image_key' : 'file_key']: record.media.key }
      } else {
        // Older durable records can predate cards; preserve their Markdown.
        content = record.card ?? messageCard(uuid, { text: record.text, groups: [] }).card
      }
      if (record.replyToMessageId !== undefined && !validReactionPathId(record.replyToMessageId)) throw new DeliveryError()
      const data = { msg_type: msgType, content: JSON.stringify(content), uuid }
      // A reply keeps Feishu's native quote. Never fall back to create after an
      // uncertain result: the reply may already have been delivered.
      const response = record.replyToMessageId
        ? await client.im.message.reply({ path: { message_id: record.replyToMessageId }, data })
        : await client.im.message.create({ params: { receive_id_type: receiveIdType }, data: { receive_id: receiveId, ...data } })
      if (this.closed || this.operation.signal.aborted || response.code !== 0 || !response.data?.message_id) throw new DeliveryError(response.code)
      return {
        messageId: response.data.message_id,
        ...(typeof response.data.chat_id === 'string' ? { chatId: response.data.chat_id } : {}),
      }
    } catch (error) {
      if (error instanceof DeliveryError) throw error
      throw new DeliveryError(error?.response?.data?.code)
    }
  }

  /** Replace the full JSON of an already-sent shared card, using the same bot identity. */
  async update(record, messageId) {
    try {
      if (this.closed || typeof messageId !== 'string' || !messageId.trim() || !record?.card || typeof record.card !== 'object' || Array.isArray(record.card)) throw new DeliveryError()
      const appSecret = await this.secret()
      if (!appSecret || this.closed) throw new DeliveryError()
      const client = new lark.Client({
        appId: this.config.appId, appSecret, domain: this.domain, appType: lark.AppType.SelfBuild,
        cache: this.tokenCache,
        logger: quietLogger, loggerLevel: lark.LoggerLevel.error,
        httpInstance: httpFor(this.operation.signal), source: 'dsh-feishu-bot',
      })
      const response = await client.im.message.patch({
        path: { message_id: messageId },
        data: { content: JSON.stringify(record.card) },
      })
      if (response.code !== 0) throw new DeliveryError(response.code)
      // The PATCH endpoint returns empty data, not a new message_id.
      return { messageId }
    } catch (error) {
      if (error instanceof DeliveryError) throw error
      throw new DeliveryError(error?.response?.data?.code)
    }
  }

  /** Recall an already-sent message with the same bot identity; safe to retry after cleanup. */
  async recall(messageId) {
    try {
      if (this.closed || !validReactionPathId(messageId)) throw new DeliveryError()
      const appSecret = await this.secret()
      if (!appSecret || this.closed) throw new DeliveryError()
      const client = new lark.Client({
        appId: this.config.appId, appSecret, domain: this.domain, appType: lark.AppType.SelfBuild,
        cache: this.tokenCache,
        logger: quietLogger, loggerLevel: lark.LoggerLevel.error,
        httpInstance: httpFor(this.operation.signal), source: 'dsh-feishu-bot',
      })
      const response = await client.im.message.delete({ path: { message_id: messageId } }).catch(error => {
        const code = error?.response?.data?.code
        if (code !== 230011 && code !== 230110) throw error
        return { code }
      })
      if (this.closed || this.operation.signal.aborted) throw new DeliveryError()
      // Official IM docs: 230011 means recalled (message/update); 230110 means deleted (message/delete).
      // Both have already reached the cleanup goal. DELETE success needs no message_id or data.
      if (![0, 230011, 230110].includes(response?.code)) throw new DeliveryError(response?.code)
      return { messageId }
    } catch (error) {
      if (error instanceof DeliveryError) throw error
      throw new DeliveryError(error?.response?.data?.code)
    }
  }

  /** Add transient feedback to the user's original message; the caller owns cleanup. */
  async addTyping(messageId) {
    try {
      if (this.closed || !validReactionPathId(messageId)) throw new DeliveryError()
      const appSecret = await this.secret()
      if (!appSecret || this.closed) throw new DeliveryError()
      const client = new lark.Client({
        appId: this.config.appId, appSecret, domain: this.domain, appType: lark.AppType.SelfBuild,
        cache: this.tokenCache,
        logger: quietLogger, loggerLevel: lark.LoggerLevel.error,
        httpInstance: httpFor(this.operation.signal), source: 'dsh-feishu-bot',
      })
      const response = await client.im.messageReaction.create({
        path: { message_id: messageId },
        data: { reaction_type: { emoji_type: 'Typing' } },
      })
      if (this.closed || this.operation.signal.aborted) throw new DeliveryError()
      if (response?.code !== 0) throw new DeliveryError(response?.code)
      if (!validReactionPathId(response.data?.reaction_id)) throw new DeliveryError()
      return { reactionId: response.data.reaction_id }
    } catch (error) {
      if (error instanceof DeliveryError) throw error
      throw new DeliveryError(error?.response?.data?.code)
    }
  }

  /** Remove only the reaction receipt returned by addTyping, using this bot's identity. */
  async removeTyping(messageId, reactionId) {
    try {
      if (this.closed || !validReactionPathId(messageId) || !validReactionPathId(reactionId)) throw new DeliveryError()
      const appSecret = await this.secret()
      if (!appSecret || this.closed) throw new DeliveryError()
      const client = new lark.Client({
        appId: this.config.appId, appSecret, domain: this.domain, appType: lark.AppType.SelfBuild,
        cache: this.tokenCache,
        logger: quietLogger, loggerLevel: lark.LoggerLevel.error,
        httpInstance: httpFor(this.operation.signal), source: 'dsh-feishu-bot',
      })
      const response = await client.im.messageReaction.delete({
        path: { message_id: messageId, reaction_id: reactionId },
      })
      if (this.closed || this.operation.signal.aborted) throw new DeliveryError()
      // DELETE may return empty data: only the explicit numeric success code is required.
      if (response?.code !== 0) throw new DeliveryError(response?.code)
    } catch (error) {
      if (error instanceof DeliveryError) throw error
      throw new DeliveryError(error?.response?.data?.code)
    }
  }

  async close() {
    this.closed = true
    clearInterval(this.timer)
    this.operation.abort()
    this.connectionAbort?.abort()
    this.ws?.close({ force: true })
    await this.refreshing?.catch(() => {})
  }
}
