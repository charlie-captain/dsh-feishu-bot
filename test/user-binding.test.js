/** Existing-app identity scans exercise the real Host, routes and SDK with no network. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { gunzipSync } from 'node:zlib'
import * as lark from '@larksuiteoapi/node-sdk'
import { apply } from '../index.js'
import { SetupService, credentialRefFor } from '../lib/setup.js'

const APP_ID = 'cli_0123456789abcdef'
const OPEN_ID = 'ou_abcd1234'
const SDK_SECRET = 'returned-sdk-secret-must-never-be-stored'
const BASE_CONFIG = {
  enabled: false,
  appId: APP_ID,
  domain: 'feishu',
  appSecretRef: credentialRefFor(APP_ID),
  credentialRevision: 'saved-credential-revision',
  allowedOpenIds: ['ou_1111'],
  allowedChatIds: ['oc_savedchat'],
  workspaceRoots: ['/projects/keep'],
  defaultNotify: 'watched',
  includeArtifacts: true,
  customSetting: 'preserve-admin-config',
}

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

/** The editor retains durable current config and fulfills with void, like DSH. */
async function host(t, config = BASE_CONFIG, hooks = {}) {
  let current = structuredClone(config)
  const routes = []
  const patches = []
  const secrets = []
  const cleanups = []
  const messages = []
  const entry = {}
  const connection = { admit: () => ({ peer: { id: 'local-test' } }) }
  const logger = Object.fromEntries(['debug', 'info', 'warn', 'error'].map(level => [level, message => messages.push({ level, message })]))
  const scope = {
    logger,
    effect: effect => { cleanups.push(effect()) },
    get: name => name === 'connection' ? connection : name === 'webServer'
      ? { register: route => { routes.push(route); return () => {} } } : undefined,
  }
  scope.inject = (_names, callback) => callback(scope)
  const table = { keys: () => [], size: 0 }
  const ctx = {
    credentials: {
      describe: async () => ({ writable: true }),
      resolve: async ref => ref === current.appSecretRef ? { value: 'saved-test-secret-with-valid-length' } : undefined,
      set: async (ref, value) => { secrets.push({ ref, value }) },
    },
    storageDomain: { open: async () => ({ table: () => table, close() {} }) },
    sessionProjections: { register: async () => { throw new Error('test runtime intentionally unavailable') } },
    sessionController: {}, sessionQuery: {}, workingDirectory: {},
    logger, fiber: { entry }, effect: scope.effect, inject: scope.inject,
    get: name => name === 'configEditor' ? {
      edit: async (target, derive) => {
        assert.equal(target, entry)
        await hooks.beforeEdit?.()
        const next = derive(current)
        current = next
        patches.push(structuredClone(next))
        await hooks.afterEdit?.()
        // Deliberately no return: ConfigEditor.edit has a Promise<void> contract.
      },
    } : undefined,
  }
  const dispose = async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup?.()
  }
  t.after(dispose)
  const post = async (name, body = {}) => {
    const route = routes.find(route => route.path === `/api/dsh-feishu-bot/${name}`)
    assert.ok(route, `missing route ${name}`)
    const req = Readable.from([Buffer.from(JSON.stringify(body))])
    req.method = 'POST'
    req.headers = { host: '127.0.0.1:3080', 'content-type': 'application/json' }
    let result
    const res = {
      writeHead(status) { this.status = status },
      end(payload) { result = { status: this.status, ...JSON.parse(payload) } },
    }
    await route.handler(req, res)
    return result
  }
  await apply(ctx, structuredClone(current))
  return {
    ctx, post, patches, secrets, messages, dispose,
    get current() { return current },
    amend: patch => { current = { ...current, ...structuredClone(patch) } },
  }
}

