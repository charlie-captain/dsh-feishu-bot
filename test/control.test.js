import test from 'node:test'
import assert from 'node:assert/strict'
import { FeishuControls } from '../lib/control.js'
import { FeishuBridge } from '../lib/bridge.js'
import { bridgeDomain } from '../lib/storage.js'
import { InputError } from '../lib/security.js'

function fixture(options = {}) {
  const calls = { state: [], cancel: [], updateQueue: [], require: [], resolve: [], respond: [], writes: [] }
  const rows = new Map(['session-a', 'session-b', 'quoted-session'].map(sessionId => [sessionId, { sessionId, cwd: '/allowed', running: true }]))
  let running = options.running ?? true
  let turn = options.turn ?? 4
  let start = options.start ?? 40
  let queue = options.queue ?? []
  let active = options.active ?? true
  const records = new Map()
  const item = { id: 'control-item', text: '', chatType: 'p2p', chatId: 'chat', userId: 'owner', status: 'pending' }
  records.set(item.id, { ...item })
  const binding = { sessionId: 'session-a', sessions: ['session-a', 'session-b'] }
  const bridge = {
    config: { allowedOpenIds: ['owner'], allowedChatIds: [], maxReplyChars: 6000 },
    abort: new AbortController(),
    canonicalTarget(value) { return value },
    quotedSession(value) { return value.parentId === 'known-quote' ? 'quoted-session' : undefined },
    async requireSession(sessionId) {
      calls.require.push(sessionId)
      await options.onRequire?.(sessionId, bridge)
      const row = rows.get(sessionId)
      if (!row) throw new InputError('该对话不存在、不可见，或工作目录不在允许范围内。')
      return row
    },
    async resolveSession(selector) {
      calls.resolve.push(selector)
      return bridge.requireSession(selector === '2' ? 'session-b' : selector)
    },
    async respond(value, text, extra) {
      const response = { item: value, text, ...extra }
      calls.respond.push(response)
      await options.onRespond?.(response)
      return response
    },
    inbox: {
      get(id) { return records.get(id) },
      async put(id, value) {
        calls.writes.push(value)
        await options.onPut?.(value, bridge)
        records.set(id, structuredClone(value))
      },
    },
    ctx: {
      agents: {
        get() { return active ? { session: {}, status: running ? 'running' : 'idle' } : undefined },
        turnBoundaryOf() { return { lastTurn: turn, openTurnStartSeq: start, lastStepStartSeq: 43, lastStepBoundary: { kind: 'end', seq: 44 } } },
      },
      sessionController: {
        async state(request, signal) {
          calls.state.push({ request, signal })
          if (options.onState) return options.onState(request, bridge)
          return { cursor: 49, active, running, queue: active ? structuredClone(queue) : null, pendingInput: ['approval'] }
        },
        cancel(request) {
          calls.cancel.push(request)
          assert.equal(records.get(item.id).control.attempted, true, 'durable marker precedes native cancel')
          if (options.onCancel) return options.onCancel(request, bridge)
          return { accepted: true }
        },
        async updateQueue(request) {
          calls.updateQueue.push(request)
          assert.equal(records.get(item.id).control.attempted, true, 'durable marker precedes native remove')
          if (options.onUpdateQueue) return options.onUpdateQueue(request, bridge)
          queue = queue.filter(value => value.id !== request.itemId)
          return { accepted: true }
        },
      },
    },
  }
  const controls = new FeishuControls(bridge)
  return {
    controls, bridge, item, binding, calls, records, rows,
    setTurn(value, boundary = value * 10) { turn = value; start = boundary },
    setRunning(value) { running = value },
    setQueue(value) { queue = value },
  }
}

const pending = (id, placement = 'queued', text = `用户任务 ${id}`) => ({
  id, placement, rpcId: `request-${id}`, content: [{ type: 'text', text }],
})

