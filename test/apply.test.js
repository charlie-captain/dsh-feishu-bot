/**
 * `apply()` is the only entry the DSH Host ever calls, so this test mounts the
 * real Host half on a stub Cordis context: it proves the settings surface comes
 * up while the bot is disabled, that the routes actually answer, and that an
 * unauthenticated caller is refused instead of silently receiving a description
 * of the machine. No network, no credentials, no DSH process.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { apply, Config, resolveProjectionRegistration } from '../index.js'
import { FeishuBridge } from '../lib/bridge.js'
import { FeishuTransport } from '../lib/transport.js'
import { fold, initialState } from '../lib/projection.js'
import { credentialRefFor } from '../lib/setup.js'

function table() {
  const rows = new Map()
  return { keys: () => rows.keys(), get: key => rows.get(key), size: rows.size, rows }
}

/** A durable-domain stand-in with the four tables the bridge opens. */
function domain() {
  const tables = { bindings: table(), inbox: table(), outbox: table(), completions: table() }
  return { table: name => tables[name], close() {}, tables }
}

function context({ connection = null, store = domain() } = {}) {
  const registered = []
  const cleanups = []
  const services = {
    credentials: {
      resolve: async () => undefined,
      describe: async () => ({ configured: true, writable: true }),
      set: async () => {},
    },
    /** Mirrors the real contract so an invalid unit name fails here, not only in DSH. */
    storageDomain: {
      open: async spec => {
        if (!/^[a-z][a-z0-9_]*$/.test(spec.name)) throw new Error(`invalid unit name '${spec.name}'`)
        return store
      },
    },
    sessionController: {},
    sessionQuery: {},
    sessionProjections: { register: async () => ({ stateOf: () => ({ completed: [] }), dispose() {} }) },
    workingDirectory: { get: () => '/Users/charlie/dev' },
    workspaceRegistry: { list: () => [{ path: '/Users/charlie/dev' }] },
  }
  const webScope = {
    effect: run => { cleanups.push(run()) },
    get: name => (name === 'webServer' ? { register: route => { registered.push(route); return () => {} } } : name === 'connection' ? connection : undefined),
    inject: (names, callback) => callback({
      effect: run => { cleanups.push(run()) },
      get: name => (name === 'connection' ? connection : undefined),
    }),
    logger: { debug() {}, info() {}, warn() {} },
  }
  const ctx = new Proxy({
    ...services,
    logger: { debug() {}, info() {}, warn() {} },
    effect: run => { cleanups.push(run()) },
    get: name => name === 'workspaceRegistry' ? services.workspaceRegistry : undefined,
    inject: (names, callback) => callback(webScope),
    on: () => () => {},
  }, {
    get(target, property, receiver) {
      if (property === 'workspaceRegistry') throw new Error('cannot get property "workspaceRegistry" without inject')
      return Reflect.get(target, property, receiver)
    },
  })
  return { ctx, registered, cleanups, store }
}

test('projection registration adapts both DSH handle and legacy disposer contracts', async () => {
  const state = { completed: [] }
  const handle = await resolveProjectionRegistration({ stateOf: () => state }, Promise.resolve({
    stateOf: () => state,
    dispose() {},
  }))
  assert.equal(handle.stateOf({}), state)

  let disposed = 0
  const legacy = await resolveProjectionRegistration({
    stateOf: (_session, key) => key === 'feishuBotState' ? state : undefined,
  }, () => { disposed += 1 })
  assert.equal(legacy.stateOf({}), state)
  legacy.dispose()
  assert.equal(disposed, 1)
})

test('projection registration rejects an unknown contract instead of failing on the first event', async () => {
  await assert.rejects(
    resolveProjectionRegistration({}, Promise.resolve({})),
    /Session 投影注册接口不受此版本支持/,
  )
})

function post(route, body, headers = {}) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))])
  req.method = 'POST'
  req.headers = { host: '127.0.0.1:3080', 'content-type': 'application/json', ...headers }
  return new Promise((resolve, reject) => {
    const res = {
      status: 0,
      headers: {},
      writeHead(status, h) { this.status = status; this.headers = h },
      end(payload) { resolve({ status: this.status, body: JSON.parse(payload) }) },
    }
    Promise.resolve(route.handler(req, res)).catch(reject)
  })
}

test('the Host half mounts the settings routes while the bot is disabled', async () => {
  const { ctx, registered } = context()
  await apply(ctx, { enabled: false })
  const paths = registered.map(route => route.path).sort()
  assert.ok(paths.includes('/api/dsh-feishu-bot/describe'), paths.join(','))
  assert.ok(paths.includes('/api/dsh-feishu-bot/scan/start'))
  for (const route of registered) {
    assert.equal(route.kind, 'exact')
    assert.equal(typeof route.handler, 'function')
  }
})

