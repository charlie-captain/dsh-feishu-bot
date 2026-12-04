import path from 'node:path'
import os from 'node:os'
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { InputError, authorized, within, validAttachment, MAX_ATTACHMENTS, MAX_MEDIA_BYTES } from './security.js'

const CHUNK_BYTES = 64 * 1024
const SNAPSHOT_ERROR = '文件不可读取，或不在 workspaceRoots 白名单内。'

// Match only formats supported by the installed DSH attachment implementation.
export function imageMediaType(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg'
  if (bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))) return 'image/gif'
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  return undefined
}

function fileName(value, fallback = 'attachment.bin') {
  if (typeof value !== 'string') return fallback
  const leaf = value.split(/[\\/]/).at(-1).replace(/[\x00-\x1f\x7f]/g, '').trim()
  return Array.from(leaf || fallback).slice(0, 200).join('')
}

function service(ctx, name) {
  try { return (typeof ctx.get === 'function' ? ctx.get(name) : undefined) ?? ctx[name] } catch { return undefined }
}

async function* byteChunks(bytes) {
  for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) yield bytes.subarray(offset, offset + CHUNK_BYTES)
}

function validRef(ref) {
  return ref && typeof ref.attachmentId === 'string' && /^sha256:[a-f0-9]{64}$/.test(ref.attachmentId)
    && typeof ref.name === 'string' && Number.isSafeInteger(ref.bytes) && ref.bytes > 0 && ref.bytes <= MAX_MEDIA_BYTES
}

function canonicalRoot(value) {
  if (typeof value !== 'string') throw new Error('invalid root')
  return realpath(value === '~' ? os.homedir() : value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : value)
}

function sameFile(left, right) {
  return left.dev === right.dev && left.ino === right.ino
}

/** Host-only adapter. Receipts belong to the exact live Session, durable refs do not. */
export class FeishuMedia {
  constructor(ctx, config, transport, now = Date.now) {
    this.ctx = ctx
    this.config = config
    this.transport = transport
    this.now = now
  }

