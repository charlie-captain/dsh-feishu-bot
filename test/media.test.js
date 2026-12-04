import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, writeFile, rename, symlink, rm, truncate, realpath } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { FeishuMedia, imageMediaType } from '../lib/media.js'
import { InputError, MAX_MEDIA_BYTES } from '../lib/security.js'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jw9sAAAAASUVORK5CYII=', 'base64')
const now = 1_800_000_000_000
const config = { allowedOpenIds: ['ou_allowed'], allowedChatIds: ['oc_allowed'], maxMessageAgeMinutes: 30, maxPromptChars: 2000, workspaceRoots: [] }
const item = { id: 'om_test', userId: 'ou_allowed', chatId: 'oc_allowed', chatType: 'p2p', text: '检查', createdAt: now, attachments: [{ kind: 'image', key: 'img_v3_test' }] }
async function bytesOf(data) {
  const chunks = []
  for await (const chunk of data) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}
function fixture({ resources = new Map([['img_v3_test', png]]), extraConfig = {} } = {}) {
  const files = new Map()
  const calls = []
  const downloads = []
  const attachments = {
    saveFileStream: async ({ data, name }) => {
      const bytes = await bytesOf(data)
      const ref = { attachmentId: `sha256:${createHash('sha256').update(bytes).digest('hex')}`, name, bytes: bytes.length }
      files.set(ref.attachmentId, Buffer.from(bytes))
      return ref
    },
    readFileStream: async function* (ref) { yield files.get(ref.attachmentId) },
  }
  const fileUploads = {
    uploadImageStream: async request => {
      calls.push({ method: 'image', ...request, bytes: await bytesOf(request.data) })
      return { receiptId: `image-${calls.length}`, image: { attachmentId: 'validated-and-normalized' } }
    },
    uploadStream: async request => {
      calls.push({ method: 'file', ...request, bytes: await bytesOf(request.data) })
      return { receiptId: `file-${calls.length}`, file: { attachmentId: 'durable-file' } }
    },
  }
  const ctx = { attachments, fileUploads, get: name => ({ attachments, fileUploads })[name] }
  const transport = { operation: new AbortController(), downloadResource: async (messageId, attachment) => { downloads.push({ messageId, attachment }); return resources.get(attachment.key) } }
  return { media: new FeishuMedia(ctx, { ...config, ...extraConfig }, transport, () => now), ctx, transport, calls, downloads, files }
}
async function workspace(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dsh-feishu-media-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const root = path.join(directory, 'workspace')
  await mkdir(root)
  return { directory, root }
}

test('prepareInput returns standard content with exact-session staged image and file receipts', async () => {
  const file = Buffer.from('original file bytes\0')
  const { media, calls, downloads } = fixture({ resources: new Map([['img_v3_test', png], ['file_v3_test', file]]) })
  const content = await media.prepareInput('session_exact', { ...item, attachments: [...item.attachments, { kind: 'file', key: 'file_v3_test', name: 'notes.txt' }] })
  assert.deepEqual(content, [{ type: 'text', text: '检查' }, { type: 'file', receiptId: 'image-1' }, { type: 'file', receiptId: 'file-2' }])
  assert.deepEqual(calls.map(call => [call.method, call.sessionId, call.mediaType]), [['image', 'session_exact', 'image/png'], ['file', 'session_exact', undefined]])
  assert.deepEqual(calls[0].bytes, png)
  assert.deepEqual(calls[1].bytes, file)
  assert.equal(downloads.length, 2)
  assert.deepEqual(await media.prepareInput('session_exact', { text: 'only text' }), [{ type: 'text', text: 'only text' }])
})

test('pure image content retains an empty text part and a staged image receipt', async () => {
  const { media } = fixture()
  assert.deepEqual(await media.prepareInput('session_exact', { ...item, text: '' }), [{ type: 'text', text: '' }, { type: 'file', receiptId: 'image-1' }])
})

test('authorization, age, invalid keys, counts and unavailable services fail before download', async () => {
  for (const patch of [{ userId: 'ou_other' }, { chatId: 'oc_other' }, { createdAt: now - 31 * 60_000 }, { createdAt: now + 300_001 }, { attachments: [{ kind: 'image', key: '../../secret' }] }, { attachments: Array.from({ length: 11 }, () => item.attachments[0]) }]) {
    const { media, downloads } = fixture()
    await assert.rejects(() => media.prepareInput('session_exact', { ...item, ...patch }), InputError)
    assert.equal(downloads.length, 0)
  }
  const { media, ctx, downloads } = fixture()
  delete ctx.fileUploads.uploadImageStream
  await assert.rejects(() => media.prepareInput('session_exact', item), InputError)
  assert.equal(downloads.length, 0)
})