test('queue reads native state.queue, shows six exact occurrences, and fixes paging to the card session', async () => {
  const queue = Array.from({ length: 8 }, (_, i) => pending(`occurrence-${i}`, i === 1 ? 'steering' : i === 2 ? 'context' : 'queued'))
  queue[0].content.push({ type: 'reasoning', text: 'PRIVATE_REASONING' }, { type: 'image', data: 'PRIVATE_BYTES' })
  const f = fixture({ queue })
  f.item.cardAction = { name: 'queue', sessionId: 'session-b' }
  const response = await f.controls.queue(f.item, f.binding, '', 0)
  assert.deepEqual(f.calls.state[0].request, { sessionId: 'session-b' })
  assert.equal(f.calls.state[0].signal, f.bridge.abort.signal)
  assert.equal(response.sessionId, 'session-b')
  assert.match(response.text, /待执行消息：8/)
  assert.match(response.text, /下一步 · 用户补充/)
  assert.match(response.text, /下一步 · 上下文/)
  assert.doesNotMatch(response.text, /PRIVATE|approval|occurrence-6/)
  const actions = response.cardOptions.groups.flat()
  const removals = actions.filter(action => action.name === 'queue-remove')
  assert.equal(removals.length, 6)
  assert.deepEqual(removals.map(action => action.argument), queue.slice(0, 6).map(value => value.id))
  assert.ok(actions.every(action => action.sessionId === 'session-b'))
  assert.equal(actions.find(action => action.label === '下一页').page, 1)
  const next = await f.controls.queue(f.item, { ...f.binding, sessionId: 'session-a' }, '', 999)
  assert.match(next.text, /第 2\/2 页/)
  assert.equal(next.cardOptions.groups.flat().filter(action => action.name === 'queue-remove').length, 2)
  assert.equal(f.calls.updateQueue.length, 0)
  assert.equal(f.calls.cancel.length, 0)
})

test('queue text previews are escaped and bounded and never expose non-text content', async () => {
  const value = pending('exact', 'queued', '**unsafe** <tag> ' + '界'.repeat(10000))
  value.content.push({ type: 'file', name: 'PRIVATE_FILE', source: 'PRIVATE_SOURCE' })
  const f = fixture({ queue: [value] })
  const response = await f.controls.queue(f.item, f.binding)
  assert.match(response.text, /\\\*\\\*unsafe/)
  assert.doesNotMatch(response.text, /PRIVATE/)
  assert.ok(response.text.length < 1600)
  f.setQueue([{ id: 'only-file', placement: 'queued', content: [{ type: 'image', data: 'PRIVATE_IMAGE' }] }])
  assert.match((await f.controls.queue(f.item, f.binding)).text, /附件或非文本消息/)
})

test('a cold state has no readable native queue and does not activate or cancel an agent', async () => {
  const f = fixture({ active: false, running: false })
  const response = await f.controls.queue(f.item, f.binding)
  assert.match(response.text, /未载入/)
  assert.match(response.text, /暂不可读/)
  assert.equal(response.cardOptions.groups.flat().filter(action => action.name === 'queue-remove').length, 0)
  assert.equal(f.calls.cancel.length, 0)
})

test('queue target resolution prefers selector, then known quote, then binding and rejects unknown quotes', async () => {
  const f = fixture()
  await f.controls.queue(f.item, f.binding, '2')
  assert.equal(f.calls.state.at(-1).request.sessionId, 'session-b')
  f.item.parentId = 'known-quote'
  await f.controls.queue(f.item, f.binding)
  assert.equal(f.calls.state.at(-1).request.sessionId, 'quoted-session')
  f.item.parentId = 'unknown-quote'
  await assert.rejects(f.controls.queue(f.item, f.binding), /引用无法匹配/)
  delete f.item.parentId
  await f.controls.queue(f.item, f.binding)
  assert.equal(f.calls.state.at(-1).request.sessionId, 'session-a')
})

