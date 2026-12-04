import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setImmediate as nextTick } from 'node:timers/promises'
import { Config } from '../index.js'
import { FeishuBridge } from '../lib/bridge.js'
import { bridgeDomain } from '../lib/storage.js'
import { stableUuid } from '../lib/security.js'

async function fixture(t, { noWeb = false, notify = 'all', secondTarget = false } = {}) {
  const root = await mkdtemp(path.join(await realpath(os.tmpdir()), 'dsh-feishu-input-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let now = 1_800_000_000_000
  const config = Config({ appId: 'cli_test', allowedOpenIds: ['ou_owner', ...(secondTarget ? ['ou_second'] : [])], workspaceRoots: [root] })
  const opened = Promise.withResolvers()
  const inputCards = [], cardWaiters = [], webWaiters = []
  const waitAt = (items, waiters, index) => items[index] ? Promise.resolve(items[index]) : new Promise(resolve => waiters.push({ index, resolve }))
  const notifyWaiters = (items, waiters) => {
    for (let i = waiters.length - 1; i >= 0; i--) if (items[waiters[i].index]) {
      const { index, resolve } = waiters.splice(i, 1)[0]
      resolve(items[index])
    }
  }
  const tables = new Map()
  const domain = { table(name) {
    if (!tables.has(name)) {
      const rows = new Map()
      tables.set(name, {
        get: key => structuredClone(rows.get(key)),
        entries: () => [...rows.entries()].map(([key, value]) => [key, structuredClone(value)])[Symbol.iterator](),
        put: async (key, value) => {
          rows.set(key, bridgeDomain.tables[name].valueSchema.parse(structuredClone(value)))
          if (name === 'outbox' && value.interaction?.state === 'pending') {
            opened.resolve()
            if (!inputCards.some(card => card.id === key)) inputCards.push(value)
            notifyWaiters(inputCards, cardWaiters)
          }
        },
        deleteMany: async keys => { keys.forEach(key => rows.delete(key)); return keys.length },
      })
    }
    return tables.get(name)
  } }
  const handlers = new Map()
  const web = [], cancellations = [], prompts = [], sent = [], updates = [], recalls = []
  const ctx = {
    logger: { warn() {}, info() {} },
    get: () => undefined,
    workingDirectory: { get: session => session.cwd },
    sessionQuery: { readTitle: async () => ({ title: '需要确认的任务' }) },
    sessionController: {
      list: async () => ({ items: [{ sessionId: 'session-alpha', cwd: root }] }),
      prompt: async request => { prompts.push(request); return { accepted: true } },
    },
    on(event, listener, options) {
      const list = handlers.get(event) ?? []
      list[options?.prepend ? 'unshift' : 'push'](listener)
      handlers.set(event, list)
    },
    waterfall(scope, event, request, fallback) {
      const list = [...(handlers.get(event) ?? [])]
      const dispatch = () => {
        const listener = list.shift()
        return listener ? listener.call(scope, request, dispatch) : fallback()
      }
      return dispatch()
    },
  }
  for (const kind of ['approval', 'questions']) ctx.on(kind === 'approval' ? 'approval/request' : 'user-questions/request', request => {
    if (noWeb) return kind === 'approval' ? 'unavailable' : Promise.reject(Object.assign(new Error('No UI'), { code: 'NO_PROVIDER' }))
    const result = Promise.withResolvers()
    const stop = () => {
      cancellations.push(request)
      if (kind === 'approval') result.resolve('cancelled')
      else result.reject(Object.assign(new Error('Cancelled UI'), { name: 'UserQuestionError', code: 'ASK_ABORTED' }))
    }
    request.signal?.addEventListener('abort', stop, { once: true })
    web.push({ request, resolve: value => { request.signal?.removeEventListener('abort', stop); result.resolve(value) }, reject: result.reject })
    notifyWaiters(web, webWaiters)
    return result.promise
  })
  const transport = {
    status: () => 'connected',
    send: async record => { const id = `om_input_card_${sent.length + 1}`; sent.push({ ...record, messageId: id }); return id },
    update: async (record, messageId) => { updates.push({ ...record, messageId }); return { messageId } },
    recall: async messageId => { recalls.push(messageId); return { messageId } },
  }
  const bridge = new FeishuBridge(ctx, config, domain, transport, () => now)
  bridge.wake = () => {}
  bridge.scheduleOutbox = () => {}
  bridge.interactions.install(ctx)
  t.after(() => bridge.close())
  for (const [userId, chatId] of [['ou_owner', 'oc_personal'], ...(secondTarget ? [['ou_second', 'oc_second']] : [])]) {
    await bridge.bindings.put(stableUuid(`binding:${chatId}:${userId}`), {
      chatId, userId, chatType: 'p2p', sessionId: 'session-alpha', watched: ['session-alpha'],
      notify, sessions: [], directories: [], updatedAt: now,
    })
  }
  const agent = { id: 'session-alpha', session: { header: {}, cwd: root } }
  const parent = new AbortController()
  let eventId = 0
  function start(kind = 'approval', extra = {}) {
    const request = Object.freeze({ agent, signal: parent.signal,
      ...(kind === 'approval' ? { toolName: 'bash', reason: 'Confirm this operation', displayReason: { en: 'Confirm', zh_CN: '执行本次命令' } }
        : { questions: [{ id: 'color', question: '选择颜色', options: [{ label: '红色' }, { label: '蓝色' }] }] }), ...extra })
    const promise = Promise.resolve(ctx.waterfall({ agent }, kind === 'approval' ? 'approval/request' : 'user-questions/request', request,
      () => kind === 'approval' ? 'unavailable' : Promise.reject(new Error('no provider'))))
    void promise.catch(() => {})
    return { request, promise }
  }
  async function ready() {
    await opened.promise
    await nextTick()
    await bridge.drain()
    return [...bridge.outbox.entries()].map(([, row]) => row).filter(row => row.interaction)
  }
  function event(record, argument, formValue, extra = {}) {
    const token = Object.entries(record.actions).find(([, action]) => action.argument === argument)?.[0]
    assert.ok(token, `Missing action ${argument}`)
    return {
      header: { app_id: config.appId, event_type: 'card.action.trigger', event_id: `evt_${++eventId}`, create_time: String(now) },
      event: { operator: { open_id: record.userId }, context: { open_message_id: record.messageId, open_chat_id: record.chatId },
        action: { value: { dsh_action: token }, ...(formValue === undefined ? {} : { form_value: formValue }) }, ...extra },
    }
  }
  return { root, config, domain, bridge, ctx, agent, parent, start, ready, event, web, cancellations, prompts, sent, updates, recalls,
    now: () => now, advance: ms => { now += ms },
    cardAt: index => waitAt(inputCards, cardWaiters, index), webAt: index => waitAt(web, webWaiters, index) }
}

test('interaction cards identify the latest human input instead of the session title', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  f.bridge.projection = { stateOf: session => {
    assert.equal(session, f.agent.session)
    return { userMessages: [{ seq: 2, turn: 1, text: '请继续检查 *最新问题*' }] }
  } }
  const { promise } = f.start()
  const [card] = await f.ready()
  assert.ok(card.card.body.elements[0].content.includes('**对话**　请继续检查 \\*最新问题\\*'))
  assert.doesNotMatch(JSON.stringify(card.card), /需要确认的任务/)
  await f.bridge.acceptCard(f.event(card, 'allowed-once'))
  assert.equal(await promise, 'allowed-once')
})

test('a Feishu approval settles the original waiter once, cancels its Web copy and never submits a prompt', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const { request, promise } = f.start()
  const [card] = await f.ready()
  assert.match(JSON.stringify(card.card), /执行本次命令/)
  assert.equal(f.web.length, 1)
  assert.notEqual(f.web[0].request, request)
  assert.equal(request.signal, f.parent.signal)
  const first = f.bridge.acceptCard(f.event(card, 'allowed-once'))
  const second = f.bridge.acceptCard(f.event(card, 'allowed-once'))
  const response = await first
  assert.equal(response.toast.type, 'success')
  assert.equal(response.card, undefined)
  assert.notEqual((await second).toast.type, 'success')
  assert.equal(await promise, 'allowed-once')
  assert.equal(f.parent.signal.aborted, false)
  assert.equal(f.cancellations.length, 1)
  await f.bridge.drain()
  assert.equal(f.prompts.length, 0)
  const latest = f.bridge.outbox.get(card.id)
  assert.equal(latest.interaction.state, 'answered')
  assert.deepEqual(latest.actions, {})
  assert.equal(latest.status, 'recalled')
  assert.deepEqual(f.recalls, [card.messageId])
  assert.equal(f.updates.length, 0)
})