test('an unauthenticated describe is refused and never reaches the config', async () => {
  const { ctx, registered } = context({ connection: { admit: () => ({ rejection: 401 }) } })
  await apply(ctx, { enabled: false })
  const describe = registered.find(route => route.path === '/api/dsh-feishu-bot/describe')
  assert.equal((await post(describe, {})).status, 401)
})

test('a same-origin authenticated describe reports readiness without the secret', async () => {
  const { ctx, registered } = context({ connection: { admit: () => ({ peer: { id: 'local' } }) } })
  await apply(ctx, { enabled: false })
  const describe = registered.find(route => route.path === '/api/dsh-feishu-bot/describe')
  const { status, body } = await post(describe, {})
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.equal(body.value.readiness.secretSet, false)
  assert.equal(body.value.config.appId, '')
  assert.equal(body.value.config.defaultNotify, 'all')
  assert.equal(body.value.project.path, '/Users/charlie/dev')
  // The credential *reference name* is public configuration; a credential *value* is not.
  assert.equal(body.value.config.appSecretRef, 'DSH_FEISHU_APP_SECRET')
  assert.ok(!('appSecret' in body.value.config))
})

test('session event forwarding keeps each batched turn paired with its own latest human message', async t => {
  const { ctx, cleanups } = context()
  const handlers = new Map()
  ctx.on = (event, callback) => { handlers.set(event, callback); return () => {} }
  const events = [
    { type: 'turn/start', seq: 1, data: { turn: 1 } },
    { type: 'user/message', seq: 2, data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第一轮问题' }] } },
    { type: 'user/message', seq: 3, data: { role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'PRIVATE_CONTEXT' }] } },
    { type: 'assistant/message', seq: 4, data: { turn: 1, message: { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '第一轮回答' }] } } },
    { type: 'turn/end', seq: 5, data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'turn/start', seq: 6, data: { turn: 2 } },
    { type: 'user/message', seq: 7, data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '最新追问' }] } },
    { type: 'assistant/message', seq: 8, data: { turn: 2, message: { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '最新回答' }] } } },
    { type: 'turn/end', seq: 9, data: { turn: 2, reason: { kind: 'completed' } } },
  ]
  const state = events.reduce(fold, initialState())
  const progress = [], completed = []
  ctx.sessionProjections.register = async () => ({ stateOf: () => state, dispose() {} })
  t.mock.method(FeishuBridge.prototype, 'start', () => {})
  t.mock.method(FeishuBridge.prototype, 'progress', async snapshot => { progress.push(snapshot) })
  t.mock.method(FeishuBridge.prototype, 'completed', async snapshot => { completed.push(snapshot) })
  t.mock.method(FeishuTransport.prototype, 'start', async () => {})
  t.mock.method(FeishuTransport.prototype, 'close', async () => {})
  t.after(async () => { for (const cleanup of cleanups.reverse()) await cleanup?.() })
  await apply(ctx, { enabled: true, appId: 'cli_0123456789abcdef' })
  const session = { id: 'session-batch', header: { origin: 'user' } }
  for (const event of events) handlers.get('session/event')(session, event)
  assert.deepEqual(progress.map(({ seq, turn, userText }) => ({ seq, turn, userText })), [
    { seq: 1, turn: 1, userText: undefined }, { seq: 2, turn: 1, userText: '第一轮问题' },
    { seq: 6, turn: 2, userText: '第一轮问题' }, { seq: 7, turn: 2, userText: '最新追问' },
  ])
  assert.deepEqual(completed.map(({ turn, userText, text }) => ({ turn, userText, text })), [
    { turn: 1, userText: '第一轮问题', text: '第一轮回答' },
    { turn: 2, userText: '最新追问', text: '最新回答' },
  ])
  assert.doesNotMatch(JSON.stringify({ progress, completed }), /PRIVATE_CONTEXT/)
})

