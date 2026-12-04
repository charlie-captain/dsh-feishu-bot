import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { gunzipSync } from 'node:zlib'
import * as lark from '@larksuiteoapi/node-sdk'
import { SetupService } from '../lib/setup.js'
import { apply } from '../index.js'

function deferred() {
  let resolve
  let reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function isolatedRegistration(t) {
  const registrations = []
  const service = new SetupService({ registerApp: options => {
    const completion = deferred()
    registrations.push({ options, completion })
    return completion.promise
  } })
  t.after(() => service.dispose())
  return { service, registrations }
}

for (const [platform, host] of [['feishu', 'accounts.feishu.cn'], ['lark', 'accounts.larksuite.com']]) {
  test(`real SDK registration uses the ${platform} authentication host`, async t => {
    const calls = []
    t.mock.method(lark.defaultHttpInstance, 'post', async (url, body) => {
      const action = new URLSearchParams(body).get('action')
      calls.push({ url, action })
      if (action === 'begin') return {
        device_code: 'test-device', verification_uri_complete: `https://${host}/oauth/v1/app/registration?user_code=TEST`,
        expires_in: 30, interval: 5,
      }
      assert.equal(action, 'poll')
      return { error: 'authorization_pending' }
    })
    const service = new SetupService()
    t.after(() => service.dispose())
    const offered = await service.begin({ domain: platform })
    assert.equal(offered.domain, platform)
    assert.equal(new URL(offered.url).hostname, host)
    const encodedAddons = new URL(offered.url).searchParams.get('addons')
    assert.ok(encodedAddons, 'SDK registration link must include its requested event subscriptions')
    const addons = JSON.parse(gunzipSync(Buffer.from(encodedAddons, 'base64url')).toString('utf8'))
    assert.deepEqual(addons.events, { items: { tenant: ['im.message.receive_v1', 'application.bot.menu_v6'] } })
    assert.deepEqual(addons.callbacks, { items: ['card.action.trigger'] })
    assert.deepEqual(Object.keys(addons).sort(), ['callbacks', 'events', 'scopes'])
    assert.deepEqual(addons.scopes, { tenant: [
      'im:message:send_as_bot', 'im:message.reactions:write_only', 'im:resource', 'im:message:readonly',
      'im:message.p2p_msg:readonly', 'im:message.group_at_msg:readonly',
    ] })
    assert.match(offered.svg, /<svg/)
    assert.ok(calls.some(call => call.action === 'begin'))
    assert.ok(calls.some(call => call.action === 'poll'))
    assert.ok(calls.every(call => call.url === `https://${host}/oauth/v1/app/registration`))
    const done = service.pending.done
    service.cancel()
    await done
    assert.equal(service.status().state, 'idle')
  })
}

test('successful registration passes its selected platform to the binding callback without exposing secrets', async t => {
  const { service, registrations } = isolatedRegistration(t)
  const bound = []
  service.onBound = async (...args) => { bound.push(args) }
  const ready = service.begin({ domain: 'lark' })
  const registration = registrations[0]
  registration.options.onQRCodeReady({ url: 'https://accounts.larksuite.com/test', expireIn: 30 })
  await ready
  const result = { client_id: 'cli_0123456789abcdef', client_secret: 'test-only-app-secret' }
  registration.completion.resolve(result)
  await service.pending.done
  assert.deepEqual(bound, [[result, { domain: 'lark' }]])
  assert.equal(service.status().state, 'bound')
  assert.ok(!JSON.stringify(service.status()).includes(result.client_secret))
})

test('cancelled registration cannot publish a late QR code or bind a late SDK result', async t => {
  const { service, registrations } = isolatedRegistration(t)
  let bound = 0
  service.onBound = async () => { bound += 1 }
  const ready = service.begin()
  const rejected = assert.rejects(ready, /已取消扫码/)
  const done = service.pending.done
  const registration = registrations[0]
  service.cancel()
  registration.options.onQRCodeReady({ url: 'https://accounts.feishu.cn/test', expireIn: 30 })
  registration.completion.resolve({ client_id: 'ignored', client_secret: 'ignored' })
  await rejected
  await done
  assert.equal(bound, 0)
  assert.equal(service.status().state, 'idle')
})

test('QR expiry honors the offered lifetime and ignores a late SDK success', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { service, registrations } = isolatedRegistration(t)
  let bound = 0
  service.onBound = async () => { bound += 1 }
  const ready = service.begin()
  const registration = registrations[0]
  registration.options.onQRCodeReady({ url: 'https://accounts.feishu.cn/test', expireIn: 1 })
  await ready
  t.mock.timers.tick(1001)
  assert.equal(service.status().state, 'failed')
  assert.match(service.status().error, /已过期/)
  assert.equal(registration.options.signal.aborted, true)
  registration.completion.resolve({ client_id: 'ignored', client_secret: 'ignored' })
  await service.pending.done
  assert.equal(bound, 0)
  assert.equal(service.status().state, 'failed')
})

test('registration that never offers a QR settles on timeout even if the SDK ignores abort', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { service, registrations } = isolatedRegistration(t)
  const ready = service.begin()
  const rejected = assert.rejects(ready, /已过期/)
  t.mock.timers.tick(600001)
  await rejected
  assert.equal(service.status().state, 'failed')
  assert.equal(registrations[0].options.signal.aborted, true)
})