test('explicit decline and approval-intent actions preserve the exact Host decision vocabulary', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const { promise } = f.start()
  const [card] = await f.ready()
  await f.bridge.acceptCard(f.event(card, 'rejected'))
  assert.equal(await promise, 'rejected')
  const options = [{ label: '仅本次允许' }, { label: '取消操作' }, { label: '以后允许' }]
  const question = { id: 'permission', question: '允许访问吗？', detail: '范围只限当前目录', options,
    intent: { kind: 'approval', approve: options[0].label, reject: options[1].label, always: options[2].label } }
  const next = f.start('questions', { questions: [question] })
  await f.cardAt(1)
  await f.webAt(1)
  await f.bridge.drain()
  const latest = [...f.bridge.outbox.entries()].map(([, row]) => row).find(row => row.interaction?.state === 'pending')
  assert.ok(latest)
  const response = await f.bridge.acceptCard(f.event(latest, 'option:2'))
  assert.equal(response.card, undefined)
  assert.deepEqual(await next.promise, { answers: [{ id: 'permission', selected: ['以后允许'] }] })
  await f.bridge.drain()
  assert.equal(f.bridge.outbox.get(latest.id).status, 'recalled')
  assert.deepEqual(f.recalls, [card.messageId, latest.messageId])
})

test('questions retain ids, original labels, multiselect and custom answers; malformed answers keep waiting', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const questions = [
    { id: 'color', question: '颜色？', options: [{ label: '红色' }, { label: '蓝色' }] },
    { id: 'features', question: '功能？', multiSelect: true, options: [{ label: '导出' }, { label: '预览' }] },
    { id: 'note', question: '补充要求？' },
  ]
  const { promise } = f.start('questions', { questions })
  const [card] = await f.ready()
  for (const bad of [{ q_0: '88' }, { q_0: ['0', '1'] }, { q_1: ['0', '0'] }, { q_0: '0', q_0_custom: 'other' }, { injected: '0' }]) {
    const result = await f.bridge.acceptCard(f.event(card, 'submit', bad))
    assert.equal(result.toast.type, 'error')
    assert.equal(f.bridge.outbox.get(card.id).interaction.state, 'pending')
  }
  const result = await f.bridge.acceptCard(f.event(card, 'submit', { q_0: '1', q_1: ['0', '1'], q_1_custom: '附加', q_2_custom: '  保留格式  ' }))
  assert.equal(result.toast.type, 'success')
  assert.deepEqual(await promise, { answers: [
    { id: 'color', selected: ['蓝色'] }, { id: 'features', selected: ['导出', '预览'], custom: '附加' }, { id: 'note', selected: [], custom: '保留格式' },
  ] })
  assert.equal(f.prompts.length, 0)
  await f.bridge.drain()
  assert.equal(f.bridge.outbox.get(card.id).status, 'sent')
  assert.equal(f.updates.at(-1).messageId, card.messageId)
  assert.equal(f.recalls.length, 0)
})

