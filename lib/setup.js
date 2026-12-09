/**
 * QR-code one-click binding (`lark.registerApp`, OAuth 2.0 Device Authorization
 * Grant, RFC 8628, SDK >= 1.61.1).
 *
 * The QR URL is the only sensitive value this module hands to the UI: it must be
 * rendered, so it leaves the Host bound to one pending session id. The App Secret
 * never leaves `finish()`, which writes it straight into a DSH credential record.
 */
import { randomUUID, createHash } from 'node:crypto'
import * as lark from '@larksuiteoapi/node-sdk'
import QRCode from 'qrcode'

/** Scopes the bridge actually uses. `im:message.group_at_msg:readonly` is a superset user-visible only. */
export const TENANT_SCOPES = [
  'im:message:send_as_bot',
  'im:message.reactions:write_only',
  'im:resource',
  'im:message:readonly',
  'im:message.p2p_msg:readonly',
  'im:message.group_at_msg:readonly',
]
export const TENANT_EVENTS = ['im.message.receive_v1', 'application.bot.menu_v6']
export const TENANT_CALLBACKS = ['card.action.trigger']

const DOMAINS = { feishu: 'accounts.feishu.cn', lark: 'accounts.larksuite.com' }

/** Only these errors may be displayed; SDK errors may contain credentials. */
export class UserBindingError extends Error {
  constructor(code) {
    super({
      'app-mismatch': '扫码确认的应用与当前机器人不一致，未修改授权，请使用当前应用重新扫码。',
      'platform-mismatch': '扫码账号的平台与当前机器人不一致，未修改授权。',
      'invalid-user': '飞书未返回有效的用户身份，未修改授权，请重试或手动填写 open_id。',
      'app-changed': '应用凭据已变更，旧二维码已失效，请刷新设置后重新扫码。',
      'allowlist-full': '用户白名单已满（最多 100 人），请先移除不再使用的用户。',
      inactive: '本次扫码已取消或失效，未修改授权。',
      saving: '扫码授权正在保存，请稍后刷新设置。',
    }[code] ?? '扫码授权保存失败，请重试。')
    this.code = code
  }
}

const safeText = (value, limit = 200) => {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, limit).trim()
}

/** Stable, non-secret credential reference derived from the App ID. */
export function credentialRefFor(appId) {
  const digest = createHash('sha256').update(String(appId)).digest('hex').slice(0, 12).toUpperCase()
  return `DSH_FEISHU_APP_SECRET_${digest}`
}

export function maskAppId(appId) {
  if (!appId) return '未配置'
  return appId.length <= 12 ? appId : `${appId.slice(0, 9)}…${appId.slice(-4)}`
}

/**
 * One in-memory pending scan at a time. Starting a new scan aborts the previous
 * poll so two QR pages cannot race to write the same credential.
 */
export class SetupService {
  constructor({ logger, registerApp = lark.registerApp } = {}) {
    this.logger = logger
    this.registerApp = registerApp
    this.pending = null
  }

  status() {
    const pending = this.pending
    if (!pending) return { state: 'idle' }
    return {
      state: pending.state,
      sessionId: pending.sessionId,
      domain: pending.domain,
      purpose: pending.purpose,
      appId: pending.appId,
      receipt: pending.state === 'bound' ? pending.receipt : undefined,
      expireIn: pending.expireIn,
      interval: pending.interval,
      error: pending.error,
      // Only while this exact scan is the pending one; the SVG embeds its URL.
      url: pending.state === 'waiting' ? pending.url : undefined,
      svg: pending.state === 'waiting' ? pending.svg : undefined,
    }
  }