test('stop uses the exact card session and current turn while preserving pending inbox work', async () => {
  const f = fixture({ queue: [pending('retained')] })
  f.item.cardAction = { name: 'stop', sessionId: 'session-b', turn: 4 }
  const response = await f.controls.stop(f.item, f.binding, '2')
  assert.deepEqual(f.calls.cancel, [{ sessionId: 'session-b' }])
  assert.equal(f.calls.resolve.length, 0)
  assert.equal(f.records.get(f.item.id).control.turn, 4)
  assert.equal(f.records.get(f.item.id).control.turnStartSeq, 40)
  assert.equal(f.records.get(f.item.id).control.done, true)
  assert.match(response.text, /已请求停止第 4 轮/)
  assert.ok(response.cardOptions.groups.flat().every(action => action.sessionId === 'session-b'))
  assert.equal(f.calls.updateQueue.length, 0)
  await f.controls.queue({ ...f.item, cardAction: { name: 'queue', sessionId: 'session-b' } }, f.binding)
  assert.match(f.calls.respond.at(-1).text, /retained/)
})

test('a stale stop button cannot cancel the current later turn', async () => {
  const f = fixture({ turn: 5, start: 70 })
  f.item.cardAction = { name: 'stop', sessionId: 'session-a', turn: 4 }
  const response = await f.controls.stop(f.item, f.binding)
  assert.match(response.text, /第 4 轮已结束/)
  assert.equal(f.calls.cancel.length, 0)
})

test('old stop cards lacking a turn and idle sessions return friendly messages without cancellation', async () => {
  const old = fixture()
  old.item.cardAction = { name: 'stop', sessionId: 'session-a' }
  assert.match((await old.controls.stop(old.item, old.binding)).text, /缺少本轮标识/)
  assert.equal(old.calls.cancel.length, 0)
  const idle = fixture({ running: false, start: null })
  assert.match((await idle.controls.stop(idle.item, idle.binding)).text, /没有正在执行/)
  assert.equal(idle.calls.cancel.length, 0)
})

test('stop rechecks the live turn after the durable attempted marker and never cancels a newly started turn', async () => {
  let f
  f = fixture({ onPut(value) {
    if (value.control?.attempted && !value.control.done) f.setTurn(5, 80)
  } })
  const response = await f.controls.stop(f.item, f.binding)
  assert.match(response.text, /当前任务未被停止/)
  assert.equal(f.calls.cancel.length, 0)
})

test('stop checks the precise turn start even when the numeric turn is reused', async () => {
  let f
  f = fixture({ onPut(value) {
    if (value.control?.attempted && !value.control.done) f.setTurn(4, 81)
  } })
  assert.match((await f.controls.stop(f.item, f.binding)).text, /当前任务未被停止/)
  assert.equal(f.calls.cancel.length, 0)
})

test('a response failure followed by retry and session selection change cannot recancel', async () => {
  let fail = true
  const f = fixture({ onRespond() { if (fail) { fail = false; throw new Error('response failed') } } })
  await assert.rejects(f.controls.stop(f.item, f.binding), /response failed/)
  f.setTurn(5, 80)
  await new FeishuControls(f.bridge).stop(f.item, { ...f.binding, sessionId: 'session-b' })
  assert.equal(f.calls.cancel.length, 1)
  assert.equal(f.calls.respond.at(-1).sessionId, 'session-a')
  assert.ok(f.calls.require.every(id => id === 'session-a'))
})

test('lost cancel acknowledgement and a persisted attempted marker are never replayed after restart', async () => {
  const f = fixture({ onCancel() { throw new Error('lost acknowledgement') } })
  assert.match((await f.controls.stop(f.item, f.binding)).text, /不会自动再次取消/)
  f.setTurn(5, 80)
  await new FeishuControls(f.bridge).stop(f.item, f.binding)
  assert.equal(f.calls.cancel.length, 1)
  const stored = f.records.get(f.item.id)
  f.records.set(f.item.id, { ...stored, control: { ...stored.control, done: false, note: undefined } })
  await new FeishuControls(f.bridge).stop(f.item, f.binding)
  assert.equal(f.calls.cancel.length, 1)
})

test('failure to save the attempted stop marker does not issue a cancellation', async () => {
  const f = fixture({ onPut(value) { if (value.control?.attempted) throw new Error('disk failed') } })
  await assert.rejects(f.controls.stop(f.item, f.binding), /disk failed/)
  assert.equal(f.calls.cancel.length, 0)
})

