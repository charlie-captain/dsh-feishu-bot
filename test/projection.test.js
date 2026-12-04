import test from 'node:test'
import assert from 'node:assert/strict'
import { fold, initialState, projectionDefinition, userMessageAt, userMessagePreview } from '../lib/projection.js'

const input = (seq, text, kind = 'user', extra = {}) => ({ type: 'user/message', seq, data: {
  role: 'user', source: { kind }, content: [{ type: 'text', text }], ...extra,
} })

test('user previews follow human input and ignore injected, runtime and non-text content', () => {
  let state = fold(initialState(), { type: 'turn/start', seq: 1, data: { turn: 3 } })
  state = fold(state, input(2, '  最新问题\n\t继续完善 *细节*  '))
  for (const kind of ['runtime-context', 'plugin', 'goal', 'subagent']) state = fold(state, input(3, `PRIVATE_${kind}`, kind))
  state = fold(state, input(4, 'PRIVATE_ROLE', 'user', { role: 'assistant' }))
  assert.deepEqual(userMessageAt(state), { seq: 2, turn: 3, text: '最新问题 继续完善 *细节*' })
  state = fold(state, input(5, '', 'user', { content: [{ type: 'image', url: 'PRIVATE_IMAGE' }] }))
  assert.deepEqual(userMessageAt(state), { seq: 5, turn: 3, text: '' })
  assert.doesNotMatch(JSON.stringify(state), /PRIVATE/)
  state = fold(state, input(6, '<system-reminder>用户自己的原文</system-reminder>'))
  assert.equal(userMessageAt(state).text, '<system-reminder>用户自己的原文</system-reminder>')
  projectionDefinition.stateSchema.parse(state)
})

test('batched events resolve each historical user preview at its own seq across turns', () => {
  let state = initialState()
  for (const event of [
    { type: 'turn/start', seq: 1, data: { turn: 1 } }, input(2, '第一条问题'),
    { type: 'turn/end', seq: 3, data: { turn: 1 } },
    { type: 'turn/start', seq: 4, data: { turn: 2 } }, input(5, '最新追问'),
    { type: 'turn/end', seq: 6, data: { turn: 2 } },
  ]) state = fold(state, event)
  assert.equal(userMessageAt(state, 1), undefined)
  assert.deepEqual(userMessageAt(state, 3), { seq: 2, turn: 1, text: '第一条问题' })
  assert.deepEqual(userMessageAt(state, 4), { seq: 2, turn: 1, text: '第一条问题' })
  assert.deepEqual(userMessageAt(state, 5), { seq: 5, turn: 2, text: '最新追问' })
  assert.equal(userMessageAt(state).text, '最新追问')
  projectionDefinition.stateSchema.parse(state)
  assert.equal(projectionDefinition.stateVersion, 2)
  assert.equal(userMessageAt(undefined), undefined)
})

test('previews bound retained history and Unicode text without losing a surrogate half', () => {
  let state = initialState()
  for (let seq = 1; seq <= 100; seq++) state = fold(state, input(seq, `${seq}: ${'😀'.repeat(200)}`))
  assert.equal(state.userMessages.length, 32)
  assert.equal(userMessageAt(state).seq, 100)
  const text = userMessagePreview('😀'.repeat(200))
  assert.equal(Array.from(text).length, 120)
  assert.ok(text.endsWith('…（已截断，请在 DSH 查看全文）'))
  assert.doesNotMatch(text, /[\uD800-\uDFFF]/u)
})