test('the Host forwards tool progress without execution output or job events', async t => {
  const { ctx, cleanups } = context()
  const handlers = new Map(), progress = []
  ctx.on = (event, callback) => { handlers.set(event, callback); return () => {} }
  ctx.sessionProjections.register = async () => ({ stateOf: () => initialState(), dispose() {} })
  t.mock.method(FeishuBridge.prototype, 'start', () => {})
  t.mock.method(FeishuBridge.prototype, 'progress', async snapshot => { progress.push(snapshot) })
  t.mock.method(FeishuTransport.prototype, 'start', async () => {})
  t.mock.method(FeishuTransport.prototype, 'close', async () => {})
  t.after(async () => { for (const cleanup of cleanups.reverse()) await cleanup?.() })
  await apply(ctx, { enabled: true, appId: 'cli_0123456789abcdef' })
  const session = { id: 'session-output', header: { origin: 'user' } }
  const content = [{ type: 'reasoning', text: 'PRIVATE_REASONING' }, { type: 'text', text: 'visible output' }, { type: 'image', data: 'PRIVATE_IMAGE' }]
  const emit = (type, seq, data) => handlers.get('session/event')(session, { type, seq, data })
  emit('tool/result', 1, { turn: 1, message: { role: 'tool', toolCallId: 'root', content }, meta: 'PRIVATE_META' })
  emit('tool/ptc-dispatch', 2, { rootCallId: 'root', subCallId: 'child', content, arguments: 'PRIVATE_ARGS', meta: 'PRIVATE_META' })
  emit('job/registered', 3, { owner: session.id, jobId: 'bash-id', toolCall: { callId: 'child', rootCallId: 'root' }, label: 'PRIVATE_COMMAND' })
  emit('job/registered', 4, { owner: 'someone-else', jobId: 'foreign' })
  emit('job/registered', 5, { jobId: 'unowned' })
  emit('job/settled', 6, { owner: session.id, jobId: 'bash-id', toolCall: { callId: 'child', rootCallId: 'root' } })
  assert.equal(progress.length, 1)
  assert.equal(progress[0].type, 'tool/result')
  assert.equal(progress[0].callId, 'root')
  assert.equal(progress[0].output, undefined)
  assert.doesNotMatch(JSON.stringify(progress), /visible output|PRIVATE_|foreign|unowned|bash-id/)
})

test('declared deliverables are forwarded when artifacts are enabled even without assistant results', async t => {
  const { ctx, cleanups } = context()
  const handlers = new Map(), presented = []
  ctx.on = (event, callback) => { handlers.set(event, callback); return () => {} }
  ctx.sessionProjections.register = async () => ({ stateOf: () => initialState(), dispose() {} })
  t.mock.method(FeishuBridge.prototype, 'start', () => {})
  t.mock.method(FeishuBridge.prototype, 'presented', async snapshot => { presented.push(snapshot) })
  t.mock.method(FeishuTransport.prototype, 'start', async () => {})
  t.mock.method(FeishuTransport.prototype, 'close', async () => {})
  t.after(async () => { for (const cleanup of cleanups.reverse()) await cleanup?.() })
  await apply(ctx, { enabled: true, appId: 'cli_0123456789abcdef', includeResult: false, includeArtifacts: true })
  handlers.get('session/event')({ id: 'session-files', header: { origin: 'user' } }, {
    type: 'deliverables/presented', seq: 10, data: { turn: 3, callId: 'present', files: [{ path: '/project/report.pdf', description: 'Report' }] },
  })
  assert.equal(presented.length, 1)
  assert.deepEqual(presented[0].files, [{ path: '/project/report.pdf', description: 'Report' }])
  assert.equal(presented[0].turn, 3)
  assert.equal(presented[0].seq, 10)
  assert.equal(presented[0].sessionId, 'session-files')
})

test('native deliverables events are ignored with missing or disabled artifact consent', async t => {
  const presented = []
  t.mock.method(FeishuBridge.prototype, 'start', () => {})
  t.mock.method(FeishuBridge.prototype, 'presented', async snapshot => { presented.push(snapshot) })
  t.mock.method(FeishuTransport.prototype, 'start', async () => {})
  t.mock.method(FeishuTransport.prototype, 'close', async () => {})
  for (const includeArtifacts of [undefined, false, 'true', 1]) {
    const { ctx, cleanups } = context(), handlers = new Map()
    ctx.on = (event, callback) => { handlers.set(event, callback); return () => {} }
    ctx.sessionProjections.register = async () => ({ stateOf: () => initialState(), dispose() {} })
    t.after(async () => { for (const cleanup of cleanups.reverse()) await cleanup?.() })
    await apply(ctx, { enabled: true, appId: 'cli_0123456789abcdef', includeArtifacts })
    handlers.get('session/event')({ id: 'session-files', header: { origin: 'user' } }, {
      type: 'deliverables/presented', seq: 10, data: { turn: 3, files: [{ path: '/project/report.pdf' }] },
    })
  }
  assert.deepEqual(presented, [])
})

test('the schema defaults keep the bot and artifact delivery closed until someone opts in', () => {
  assert.equal(Config({}).includeResult, true)
  assert.equal(Config({}).includeArtifacts, false)
  assert.equal(Config({}).enabled, false)
  assert.deepEqual(Config({}).allowedOpenIds, [])
  assert.deepEqual(Config({}).workspaceRoots, [])
})