test('rapid duplicate stop execution shares one operation', async () => {
  const f = fixture()
  await Promise.all([f.controls.stop(f.item, f.binding), f.controls.stop(f.item, f.binding)])
  assert.equal(f.calls.cancel.length, 1)
  assert.equal(f.calls.respond.length, 1)
})

test('remove forwards the exact occurrence to native updateQueue and refreshes the fixed session', async () => {
  const f = fixture({ queue: [pending('first'), pending('exact-id', 'steering'), pending('last')] })
  f.item.cardAction = { name: 'queue-remove', argument: 'exact-id', sessionId: 'session-b' }
  const response = await f.controls.remove(f.item, f.binding, 'exact-id')
  assert.deepEqual(f.calls.updateQueue, [{ sessionId: 'session-b', itemId: 'exact-id', action: { kind: 'remove' } }])
  assert.match(response.text, /已从 DSH 待执行队列移除/)
  assert.equal(response.sessionId, 'session-b')
  assert.equal(response.cardOptions.groups.flat().filter(action => action.name === 'queue-remove').length, 2)
  assert.ok(response.cardOptions.groups.flat().every(action => action.sessionId === 'session-b'))
  assert.equal(f.records.get(f.item.id).control.itemId, 'exact-id')
  assert.equal(f.records.get(f.item.id).control.done, true)
  await new FeishuControls(f.bridge).remove(f.item, { ...f.binding, sessionId: 'session-a' }, 'first')
  assert.equal(f.calls.updateQueue.length, 1)
  assert.equal(f.calls.respond.at(-1).sessionId, 'session-b')
})

test('stale queue IDs, numeric display indexes, and rpc IDs cannot remove another pending occurrence', async () => {
  for (const argument of ['consumed-id', '1', 'request-current']) {
    const f = fixture({ queue: [pending('current')] })
    const response = await f.controls.remove(f.item, f.binding, argument)
    assert.equal(f.calls.updateQueue.length, 0)
    assert.match(response.text, /没有移除其他消息/)
    assert.equal(response.cardOptions.groups[0][0].argument, 'current')
  }
})

test('native race between state and remove returns queue-item-not-found without trying a later item', async () => {
  let f
  f = fixture({ queue: [pending('consumed'), pending('later')], onUpdateQueue() {
    f.setQueue([pending('later')])
    throw Object.assign(new Error('queued item is no longer pending'), { code: 'session/queue-item-not-found' })
  } })
  const response = await f.controls.remove(f.item, f.binding, 'consumed')
  assert.match(response.text, /没有移除其他待执行消息/)
  assert.deepEqual(f.calls.updateQueue.map(call => call.itemId), ['consumed'])
  assert.equal(response.cardOptions.groups[0][0].argument, 'later')
})

test('command queue remove accepts only an exact occurrence and preserves remaining queued work', async () => {
  const f = fixture({ queue: [pending('command-id'), pending('other-id')] })
  const response = await f.controls.queue(f.item, f.binding, 'remove command-id')
  assert.equal(f.calls.updateQueue[0].itemId, 'command-id')
  assert.equal(response.cardOptions.groups[0][0].argument, 'other-id')
  const missing = fixture()
  await assert.rejects(missing.controls.queue(missing.item, missing.binding, 'remove'), /精确消息 ID/)
  assert.equal(missing.calls.state.length, 0)
})

test('unconfirmed remove is not replayed on retry or changed binding', async () => {
  const f = fixture({ queue: [pending('once')], onUpdateQueue() { throw new Error('ack lost') } })
  await f.controls.remove(f.item, f.binding, 'once')
  await new FeishuControls(f.bridge).remove(f.item, { ...f.binding, sessionId: 'session-b' }, 'other')
  assert.equal(f.calls.updateQueue.length, 1)
  assert.match(f.calls.respond.at(-1).text, /不会自动重复操作/)
  assert.equal(f.calls.respond.at(-1).sessionId, 'session-a')
})