  async prepareInput(sessionId, item) {
    const text = typeof item?.text === 'string' ? item.text : ''
    const attachments = item?.attachments ?? []
    if (!Array.isArray(attachments) || attachments.length > MAX_ATTACHMENTS || !attachments.every(validAttachment)) throw new InputError('附件数量或资源标识不合法。')
    if (!attachments.length) return [{ type: 'text', text }]
    const signal = this.transport.operation?.signal
    const assertAccess = () => {
      const now = this.now()
      if (!authorized(this.config, item.userId, item.chatId, item.chatType)
        || !Number.isFinite(item.createdAt) || item.createdAt < now - this.config.maxMessageAgeMinutes * 60_000 || item.createdAt > now + 300_000) throw new InputError('附件消息已过期或无权访问。')
      if (signal?.aborted || this.transport.closed) throw new Error('附件读取或暂存失败，请重试。')
    }
    assertAccess()
    if (typeof sessionId !== 'string' || !sessionId || typeof item.id !== 'string' || !item.id) throw new InputError('附件没有对应的会话。')
    const uploads = service(this.ctx, 'fileUploads')
    const attachmentsService = service(this.ctx, 'attachments')
    // Check optional services before downloading. Images are validated and
    // normalized by uploadImageStream -> ctx.attachments.saveImages.
    if (!attachmentsService || !uploads || typeof uploads.uploadStream !== 'function'
      || (attachments.some(attachment => attachment.kind === 'image') && typeof uploads.uploadImageStream !== 'function')) throw new InputError('当前 DSH 未提供附件上传服务。')
    const downloaded = []
    let total = 0
    try {
      for (const attachment of attachments) {
        assertAccess()
        const bytes = await this.transport.downloadResource(item.id, attachment)
        assertAccess()
        if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > MAX_MEDIA_BYTES || (total += bytes.length) > MAX_MEDIA_BYTES) throw new InputError('附件不能为空，单个及总大小均不可超过 30 MiB。')
        downloaded.push({ attachment, bytes })
      }
      const content = [{ type: 'text', text }]
      for (const { attachment, bytes } of downloaded) {
        assertAccess()
        const mediaType = attachment.kind === 'image' ? imageMediaType(bytes) : undefined
        if (attachment.kind === 'image' && !mediaType) throw new InputError('图片格式不受支持，请上传 PNG、JPEG、GIF 或 WebP 图片。')
        const name = fileName(attachment.name, mediaType ? `image.${mediaType.split('/')[1] === 'jpeg' ? 'jpg' : mediaType.split('/')[1]}` : 'attachment.bin')
        const request = { sessionId, data: byteChunks(bytes), name, ...(signal ? { signal } : {}) }
        assertAccess()
        const receipt = mediaType
          ? await uploads.uploadImageStream({ ...request, mediaType })
          : await uploads.uploadStream(request)
        assertAccess()
        if (!receipt || typeof receipt.receiptId !== 'string' || !receipt.receiptId) throw new Error('invalid receipt')
        // PromptContentPart uses the file tag for either type of staged receipt.
        content.push({ type: 'file', receiptId: receipt.receiptId })
      }
      return content
    } catch (error) {
      if (error instanceof InputError) throw error
      if (error?.code === 'session/attachment-invalid' || attachmentsService.isAttachmentError?.(error)) throw new InputError('附件格式、尺寸或内容未通过 DSH 校验。')
      throw new Error('附件读取或暂存失败，请重试。')
    }
  }

  async roots() {
    const roots = await Promise.all((this.config.workspaceRoots ?? []).map(root => canonicalRoot(root).catch(() => undefined)))
    return roots.filter(Boolean)
  }

  store() {
    const attachments = service(this.ctx, 'attachments')
    if (!attachments || (typeof attachments.saveFileStream !== 'function' && typeof attachments.saveFile !== 'function')) throw new InputError('当前 DSH 未提供文件附件存储服务。')
    return attachments
  }

  async saveBytes(store, data, name) {
    const signal = this.transport.operation?.signal
    if (signal?.aborted || this.transport.closed) throw new Error('aborted')
    const ref = typeof store.saveFileStream === 'function'
      ? await store.saveFileStream({ data, name, ...(signal ? { signal } : {}) })
      : await store.saveFile({ data: await this.collect(data), name })
    if (signal?.aborted || this.transport.closed) throw new Error('aborted')
    if (!validRef(ref)) throw new Error('invalid durable file reference')
    return { attachmentId: ref.attachmentId, name: ref.name, bytes: ref.bytes }
  }

  async collect(data) {
    const chunks = []
    let total = 0
    for await (const chunk of data) {
      if (this.transport.operation?.signal.aborted || this.transport.closed) throw new Error('aborted')
      if (!(chunk instanceof Uint8Array) || (total += chunk.byteLength) > MAX_MEDIA_BYTES) throw new InputError('文件大小不可超过 30 MiB。')
      chunks.push(Buffer.from(chunk))
    }
    if (!total) throw new InputError('文件不能为空。')
    return Buffer.concat(chunks, total)
  }

  async snapshotBytes(bytes, name) {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0 || bytes.byteLength > MAX_MEDIA_BYTES) throw new InputError('文件不能为空，且不可超过 30 MiB。')
    const store = this.store()
    const safeName = fileName(name, 'result.txt')
    try {
      const ref = await this.saveBytes(store, byteChunks(Buffer.from(bytes)), safeName)
      return { kind: 'file', name: ref.name, ref }
    } catch (error) {
      if (error instanceof InputError) throw error
      throw new InputError('文件快照保存失败。')
    }
  }

  async snapshotFile(file) {
    const store = this.store()
    if (typeof file?.path !== 'string' || !path.isAbsolute(file.path)) throw new InputError(SNAPSHOT_ERROR)
    let handle
    try {
      const sourcePath = await realpath(file.path)
      const roots = await this.roots()
      if (!roots.some(root => within(root, sourcePath))) throw new Error('outside workspace')
      const before = await lstat(sourcePath)
      if (!before.isFile() || before.size === 0 || before.size > MAX_MEDIA_BYTES) throw new Error('invalid file')
      // NONBLOCK prevents a swapped FIFO from hanging open; NOFOLLOW rejects a
      // swapped final symlink. Inode checks detect changed ancestor resolution.
      handle = await open(sourcePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      const opened = await handle.stat()
      if (!opened.isFile() || !sameFile(before, opened) || opened.size !== before.size
        || await realpath(file.path) !== sourcePath || !sameFile(opened, await lstat(sourcePath))) throw new Error('file changed')
      if (!(await this.roots()).some(root => within(root, sourcePath))) throw new Error('outside workspace')
      const prefix = Buffer.alloc(12)
      const prefixRead = await handle.read(prefix, 0, prefix.length, 0)
      const kind = imageMediaType(prefix.subarray(0, prefixRead.bytesRead)) ? 'image' : 'file'
      const name = fileName(sourcePath)
      let total = 0
      async function* data() {
        while (true) {
          const bytes = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, MAX_MEDIA_BYTES - total + 1))
          const { bytesRead } = await handle.read(bytes, 0, bytes.length, total)
          if (bytesRead === 0) break
          total += bytesRead
          if (total > MAX_MEDIA_BYTES) throw new InputError('文件大小不可超过 30 MiB。')
          yield bytes.subarray(0, bytesRead)
        }
        const after = await handle.stat()
        if (total === 0 || total !== opened.size || after.size !== opened.size
          || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs) throw new Error('file changed while reading')
      }
      const ref = await this.saveBytes(store, data(), name)
      if (ref.bytes !== total) throw new Error('invalid snapshot size')
      return { kind, name: ref.name, ref, sourcePath }
    } catch (error) {
      if (error instanceof InputError) throw error
      throw new InputError(SNAPSHOT_ERROR)
    } finally {
      await handle?.close().catch(() => {})
    }
  }

  async readSnapshot(media) {
    if (!['image', 'file'].includes(media?.kind) || !validRef(media.ref)) throw new InputError('文件快照无效。')
    const attachments = service(this.ctx, 'attachments')
    if (!attachments || typeof attachments.readFileStream !== 'function') throw new InputError('当前 DSH 未提供文件附件读取服务。')
    try {
      const signal = this.transport.operation?.signal
      if (signal?.aborted || this.transport.closed) throw new Error('aborted')
      const bytes = await this.collect(attachments.readFileStream(media.ref, signal))
      if (bytes.length !== media.ref.bytes) throw new Error('snapshot size changed')
      return bytes
    } catch (error) {
      if (error instanceof InputError) throw error
      throw new InputError('文件快照读取失败。')
    }
  }
}