function hostContext(t, config) {
  const routes = []
  const patches = []
  const secrets = []
  const cleanups = []
  const connection = { admit: () => ({ peer: { id: 'test-only' } }) }
  const scope = {
    effect: effect => { cleanups.push(effect()) },
    get: name => name === 'connection' ? connection : name === 'webServer' ? { register: route => { routes.push(route); return () => {} } } : undefined,
    logger: { debug() {}, info() {}, warn() {} },
  }
  scope.inject = (_names, callback) => callback(scope)
  const table = { keys: () => [], size: 0 }
  const ctx = {
    credentials: {
      describe: async () => ({ writable: true }),
      set: async (ref, value) => { secrets.push({ ref, value }) },
      resolve: async () => undefined,
    },
    storageDomain: { open: async () => ({ table: () => table, close() {} }) },
    sessionProjections: {}, sessionController: {}, sessionQuery: {}, workingDirectory: {},
    logger: scope.logger,
    fiber: { entry: 'test-only' },
    effect: scope.effect,
    inject: scope.inject,
    get: name => name === 'configEditor' ? { edit: async (_entry, update) => {
      const next = update(config)
      patches.push(next)
      return next
    } } : undefined,
  }
  const dispose = async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup?.() }
  t.after(dispose)
  const post = async (name, body) => {
    const route = routes.find(route => route.path.endsWith(`/${name}`))
    assert.ok(route, `missing route ${name}`)
    const req = Readable.from([Buffer.from(JSON.stringify(body))])
    req.method = 'POST'
    req.headers = { host: '127.0.0.1:3080', 'content-type': 'application/json' }
    let result
    const res = { writeHead(status) { this.status = status }, end(payload) { result = { status: this.status, ...JSON.parse(payload) } } }
    await route.handler(req, res)
    return result
  }
  return { ctx, post, patches, secrets, dispose }
}

test('saving a scan can dispose its old setup before a fresh Host reports idle', async t => {
  const polling = deferred()
  const completed = deferred()
  t.mock.method(lark.defaultHttpInstance, 'post', async (_url, body) => {
    if (new URLSearchParams(body).get('action') === 'begin') return {
      device_code: 'test-device', verification_uri_complete: 'https://accounts.feishu.cn/test', expires_in: 30, interval: 5,
    }
    return polling.promise
  })
  const config = { enabled: false, domain: 'feishu' }
  const old = hostContext(t, config)
  const originalGet = old.ctx.get
  old.ctx.get = name => name === 'configEditor' ? {
    edit: async (entry, update) => {
      const next = await originalGet(name).edit(entry, update)
      await old.dispose()
      return next
    },
  } : originalGet(name)
  old.ctx.logger.info = message => { if (message.includes('已通过扫码绑定')) completed.resolve() }
  await apply(old.ctx, config)
  assert.equal((await old.post('scan/start', { domain: 'feishu' })).status, 200)
  polling.resolve({ client_id: 'cli_0123456789abcdef', client_secret: 'test-only-secret-long-enough' })
  await completed.promise
  assert.equal((await old.post('scan/status', {})).value.state, 'idle')
  const saved = old.patches.at(-1)
  assert.equal(saved.enabled, true)
  assert.equal(saved.appId, 'cli_0123456789abcdef')

  const fresh = hostContext(t, saved)
  // Stop before transport creation; this regression exercises local reload only.
  fresh.ctx.sessionProjections.register = async () => { throw new Error('test-only runtime unavailable') }
  await apply(fresh.ctx, saved)
  assert.equal((await fresh.post('scan/status', {})).value.state, 'idle')
  const described = await fresh.post('describe', {})
  assert.equal(described.value.config.appId, saved.appId)
  assert.equal(described.value.config.enabled, true)
})

for (const [selected, returnedBrand, expected] of [
  ['lark', undefined, 'lark'],
  ['lark', 'feishu', 'feishu'],
  ['feishu', 'lark', 'lark'],
]) {
  test(`Host binding prefers returned brand ${returnedBrand ?? '(absent)'} over scan choice ${selected}`, async t => {
    const polling = deferred()
    const completed = deferred()
    t.mock.method(lark.defaultHttpInstance, 'post', async (url, body) => {
      const action = new URLSearchParams(body).get('action')
      if (action === 'begin') return {
        device_code: 'test-device', verification_uri_complete: 'https://accounts.feishu.cn/test', expires_in: 30, interval: 5,
      }
      assert.equal(action, 'poll')
      return polling.promise
    })
    const config = { enabled: false, domain: selected === 'lark' ? 'feishu' : 'lark' }
    const { ctx, post, patches, secrets } = hostContext(t, config)
    ctx.logger.info = message => { if (message.includes('已通过扫码绑定')) completed.resolve() }
    await apply(ctx, config)
    const started = await post('scan/start', { domain: selected })
    assert.equal(started.status, 200)
    polling.resolve({
      client_id: 'cli_0123456789abcdef', client_secret: 'test-only-secret-long-enough',
      user_info: { ...(returnedBrand ? { tenant_brand: returnedBrand } : {}), open_id: 'ou_0123abcd' },
    })
    await completed.promise
    assert.equal(patches.at(-1).domain, expected)
    assert.equal(patches.at(-1).enabled, true)
    assert.deepEqual(patches.at(-1).allowedOpenIds, ['ou_0123abcd'])
    assert.equal(secrets.length, 1)
  })
}