test('all controls revalidate chat authorization and exact session workspace access', async () => {
  for (const operation of [f => f.controls.stop(f.item, f.binding), f => f.controls.queue(f.item, f.binding), f => f.controls.remove(f.item, f.binding, 'id')]) {
    const denied = fixture({ queue: [pending('id')] })
    denied.bridge.config.allowedOpenIds = []
    await assert.rejects(operation(denied), /不再有权/)
    assert.equal(denied.calls.state.length + denied.calls.cancel.length + denied.calls.updateQueue.length, 0)
    const workspace = fixture({ queue: [pending('id')] })
    workspace.item.cardAction = { name: 'stop', sessionId: 'session-b', turn: 4 }
    workspace.rows.delete('session-b')
    await assert.rejects(operation(workspace), /工作目录不在允许范围/)
    assert.equal(workspace.calls.state.length + workspace.calls.cancel.length + workspace.calls.updateQueue.length, 0)
  }
})

test('persisted controls revalidate target access before replaying even a completed response', async () => {
  const f = fixture()
  await f.controls.stop(f.item, f.binding)
  f.rows.delete('session-a')
  await assert.rejects(new FeishuControls(f.bridge).stop(f.item, { ...f.binding, sessionId: 'session-b' }), /工作目录不在允许范围/)
  assert.equal(f.calls.cancel.length, 1)
})

test('stop fails safely when the native live turn boundary service is unavailable', async () => {
  const f = fixture()
  delete f.bridge.ctx.agents
  await assert.rejects(f.controls.stop(f.item, f.binding), /本轮状态服务暂未就绪/)
  assert.equal(f.calls.cancel.length, 0)
})

const accessChanges = [
  { name: 'user revocation', apply: bridge => { bridge.config.allowedOpenIds = [] }, error: /不再有权/ },
  { name: 'chat revocation', apply: bridge => { bridge.config.allowedChatIds = ['another-chat'] }, error: /不再有权/ },
  { name: 'closing', apply: bridge => { bridge.closing = true }, error: /正在重连或停止/ },
  { name: 'closed', apply: bridge => { bridge.closed = true }, error: /正在重连或停止/ },
  { name: 'aborted read signal', apply: bridge => { bridge.abort.abort() }, error: /正在重连或停止/ },
]
const mutations = [
  { name: 'stop', run: f => f.controls.stop(f.item, f.binding) },
  { name: 'remove', run: f => f.controls.remove(f.item, f.binding, 'exact-id') },
]

for (const mutation of mutations) for (const change of accessChanges) {
  test(`${mutation.name} rejects ${change.name} during or immediately after the final target await`, async () => {
    for (const phase of ['require', 'resolved-target']) {
      let reads = 0
      const f = fixture({ queue: [pending('exact-id')], onRequire(_sessionId, bridge) {
        if (++reads === 2 && phase === 'require') change.apply(bridge)
      } })
      if (phase === 'resolved-target') {
        const target = f.controls.target.bind(f.controls)
        let targets = 0
        f.controls.target = async (...args) => {
          const row = await target(...args)
          if (++targets === 2) queueMicrotask(() => change.apply(f.bridge))
          return row
        }
      }
      await assert.rejects(mutation.run(f), change.error)
      assert.equal(f.calls.cancel.length + f.calls.updateQueue.length, 0, `${phase} must not mutate`)
      assert.equal(f.calls.respond.length, 0, `${phase} must not prepare a response`)
      assert.equal(f.records.get(f.item.id).control.attempted, true, 'an interrupted request keeps its no-replay fence')
    }
  })
}

