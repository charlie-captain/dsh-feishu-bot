import path from 'node:path'
import os from 'node:os'
import { realpath, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'

export class InputError extends Error {}

export function stableUuid(value) {
  const bytes = createHash('sha256').update(value).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 15) | 80
  bytes[8] = (bytes[8] & 63) | 128
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function validOpenId(value) {
  return typeof value === 'string' && /^ou_[0-9a-f]+$/i.test(value)
}

export function authorized(config, userId, chatId, chatType) {
  if (!config.allowedOpenIds.includes(userId)) return false
  // An empty chat allowlist admits personal chats only, never an entire group.
  return config.allowedChatIds.length === 0
    ? chatType === 'p2p'
    : config.allowedChatIds.includes(chatId)
}

export function within(root, candidate) {
  const relative = path.relative(root, candidate)
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

function expanded(value) {
  return value === '~' ? os.homedir() : value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : value
}

/** Canonicalize both sides on every access, rejecting symlink escapes and relative paths. */
export async function allowedDirectory(candidate, roots) {
  const absolute = expanded(candidate)
  if (!path.isAbsolute(absolute)) throw new InputError('请使用绝对目录，或先 /dsh dirs 后按编号选择。')
  let canonical
  try {
    canonical = await realpath(absolute)
    if (!(await stat(canonical)).isDirectory()) throw new Error('not a directory')
  } catch {
    throw new InputError('目录不存在或不可访问。')
  }
  for (const configured of roots) {
    try {
      const root = await realpath(expanded(configured))
      if (within(root, canonical)) return canonical
    } catch { /* A missing root grants no access. */ }
  }
  throw new InputError('该目录不在插件 workspaceRoots 白名单内，请在 DSH 插件配置中添加。')
}

export function truncate(text, limit) {
  const points = Array.from(text)
  if (points.length <= limit) return text
  const suffix = '\n…（已截断，请在 DSH 查看全文）'
  if (limit < Array.from(suffix).length) return limit > 0 ? '…' : ''
  return points.slice(0, limit - Array.from(suffix).length).join('') + suffix
}

export function parseCommand(text) {
  const match = text.trim().match(/^\/dsh(?:\s+(\S+))?(?:\s+([\s\S]*))?$/i)
  return match ? { name: (match[1] || 'help').toLowerCase(), argument: (match[2] || '').trim() } : null
}

export const MAX_MEDIA_BYTES = 30 * 1024 * 1024
export const MAX_ATTACHMENTS = 10

/** Resource keys are opaque URL path segments, never URLs or filesystem paths. */
export function validAttachment(attachment) {
  if (!attachment || !['image', 'file'].includes(attachment.kind) || typeof attachment.key !== 'string' || attachment.key.length > 256) return false
  const prefix = attachment.kind === 'image' ? 'img_' : 'file_'
  if (!attachment.key.startsWith(prefix) || !/^[A-Za-z0-9_-]+$/.test(attachment.key) || attachment.key.length <= prefix.length) return false
  return attachment.name === undefined || (typeof attachment.name === 'string' && attachment.name.length > 0 && attachment.name.length <= 255 && !/[\x00-\x1f\x7f/\\]/.test(attachment.name))
}

function mediaBody(message) {
  if (typeof message.content !== 'string' || message.content.length > 256 * 1024) return null
  let body
  try { body = JSON.parse(message.content) } catch { return null }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  if (message.message_type === 'text') return typeof body.text === 'string' ? { text: body.text, attachments: [] } : null
  if (message.message_type === 'image' || message.message_type === 'file') {
    const kind = message.message_type
    const attachment = { kind, key: body[kind === 'image' ? 'image_key' : 'file_key'], ...(body.file_name !== undefined ? { name: body.file_name } : {}) }
    return validAttachment(attachment) ? { text: '', attachments: [attachment] } : null
  }
  if (message.message_type !== 'post') return null
  // Received posts normally use the direct shape; also accept SDK/localized posts.
  const post = Array.isArray(body.content) ? body : body.zh_cn ?? body.en_us ?? Object.values(body).find(value => value && typeof value === 'object' && Array.isArray(value.content))
  if (!post || !Array.isArray(post.content) || post.content.length > 256 || (post.title !== undefined && typeof post.title !== 'string')) return null
  const lines = post.title ? [post.title] : []
  const attachments = []
  let nodes = 0
  for (const row of post.content) {
    if (!Array.isArray(row)) return null
    let line = ''
    for (const node of row) {
      if (++nodes > 512 || !node || typeof node !== 'object') return null
      if (node.tag === 'text' || node.tag === 'a') {
        if (typeof node.text !== 'string') return null
        line += node.text
        if (node.tag === 'a' && typeof node.href === 'string' && node.href !== node.text) line += ` (${node.href})`
      } else if (node.tag === 'at') {
        // Identity comes from the signed event, never from an inline display name.
        continue
      } else if (node.tag === 'img' || node.tag === 'file') {
        const kind = node.tag === 'img' ? 'image' : 'file'
        const attachment = { kind, key: node[kind === 'image' ? 'image_key' : 'file_key'], ...(node.file_name !== undefined ? { name: node.file_name } : {}) }
        if (!validAttachment(attachment) || attachments.length >= MAX_ATTACHMENTS) return null
        attachments.push(attachment)
      }
    }
    if (line) lines.push(line)
  }
  return { text: lines.join('\n'), attachments }
}

/** Normalize signed SDK events without fetching resources; all gates precede network work. */
export function incomingMessage(data, config, now = Date.now()) {
  const message = data?.message
  const sender = data?.sender
  if (sender?.sender_type !== 'user' || !message || !['text', 'image', 'file', 'post'].includes(message.message_type)) return null
  const userId = sender.sender_id?.open_id
  const { chat_id: chatId, chat_type: chatType, message_id: id } = message
  if (!userId || !chatId || !id || !['p2p', 'group'].includes(chatType)) return null
  const createdAt = Number(message.create_time)
  if (!Number.isFinite(createdAt) || createdAt < now - config.maxMessageAgeMinutes * 60_000 || createdAt > now + 300_000) return null
  const body = mediaBody(message)
  if (!body) return null
  let { text } = body
  const { attachments } = body
  // Strip only actual mention placeholders declared by Feishu, not arbitrary prompt text.
  if (!Array.isArray(message.mentions ?? [])) return null
  for (const mention of message.mentions || []) {
    if (typeof mention?.key === 'string' && mention.key) text = text.split(mention.key).join('')
  }
  text = text.trim()
  if ((!text && attachments.length === 0) || Array.from(text).length > config.maxPromptChars) return null
  // Bridge must attest a quoted bot message with the same user and chat before
  // it downloads any resource or admits this message to a Session.
  if (chatType === 'group' && !parseCommand(text) && !message.parent_id && !message.root_id) return null
  const command = parseCommand(text)
  if (!authorized(config, userId, chatId, chatType) && (command?.name !== 'whoami' || attachments.length > 0)) return null
  return {
    id, chatId, userId, chatType, text,
    ...(attachments.length ? { attachments } : {}),
    ...(message.parent_id ? { parentId: message.parent_id } : {}),
    ...(message.root_id ? { rootId: message.root_id } : {}),
    status: 'pending', createdAt, attempts: 0, nextAt: 0,
  }
}