test('skip is an explicit empty batch, never an approval', { timeout: 5000 }, async t => {
  const f = await fixture(t, { noWeb: true })
  const { promise } = f.start('questions')
  const [card] = await f.ready()
  await f.bridge.acceptCard(f.event(card, 'skip'))
  assert.deepEqual(await promise, { answers: [{ id: 'color', selected: [] }] })
})

test('Web wins synchronize all Feishu destinations and make earlier buttons stale', { timeout: 5000 }, async t => {
  const f = await fixture(t, { secondTarget: true })
  const { promise } = f.start()
  const cards = await f.ready()
  assert.equal(cards.length, 2)
  f.web[0].resolve('rejected')
  assert.equal(await promise, 'rejected')
  await f.bridge.drain()
  for (const card of cards) {
    assert.deepEqual(f.bridge.outbox.get(card.id).actions, {})
    const result = await f.bridge.acceptCard(f.event(card, 'allowed-once'))
    assert.notEqual(result.toast.type, 'success')
  }
  assert.equal(f.web.length, 1)
  assert.deepEqual(f.recalls.sort(), cards.map(card => card.messageId).sort())
  assert.ok(cards.every(card => f.bridge.outbox.get(card.id).status === 'recalled'))
})

test('callbacks enforce recipient, chat, current whitelist and live workspace before settling', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const { promise } = f.start()
  const [card] = await f.ready()
  for (const extra of [{ operator: { open_id: 'ou_stranger' } }, { context: { open_message_id: card.messageId, open_chat_id: 'oc_other' } }]) {
    assert.equal((await f.bridge.acceptCard(f.event(card, 'allowed-once', undefined, extra))).toast.type, 'error')
  }
  f.config.allowedOpenIds = []
  assert.equal((await f.bridge.acceptCard(f.event(card, 'allowed-once'))).toast.type, 'error')
  f.config.allowedOpenIds = ['ou_owner']
  f.agent.session.cwd = path.dirname(f.root)
  assert.equal((await f.bridge.acceptCard(f.event(card, 'allowed-once'))).toast.type, 'error')
  f.agent.session.cwd = f.root
  await f.bridge.acceptCard(f.event(card, 'rejected'))
  assert.equal(await promise, 'rejected')
})