for (const change of accessChanges) {
  test(`queue panels stop after ${change.name} at each asynchronous read boundary`, async () => {
    for (const phase of ['target', 'panel-require', 'state']) {
      let reads = 0
      const f = fixture({
        onRequire(_sessionId, bridge) {
          reads++
          if ((phase === 'target' && reads === 1) || (phase === 'panel-require' && reads === 2)) change.apply(bridge)
        },
        onState(_request, bridge) {
          if (phase === 'state') change.apply(bridge)
          return { cursor: 49, active: true, running: true, queue: [pending('private-id', 'queued', 'PRIVATE_CONTENT')], pendingInput: [] }
        },
      })
      await assert.rejects(f.controls.queue(f.item, f.binding), change.error)
      assert.equal(f.calls.state.length, phase === 'state' ? 1 : 0, `${phase} must stop before another read`)
      assert.equal(f.calls.respond.length, 0, `${phase} must not expose a panel`)
    }
    const selected = fixture({ onRequire(_sessionId, bridge) { change.apply(bridge) } })
    await assert.rejects(selected.controls.queue(selected.item, selected.binding, '2'), change.error)
    assert.equal(selected.calls.require.length, 1, 'selector resolution must recheck access before another session read')
    assert.equal(selected.calls.state.length + selected.calls.respond.length, 0)
  })
}

test('remove stops after authorization is revoked while native queue state is being sampled', async () => {
  const f = fixture({ onState(_request, bridge) {
    bridge.config.allowedOpenIds = []
    return { cursor: 49, active: true, running: true, queue: [pending('exact-id')], pendingInput: [] }
  } })
  await assert.rejects(f.controls.remove(f.item, f.binding, 'exact-id'), /不再有权/)
  assert.equal(f.calls.updateQueue.length + f.calls.respond.length, 0)
  assert.equal(f.records.get(f.item.id).control.attempted, false)
})

test('the real bridge close lifecycle fences cancel while interaction shutdown is still awaiting', async t => {
  const tables = new Map()
  const domain = { table(name) {
    if (!tables.has(name)) {
      const records = new Map(), schema = bridgeDomain.tables[name].valueSchema
      tables.set(name, {
        get: key => records.has(key) ? structuredClone(records.get(key)) : undefined,
        entries: () => [...records.entries()].map(([key, value]) => [key, structuredClone(value)])[Symbol.iterator](),
        put: async (key, value) => { records.set(key, schema.parse(structuredClone(value))) },
        deleteMany: async keys => { for (const key of keys) records.delete(key); return keys.length },
      })
    }
    return tables.get(name)
  } }
  const now = 1_800_000_000_000, sessionId = 'session-a', cancellations = []
  const config = { allowedOpenIds: ['owner'], allowedChatIds: [], workspaceRoots: [process.cwd()], maxReplyChars: 4000 }
  const ctx = {
    get: () => undefined, logger: { warn() {} },
    agents: { get: () => ({ status: 'running', session: {} }), turnBoundaryOf: () => ({ lastTurn: 4, openTurnStartSeq: 40 }) },
    sessionController: {
      list: async (_request, signal) => {
        signal.throwIfAborted()
        return { items: [{ sessionId, cwd: process.cwd(), running: true }] }
      },
      cancel: request => { cancellations.push(request); return { accepted: true } },
    },
  }
  const bridge = new FeishuBridge(ctx, config, domain, { send() { assert.fail('must not send') } }, () => now)
  bridge.scheduleOutbox = () => {}
  let releaseClose, closing
  bridge.interactions.close = () => new Promise(resolve => { releaseClose = resolve })
  t.after(async () => {
    if (closing) { releaseClose(); await closing }
    else { bridge.interactions.close = async () => {}; await bridge.close() }
  })
  const item = { id: 'closing-stop', text: '/dsh stop', userId: 'owner', chatId: 'oc_chat', chatType: 'p2p', status: 'pending', createdAt: now }
  await bridge.inbox.put(item.id, item)
  const put = bridge.inbox.put.bind(bridge.inbox)
  bridge.inbox.put = async (id, value) => {
    await put(id, value)
    if (value.control?.attempted && !value.control.done && !closing) closing = bridge.close()
  }
  await assert.rejects(bridge.controls.stop(item, { sessionId }), /正在重连或停止/)
  assert.equal(bridge.closing, true)
  assert.equal(bridge.closed, false)
  assert.equal(bridge.abort.signal.aborted, false, 'close has not reached abort yet')
  assert.equal(cancellations.length, 0)
  assert.equal([...bridge.outbox.entries()].length, 0)
  assert.equal(bridge.inbox.get(item.id).control.attempted, true)
})
