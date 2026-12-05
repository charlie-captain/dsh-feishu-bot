/**
 * The settings bridge is the only path from the Web UI to Host mutations, so these
 * tests pin its guards: cross-site and unauthenticated callers are refused, input
 * is validated before it reaches the config editor, and secrets are written to the
 * DSH credential store rather than to config.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Socket } from 'node:net'
import * as lark from '@larksuiteoapi/node-sdk'
import { createBridge, BRIDGE_PREFIX, normalizeDirectory } from '../lib/settings.js'
import { credentialRefFor } from '../lib/setup.js'
import { DEFAULT_MENU_COMMANDS, MENU_OPTIONS } from '../lib/menu.js'

function request(method, body, headers = {}) {
  // A real Readable: the route reads the body with `for await (const chunk of req)`.
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = method
  req.headers = { host: '127.0.0.1:3080', 'content-type': 'application/json', ...headers }
  return req
}

function response() {
  return new Promise(resolve => {
    const res = {
      status: 0,
      headers: {},
      writeHead(status, headers) { this.status = status; this.headers = headers },
      end(payload) { resolve({ status: this.status, headers: this.headers, body: JSON.parse(payload) }) },
    }
    return res
  })
}

function fixture(overrides = {}) {
  const calls = { patches: [], secrets: [], scans: [] }
  const env = {
    config: {
      enabled: false, appId: '', appSecretRef: 'DSH_FEISHU_APP_SECRET', domain: 'feishu',
      allowedOpenIds: [], allowedChatIds: [], workspaceRoots: [], includeResult: true, notifyFailures: true,
    },
    credentials: { resolve: async name => (name === 'DSH_FEISHU_APP_SECRET' ? { value: 'secret-value' } : undefined) },
    logger: { info() {}, warn() {} },
    setup: { status: () => ({ state: 'idle' }), begin: async options => { calls.scans.push(options); return { state: 'waiting', url: 'https://x.test', svg: '<svg/>' } }, cancel: () => ({ state: 'idle' }) },
    domainState: () => ({ connected: false, subscriptions: 0, bindings: 0, pendingMessages: 0, pendingNotifications: 0, lastError: '', observed: { openIds: [], chatIds: [] } }),
    project: () => '/Users/charlie/dev',
    connection: () => ({ admit: () => ({ peer: { id: 'local' } }) }),
    applyPatch: async patch => { calls.patches.push(patch); Object.assign(env.config, patch); return env.config },
    storeSecret: async (ref, value) => { calls.secrets.push({ ref, value }) },
    ...overrides,
  }
  const bridge = createBridge(env)
  const route = name => bridge.routes.find(item => item.path === `${BRIDGE_PREFIX}/${name}`)
  const call = async (name, body, { method = 'POST', headers } = {}) => {
    let settle
    const promise = new Promise(resolve => { settle = resolve })
    const res = { status: 0, headers: {}, writeHead(status, h) { this.status = status; this.headers = h }, end(payload) { settle({ status: this.status, headers: this.headers, body: JSON.parse(payload) }) } }
    await route(name).handler(request(method, body, headers), res)
    return promise
  }
  return { env, calls, bridge, call, route }
}

test('every settings route is registered under the plugin prefix', () => {
  const { bridge } = fixture()
  const names = bridge.routes.map(item => item.path).sort()
  for (const path of names) assert.match(path, /^\/api\/dsh-feishu-bot\/[a-z/]+$/)
  for (const name of ['describe', 'save', 'confirm', 'scan/start', 'scan/status', 'scan/cancel', 'test', 'message/test'])
    assert.ok(names.includes(`${BRIDGE_PREFIX}/${name}`), `missing ${name}`)
})

test('cross-site, unauthenticated and non-POST callers are refused', async () => {
  const { call } = fixture()
  const crossSite = await call('describe', {}, { headers: { 'sec-fetch-site': 'cross-site' } })
  assert.equal(crossSite.status, 403)
  const foreignOrigin = await call('describe', {}, { headers: { origin: 'https://evil.test' } })
  assert.equal(foreignOrigin.status, 403)
  const notPost = await call('describe', {}, { method: 'GET' })
  assert.equal(notPost.status, 405)

  const unauthenticated = fixture({ connection: () => ({ admit: () => ({ rejection: 401 }) }) })
  assert.equal((await unauthenticated.call('save', { enabled: true })).status, 401)
  const noConnection = fixture({ connection: () => null })
  assert.equal((await noConnection.call('save', { enabled: true })).status, 503)
  assert.equal(noConnection.calls.patches.length, 0)
})

test('logs require same-origin authentication and never mutate configuration', async () => {
  let reads = 0
  const logs = () => { reads++; return { available: true, capacity: 500, entries: [{ id: 1, time: 1700000000000, level: 'info', message: '飞书已连接' }] } }
  const { call, calls } = fixture({ logs })
  assert.equal((await call('logs', {}, { headers: { origin: 'https://evil.test' } })).status, 403)
  assert.equal((await call('logs', {}, { method: 'GET' })).status, 405)
  const rejected = fixture({ logs, connection: () => ({ admit: () => ({ rejection: 401 }) }) })
  assert.equal((await rejected.call('logs', {})).status, 401)
  assert.equal(reads, 0)
  const result = await call('logs', {})
  assert.equal(result.status, 200)
  assert.match(result.headers['cache-control'], /no-store/)
  assert.equal(result.body.value.entries[0].message, '飞书已连接')
  assert.equal(reads, 1)
  assert.deepEqual(calls.patches, [])
  assert.deepEqual(calls.secrets, [])
})

test('describe reports readiness without ever exposing the App Secret', async () => {
  const { call, env } = fixture()
  const { status, body } = await call('describe', {})
  assert.equal(status, 200)
  assert.equal(body.value.readiness.secretSet, true)
  assert.equal(body.value.readiness.configured, false)
  assert.equal(body.value.readiness.needsBindings, true)
  assert.equal(body.value.project.path, '/Users/charlie/dev')
  assert.ok(!JSON.stringify(body).includes('secret-value'))
  env.config.appId = 'cli_a1b2c3d4e5f60718'
  assert.equal((await call('describe', {})).body.value.readiness.configured, true)
})

test('save validates identifiers and directories before touching config', async t => {
  const base = await mkdtemp(path.join(tmpdir(), 'dsh-feishu-settings-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const first = path.join(base, 'first')
  const second = path.join(base, 'second')
  await Promise.all([mkdir(first), mkdir(second)])
  const { call, calls } = fixture()
  assert.equal((await call('save', { appId: 'not-an-id' })).status, 400)
  assert.equal((await call('save', { allowedOpenIds: ['nope'] })).status, 400)
  assert.equal((await call('save', { allowedChatIds: ['nope'] })).status, 400)
  assert.deepEqual(calls.patches, [])
  const ok = await call('save', {
    appId: 'cli_a1b2c3d4e5f60718',
    allowedOpenIds: ['ou_1234abcd', 'ou_1234abcd'],
    allowedChatIds: ['oc_abc123'],
    workspaceRoots: [first, second],
  })
  assert.equal(ok.status, 200)
  assert.equal(ok.body.value.enabled, false)
  assert.deepEqual(calls.patches.at(-1).allowedOpenIds, ['ou_1234abcd'])
  assert.equal(calls.patches.at(-1).workspaceRoots.length, 2)
})

test('settings expose independent result and artifact defaults and advanced values', async () => {
  const { call, env, calls } = fixture()
  const defaults = (await call('describe', {})).body.value.config
  assert.equal(defaults.includeResult, true)
  assert.equal(defaults.includeArtifacts, false)
  assert.equal(defaults.maxPromptChars, 12000)
  assert.equal(defaults.maxReplyChars, 4000)
  assert.equal(defaults.maxMessageAgeMinutes, 30)
  assert.equal(defaults.retentionDays, 7)
  const patch = { includeResult: false, includeArtifacts: true, maxPromptChars: 20000,
    maxReplyChars: 6000, maxMessageAgeMinutes: 1440, retentionDays: 90 }
  assert.equal((await call('save', patch)).status, 200)
  assert.deepEqual(calls.patches.at(-1), patch)
  const saved = (await call('describe', {})).body.value.config
  for (const [key, value] of Object.entries(patch)) assert.equal(saved[key], value)
  assert.equal((await call('save', { includeResult: true, includeArtifacts: false })).status, 200)
  assert.equal(env.config.includeResult, true)
  assert.equal(env.config.includeArtifacts, false)
})

test('menu choices expose the catalog, persist canonically and read back without mutating other fields', async () => {
  const { call, calls, env } = fixture()
  const initial = (await call('describe', {})).body.value
  assert.deepEqual(initial.config.menuCommands, DEFAULT_MENU_COMMANDS)
  assert.equal(initial.menu.maxNodes, 10)
  assert.equal(initial.menu.options.length, 10)
  assert.equal(initial.menu.groups.length, 3)
  const before = structuredClone(env.config)
  assert.equal((await call('save', { menuCommands: ['dsh_notify_off', 'dsh_status'] })).status, 200)
  assert.deepEqual(calls.patches.at(-1), { menuCommands: ['dsh_status', 'dsh_notify_off'] })
  assert.deepEqual((await call('describe', {})).body.value.config.menuCommands, ['dsh_status', 'dsh_notify_off'])
  assert.deepEqual(env.config, { ...before, menuCommands: ['dsh_status', 'dsh_notify_off'] })
  assert.equal((await call('save', { menuCommands: [] })).status, 200)
  assert.deepEqual((await call('describe', {})).body.value.config.menuCommands, [])
  assert.deepEqual(calls.secrets, [])
})

test('invalid or oversized menu selections reject the entire patch before persistence', async () => {
  const { call, calls, env } = fixture()
  const before = structuredClone(env.config)
  for (const menuCommands of [null, '', {}, true, [null], [1], ['unknown'], ['__proto__'], ['dsh_help', 'dsh_help'], MENU_OPTIONS.map(item => item.key)]) {
    const result = await call('save', { domain: 'lark', includeArtifacts: true, menuCommands })
    assert.equal(result.status, 400, JSON.stringify(menuCommands))
    assert.match(result.body.message, /菜单/)
  }
  assert.deepEqual(env.config, before)
  assert.deepEqual(calls.patches, [])
})

test('advanced settings accept boundary integers and reject invalid patches atomically', async () => {
  const { call, calls, env } = fixture()
  const fields = [['maxPromptChars', 100, 20000], ['maxReplyChars', 1000, 6000],
    ['maxMessageAgeMinutes', 1, 1440], ['retentionDays', 1, 90]]
  for (const [name, min, max] of fields) {
    for (const value of [min, max]) {
      assert.equal((await call('save', { [name]: value })).status, 200)
      assert.equal(calls.patches.at(-1)[name], value)
    }
  }
  calls.patches.length = 0
  const before = structuredClone(env.config)
  for (const [name, min, max] of fields) {
    for (const value of [min - 1, max + 1, min + 0.5, String(min), null, true, [min], {}, Number.MAX_SAFE_INTEGER + 1]) {
      const result = await call('save', { domain: 'lark', enabled: true, includeArtifacts: true, [name]: value })
      assert.equal(result.status, 400, `${name} must reject ${JSON.stringify(value)}`)
      assert.match(result.body.message, new RegExp(name))
    }
  }
  assert.deepEqual(calls.patches, [])
  assert.deepEqual(env.config, before, 'a rejected patch never changes earlier valid fields')
})

test('boolean settings reject coercion without partially saving valid fields', async () => {
  const { call, calls, env } = fixture()
  const before = structuredClone(env.config)
  for (const name of ['includeArtifacts', 'includeResult', 'notifyFailures', 'enabled']) {
    for (const value of ['true', 'false', 0, 1, null, [], {}]) {
      assert.equal((await call('save', { domain: 'lark', maxReplyChars: 5000, [name]: value })).status, 400,
        `${name} must reject ${JSON.stringify(value)}`)
    }
  }
  assert.deepEqual(calls.patches, [])
  assert.deepEqual(env.config, before)
})

test('manual confirm stores the secret as a credential and never in config', async () => {
  const { call, calls } = fixture()
  const appId = 'cli_a1b2c3d4e5f60718'
  const bogus = await call('confirm', { appId, appSecret: 'too-short' })
  assert.equal(bogus.status, 400)
  const ok = await call('confirm', { appId, appSecret: 'abcdefghijklmnopqrstuvwxyz' })
  assert.equal(ok.status, 200)
  assert.equal(ok.body.value.appSecretRef, credentialRefFor(appId))
  assert.deepEqual(calls.secrets, [{ ref: credentialRefFor(appId), value: 'abcdefghijklmnopqrstuvwxyz' }])
  assert.ok(!JSON.stringify(calls.patches).includes('abcdefghijklmnopqrstuvwxyz'))
})

test('scan routes surface the vendored SVG and never the secret', async () => {
  const { call } = fixture()
  const started = await call('scan/start', {})
  assert.equal(started.status, 200)
  assert.equal(started.body.value.svg, '<svg/>')
  assert.equal((await call('scan/status', {})).body.value.state, 'idle')
  assert.equal((await call('scan/cancel', {})).body.value.state, 'idle')
})

test('scan uses the requested platform and omission preserves the configured platform', async () => {
  const { call, calls, env } = fixture()
  assert.equal((await call('scan/start', { domain: 'lark' })).status, 200)
  assert.deepEqual(calls.scans.at(-1), { domain: 'lark' })
  env.config.domain = 'lark'
  assert.equal((await call('scan/start', {})).status, 200)
  assert.deepEqual(calls.scans.at(-1), { domain: 'lark' })
  assert.equal((await call('scan/start', { domain: 'feishu' })).status, 200)
  assert.deepEqual(calls.scans.at(-1), { domain: 'feishu' })
})

test('all settings mutations reject invalid platforms before starting work', async () => {
  const { call, calls } = fixture()
  for (const domain of ['', 'Lark', 'other', null, 1, []]) {
    for (const route of ['save', 'confirm', 'scan/start']) {
      const result = await call(route, { domain, appId: 'cli_a1b2c3d4e5f60718', appSecret: 'abcdefghijklmnopqrstuvwxyz' })
      assert.equal(result.status, 400, `${route} must reject ${JSON.stringify(domain)}`)
      assert.match(result.body.message, /feishu.*lark/)
    }
  }
  assert.deepEqual(calls, { patches: [], secrets: [], scans: [] })
})

test('manual confirm saves a selected platform and preserves it when omitted', async () => {
  const { call, calls, env } = fixture()
  const body = { appId: 'cli_a1b2c3d4e5f60718', appSecret: 'abcdefghijklmnopqrstuvwxyz' }
  assert.equal((await call('confirm', { ...body, domain: 'lark' })).status, 200)
  assert.equal(calls.patches.at(-1).domain, 'lark')
  assert.equal(env.config.domain, 'lark')
  assert.equal((await call('confirm', body)).status, 200)
  assert.equal(calls.patches.at(-1).domain, 'lark')
  assert.equal((await call('confirm', { ...body, domain: 'feishu' })).status, 200)
  assert.equal(calls.patches.at(-1).domain, 'feishu')
})

test('blank manual secret preserves the exact saved reference only for the same app', async () => {
  const appId = 'cli_a1b2c3d4e5f60718'
  for (const ref of ['DSH_FEISHU_APP_SECRET', credentialRefFor(appId)]) {
    const { call, calls, env } = fixture({
      credentials: { resolve: async name => name === ref ? { value: 'already-saved-app-secret' } : undefined },
    })
    Object.assign(env.config, { appId, appSecretRef: ref, domain: 'lark' })
    const result = await call('confirm', { appId, appSecret: '' })
    assert.equal(result.status, 200)
    assert.equal(result.body.value.appSecretRef, ref)
    assert.equal(calls.patches.at(-1).appSecretRef, ref)
    assert.equal(calls.patches.at(-1).domain, 'lark')
    assert.deepEqual(calls.secrets, [])
    assert.ok(!JSON.stringify(result.body).includes('already-saved-app-secret'))
  }
})

test('a new app cannot borrow the current app secret and rejection has no side effects', async () => {
  const { call, calls, env } = fixture()
  env.config.appId = 'cli_a1b2c3d4e5f60718'
  const result = await call('confirm', { appId: 'cli_0123456789abcdef', appSecret: '', domain: 'lark' })
  assert.equal(result.status, 400)
  assert.match(result.body.message, /App Secret/)
  assert.equal(env.config.appId, 'cli_a1b2c3d4e5f60718')
  assert.equal(env.config.domain, 'feishu')
  assert.deepEqual(calls.patches, [])
  assert.deepEqual(calls.secrets, [])
})

test('blank secret is rejected when the same app reference is unavailable', async () => {
  const appId = 'cli_a1b2c3d4e5f60718'
  for (const resolve of [async () => undefined, async () => ({ value: '' }), () => { throw new Error('test credential failure') }]) {
    const { call, calls, env } = fixture({ credentials: { resolve } })
    env.config.appId = appId
    const result = await call('confirm', { appId })
    assert.equal(result.status, 400)
    assert.deepEqual(calls.patches, [])
    assert.deepEqual(calls.secrets, [])
    assert.ok(!JSON.stringify(result.body).includes('test credential failure'))
  }
})

test('normalizeDirectory expands ~ and resolves relative input against the project', () => {
  const home = process.env.HOME
  assert.equal(normalizeDirectory('~'), home)
  assert.equal(normalizeDirectory('~/work/x'), `${home}/work/x`)
  assert.equal(normalizeDirectory('/tmp', '/base'), '/tmp')
  assert.equal(normalizeDirectory('sub', '/base'), '/base/sub')
  assert.equal(normalizeDirectory('   '), '')
})


test('directory choices use known real workspaces, dedupe aliases and omit missing roots', async t => {
  const base = await mkdtemp(path.join(tmpdir(), 'dsh-feishu-directory-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const project = path.join(base, 'project')
  const alias = path.join(base, 'alias')
  await mkdir(project)
  await symlink(project, alias)
  const { call, env } = fixture({ project: () => project, workspaces: () => [{ path: alias }, { path: path.join(base, 'missing') }] })
  env.config.workspaceRoots = [alias]
  const described = await call('describe', {})
  assert.equal(described.status, 200)
  assert.deepEqual(described.body.value.project.choices, [{ path: await realpath(project), name: 'project' }])
  assert.equal(described.body.value.config.defaultNotify, 'all')
  const saved = await call('save', { workspaceRoots: [project, alias], defaultNotify: 'all' })
  assert.equal(saved.status, 200)
  assert.deepEqual(env.config.workspaceRoots, [await realpath(project)])
  assert.equal(env.config.defaultNotify, 'all')
})

test('directory grants reject missing files, home aliases and malformed lists before persisting', async t => {
  const base = await mkdtemp(path.join(tmpdir(), 'dsh-feishu-grants-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const file = path.join(base, 'file')
  const alias = path.join(base, 'root-alias')
  await writeFile(file, 'fixture')
  await symlink('/', alias)
  const { call, calls } = fixture({ project: () => base })
  for (const workspaceRoots of [[file], [path.join(base, 'missing')], [alias], ['~'], 'oops', [12], ['x'.repeat(1025)]]) {
    assert.equal((await call('save', { workspaceRoots })).status, 400)
  }
  assert.equal((await call('save', { defaultNotify: 'invalid' })).status, 400)
  assert.deepEqual(calls.patches, [])
})

test('optional workspace and synchronous credential errors do not break settings describe', async () => {
  const { call } = fixture({ workspaces: () => { throw new Error('test workspace unavailable') }, credentials: { resolve: () => { throw new Error('test secret unavailable') } } })
  const result = await call('describe', {})
  assert.equal(result.status, 200)
  assert.equal(result.body.value.readiness.secretSet, false)
  assert.ok(!JSON.stringify(result.body).includes('test secret unavailable'))
})

test('menu installation is admitted only by the authenticated same-origin settings action', async () => {
  let installs = 0
  const { call, env } = fixture({ installMenu: async () => { installs += 1; return { ok: true, publishRequired: true } } })
  assert.equal((await call('menu/install', {})).status, 400)
  env.config.appId = 'cli_a1b2c3d4e5f60718'
  assert.equal((await call('menu/install', {}, { headers: { origin: 'https://other.test' } })).status, 403)
  assert.equal(installs, 0)
  const result = await call('menu/install', {})
  assert.equal(result.status, 200)
  assert.equal(result.body.value.publishRequired, true)
  assert.equal(installs, 1)
})

const testMessageBody = { receiveIdType: 'open_id', receiveId: 'ou_1234abcd', requestId: 'test-request-001' }
function messageFixture(overrides = {}) {
  const sent = []
  const f = fixture({
    sendTestMessage: async (record, uuid) => { sent.push({ ...record, uuid }); return { messageId: `om_test_${sent.length}`, chatId: 'oc_abc123' } },
    ...overrides,
    config: { enabled: false, appId: 'cli_a1b2c3d4e5f60718', appSecretRef: 'DSH_FEISHU_APP_SECRET', domain: 'feishu',
      allowedOpenIds: ['ou_1234abcd'], allowedChatIds: [], defaultNotify: 'off', ...overrides.config },
  })
  return { ...f, sent }
}

test('test pushes require authenticated same-origin POST before sending', async () => {
  const f = messageFixture()
  assert.equal((await f.call('message/test', testMessageBody, { method: 'GET' })).status, 405)
  assert.equal((await f.call('message/test', testMessageBody, { headers: { origin: 'https://other.test' } })).status, 403)
  assert.equal((await f.call('message/test', testMessageBody, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403)
  assert.equal(f.sent.length, 0)
  const blocked = messageFixture({ connection: () => ({ admit: () => ({ rejection: 401 }) }) })
  assert.equal((await blocked.call('message/test', testMessageBody)).status, 401)
  assert.equal(blocked.sent.length, 0)
})

test('test pushes use saved allowlists and fixed text without changing subscriptions or configuration', async () => {
  const f = messageFixture()
  const before = structuredClone(f.env.config)
  const response = await f.call('message/test', { ...testMessageBody, text: 'do not forward this task', appSecret: 'do-not-echo', allowedOpenIds: ['ou_other'] })
  assert.equal(response.status, 200)
  assert.deepEqual(response.body.value, { messageId: 'om_test_1', chatId: 'oc_abc123', receiveIdType: 'open_id', receiveId: 'ou_1234abcd' })
  assert.equal(f.sent[0].userId, 'ou_1234abcd')
  assert.equal(f.sent[0].chatType, 'p2p')
  assert.match(f.sent[0].text, /DSH 飞书推送测试/)
  assert.ok(!JSON.stringify(f.sent).includes('do not forward'))
  assert.deepEqual(f.env.config, before)
  assert.deepEqual(f.calls, { patches: [], secrets: [], scans: [] })
})

test('test pushes validate saved credentials, request identifiers and targets before sending', async () => {
  for (const config of [{ appId: '' }, { appSecretRef: '' }, { allowedOpenIds: [] }]) {
    const f = messageFixture({ config })
    assert.equal((await f.call('message/test', testMessageBody)).status, 400)
    assert.equal(f.sent.length, 0)
  }
  const f = messageFixture()
  for (const body of [null, [], {}, { ...testMessageBody, receiveId: 'ou_other' }, { ...testMessageBody, receiveId: 'x'.repeat(129) },
    { ...testMessageBody, receiveIdType: 'email' }, { ...testMessageBody, requestId: '' }, { ...testMessageBody, requestId: 'x'.repeat(129) },
    { ...testMessageBody, requestId: 'contains spaces' }]) {
    assert.equal((await f.call('message/test', body)).status, 400)
  }
  assert.equal(f.sent.length, 0)
})

test('a chat allowlist blocks open_id bypass and accepts only explicitly saved chats', async () => {
  const f = messageFixture({ config: { allowedChatIds: ['oc_abc123'] } })
  assert.equal((await f.call('message/test', testMessageBody)).status, 400)
  assert.equal((await f.call('message/test', { ...testMessageBody, receiveIdType: 'chat_id', receiveId: 'oc_other' })).status, 400)
  const result = await f.call('message/test', { ...testMessageBody, receiveIdType: 'chat_id', receiveId: 'oc_abc123' })
  assert.equal(result.status, 200)
  assert.equal(f.sent.length, 1)
  assert.equal(f.sent[0].receiveIdType, 'chat_id')
  assert.equal(f.sent[0].chatId, 'oc_abc123')
  assert.equal(f.sent[0].receiveId, 'oc_abc123')
})

test('uncertain test sends retry with one stable UUID and never echo upstream errors', async () => {
  const attempts = []
  const f = messageFixture({ sendTestMessage: async (record, uuid) => {
    attempts.push({ ...record, uuid })
    if (attempts.length === 1) throw Object.assign(new Error('secret-in-upstream-error'), { code: 99991672 })
    return 'om_test_ack'
  } })
  const failed = await f.call('message/test', testMessageBody)
  assert.equal(failed.status, 502)
  assert.match(failed.body.message, /99991672/)
  assert.ok(!JSON.stringify(failed.body).includes('secret-in-upstream-error'))
  assert.equal((await f.call('message/test', testMessageBody)).status, 200)
  assert.equal(attempts[0].uuid, attempts[1].uuid)
  await f.call('message/test', { ...testMessageBody, requestId: 'test-request-002' })
  assert.notEqual(attempts[1].uuid, attempts[2].uuid)
})

test('overlapping copies of the same test click share one send', async () => {
  let release
  const pending = new Promise(resolve => { release = resolve })
  let sends = 0
  const f = messageFixture({ sendTestMessage: async () => { sends++; await pending; return { messageId: 'om_shared_test' } } })
  const first = f.call('message/test', testMessageBody)
  const second = f.call('message/test', testMessageBody)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(sends, 1)
  release()
  const results = await Promise.all([first, second])
  assert.ok(results.every(result => result.status === 200))
  assert.equal(results[0].body.value.messageId, results[1].body.value.messageId)
})

test('a test send without a message receipt is never reported as successful', async () => {
  const f = messageFixture({ sendTestMessage: async () => ({}) })
  assert.equal((await f.call('message/test', testMessageBody)).status, 502)
})

test('the production test action calls the real SDK message endpoint through an HTTP stub', async t => {
  let networkAttempts = 0
  t.mock.method(Socket.prototype, 'connect', () => { networkAttempts++; throw new Error('test attempted a real network connection') })
  t.after(() => assert.equal(networkAttempts, 0))
  const messages = []
  t.mock.method(lark.defaultHttpInstance, 'request', async options => {
    if (options.url.includes('/auth/v3/tenant_access_token/internal')) {
      return { code: 0, tenant_access_token: 'synthetic-only-token', expire: 7200 }
    }
    assert.ok(options.url.includes('/im/v1/messages'))
    messages.push(options)
    return { code: 0, data: { message_id: 'om_sdk_test', chat_id: 'oc_abc123' } }
  })
  const f = messageFixture({ sendTestMessage: undefined, credentials: { resolve: async () => ({ value: 'synthetic-only-secret' }) } })
  assert.equal((await f.call('message/test', testMessageBody)).body.value.messageId, 'om_sdk_test')
  assert.equal(messages.length, 1)
  assert.equal(messages[0].params.receive_id_type, 'open_id')
  assert.equal(messages[0].data.receive_id, testMessageBody.receiveId)
  assert.match(messages[0].data.uuid, /^[a-f0-9-]{36}$/)
  assert.equal(messages[0].data.msg_type, 'interactive')
  const card = JSON.parse(messages[0].data.content)
  assert.equal(card.schema, '2.0')
  assert.match(card.body.elements[0].content, /DSH 飞书推送测试/)
})


test('permission defaults come from the live catalog and invalid modes never reach the editor', async () => {
  const permissions = () => ({ available: true, options: [{ value: 'workspace-write', name: 'Workspace' }, { value: 'auto', name: 'Auto' }], defaultOptions: [{ value: 'workspace-write', name: 'Workspace' }], defaultPreset: 'workspace-write' })
  const { call, calls } = fixture({ permissions })
  const description = await call('describe', {})
  assert.equal(description.body.value.config.defaultPermissionMode, '')
  assert.deepEqual(description.body.value.permissions, permissions())
  for (const mode of [null, [], 1, 'auto', 'custom', 'missing']) {
    assert.equal((await call('save', { defaultPermissionMode: mode })).status, 400)
  }
  assert.deepEqual(calls.patches, [])
  assert.equal((await call('save', { defaultPermissionMode: 'workspace-write' })).status, 200)
  assert.equal(calls.patches.at(-1).defaultPermissionMode, 'workspace-write')
  assert.equal((await call('save', { defaultPermissionMode: '' })).status, 200)
  assert.equal((await fixture().call('save', { defaultPermissionMode: 'workspace-write' })).status, 400)
})

test('save forwards the official reload receipt and propagates editor failure', async () => {
  const receipt = { enabled: true, restartRequired: false, autoReload: true, revision: 'revision-2', previousInstanceId: 'instance-1', changed: true }
  const ok = fixture({ applyPatch: async () => receipt })
  assert.deepEqual((await ok.call('save', { enabled: true })).body.value, receipt)
  const failed = fixture({ applyPatch: async () => { throw new Error('synthetic editor rollback') } })
  const result = await failed.call('save', { enabled: true })
  assert.equal(result.status, 500)
  assert.equal(result.body.ok, false)
})