/** Capture pending.done while letting registerApp generate its actual SDK QR URL. */
function registrations(t) {
  const requests = []
  const sessions = []
  const devices = new Map()
  const originalBegin = SetupService.prototype.begin
  t.mock.method(SetupService.prototype, 'begin', function (options) {
    const offered = originalBegin.call(this, options)
    sessions.push({ service: this, pending: this.pending, options })
    return offered
  })
  t.mock.method(lark.defaultHttpInstance, 'post', async (url, body) => {
    const params = new URLSearchParams(body)
    const action = params.get('action')
    requests.push({ url, action })
    if (action === 'begin') {
      const code = `local-device-${devices.size + 1}`
      const completion = deferred()
      devices.set(code, completion)
      return {
        device_code: code,
        verification_uri_complete: `${new URL(url).origin}/oauth/v1/app/registration?user_code=${code}`,
        expires_in: 30, interval: 5,
      }
    }
    assert.equal(action, 'poll', 'all SDK network calls must be intercepted')
    const completion = devices.get(params.get('device_code'))
    assert.ok(completion, 'poll must belong to a test registration')
    return completion.promise
  })
  return {
    requests, sessions,
    async start(target, input = {}) {
      const started = await target.post('scan/start', { purpose: 'user', appId: APP_ID, domain: 'feishu', ...input })
      assert.equal(started.status, 200, started.message)
      const session = sessions.at(-1)
      assert.ok(session?.pending, 'identity scan must have a pending SDK registration')
      const completion = [...devices.values()].at(-1)
      return {
        ...session,
        offered: started.value,
        finish: async (result = {}) => {
          completion.resolve({ client_id: APP_ID, client_secret: SDK_SECRET, user_info: { open_id: OPEN_ID, tenant_brand: 'feishu' }, ...result })
          await session.pending.done
          return (await target.post('scan/status')).value
        },
      }
    },
  }
}

const assertNoSecret = target => {
  assert.deepEqual(target.secrets, [], 'identity scans must never replace saved credentials')
  assert.ok(!JSON.stringify({ patches: target.patches, logs: target.messages }).includes(SDK_SECRET))
}

test('identity scan targets the saved app with zero business addons and appends only user authorization', async t => {
  const sdk = registrations(t)
  const target = await host(t)
  const scan = await sdk.start(target)
  assert.equal(scan.offered.purpose, 'user')
  assert.equal(scan.offered.appId, APP_ID)
  assert.equal(scan.options.appSecretRef, BASE_CONFIG.appSecretRef)
  assert.equal(scan.options.credentialRevision, BASE_CONFIG.credentialRevision)
  const qr = new URL(scan.offered.url)
  assert.equal(qr.hostname, 'accounts.feishu.cn')
  assert.equal(qr.searchParams.get('clientID'), APP_ID)
  assert.notEqual(qr.searchParams.get('createOnly'), 'true')
  const addons = JSON.parse(gunzipSync(Buffer.from(qr.searchParams.get('addons'), 'base64url')).toString('utf8'))
  assert.deepEqual(addons, { preset: false })
  assert.equal(qr.searchParams.has('name'), false)
  assert.equal(qr.searchParams.has('desc'), false)
  const status = await scan.finish()
  assert.equal(status.state, 'bound')
  assert.deepEqual(target.current, {
    ...BASE_CONFIG, allowedOpenIds: ['ou_1111', OPEN_ID], bootstrapBound: true,
    lastUserBinding: { scanId: scan.offered.sessionId, openId: OPEN_ID },
  })
  assert.ok(!JSON.stringify(status).includes(SDK_SECRET))
  assertNoSecret(target)
})

test('optional absent SDK brand keeps the saved app platform', async t => {
  const sdk = registrations(t)
  const target = await host(t)
  const scan = await sdk.start(target)
  assert.equal((await scan.finish({ user_info: { open_id: OPEN_ID } })).state, 'bound')
  assert.equal(target.current.domain, BASE_CONFIG.domain)
  assert.deepEqual(target.current.allowedOpenIds, ['ou_1111', OPEN_ID])
  assertNoSecret(target)
})

for (const [name, result] of [
  ['another app', { client_id: 'cli_fedcba9876543210' }],
  ['another platform', { user_info: { open_id: OPEN_ID, tenant_brand: 'lark' } }],
  ['invalid platform', { user_info: { open_id: OPEN_ID, tenant_brand: 'unknown' } }],
  ['missing user identity', { user_info: undefined }],
  ['invalid user identity', { user_info: { open_id: 'ou_not-hex', tenant_brand: 'feishu' } }],
]) {
  test(`identity result with ${name} never writes configuration or secrets`, async t => {
    const sdk = registrations(t)
    const target = await host(t)
    const scan = await sdk.start(target)
    const status = await scan.finish(result)
    assert.equal(status.state, 'failed')
    assert.ok(status.error)
    assert.ok(!JSON.stringify(status).includes(SDK_SECRET))
    assert.deepEqual(target.patches, [])
    assert.deepEqual(target.current, BASE_CONFIG)
    assertNoSecret(target)
  })
}