test('an aborted question invalidates its buttons without returning a skipped answer', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const { promise } = f.start('questions')
  const [card] = await f.ready()
  f.parent.abort(Object.assign(new Error('timed out'), { name: 'UserQuestionError', code: 'ASK_TIMED_OUT' }))
  await assert.rejects(promise, error => error.code === 'ASK_TIMED_OUT')
  await f.bridge.drain()
  assert.equal(f.bridge.outbox.get(card.id).interaction.state, 'expired')
  assert.notEqual((await f.bridge.acceptCard(f.event(card, 'submit', { q_0: '0' }))).toast.type, 'success')
})

test('close cancels active waiters and a new bridge expires orphaned cards without replaying answers', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const { promise } = f.start()
  const [card] = await f.ready()
  await f.bridge.close()
  assert.equal(await promise, 'cancelled')
  assert.equal(f.bridge.outbox.get(card.id).interaction.state, 'expired')
  // Simulate an abrupt process loss leaving a previously delivered pending card.
  await f.bridge.outbox.put(card.id, card)
  const resumed = new FeishuBridge(f.ctx, f.config, f.domain, { status: () => 'connected',
    recall: async messageId => { f.recalls.push(messageId); return { messageId } } })
  resumed.wake = () => {}
  t.after(() => resumed.close())
  await resumed.drain()
  const stale = resumed.outbox.get(card.id)
  assert.equal(stale.interaction.state, 'expired')
  assert.equal(stale.status, 'recalled')
  assert.deepEqual(f.recalls, [card.messageId])
  assert.deepEqual(stale.actions, {})
  assert.equal(f.prompts.length, 0)
})