  /** Begin a scan and resolve as soon as the verification link exists. */
  async begin({ domain = 'feishu', purpose = 'app', appId, appSecretRef, credentialRevision = '' } = {}) {
    if (this.pending?.state === 'saving') throw new UserBindingError('saving')
    if (!['app', 'user'].includes(purpose)) throw new Error('无效的扫码用途')
    if (purpose === 'user' && !/^cli_[0-9a-f]{16}$/i.test(appId ?? '')) throw new UserBindingError('app-changed')
    this.cancel()
    const safeDomain = domain === 'lark' ? 'lark' : 'feishu'
    const controller = new AbortController()
    const pending = {
      sessionId: randomUUID(), domain: safeDomain, purpose, appId: purpose === 'user' ? appId : undefined, state: 'starting',
      expireIn: 0, interval: undefined, error: undefined,
      controller, url: undefined, done: undefined, timer: undefined,
    }
    this.pending = pending
    const ready = new Promise((resolve, reject) => {
      pending.offer = { resolve, reject }
    })
    const active = () => this.pending === pending && !controller.signal.aborted
    const armTimeout = milliseconds => {
      clearTimeout(pending.timer)
      pending.timer = setTimeout(() => {
        if (!active()) return
        pending.state = 'failed'
        pending.error = '二维码已过期，请重新生成。'
        pending.offer.reject(new Error(pending.error))
        controller.abort()
      }, milliseconds)
      pending.timer.unref?.()
    }
    // Bound a registration that never yields a QR; once offered, honor its actual lifetime.
    armTimeout(600_000)
    pending.done = this.registerApp({
      domain: DOMAINS[safeDomain],
      source: 'dsh-feishu-bot',
      signal: controller.signal,
      ...(purpose === 'user' ? {
        // Existing-app authorization: no app preset, business scopes or event changes.
        appId, addons: { preset: false },
      } : {
        appPreset: { name: 'DSH 助手', desc: '{user} 的 DeepSeek Harness 任务助手' },
        addons: {
          scopes: { tenant: TENANT_SCOPES },
          events: { items: { tenant: TENANT_EVENTS } },
          // registerApp accepts callback names only; callback_type belongs to applicationConfig.patch.
          callbacks: { items: TENANT_CALLBACKS },
        },
      }),
      onQRCodeReady: info => {
        if (!active()) return
        pending.url = String(info?.url ?? '')
        const expireIn = Number(info?.expireIn)
        pending.expireIn = Number.isFinite(expireIn) && expireIn > 0 ? expireIn : 600
        armTimeout(pending.expireIn * 1000)
        pending.state = 'waiting'
        // Render host-side: the browser receives an inline SVG, never a QR encoder of its own.
        QRCode.toString(pending.url, { type: 'svg', errorCorrectionLevel: 'M', margin: 1, width: 168 })
          .then(svg => {
            if (!active() || pending.state !== 'waiting') return
            pending.svg = svg
            pending.offer?.resolve({
              sessionId: pending.sessionId, domain: safeDomain, purpose, appId: pending.appId, url: pending.url,
              expireIn: pending.expireIn, svg,
            })
          })
          .catch(() => {
            if (!active()) return
            clearTimeout(pending.timer)
            pending.state = 'failed'
            pending.error = '二维码生成失败，请改用下方手动填写。'
            pending.offer?.reject(new Error(pending.error))
            controller.abort()
          })
      },
      onStatusChange: info => {
        if (active() && info?.status === 'slow_down' && Number.isFinite(info.interval)) pending.interval = Number(info.interval)
      },
    }).then(async result => {
      if (!active()) return
      clearTimeout(pending.timer)
      pending.state = 'scanning'
      pending.offer?.reject(new Error('扫码结果已就绪'))
      try {
        if (purpose === 'user') {
          if (typeof this.onUserBound !== 'function') throw new UserBindingError('unavailable')
          pending.receipt = await this.onUserBound(result, {
            domain: safeDomain, appId, appSecretRef, credentialRevision, sessionId: pending.sessionId,
            isActive: active,
            // Cancellation is possible while waiting for the editor, but cannot
            // promise to undo a config write once its derive callback commits.
            commit: () => {
              if (!active()) throw new UserBindingError('inactive')
              pending.state = 'saving'
            },
          })
          if (!pending.receipt) throw new UserBindingError('unavailable')
        } else await this.onBound?.(result, { domain: safeDomain })
        if (active()) pending.state = 'bound'
      } catch (error) {
        if (!active()) return
        pending.state = 'failed'
        pending.error = purpose === 'user'
          ? error instanceof UserBindingError ? error.message : '保存用户授权失败，请刷新设置后重试。'
          : '应用已创建，但保存配置失败，请在插件设置中手动填写 App ID 与 Secret。'
      }
    }).catch(error => {
      if (!active()) return
      clearTimeout(pending.timer)
      const code = safeText(error?.code, 40)
      if (code === 'abort') {
        pending.state = 'cancelled'
        pending.offer?.reject(new Error('已取消扫码'))
        return
      }
      pending.state = 'failed'
      pending.error = code === 'expired_token'
        ? '二维码已过期，请重新生成。'
        : code === 'access_denied'
          ? purpose === 'user' ? '授权被拒绝，未修改用户白名单。' : '授权被拒绝，未创建任何应用。'
          : code
            ? `扫码绑定失败（${code}），请重试或手动填写应用信息。`
            : '扫码绑定失败，请重试或手动填写应用信息。'
      pending.offer?.reject(new Error(pending.error))
      this.logger?.warn?.('飞书扫码绑定失败：' + pending.error)
    })

    pending.ready = ready
    return ready
  }

  cancel(force = false) {
    const pending = this.pending
    if (!pending) return { state: 'idle' }
    if (pending.state === 'saving' && !force) return this.status()
    clearTimeout(pending.timer)
    pending.controller.abort()
    pending.state = 'cancelled'
    pending.offer?.reject(new Error('已取消扫码'))
    this.pending = null
    return { state: 'idle' }
  }

  dispose() {
    this.cancel(true)
    this.onBound = undefined
    this.onUserBound = undefined
  }
}