test('settings observations expose real chat ids and do not count menu aliases as duplicate bindings', async () => {
  const { ctx, registered, store } = context({ connection: { admit: () => ({ peer: { id: 'local' } }) } })
  store.tables.bindings.rows.set('alias', { chatId: 'menu:ou_owner', userId: 'ou_owner', canonicalChatId: 'oc_personal' })
  store.tables.bindings.rows.set('real', { chatId: 'oc_personal', userId: 'ou_owner' })
  store.tables.bindings.rows.set('group', { chatId: 'oc_group', userId: 'ou_owner' })
  await apply(ctx, { enabled: false })
  const describe = registered.find(route => route.path === '/api/dsh-feishu-bot/describe')
  const { status, body } = await post(describe, {})
  assert.equal(status, 200)
  assert.equal(body.value.readiness.bindings, 2)
  const observed = registered.find(route => route.path === '/api/dsh-feishu-bot/observed/ids')
  const ids = await post(observed, {})
  assert.equal(ids.status, 200)
  assert.deepEqual(ids.body.value.openIds, ['ou_owner'])
  assert.deepEqual(ids.body.value.chatIds, ['oc_personal', 'oc_group'])
})


test('official Promise<void> config edits yield a verifiable receipt and new instances report the applied revision', async () => {
  const connection = { admit: () => ({ peer: { id: 'local' } }) }
  const first = context({ connection })
  const get = first.ctx.get
  const entry = { options: { config: { enabled: false } } }
  first.ctx.fiber = { entry }
  first.ctx.get = name => name === 'configEditor' ? { edit: async (target, derive) => {
    assert.equal(target, entry)
    entry.options.config = derive(entry.options.config)
    // This is the real API contract: the editor fulfills with undefined.
  } } : get(name)
  await apply(first.ctx, { enabled: false })
  const find = (host, name) => host.registered.find(route => route.path === `/api/dsh-feishu-bot/${name}`)
  const before = (await post(find(first, 'describe'), {})).body.value.application
  const patch = { includeResult: false, includeArtifacts: true, maxPromptChars: 20000,
    maxReplyChars: 6000, maxMessageAgeMinutes: 1440, retentionDays: 90 }
  const saved = await post(find(first, 'save'), patch)
  assert.equal(saved.status, 200)
  assert.equal(saved.body.value.enabled, false)
  assert.equal(saved.body.value.autoReload, true)
  assert.equal(saved.body.value.restartRequired, false)
  assert.equal(saved.body.value.previousInstanceId, before.instanceId)
  assert.equal(saved.body.value.changed, true)
  assert.notEqual(saved.body.value.revision, before.revision)
  const second = context({ connection })
  await apply(second.ctx, entry.options.config)
  const after = (await post(find(second, 'describe'), {})).body.value
  assert.equal(after.application.revision, saved.body.value.revision)
  assert.notEqual(after.application.instanceId, before.instanceId)
  for (const [key, value] of Object.entries(patch)) assert.equal(after.config[key], value)
})


test('rotating the same app secret changes the reload revision even when public settings stay identical', async t => {
  const connection = { admit: () => ({ peer: { id: 'local' } }) }
  const first = context({ connection })
  const appId = 'cli_0123456789abcdef'
  let raw = { enabled: true, appId, domain: 'feishu', appSecretRef: credentialRefFor(appId) }
  const entry = {}
  const get = first.ctx.get
  first.ctx.fiber = { entry }
  first.ctx.get = name => name === 'configEditor' ? { edit: async (target, derive) => {
    assert.equal(target, entry)
    raw = derive(raw)
  } } : get(name)
  t.mock.method(FeishuTransport.prototype, 'start', async () => {})
  t.mock.method(FeishuTransport.prototype, 'close', async () => {})
  t.mock.method(FeishuBridge.prototype, 'start', () => {})
  t.after(async () => { for (const cleanup of first.cleanups.reverse()) await cleanup?.() })
  const route = (host, name) => host.registered.find(item => item.path === `/api/dsh-feishu-bot/${name}`)
  await apply(first.ctx, raw)
  const before = (await post(route(first, 'describe'), {})).body.value
  const saved = await post(route(first, 'confirm'), { appId, domain: 'feishu', appSecret: 'rotated-fixture-secret-1234567890' })
  assert.equal(saved.status, 200)
  assert.equal(saved.body.value.changed, true)
  assert.notEqual(saved.body.value.revision, before.application.revision)
  assert.match(raw.credentialRevision, /^[0-9a-f-]{36}$/)
  assert.ok(!JSON.stringify(raw).includes('rotated-fixture-secret'))
  const second = context({ connection })
  t.after(async () => { for (const cleanup of second.cleanups.reverse()) await cleanup?.() })
  await apply(second.ctx, raw)
  const after = (await post(route(second, 'describe'), {})).body.value
  assert.deepEqual(after.config, before.config, 'only the internal credential revision changed')
  assert.equal(after.application.revision, saved.body.value.revision)
  assert.notEqual(after.application.instanceId, before.application.instanceId)
})