test('explicit Web cancellation closes the original question instead of leaving Feishu waiting', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const { promise } = f.start('questions')
  const [card] = await f.ready()
  const web = await f.webAt(0)
  web.reject(Object.assign(new Error('Dismissed by user'), { name: 'UserQuestionError', code: 'ASK_CANCELLED' }))
  await assert.rejects(promise, error => error.code === 'ASK_CANCELLED')
  await f.bridge.drain()
  assert.equal(f.bridge.outbox.get(card.id).interaction.state, 'expired')
  const stale = await f.bridge.acceptCard(f.event(card, 'skip'))
  assert.notEqual(stale.toast.type, 'success')
  assert.match(stale.toast.content, /等待已结束/)
})

test('timed questions hold and release the Host wait while preserving an actual timeout outcome', { timeout: 5000 }, async t => {
  const f = await fixture(t, { noWeb: true })
  const attached = Promise.withResolvers()
  let released = false
  f.ctx.get = name => name === 'userQuestions' ? {
    async *attachWait(agent, callId, signal) {
      assert.equal(agent, f.agent)
      assert.equal(callId, 'call-timed')
      try {
        attached.resolve()
        yield { remainingMs: 30 }
        await new Promise(resolve => {
          if (signal.aborted) resolve()
          else signal.addEventListener('abort', resolve, { once: true })
        })
      } finally { released = true }
    },
  } : undefined
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { promise } = f.start('questions', { wait: { callId: 'call-timed', timed: true } })
  const [card] = await f.ready()
  await attached.promise
  await nextTick()
  t.mock.timers.tick(30)
  await assert.rejects(promise, error => error.code === 'ASK_TIMED_OUT')
  await f.bridge.drain()
  await nextTick()
  assert.equal(released, true)
  assert.equal(f.parent.signal.aborted, false)
  assert.equal(f.bridge.outbox.get(card.id).interaction.state, 'expired')
})

test('an approval answered before delivery is never sent just for cleanup', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const { promise } = f.start()
  const card = await f.cardAt(0)
  const web = await f.webAt(0)
  web.resolve('allowed-once')
  assert.equal(await promise, 'allowed-once')
  await f.bridge.drain()
  assert.equal(f.bridge.outbox.get(card.id).status, 'recalled')
  assert.equal(f.sent.length, 0)
  assert.equal(f.recalls.length, 0)
})

test('a late send receipt schedules recall instead of leaving an answered permission card', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const { promise } = f.start()
  const card = await f.cardAt(0)
  const web = await f.webAt(0)
  const started = Promise.withResolvers(), receipt = Promise.withResolvers()
  f.bridge.transport.send = async () => { started.resolve(); return receipt.promise }
  const delivery = f.bridge.processOutbox()
  await started.promise
  assert.equal(f.bridge.outbox.get(card.id).interaction.sendStarted, true)
  web.resolve('rejected')
  assert.equal(await promise, 'rejected')
  await f.bridge.interactions.writes
  receipt.resolve('om_late_receipt')
  await delivery
  await f.bridge.drain()
  assert.deepEqual(f.recalls, ['om_late_receipt'])
  assert.equal(f.bridge.outbox.get(card.id).status, 'recalled')
  assert.equal(f.updates.length, 0)
})

test('a lost send receipt is recovered using the same UUID and the resolved card is recalled', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const { promise } = f.start()
  const card = await f.cardAt(0)
  const web = await f.webAt(0)
  const started = Promise.withResolvers(), failed = Promise.withResolvers(), deliveries = []
  f.bridge.transport.send = async (record, uuid) => {
    deliveries.push({ record, uuid })
    if (deliveries.length === 1) { started.resolve(); await failed.promise; throw new Error('lost receipt') }
    return 'om_deduplicated'
  }
  const delivery = f.bridge.processOutbox()
  await started.promise
  web.resolve('allowed-once')
  assert.equal(await promise, 'allowed-once')
  await f.bridge.interactions.writes
  failed.resolve()
  await delivery
  f.advance(3000)
  await f.bridge.drain()
  await f.bridge.drain()
  assert.equal(deliveries.length, 2)
  assert.equal(deliveries[0].uuid, deliveries[1].uuid)
  assert.deepEqual(deliveries[1].record.actions, {})
  assert.deepEqual(f.recalls, ['om_deduplicated'])
  assert.equal(f.bridge.outbox.get(card.id).status, 'recalled')
})