const accessChanges = [
  ['user revoked', fixture => { fixture.media.config.allowedOpenIds = [] }, InputError],
  ['chat revoked', fixture => { fixture.media.config.allowedChatIds = ['oc_other'] }, InputError],
  ['message expired', fixture => { fixture.media.now = () => now + 31 * 60_000 }, InputError],
  ['transport closed', fixture => { fixture.transport.closed = true }, Error],
  ['operation aborted', fixture => { fixture.transport.operation.abort() }, Error],
]

function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

test('download await rechecks access before another resource download or any staging', async t => {
  for (const [name, change, errorType] of accessChanges) await t.test(name, async () => {
    const current = fixture()
    const started = deferred()
    const release = deferred()
    const download = current.transport.downloadResource
    current.transport.downloadResource = async (...args) => {
      const bytes = await download(...args)
      started.resolve()
      await release.promise
      return bytes
    }
    const preparing = current.media.prepareInput('session_exact', { ...item, attachments: [item.attachments[0], item.attachments[0]] })
    await started.promise
    change(current)
    release.resolve()
    await assert.rejects(preparing, errorType)
    assert.equal(current.downloads.length, 1, 'revoked input must not fetch the next resource')
    assert.equal(current.calls.length, 0, 'revoked input must not invoke staging or cold-restore a Session')
  })
})

test('image and file staging await rechecks access before returning any prompt content', async t => {
  for (const kind of ['image', 'file']) {
    for (const [name, change, errorType] of accessChanges) await t.test(`${kind}: ${name}`, async () => {
      const attachment = { kind, key: kind === 'image' ? 'img_v3_test' : 'file_v3_test' }
      const current = fixture({ resources: new Map([[attachment.key, kind === 'image' ? png : Buffer.from('file')]]) })
      const method = kind === 'image' ? 'uploadImageStream' : 'uploadStream'
      const upload = current.ctx.fileUploads[method]
      const started = deferred()
      const release = deferred()
      current.ctx.fileUploads[method] = async request => {
        const receipt = await upload(request)
        started.resolve()
        await release.promise
        return receipt
      }
      const preparing = current.media.prepareInput('session_exact', { ...item, attachments: [attachment] })
      await started.promise
      change(current)
      release.resolve()
      await assert.rejects(preparing, errorType)
      assert.equal(current.calls.length, 1)
    })
  }
})

test('revocation during the first staging await prevents staging the next downloaded resource', async () => {
  const current = fixture()
  const upload = current.ctx.fileUploads.uploadImageStream
  current.ctx.fileUploads.uploadImageStream = async request => {
    const receipt = await upload(request)
    current.media.config.allowedOpenIds = []
    return receipt
  }
  await assert.rejects(() => current.media.prepareInput('session_exact', { ...item, attachments: [item.attachments[0], item.attachments[0]] }), InputError)
  assert.equal(current.downloads.length, 2)
  assert.equal(current.calls.length, 1)
})

test('unsupported and invalid image bytes fail; files are never inferred into image prompts', async () => {
  const { media, calls } = fixture({ resources: new Map([['img_v3_test', Buffer.from('<svg/>')]]) })
  await assert.rejects(() => media.prepareInput('session_exact', item), InputError)
  assert.equal(calls.length, 0)
  const fileFixture = fixture({ resources: new Map([['file_v3_image', png]]) })
  await fileFixture.media.prepareInput('session_exact', { ...item, attachments: [{ kind: 'file', key: 'file_v3_image', name: 'image.png' }] })
  assert.equal(fileFixture.calls[0].method, 'file')
})

test('byte and total limits reject inputs before any receipt is staged', async () => {
  for (const resources of [new Map([['img_v3_test', Buffer.alloc(0)]]), new Map([['img_v3_test', Buffer.alloc(MAX_MEDIA_BYTES + 1)]])]) {
    const { media, calls } = fixture({ resources })
    await assert.rejects(() => media.prepareInput('session_exact', item), InputError)
    assert.equal(calls.length, 0)
  }
  const { media, calls } = fixture({ resources: new Map([['file_v3_one', Buffer.alloc(16 * 1024 * 1024)], ['file_v3_two', Buffer.alloc(16 * 1024 * 1024)]]) })
  await assert.rejects(() => media.prepareInput('session_exact', { ...item, attachments: [{ kind: 'file', key: 'file_v3_one' }, { kind: 'file', key: 'file_v3_two' }] }), InputError)
  assert.equal(calls.length, 0)
})

test('transient media failures remain retryable and never reveal SDK details', async () => {
  const { media, transport } = fixture()
  transport.downloadResource = async () => { throw new Error('SECRET Bearer raw-SDK-error') }
  await assert.rejects(() => media.prepareInput('session_exact', item), error => !(error instanceof InputError) && error.message === '附件读取或暂存失败，请重试。')
  const staged = fixture()
  staged.ctx.fileUploads.uploadImageStream = async () => { throw { code: 'session/attachment-invalid', message: 'private decoder failure' } }
  await assert.rejects(() => staged.media.prepareInput('session_exact', item), error => error instanceof InputError && !error.message.includes('private'))
  const aborted = fixture()
  aborted.transport.operation.abort()
  await assert.rejects(() => aborted.media.prepareInput('session_exact', item), /附件读取或暂存失败/)
  assert.equal(aborted.downloads.length, 0)
})

