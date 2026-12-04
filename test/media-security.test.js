import test from 'node:test'
import assert from 'node:assert/strict'
import { incomingMessage, validAttachment, MAX_ATTACHMENTS } from '../lib/security.js'

const now = Date.now()
const config = { allowedOpenIds: ['ou_allowed'], allowedChatIds: ['oc_allowed'], maxMessageAgeMinutes: 30, maxPromptChars: 2000 }
function event(type = 'image', content = { image_key: 'img_v3_test-only' }, patch = {}) {
  return { sender: { sender_type: 'user', sender_id: { open_id: 'ou_allowed' } }, message: { message_id: 'om_test', chat_id: 'oc_allowed', chat_type: 'p2p', create_time: String(now), message_type: type, content: JSON.stringify(content), ...patch } }
}

test('incoming image and file preserve old fields and allow empty text', () => {
  const image = incomingMessage(event(), config, now)
  assert.equal(image.text, '')
  assert.deepEqual(image.attachments, [{ kind: 'image', key: 'img_v3_test-only' }])
  assert.equal(image.status, 'pending')
  const file = incomingMessage(event('file', { file_key: 'file_v3_test', file_name: '报告.pdf' }), config, now)
  assert.deepEqual(file.attachments, [{ kind: 'file', key: 'file_v3_test', name: '报告.pdf' }])
  assert.equal(incomingMessage(event('text', { text: 'hello' }), config, now).attachments, undefined)
})

test('direct and localized rich posts retain text, title and ordered image/file resources', () => {
  const body = { title: '检查图片', content: [[{ tag: 'at', user_id: 'ou_bot' }, { tag: 'text', text: '看这里' }, { tag: 'img', image_key: 'img_v3_one' }], [{ tag: 'a', text: '官网', href: 'https://example.test/' }, { tag: 'file', file_key: 'file_v3_two', file_name: 'notes.txt' }]] }
  for (const content of [body, { zh_cn: body }, { en_us: body }]) {
    const item = incomingMessage(event('post', content), config, now)
    assert.equal(item.text, '检查图片\n看这里\n官网 (https://example.test/)')
    assert.deepEqual(item.attachments, [{ kind: 'image', key: 'img_v3_one' }, { kind: 'file', key: 'file_v3_two', name: 'notes.txt' }])
  }
})

test('media normalization preserves sender, age, permission and group-reference gates', () => {
  assert.equal(incomingMessage({ ...event(), sender: { sender_type: 'app' } }, config, now), null)
  assert.equal(incomingMessage(event('image', { image_key: 'img_v3_test' }, { create_time: String(now - 31 * 60_000) }), config, now), null)
  assert.equal(incomingMessage(event('image', { image_key: 'img_v3_test' }, { create_time: String(now + 300_001) }), config, now), null)
  assert.equal(incomingMessage(event(), { ...config, allowedOpenIds: [] }, now), null)
  assert.equal(incomingMessage(event('image', { image_key: 'img_v3_test' }, { chat_type: 'group' }), config, now), null)
  const quoted = incomingMessage(event('image', { image_key: 'img_v3_test' }, { chat_type: 'group', parent_id: 'om_bot' }), config, now)
  assert.equal(quoted.parentId, 'om_bot', 'bridge still must attest same user/chat quote')
  assert.equal(incomingMessage(event('post', { content: [[{ tag: 'text', text: '/dsh whoami' }, { tag: 'img', image_key: 'img_v3_test' }]] }), { ...config, allowedOpenIds: [] }, now), null)
})

test('reject malformed or excessive attachment keys before any resource handling', () => {
  for (const key of ['', '../img_v3_test', 'https://example.test/image', 'img_v3_test?q=1', 'file_v3_wrong', `img_${'x'.repeat(256)}`, 'img_bad\nkey']) assert.equal(incomingMessage(event('image', { image_key: key }), config, now), null)
  assert.equal(validAttachment({ kind: 'file', key: 'file_v3_ok', name: '../bad' }), false)
  assert.equal(incomingMessage(event('post', { content: [Array.from({ length: MAX_ATTACHMENTS + 1 }, (_, i) => ({ tag: 'img', image_key: `img_v3_${i}` }))] }), config, now), null)
  assert.equal(incomingMessage(event('post', { content: [{ tag: 'img', image_key: 'img_v3_bad' }] }), config, now), null)
  assert.equal(incomingMessage(event('image', {}, { content: '{' }), config, now), null)
})
