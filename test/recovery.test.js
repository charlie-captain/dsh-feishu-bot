/**
 * A failed long-connection start must NOT deactivate the plugin entry: the
 * settings page is the only place a user can fix App ID / secret / scopes, so
 * taking it down at exactly that moment would leave them with no recovery path
 * inside DSH. These tests pin that behaviour, plus the promise that the raw SDK
 * error (which can echo a token) never reaches `describe()`.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { apply } from '../index.js'

const APP_ID = 'cli_a1b2c3d4e5f60718'

function table() {
  const rows = new Map()
  return { keys: () => rows.keys(), get: key => rows.get(key), size: rows.size }
}

function domain() {
  const tables = { bindings: table(), inbox: table(), outbox: table(), completions: table() }
  return { table: name => tables[name], close() {} }
}

/** `transport.start` / `sessionProjections.register` can be made to reject. */
function context({ failStart } = {}) {
  const registered = []
  const cleanups = []
  const services = {
    credentials: {
      resolve: async () => ({ value: 'app-secret-value' }),
      describe: async () => ({ configured: true, writable: true }),
      set: async () => {},
    },
    /** Mirrors the real contract so an invalid unit name fails here, not only in DSH. */
    storageDomain: {
      open: async spec => {
        if (!/^[a-z][a-z0-9_]*$/.test(spec.name)) throw new Error(`invalid unit name '${spec.name}'`)
        return domain()
      },
    },
    sessionController: {},
    sessionQuery: {},
    sessionProjections: {
      register: async () => {
        if (failStart === 'projection') throw new Error('projection exploded: app-secret-value')
        return { stateOf: () => ({ completed: [] }), dispose() {} }
      },
    },
    workingDirectory: { get: () => '/Users/charlie/dev' },
  }
  const webScope = {
    effect: run => { cleanups.push(run()) },
    get: name => (name === 'webServer' ? { register: route => { registered.push(route); return () => {} } } : undefined),
    inject: (names, callback) => callback({
      effect: run => { cleanups.push(run()) },
      get: name => (name === 'connection' ? { admit: () => ({ peer: { id: 'local' } }) } : undefined),
    }),
    logger: { debug() {}, info() {}, warn() {} },
  }
  const ctx = {
    ...services,
    logger: { debug() {}, info() {}, warn() {} },
    effect: run => { cleanups.push(run()) },
    get: () => undefined,
    inject: (names, callback) => callback(webScope),
    on: () => () => {},
  }
  return { ctx, registered, cleanups }
}

function post(route, body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))])
  req.method = 'POST'
  req.headers = { host: '127.0.0.1:3080', 'content-type': 'application/json' }
  return new Promise((resolve, reject) => {
    const res = {
      status: 0,
      writeHead(status) { this.status = status },
      end(payload) { resolve({ status: this.status, body: JSON.parse(payload) }) },
    }
    Promise.resolve(route.handler(req, res)).catch(reject)
  })
}

test('a failing projection start leaves the settings routes mounted', async () => {
  const { ctx, registered } = context({ failStart: 'projection' })
  // Must resolve, not reject.
  await apply(ctx, { enabled: true, appId: APP_ID, appSecretRef: 'DSH_FEISHU_APP_SECRET', workspaceRoots: ['/Users/charlie/dev'] })
  assert.ok(registered.some(route => route.path === '/api/dsh-feishu-bot/describe'))
  const describe = registered.find(route => route.path === '/api/dsh-feishu-bot/describe')
  const { status, body } = await post(describe, {})
  assert.equal(status, 200)
  assert.equal(body.value.readiness.connected, false)
  assert.match(body.value.readiness.lastError, /初始化失败/)
  // The raw exception text (which quoted the secret) must not surface.
  assert.ok(!JSON.stringify(body).includes('app-secret-value'))
})

test('a failed start reports zero subscriptions instead of a half-open bridge', async () => {
  const { ctx, registered } = context({ failStart: 'projection' })
  await apply(ctx, { enabled: true, appId: APP_ID, appSecretRef: 'DSH_FEISHU_APP_SECRET' })
  const describe = registered.find(route => route.path === '/api/dsh-feishu-bot/describe')
  const { body } = await post(describe, {})
  // `subscriptions` is the running-bridge count; a start that threw must leave it at 0
  // so the page never claims a connection that does not exist.
  assert.equal(body.value.readiness.subscriptions, 0)
  assert.equal(body.value.readiness.connected, false)
})
