import test from 'node:test'
import assert from 'node:assert/strict'
import { createLogBuffer } from '../lib/logs.js'

function fixture() {
  let sink
  const fiber = {}
  const ctx = { fiber, logger: { exporter: value => { sink = value } } }
  const read = createLogBuffer(ctx)
  const emit = (args, options = {}) => sink.export({ ts: 1700000000000, type: 'info', args, fiber: new WeakRef(fiber), ...options })
  return { read, emit, fiber }
}

test('log buffer isolates plugin fibers, bounds memory and returns independent snapshots', () => {
  const { read, emit, fiber } = fixture()
  emit(['another plugin secret'], { fiber: new WeakRef({}) })
  emit(['no owner'], { fiber: undefined })
  emit(['injected context'], { fiber: new WeakRef({ parent: { fiber } }) })
  assert.equal(read().entries[0].message, 'injected context')
  for (let i = 0; i < 510; i++) emit([`event ${i}`])
  const snapshot = read()
  assert.equal(snapshot.capacity, 500)
  assert.equal(snapshot.entries.length, 500)
  assert.equal(snapshot.entries[0].message, 'event 10')
  assert.equal(snapshot.entries.at(-1).message, 'event 509')
  snapshot.entries[0].message = 'changed by a reader'
  assert.equal(read().entries[0].message, 'event 10')
  assert.doesNotMatch(JSON.stringify(snapshot), /another plugin secret|no owner/)
})

test('log export hides structured errors, credentials and control sequences before storage', () => {
  const { read, emit } = fixture()
  const object = { appSecret: 'PRIVATE_OBJECT_SECRET', inspect() { throw new Error('must not inspect') } }
  emit(['upstream %o', object], { type: 'error' })
  emit([new Error('PRIVATE_ERROR_SECRET')], { type: 'warn' })
  emit(['app_secret="PRIVATE_APP_SECRET" access_token=PRIVATE_ACCESS_TOKEN Authorization: Bearer PRIVATE_BEARER\u001b[31m'])
  emit(['x'.repeat(10000)])
  const snapshot = read()
  assert.equal(snapshot.entries[0].level, 'error')
  assert.doesNotMatch(JSON.stringify(snapshot), /PRIVATE_|\\u001b/)
  assert.match(snapshot.entries[2].message, /已隐藏/)
  assert.equal(snapshot.entries[3].message.length, 2000)
})