test('recall failure survives restart and retries even after the original session is removed', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const { promise } = f.start()
  const [card] = await f.ready()
  f.bridge.transport.recall = async () => { throw new Error('network') }
  await f.bridge.acceptCard(f.event(card, 'rejected'))
  assert.equal(await promise, 'rejected')
  await f.bridge.drain()
  const failed = f.bridge.outbox.get(card.id)
  assert.equal(failed.status, 'pending')
  assert.equal(failed.attempts, 1)
  assert.ok(failed.nextAt > f.now())
  await f.bridge.close()
  f.advance(3000)
  f.ctx.sessionController.list = async () => ({ items: [] })
  f.config.allowedOpenIds = []
  const resumed = new FeishuBridge(f.ctx, f.config, f.domain, {
    recall: async messageId => { f.recalls.push(messageId); return { messageId } },
    send: async () => assert.fail('cleanup must never send a replacement'),
  }, f.now)
  resumed.wake = resumed.scheduleOutbox = () => {}
  t.after(() => resumed.close())
  await resumed.drain()
  await resumed.drain()
  assert.deepEqual(f.recalls, [card.messageId])
  assert.equal(resumed.outbox.get(card.id).status, 'recalled')
  assert.equal(resumed.outbox.get(card.id).attempts, 0)
})

test('legacy processed permission cards are recalled without changing ordinary question cards', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const { promise } = f.start()
  const [card] = await f.ready()
  f.web[0].resolve('rejected')
  assert.equal(await promise, 'rejected')
  await f.bridge.interactions.writes
  const processed = f.bridge.outbox.get(card.id)
  delete processed.interaction.autoRecall
  await f.bridge.outbox.put(card.id, { ...processed, status: 'sent' })
  await f.bridge.drain()
  await f.bridge.drain()
  assert.deepEqual(f.recalls, [card.messageId])
  assert.equal(f.bridge.outbox.get(card.id).status, 'recalled')
})

test('legacy failed final edits with a known receipt still get recalled after the retry window', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const { promise } = f.start()
  const [card] = await f.ready()
  f.web[0].resolve('rejected')
  assert.equal(await promise, 'rejected')
  await f.bridge.interactions.writes
  const processed = f.bridge.outbox.get(card.id)
  await f.bridge.outbox.put(card.id, { ...processed, status: 'failed' })
  f.advance(51 * 60_000)
  await f.bridge.drain()
  assert.deepEqual(f.recalls, [card.messageId])
  assert.equal(f.bridge.outbox.get(card.id).status, 'recalled')
})

test('an expired enterprise recall window disables the old card and stops futile recall retries', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const { promise } = f.start()
  const [card] = await f.ready()
  let attempts = 0
  f.bridge.transport.recall = async () => { attempts++; throw Object.assign(new Error('recall expired'), { code: 230009 }) }
  await f.bridge.acceptCard(f.event(card, 'allowed-once'))
  assert.equal(await promise, 'allowed-once')
  await f.bridge.drain()
  const failed = f.bridge.outbox.get(card.id)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.interaction.recallBlocked, true)
  assert.deepEqual(f.updates.at(-1).actions, {})
  assert.equal(f.updates.at(-1).messageId, card.messageId)
  f.advance(60_000)
  await f.bridge.drain()
  assert.equal(attempts, 1)
  assert.equal(f.updates.length, 1)
})