test('binding merges the editor current allowlist and preserves concurrent administrator edits', async t => {
  const sdk = registrations(t)
  const target = await host(t)
  const scan = await sdk.start(target)
  target.amend({ allowedOpenIds: ['ou_2222', 'ou_3333'], workspaceRoots: ['/projects/admin'], allowedChatIds: ['oc_admin'], enabled: true })
  assert.equal((await scan.finish()).state, 'bound')
  assert.deepEqual(target.current.allowedOpenIds, ['ou_2222', 'ou_3333', OPEN_ID])
  assert.deepEqual(target.current.workspaceRoots, ['/projects/admin'])
  assert.deepEqual(target.current.allowedChatIds, ['oc_admin'])
  assert.equal(target.current.enabled, true)
  assertNoSecret(target)
})

test('sequential identity scans retain both users despite the old Host configuration snapshot', async t => {
  const sdk = registrations(t)
  const target = await host(t)
  const first = await sdk.start(target)
  assert.equal((await first.finish()).state, 'bound')
  const second = await sdk.start(target)
  const secondUser = 'ou_4444'
  assert.equal((await second.finish({ user_info: { open_id: secondUser, tenant_brand: 'feishu' } })).state, 'bound')
  assert.deepEqual(target.current.allowedOpenIds, ['ou_1111', OPEN_ID, secondUser])
  assert.equal(target.current.lastUserBinding.openId, secondUser)
  assertNoSecret(target)
})

for (const [name, patch] of [
  ['app', { appId: 'cli_fedcba9876543210' }],
  ['platform', { domain: 'lark' }],
  ['secret reference', { appSecretRef: 'CHANGED_SECRET_REF' }],
  ['credential revision', { credentialRevision: 'admin-rotated-secret' }],
]) {
  test(`changing the saved ${name} invalidates an outstanding identity scan`, async t => {
    const sdk = registrations(t)
    const target = await host(t)
    const scan = await sdk.start(target)
    target.amend(patch)
    const expected = structuredClone(target.current)
    assert.equal((await scan.finish()).state, 'failed')
    assert.deepEqual(target.patches, [])
    assert.deepEqual(target.current, expected)
    assertNoSecret(target)
  })
}

test('a full user allowlist rejects a new scanner without silently truncating anyone', async t => {
  const sdk = registrations(t)
  const full = Array.from({ length: 100 }, (_, index) => `ou_${(index + 1).toString(16)}`)
  const target = await host(t, { ...BASE_CONFIG, allowedOpenIds: full })
  const scan = await sdk.start(target)
  const status = await scan.finish()
  assert.equal(status.state, 'failed')
  assert.match(status.error, /100|已满/)
  assert.deepEqual(target.current.allowedOpenIds, full)
  assert.deepEqual(target.patches, [])
  assertNoSecret(target)
})

test('scanning an existing user is idempotent even when the allowlist is full', async t => {
  const sdk = registrations(t)
  const full = [OPEN_ID, ...Array.from({ length: 99 }, (_, index) => `ou_${(index + 1).toString(16)}`)]
  const target = await host(t, { ...BASE_CONFIG, allowedOpenIds: full })
  const first = await sdk.start(target)
  assert.equal((await first.finish()).state, 'bound')
  const second = await sdk.start(target)
  assert.equal((await second.finish()).state, 'bound')
  assert.deepEqual(target.current.allowedOpenIds, full)
  assert.equal(new Set(target.current.allowedOpenIds).size, 100)
  assert.equal(target.current.lastUserBinding.scanId, second.offered.sessionId)
  assertNoSecret(target)
})

test('cancel before SDK completion ignores a late identity result', async t => {
  const sdk = registrations(t)
  const target = await host(t)
  const scan = await sdk.start(target)
  assert.equal((await target.post('scan/cancel')).value.state, 'idle')
  await scan.finish()
  assert.equal((await target.post('scan/status')).value.state, 'idle')
  assert.deepEqual(target.patches, [])
  assert.deepEqual(target.current, BASE_CONFIG)
  assertNoSecret(target)
})