test('snapshotFile stores exact original bytes and durable snapshots survive source replacement', async t => {
  const { root } = await workspace(t)
  const file = path.join(root, 'screenshot.png')
  await writeFile(file, png)
  const { media } = fixture({ extraConfig: { workspaceRoots: [root] } })
  const snapshot = await media.snapshotFile({ path: file, description: 'screenshot' })
  assert.equal(snapshot.kind, 'image')
  assert.equal(snapshot.sourcePath, await realpath(file))
  assert.equal(snapshot.name, 'screenshot.png')
  assert.match(snapshot.ref.attachmentId, /^sha256:[a-f0-9]{64}$/)
  assert.equal(snapshot.ref.bytes, png.length)
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot)), snapshot)
  await rename(file, `${file}.old`)
  await writeFile(file, Buffer.from('replacement'))
  assert.deepEqual(await media.readSnapshot(snapshot), png)
  const text = await media.snapshotBytes(Buffer.from('complete output\0'), 'response.txt')
  assert.equal(text.kind, 'file')
  assert.equal(text.sourcePath, undefined)
  assert.deepEqual(await media.readSnapshot(text), Buffer.from('complete output\0'))
})

test('snapshotFile enforces workspace containment, nonempty regular files and size without following escape links', async t => {
  const { root, directory } = await workspace(t)
  const outside = path.join(directory, 'outside.txt')
  const empty = path.join(root, 'empty.txt')
  const large = path.join(root, 'large.bin')
  const escaped = path.join(root, 'escape.txt')
  await writeFile(outside, 'private')
  await writeFile(empty, '')
  await writeFile(large, '')
  await truncate(large, MAX_MEDIA_BYTES + 1)
  await symlink(outside, escaped)
  const { media } = fixture({ extraConfig: { workspaceRoots: [root] } })
  for (const candidate of [outside, empty, large, escaped, root, 'relative.txt']) await assert.rejects(() => media.snapshotFile({ path: candidate }), InputError)
  await assert.rejects(() => media.snapshotBytes(Buffer.alloc(0), 'empty.txt'), InputError)
  await assert.rejects(() => media.snapshotBytes(Buffer.alloc(MAX_MEDIA_BYTES + 1), 'big.bin'), InputError)
  const svg = path.join(root, 'vector.svg')
  await writeFile(svg, '<svg/>')
  assert.equal((await media.snapshotFile({ path: svg })).kind, 'file')
  const fifo = path.join(root, 'pipe')
  await promisify(execFile)('mkfifo', [fifo])
  await assert.rejects(() => media.snapshotFile({ path: fifo }), InputError)
})

test('snapshot refuses in-place changes during streaming and bounded read rejects corrupt or oversized refs', async t => {
  const { root } = await workspace(t)
  const file = path.join(root, 'output.bin')
  await writeFile(file, Buffer.alloc(128 * 1024, 1))
  const { media, ctx } = fixture({ extraConfig: { workspaceRoots: [root] } })
  const save = ctx.attachments.saveFileStream
  ctx.attachments.saveFileStream = async ({ data, name }) => save({ name, data: (async function* () { let first = true; for await (const chunk of data) { yield chunk; if (first) { first = false; await writeFile(file, Buffer.from('replaced')) } } })() })
  await assert.rejects(() => media.snapshotFile({ path: file }), InputError)
  const ref = { attachmentId: `sha256:${'a'.repeat(64)}`, name: 'test.bin', bytes: 1 }
  ctx.attachments.readFileStream = async function* () { yield Buffer.alloc(MAX_MEDIA_BYTES); yield Buffer.from('overflow') }
  await assert.rejects(() => media.readSnapshot({ kind: 'file', name: ref.name, ref }), InputError)
  await assert.rejects(() => media.readSnapshot({ kind: 'file', ref: { ...ref, bytes: MAX_MEDIA_BYTES + 1 } }), InputError)
})

test('image detection recognizes only DSH-supported signatures', () => {
  assert.equal(imageMediaType(png), 'image/png')
  assert.equal(imageMediaType(Buffer.from([255, 216, 255, 0])), 'image/jpeg')
  assert.equal(imageMediaType(Buffer.from('GIF89a')), 'image/gif')
  assert.equal(imageMediaType(Buffer.from('RIFFxxxxWEBP')), 'image/webp')
  assert.equal(imageMediaType(Buffer.from('<svg/>')), undefined)
  assert.equal(imageMediaType(Buffer.from('BM bitmap')), undefined)
})