test('legacy pending permission questions recover their recall intent before old actions are retired', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const { promise } = f.start('questions', { questions: [{ id: 'permission', question: '允许吗？', detail: '只限当前工作目录',
    options: [{ label: '允许' }, { label: '拒绝' }], intent: { kind: 'approval', approve: '允许', reject: '拒绝' } }] })
  const [card] = await f.ready()
  await f.bridge.close()
  await assert.rejects(promise, error => error.code === 'ASK_ABORTED')
  delete card.interaction.autoRecall
  delete card.interaction.sendStarted
  await f.bridge.outbox.put(card.id, card)
  const resumed = new FeishuBridge(f.ctx, f.config, f.domain, f.bridge.transport, f.now)
  resumed.wake = resumed.scheduleOutbox = () => {}
  t.after(() => resumed.close())
  await resumed.drain()
  const latest = resumed.outbox.get(card.id)
  assert.equal(latest.interaction.autoRecall, true)
  assert.equal(latest.interaction.state, 'expired')
  assert.equal(latest.status, 'recalled')
  assert.deepEqual(f.recalls, [card.messageId])
  assert.equal(f.updates.length, 0)
})

test('unknown receipts never trigger a replacement send after access is revoked or a session disappears', { timeout: 5000 }, async t => {
  for (const reason of ['access', 'session']) {
    const f = await fixture(t)
    const { promise } = f.start()
    const card = await f.cardAt(0)
    const web = await f.webAt(0)
    await f.bridge.writeOutbox(card.id, current => ({ ...current, interaction: { ...current.interaction, sendStarted: true } }))
    web.resolve('rejected')
    assert.equal(await promise, 'rejected')
    if (reason === 'access') f.config.allowedOpenIds = []
    else f.ctx.sessionController.list = async () => ({ items: [] })
    await f.bridge.drain()
    assert.equal(f.bridge.outbox.get(card.id).status, 'failed')
    assert.equal(f.sent.length, 0)
    assert.equal(f.recalls.length, 0)
  }
})

test('a cancelled tool approval is recalled without converting cancellation to consent', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const { promise } = f.start()
  const [card] = await f.ready()
  f.parent.abort()
  assert.equal(await promise, 'cancelled')
  await f.bridge.drain()
  assert.equal(f.bridge.outbox.get(card.id).interaction.state, 'expired')
  assert.equal(f.bridge.outbox.get(card.id).status, 'recalled')
  assert.deepEqual(f.recalls, [card.messageId])
})

test('failed interaction persistence delegates to the existing Web answerer and leaves no active local buttons', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const put = f.bridge.outbox.put
  f.bridge.outbox.put = async (id, value) => {
    if (value.interaction?.state === 'pending') throw new Error('disk unavailable')
    return put(id, value)
  }
  const { request, promise } = f.start()
  const web = await f.webAt(0)
  assert.equal(web.request, request)
  web.resolve('rejected')
  assert.equal(await promise, 'rejected')
  await f.bridge.drain()
  assert.equal(f.bridge.interactions.pending.size, 0)
  assert.equal(f.sent.length, 0)
})

test('unmatched, delegated and oversized requests retain the existing answerer without sending a card', { timeout: 5000 }, async t => {
  const f = await fixture(t, { notify: 'off' })
  const first = f.start()
  await f.webAt(0)
  // No local target: Web receives the original frozen request through next().
  assert.equal(f.web[0].request, first.request)
  f.web[0].resolve('allowed-once')
  assert.equal(await first.promise, 'allowed-once')
  f.agent.session.header.origin = 'subagent'
  const child = f.start()
  await f.webAt(1)
  f.web[1].resolve('rejected')
  assert.equal(await child.promise, 'rejected')
  delete f.agent.session.header.origin
  const binding = [...f.bridge.bindings.entries()][0]
  await f.bridge.bindings.put(binding[0], { ...binding[1], notify: 'all' })
  const large = f.start('questions', { questions: [{ id: 'huge', question: '😀'.repeat(20_000) }] })
  const last = await f.webAt(2)
  assert.equal(last.request, large.request)
  last.resolve({ answers: [{ id: 'huge', selected: [], custom: '继续' }] })
  assert.deepEqual(await large.promise, { answers: [{ id: 'huge', selected: [], custom: '继续' }] })
  assert.equal(f.sent.length, 0)
})