test('a replacement scan prevents the older QR result from authorizing a user', async t => {
  const sdk = registrations(t)
  const target = await host(t)
  const old = await sdk.start(target)
  const fresh = await sdk.start(target)
  await old.finish()
  assert.deepEqual(target.patches, [])
  assert.equal((await fresh.finish({ user_info: { open_id: 'ou_5555', tenant_brand: 'feishu' } })).state, 'bound')
  assert.deepEqual(target.current.allowedOpenIds, ['ou_1111', 'ou_5555'])
  assertNoSecret(target)
})

test('cancel while waiting for the editor is rechecked before configuration is derived', async t => {
  const sdk = registrations(t)
  const entered = deferred()
  const release = deferred()
  const target = await host(t, BASE_CONFIG, { beforeEdit: async () => { entered.resolve(); await release.promise } })
  const scan = await sdk.start(target)
  const finishing = scan.finish()
  await entered.promise
  assert.equal((await target.post('scan/cancel')).value.state, 'idle')
  release.resolve()
  await finishing
  assert.deepEqual(target.patches, [])
  assert.deepEqual(target.current, BASE_CONFIG)
  assertNoSecret(target)
})

test('dispose while waiting for the editor prevents old-fiber identity writes', async t => {
  const sdk = registrations(t)
  const entered = deferred()
  const release = deferred()
  const target = await host(t, BASE_CONFIG, { beforeEdit: async () => { entered.resolve(); await release.promise } })
  const scan = await sdk.start(target)
  const finishing = scan.finish()
  await entered.promise
  await target.dispose()
  release.resolve()
  await finishing
  assert.deepEqual(target.patches, [])
  assert.deepEqual(target.current, BASE_CONFIG)
  assertNoSecret(target)
})

test('a committed save is shown as saving and cannot report successful cancellation', async t => {
  const sdk = registrations(t)
  const committed = deferred()
  const release = deferred()
  const target = await host(t, BASE_CONFIG, { afterEdit: async () => { committed.resolve(); await release.promise } })
  const scan = await sdk.start(target)
  const finishing = scan.finish()
  await committed.promise
  assert.equal((await target.post('scan/status')).value.state, 'saving')
  assert.equal((await target.post('scan/cancel')).value.state, 'saving')
  const replacement = await target.post('scan/start', { purpose: 'user', appId: APP_ID, domain: 'feishu' })
  assert.ok(replacement.status >= 400)
  assert.equal(sdk.requests.filter(request => request.action === 'begin').length, 1)
  release.resolve()
  assert.equal((await finishing).state, 'bound')
  assert.deepEqual(target.current.allowedOpenIds, ['ou_1111', OPEN_ID])
  assertNoSecret(target)
})

test('an editor rejection cannot produce a success receipt or expose its sensitive error', async t => {
  const sdk = registrations(t)
  const target = await host(t, BASE_CONFIG, { beforeEdit: async () => { throw new Error(`editor rejected private ${SDK_SECRET}`) } })
  const scan = await sdk.start(target)
  const status = await scan.finish()
  assert.equal(status.state, 'failed')
  assert.equal(status.receipt, undefined)
  assert.ok(!JSON.stringify(status).includes(SDK_SECRET))
  assert.deepEqual(target.patches, [])
  assert.deepEqual(target.current, BASE_CONFIG)
  assertNoSecret(target)
})

test('a reload can dispose the old scan while the new Host verifies its persisted identity receipt', async t => {
  const sdk = registrations(t)
  let target
  target = await host(t, BASE_CONFIG, { afterEdit: async () => { await target.dispose() } })
  const scan = await sdk.start(target)
  await scan.finish()
  assert.equal((await target.post('scan/status')).value.state, 'idle')
  const fresh = await host(t, target.current)
  const described = await fresh.post('describe')
  assert.equal(described.status, 200)
  assert.deepEqual(described.value.config.lastUserBinding, { scanId: scan.offered.sessionId, openId: OPEN_ID })
  assert.equal(described.value.config.appId, APP_ID)
  assert.equal(described.value.config.domain, BASE_CONFIG.domain)
  assert.ok(described.value.config.allowedOpenIds.includes(OPEN_ID))
  assert.equal((await fresh.post('scan/status')).value.state, 'idle')
  assertNoSecret(target)
})
