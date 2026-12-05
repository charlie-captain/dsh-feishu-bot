import test from 'node:test'
import assert from 'node:assert/strict'
import { Socket } from 'node:net'
import { Readable } from 'node:stream'
import { MAX_MEDIA_BYTES } from '../lib/security.js'
import * as lark from '@larksuiteoapi/node-sdk'
import { FeishuTransport, DeliveryError, CARD_EVENT_TYPE, createFeishuDispatcher } from '../lib/transport.js'
import { MENU_EVENT_TYPE, MENU_NODES, MENU_OPTIONS } from '../lib/menu.js'

// Fail closed if a future SDK path bypasses the intended HTTP stub.
test.beforeEach(t => {
  let connectionAttempts = 0
  t.mock.method(Socket.prototype, 'connect', () => {
    connectionAttempts += 1
    throw new Error('test attempted a real network connection')
  })
  t.after(() => assert.equal(connectionAttempts, 0, 'all transport tests must stay at the local HTTP boundary'))
})

// Replace the SDK's HTTP entry, so these exercise the real SDK without network or credentials.
test('isolated SDK token cache refreshes on secret rotation/removal across sends and updates', async t => {
  let secret = 'synthetic-old'
  const credentials = { resolve: async () => secret ? { value: secret } : undefined }
  const transport = new FeishuTransport({ appId: 'cli_0123456789abcdef', appSecretRef: 'TEST_ONLY', domain: 'feishu' }, credentials, { info() {}, warn() {} })
  t.after(() => transport.close())
  const tokens = []
  const sends = []
  t.mock.method(lark.defaultHttpInstance, 'request', async options => {
    assert.equal(options.timeout, 15000)
    assert.ok(options.signal instanceof AbortSignal)
    if (options.url.includes('/auth/v3/tenant_access_token/internal')) {
      tokens.push(options.data.app_secret)
      return { code: 0, tenant_access_token: `token:${options.data.app_secret}`, expire: 7200 }
    }
    assert.ok(options.url.includes('/im/v1/messages'))
    sends.push(options.headers.Authorization)
    return { code: 0, data: { message_id: `om_synthetic_${sends.length}` } }
  })
  const record = { chatId: 'oc_synthetic', text: 'synthetic body' }
  await transport.send(record, '11111111-1111-5111-8111-111111111111')
  await transport.send(record, '22222222-2222-5222-8222-222222222222')
  assert.deepEqual(tokens, ['synthetic-old'])
  secret = 'synthetic-new'
  await transport.update({ card: { config: { update_multi: true }, elements: [] } }, 'om_synthetic_update')
  assert.deepEqual(tokens, ['synthetic-old', 'synthetic-new'])
  assert.deepEqual(sends, ['Bearer token:synthetic-old', 'Bearer token:synthetic-old', 'Bearer token:synthetic-new'])
  secret = undefined
  await assert.rejects(() => transport.send(record, 'unused'), DeliveryError)
  await assert.rejects(() => transport.update({ card: { elements: [] } }, 'om_synthetic_update'), DeliveryError)
  assert.equal(transport.tokenCache, undefined)
  secret = 'synthetic-new'
  await transport.send(record, '44444444-4444-5444-8444-444444444444')
  assert.equal(tokens.length, 3)
})

const appId = 'cli_menu_test_only'
const syntheticSecret = 'synthetic-only-secret'
const syntheticToken = 'synthetic-only-token'
const syntheticCard = {
  config: { enable_forward: false, update_multi: true, width_mode: 'fill' },
  header: { title: { tag: 'plain_text', content: 'DSH 状态' } },
  elements: [
    { tag: 'div', text: { tag: 'lark_md', content: '**状态**：等待操作' } },
    { tag: 'action', actions: [{ tag: 'button', text: { tag: 'plain_text', content: '刷新' }, value: { dsh_action: 'synthetic-opaque-action' } }] },
  ],
}

function rawEvent(type) {
  const events = {
    [MENU_EVENT_TYPE]: { event_key: 'dsh_status', timestamp: String(Math.floor(Date.now() / 1000)), operator: { operator_id: { open_id: 'ou_test_only' } } },
    [CARD_EVENT_TYPE]: {
      operator: { open_id: 'ou_test_only', tenant_key: 'synthetic-only-tenant' },
      token: 'synthetic-card-token', action: { tag: 'button', value: { dsh_action: 'synthetic-opaque-action' } },
      context: { open_message_id: 'om_card_test_only', open_chat_id: 'oc_test_only' },
    },
  }
  return {
    schema: '2.0',
    header: { event_id: 'dispatcher-test-only', event_type: type, app_id: appId, create_time: String(Date.now()) },
    event: events[type] ?? { sender: { sender_id: { open_id: 'ou_test_only' } }, message: { message_id: 'om_test_only', message_type: 'text', content: '{"text":"/dsh status"}' } },
  }
}

function transportFixture(t, { domain = 'feishu', secret = syntheticSecret, config = {}, credentials } = {}) {
  const logs = []
  const transport = new FeishuTransport(
    { appId, appSecretRef: 'TEST_ONLY', domain, ...config },
    credentials ?? { resolve: async () => secret ? { value: secret } : undefined },
    { info: message => logs.push(message), warn: message => logs.push(message) },
  )
  t.after(() => transport.close())
  return { transport, logs }
}

function stubHttp(t, handler) {
  const requests = []
  t.mock.method(lark.defaultHttpInstance, 'request', async options => {
    assert.equal(options.timeout, 15000)
    assert.ok(options.signal instanceof AbortSignal)
    assert.equal(options.signal.aborted, false)
    requests.push(options)
    if (options.url.endsWith('/open-apis/auth/v3/tenant_access_token/internal')) {
      assert.equal(options.method.toLowerCase(), 'post')
      assert.deepEqual(options.data, { app_id: appId, app_secret: syntheticSecret })
      return { code: 0, tenant_access_token: syntheticToken, expire: 7200 }
    }
    assert.equal(options.headers.Authorization, `Bearer ${syntheticToken}`)
    return handler(options, requests)
  })
  return requests
}

test('real SDK dispatcher flattens message/menu envelopes and awaits durable admission', async () => {
  for (const type of ['im.message.receive_v1', MENU_EVENT_TYPE]) {
    let release
    const pending = new Promise(resolve => { release = resolve })
    const received = []
    const callback = async data => { received.push(data); await pending }
    const unexpected = () => { assert.fail('event reached the other handler') }
    const dispatcher = createFeishuDispatcher(
      type === MENU_EVENT_TYPE ? unexpected : callback,
      type === MENU_EVENT_TYPE ? callback : unexpected,
    )
    let completed = false
    const invocation = dispatcher.invoke(rawEvent(type), { needCheck: false }).then(() => { completed = true })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(received.length, 1)
    assert.equal(received[0].event_type, type)
    assert.equal(received[0].app_id, appId)
    assert.equal(received[0].header, undefined)
    assert.equal(received[0].event, undefined)
    if (type === MENU_EVENT_TYPE) assert.equal(received[0].event_key, 'dsh_status')
    else assert.equal(received[0].message.message_id, 'om_test_only')
    assert.equal(completed, false, 'SDK must not acknowledge before durable admission settles')
    release()
    await invocation
    assert.equal(completed, true)
  }
})

test('dispatcher rejects failed durable admission with sanitized errors so SDK can redeliver', async () => {
  const warnings = []
  const fail = async () => { throw Object.assign(new Error(`sensitive ${syntheticSecret}`), { headers: { Authorization: syntheticToken } }) }
  const dispatcher = createFeishuDispatcher(fail, fail, () => true, message => warnings.push(message), fail)
  for (const [type, message] of [
    ['im.message.receive_v1', 'DSH Feishu durable message admission failed'],
    [MENU_EVENT_TYPE, 'DSH Feishu durable menu admission failed'],
    [CARD_EVENT_TYPE, 'DSH Feishu durable card admission failed'],
  ]) {
    await assert.rejects(() => dispatcher.invoke(rawEvent(type), { needCheck: false }), error => {
      assert.equal(error.message, message)
      assert.equal(error.cause, undefined)
      assert.equal(error.headers, undefined)
      assert.equal(String(error).includes(syntheticSecret), false)
      return true
    })
  }
  assert.deepEqual(warnings, ['飞书消息落盘失败，等待飞书重投。', '飞书菜单事件落盘失败，等待飞书重投。', '飞书卡片操作落盘失败，请稍后重试。'])
})

test('dispatcher ignores message, menu and card deliveries after its connection becomes inactive', async () => {
  let active = true
  const received = []
  const warnings = []
  const callback = data => received.push(data)
  const dispatcher = createFeishuDispatcher(callback, callback, () => active, message => warnings.push(message), callback)
  await dispatcher.invoke(rawEvent(MENU_EVENT_TYPE), { needCheck: false })
  assert.equal(received.length, 1)
  active = false
  for (const type of ['im.message.receive_v1', MENU_EVENT_TYPE, CARD_EVENT_TYPE]) {
    assert.equal(await dispatcher.invoke(rawEvent(type), { needCheck: false }), undefined)
  }
  assert.equal(received.length, 1)
  assert.deepEqual(warnings, [])
})

test('real SDK WebSocket carries card callback responses and rejects failed durable admission', async t => {
  const replies = []
  const received = []
  const warnings = []
  let release
  const admitted = new Promise(resolve => { release = resolve })
  let active = true
  let failing = false
  const response = { toast: { type: 'success', content: '操作已接收' } }
  const dispatcher = createFeishuDispatcher(
    () => assert.fail('card reached message handler'),
    () => assert.fail('card reached menu handler'),
    () => active,
    message => warnings.push(message),
    async data => {
      received.push(data)
      if (failing) throw new Error(syntheticSecret)
      await admitted
      return response
    },
  )
  const ws = new lark.WSClient({
    appId, appSecret: syntheticSecret, loggerLevel: lark.LoggerLevel.error,
    logger: { error() {}, warn() {}, info() {}, debug() {}, trace() {} },
  })
  t.after(() => ws.close({ force: true }))
  ws.eventDispatcher = dispatcher
  t.mock.method(ws, 'sendMessage', frame => replies.push(JSON.parse(Buffer.from(frame.payload).toString('utf8'))))
  const frame = type => ({
    headers: Object.entries({ message_id: 'synthetic-frame', sum: '1', seq: '0', type, trace_id: 'synthetic-trace' }).map(([key, value]) => ({ key, value })),
    payload: new TextEncoder().encode(JSON.stringify(rawEvent(CARD_EVENT_TYPE))),
  })
  const invocation = ws.handleEventData(frame('event'))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(received.length, 1)
  assert.equal(received[0].event_type, CARD_EVENT_TYPE)
  assert.equal(received[0].app_id, appId)
  assert.equal(received[0].event_id, 'dispatcher-test-only')
  assert.equal(received[0].header, undefined)
  assert.equal(received[0].event, undefined)
  assert.equal(received[0].operator.open_id, 'ou_test_only')
  assert.deepEqual(received[0].action.value, { dsh_action: 'synthetic-opaque-action' })
  assert.deepEqual(received[0].context, { open_message_id: 'om_card_test_only', open_chat_id: 'oc_test_only' })
  assert.deepEqual(replies, [], 'callback response must await durable admission')
  release()
  await invocation
  assert.equal(replies[0].code, 200)
  assert.deepEqual(JSON.parse(Buffer.from(replies[0].data, 'base64').toString('utf8')), response)

  failing = true
  await ws.handleEventData(frame('event'))
  assert.deepEqual(replies[1], { code: 500 })
  assert.deepEqual(warnings, ['飞书卡片操作落盘失败，请稍后重试。'])
  assert.equal(JSON.stringify({ replies, warnings }).includes(syntheticSecret), false)

  active = false
  await ws.handleEventData(frame('event'))
  assert.equal(received.length, 2)
  assert.deepEqual(replies[2], { code: 200 })
  await ws.handleEventData(frame('card'))
  assert.equal(replies.length, 3, 'SDK ignores the legacy card wire type; use the new event callback')
})

test('start routes its third card handler and stops callbacks from replaced or closed connections', async t => {
  const { transport, logs } = transportFixture(t)
  const dispatchers = []
  t.mock.method(lark.WSClient.prototype, 'start', async ({ eventDispatcher }) => { dispatchers.push(eventDispatcher) })
  const received = []
  const response = { toast: { type: 'success', content: '已接收' } }
  await transport.start(() => assert.fail('unexpected message'), () => assert.fail('unexpected menu'), data => {
    received.push(data)
    return response
  })
  assert.equal(await dispatchers[0].invoke(rawEvent(CARD_EVENT_TYPE), { needCheck: false }), response)
  await transport.refresh()
  assert.equal(dispatchers.length, 2)
  assert.equal(await dispatchers[0].invoke(rawEvent(CARD_EVENT_TYPE), { needCheck: false }), undefined)
  assert.equal(await dispatchers[1].invoke(rawEvent(CARD_EVENT_TYPE), { needCheck: false }), response)
  assert.equal(received.length, 2)
  await transport.close()
  assert.equal(await dispatchers[1].invoke(rawEvent(CARD_EVENT_TYPE), { needCheck: false }), undefined)
  assert.equal(received.length, 2)
  assert.deepEqual(logs, [])
})

for (const [domain, origin, wrapped] of [
  ['feishu', 'https://open.feishu.cn', false],
  ['lark', 'https://open.larksuite.com', true],
]) {
  test(`menu installation sends exact ${domain} SDK configuration endpoints and preserves only safe results`, async t => {
    const { transport, logs } = transportFixture(t, { domain })
    const requests = stubHttp(t, async options => {
      if (options.url.endsWith('/ability') && options.data.bot.bot_menus.length > 10) return { code: 99992402 }
      return wrapped ? { data: { code: 0, msg: 'not exposed' } } : { code: 0, msg: 'not exposed' }
    })
    const result = await transport.installMenu()
    assert.deepEqual(result, {
      ok: true, eventSubscription: { ok: true, code: 0 }, menu: { ok: true, code: 0 },
      publishRequired: true, restartRequired: false, requiredScope: 'application:application:patch',
      developerConsoleRequired: false, menuOverwritesExisting: true,
    })
    assert.equal(requests.length, 3, 'one isolated token request followed by two configuration writes')
    assert.equal(requests[0].url, `${origin}/open-apis/auth/v3/tenant_access_token/internal`)
    const [, event, ability] = requests
    assert.equal(event.url, `${origin}/open-apis/application/v7/applications/${appId}/config`)
    assert.equal(event.method, 'PATCH')
    assert.deepEqual(event.data, {
      event: { subscription_type: 'websocket', add_events: ['application.bot.menu_v6'] },
      callback: { callback_type: 'websocket', add_callbacks: ['card.action.trigger'] },
    })
    assert.equal(ability.url, `${origin}/open-apis/application/v7/applications/${appId}/ability`)
    assert.equal(ability.method, 'PATCH')
    assert.deepEqual(ability.data, { bot: { enable: true, bot_menu_enable: true, bot_menu_display_strategy: 1, bot_menus: MENU_NODES } })
    assert.deepEqual(logs, [])
    assert.equal(JSON.stringify(result).includes(syntheticSecret), false)
    assert.equal(JSON.stringify(result).includes(syntheticToken), false)
  })
}

for (const menuCommands of [['dsh_help'], []]) {
  test(`menu installation sends only saved choices (${menuCommands.length ? 'single command' : 'disabled'})`, async t => {
    const { transport } = transportFixture(t, { config: { menuCommands } })
    const requests = stubHttp(t, async () => ({ code: 0 }))
    const result = await transport.installMenu()
    assert.equal(result.ok, true)
    assert.equal(result.publishRequired, true)
    const bot = requests.find(options => options.url.endsWith('/ability')).data.bot
    assert.equal(bot.enable, true, 'turning off menus must not disable the bot')
    assert.equal(bot.bot_menu_enable, menuCommands.length > 0)
    assert.deepEqual(bot.bot_menus.map(node => node.event_key), menuCommands)
    assert.ok(bot.bot_menus.every(node => !node.parent_menu_id))
  })
}

test('invalid saved menu choices stop before token resolution or any configuration request', async t => {
  for (const menuCommands of [null, ['unknown'], ['dsh_help', 'dsh_help'], MENU_OPTIONS.map(item => item.key)]) {
    const { transport } = transportFixture(t, { config: { menuCommands }, credentials: { resolve: async () => assert.fail('must reject before resolving credentials') } })
    const requests = stubHttp(t, async () => assert.fail('must reject before HTTP'))
    assert.deepEqual(await transport.installMenu(), { ok: false, code: 'invalid-menu-selection', publishRequired: false, restartRequired: false })
    assert.equal(requests.length, 0)
  }
})

test('failed event subscription prevents the ability write and never reports menu success', async t => {
  const { transport } = transportFixture(t)
  const requests = stubHttp(t, async () => ({ code: 210043, msg: `sensitive ${syntheticSecret}` }))
  const result = await transport.installMenu()
  assert.equal(requests.length, 2)
  assert.equal(result.ok, false)
  assert.deepEqual(result.eventSubscription, { ok: false, code: 210043 })
  assert.deepEqual(result.menu, { ok: false, code: 'not-attempted' })
  assert.equal(result.publishRequired, false)
  assert.equal(result.developerConsoleRequired, true)
  assert.equal(JSON.stringify(result).includes(syntheticSecret), false)
})

test('successful event subscription plus failed menu update reports partial change and publication need', async t => {
  const { transport } = transportFixture(t)
  const requests = stubHttp(t, async options => options.url.endsWith('/config') ? { code: 0 } : { code: 210035, msg: 'private detail' })
  const result = await transport.installMenu()
  assert.equal(requests.length, 3)
  assert.equal(result.ok, false)
  assert.deepEqual(result.eventSubscription, { ok: true, code: 0 })
  assert.deepEqual(result.menu, { ok: false, code: 210035 })
  assert.equal(result.publishRequired, true)
  assert.equal(result.developerConsoleRequired, true)
  assert.equal(result.restartRequired, false)
  assert.equal(JSON.stringify(result).includes('private detail'), false)
})

for (const [label, response, expectedCode] of [
  ['missing code', {}, 'invalid-response'],
  ['non-numeric code', { code: 'not-a-code' }, 'invalid-response'],
  ['null code', { code: null }, 'invalid-response'],
  ['empty code', { code: '' }, 'invalid-response'],
  ['boolean code', { code: false }, 'invalid-response'],
  ['array code', { code: [] }, 'invalid-response'],
  ['network error', new Error(`sensitive ${syntheticSecret}`), 'network'],
  ['SDK error with safe API code', Object.assign(new Error(`sensitive ${syntheticSecret}`), { response: { data: { code: 99991672, msg: syntheticSecret }, headers: { Authorization: syntheticToken } } }), 99991672],
]) {
  test(`menu installation rejects ${label} without exposing SDK error details`, async t => {
    const { transport, logs } = transportFixture(t)
    const requests = stubHttp(t, async () => {
      if (response instanceof Error) throw response
      return response
    })
    const result = await transport.installMenu()
    assert.equal(requests.length, 2)
    assert.equal(result.ok, false)
    assert.deepEqual(result.eventSubscription, { ok: false, code: expectedCode })
    assert.deepEqual(result.menu, { ok: false, code: 'not-attempted' })
    assert.equal(result.publishRequired, false)
    const surfaced = JSON.stringify({ result, logs })
    assert.equal(surfaced.includes(syntheticSecret), false)
    assert.equal(surfaced.includes(syntheticToken), false)
  })
}

test('menu installation stops before HTTP when identity or credentials are missing or unavailable', async t => {
  t.mock.method(lark.defaultHttpInstance, 'request', () => { assert.fail('unexpected network boundary') })
  const cases = [
    [{ config: { appId: '' } }, 'missing-app-id'],
    [{ secret: null }, 'missing-secret'],
    [{ credentials: { resolve: async () => { throw new Error(syntheticSecret) } } }, 'credentials-unavailable'],
  ]
  for (const [options, code] of cases) {
    const { transport } = transportFixture(t, options)
    assert.deepEqual(await transport.installMenu(), { ok: false, code, publishRequired: false, restartRequired: false })
  }
  const { transport } = transportFixture(t)
  await transport.close()
  const closed = await transport.installMenu()
  assert.equal(closed.ok, false)
  assert.equal(closed.publishRequired, false)
})

test('open_id sends require the exact requesting user in p2p and return SDK message/chat ids', async t => {
  const { transport } = transportFixture(t)
  const requests = stubHttp(t, async options => {
    assert.equal(options.url, 'https://open.feishu.cn/open-apis/im/v1/messages')
    assert.equal(options.method, 'POST')
    assert.deepEqual(options.params, { receive_id_type: 'open_id' })
    assert.equal(options.data.receive_id, 'ou_test_only')
    assert.equal(options.data.msg_type, 'interactive')
    assert.equal(options.data.uuid, 'menu-uuid-test-only')
    const card = JSON.parse(options.data.content)
    assert.equal(card.schema, '2.0')
    assert.deepEqual(card.body.elements, [{ tag: 'markdown', content: '菜单回复' }])
    return { code: 0, data: { message_id: 'om_menu_reply', chat_id: 'oc_menu_private' } }
  })
  const record = { receiveIdType: 'open_id', receiveId: 'ou_test_only', userId: 'ou_test_only', chatType: 'p2p', text: '菜单回复' }
  assert.deepEqual(await transport.send(record, 'menu-uuid-test-only'), { messageId: 'om_menu_reply', chatId: 'oc_menu_private' })
  const before = requests.length
  for (const invalid of [
    { chatType: 'group' }, { chatType: undefined }, { receiveId: 'ou_other' }, { userId: undefined },
    { receiveId: undefined, userId: undefined }, { receiveId: '', userId: '' },
  ]) await assert.rejects(() => transport.send({ ...record, ...invalid }, 'never-send'), DeliveryError)
  assert.equal(requests.length, before, 'invalid private recipients never reach HTTP')
})

test('chat_id sends retain their requested destination and omit an absent SDK chat_id', async t => {
  const { transport } = transportFixture(t)
  stubHttp(t, async options => {
    assert.equal(options.params.receive_id_type, 'chat_id')
    assert.equal(options.data.receive_id, 'oc_test_only')
    assert.equal(options.data.uuid, 'chat-uuid-test-only')
    assert.equal(options.data.msg_type, 'interactive')
    const card = JSON.parse(options.data.content)
    assert.equal(card.schema, '2.0')
    assert.deepEqual(card.body.elements, [{ tag: 'markdown', content: 'ordinary chat reply' }])
    return { code: 0, data: { message_id: 'om_chat_reply' } }
  })
  assert.deepEqual(await transport.send({ chatId: 'oc_test_only', text: 'ordinary chat reply' }, 'chat-uuid-test-only'), { messageId: 'om_chat_reply' })
})

for (const [domain, origin] of [['feishu', 'https://open.feishu.cn'], ['lark', 'https://open.larksuite.com']]) {
  test(`native ${domain} replies quote the source message for cards and attachments with stable UUIDs`, async t => {
    const { transport } = transportFixture(t, { domain })
    const deliveries = []
    stubHttp(t, async options => {
      assert.equal(options.url, `${origin}/open-apis/im/v1/messages/om_original/reply`)
      assert.equal(options.method, 'POST')
      assert.equal(options.data.receive_id, undefined)
      assert.equal(options.data.uuid, 'stable-reply-uuid')
      deliveries.push(options.data)
      return { code: 0, data: { message_id: 'om_native_reply', chat_id: 'oc_test_only' } }
    })
    for (const extra of [
      { card: syntheticCard },
      { media: { kind: 'image', key: 'img_test_only', name: 'picture.png' } },
      { media: { kind: 'file', key: 'file_test_only', name: 'answer.md' } },
    ]) {
      const record = { chatId: 'oc_test_only', text: 'reply', replyToMessageId: 'om_original', ...extra }
      for (let retry = 0; retry < 2; retry++) {
        assert.deepEqual(await transport.send(record, 'stable-reply-uuid'), { messageId: 'om_native_reply', chatId: 'oc_test_only' })
      }
    }
    assert.deepEqual(deliveries.map(data => data.msg_type), ['interactive', 'interactive', 'image', 'image', 'file', 'file'])
    assert.deepEqual(JSON.parse(deliveries[0].content), syntheticCard)
    assert.deepEqual(JSON.parse(deliveries[2].content), { image_key: 'img_test_only' })
    assert.deepEqual(JSON.parse(deliveries[4].content), { file_key: 'file_test_only' })
  })
}

test('native reply failures never fall back to unquoted creates or expose SDK secrets', async t => {
  const { transport } = transportFixture(t)
  let calls = 0
  stubHttp(t, async options => {
    assert.ok(options.url.endsWith('/om_original/reply'))
    calls++
    if (calls === 1) throw Object.assign(new Error(syntheticSecret), { response: { data: { code: 230001, msg: syntheticSecret } } })
    return calls === 2 ? { code: 230011, msg: syntheticSecret } : { code: 0, data: {} }
  })
  for (let attempt = 0; attempt < 3; attempt++) {
    await assert.rejects(() => transport.send({ chatId: 'oc_test_only', text: 'reply', replyToMessageId: 'om_original' }, 'stable-reply-uuid'), error => {
      assert.ok(error instanceof DeliveryError)
      assert.equal(String(error).includes(syntheticSecret), false)
      return true
    })
  }
  assert.equal(calls, 3)
  for (const id of ['', '../om_original', 'om/path', 'om?query', 'om#fragment', 'x'.repeat(257), 123, null]) {
    await assert.rejects(() => transport.send({ chatId: 'oc_test_only', text: 'reply', replyToMessageId: id }, 'invalid-reply'), DeliveryError)
  }
  assert.equal(calls, 3, 'unsafe quote ids never reach a message endpoint')
})

test('send fails on API rejection or missing message id and never exposes SDK messages/headers', async t => {
  const { transport, logs } = transportFixture(t)
  const failures = [
    { code: 99991672, msg: syntheticSecret },
    { code: 0, data: { chat_id: 'oc_without_message' } },
    Object.assign(new Error(syntheticSecret), { response: { data: { code: 99991663, msg: syntheticSecret }, headers: { Authorization: syntheticToken } } }),
  ]
  let index = 0
  stubHttp(t, async () => {
    const failure = failures[index++]
    if (failure instanceof Error) throw failure
    return failure
  })
  for (const expectedCode of [99991672, 0, 99991663]) {
    await assert.rejects(() => transport.send({ chatId: 'oc_test_only', text: 'reply' }, `failure-${index}`), error => {
      assert.ok(error instanceof DeliveryError)
      assert.equal(error.code, expectedCode)
      assert.equal(String(error).includes(syntheticSecret), false)
      assert.equal(error.response, undefined)
      return true
    })
  }
  const count = index
  await transport.close()
  await assert.rejects(() => transport.send({ chatId: 'oc_test_only', text: 'reply' }, 'closed'), DeliveryError)
  assert.equal(index, count)
  assert.deepEqual(logs, [])
})

for (const [domain, origin] of [['feishu', 'https://open.feishu.cn'], ['lark', 'https://open.larksuite.com']]) {
  test(`interactive sends preserve ${domain} destinations, card JSON and outbox UUIDs`, async t => {
    const { transport } = transportFixture(t, { domain })
    const records = [
      { chatId: 'oc_test_only', card: syntheticCard, text: 'unused fallback' },
      { receiveIdType: 'open_id', receiveId: 'ou_test_only', userId: 'ou_test_only', chatType: 'p2p', card: syntheticCard },
    ]
    let index = 0
    const requests = stubHttp(t, async options => {
      const record = records[index]
      assert.equal(options.url, `${origin}/open-apis/im/v1/messages`)
      assert.equal(options.method, 'POST')
      assert.deepEqual(options.params, { receive_id_type: record.receiveIdType ?? 'chat_id' })
      assert.deepEqual(options.data, {
        receive_id: record.receiveId ?? record.chatId, msg_type: 'interactive',
        content: JSON.stringify(syntheticCard), uuid: `synthetic-card-${index}`,
      })
      index += 1
      return { code: 0, data: { message_id: `om_synthetic_card_${index}`, chat_id: 'oc_test_only' } }
    })
    for (const record of records) {
      assert.deepEqual(await transport.send(record, `synthetic-card-${index}`), { messageId: `om_synthetic_card_${index}`, chatId: 'oc_test_only' })
    }
    assert.equal(requests.length, 3, 'one isolated token request followed by two card sends')
  })

  test(`card updates use the real ${domain} PATCH endpoint and accept its empty success data`, async t => {
    const { transport, logs } = transportFixture(t, { domain })
    const requests = stubHttp(t, async options => {
      assert.equal(options.url, `${origin}/open-apis/im/v1/messages/om_synthetic_card`)
      assert.equal(options.method, 'PATCH')
      assert.deepEqual(options.data, { content: JSON.stringify(syntheticCard) })
      assert.equal(options.data.uuid, undefined)
      assert.equal(options.data.receive_id, undefined)
      return { code: 0, data: {} }
    })
    assert.deepEqual(await transport.update({ card: syntheticCard }, 'om_synthetic_card'), { messageId: 'om_synthetic_card' })
    assert.equal(requests.length, 2)
    assert.deepEqual(logs, [])
  })
}

test('card updates sanitize API, malformed-response and network failures', async t => {
  const { transport, logs } = transportFixture(t)
  const failures = [
    { code: 230020, msg: syntheticSecret },
    { data: {} },
    { code: '0', msg: syntheticSecret },
    Object.assign(new Error(syntheticSecret), { response: { data: { code: 99991663, msg: syntheticSecret }, headers: { Authorization: syntheticToken } } }),
  ]
  let index = 0
  stubHttp(t, async () => {
    const failure = failures[index++]
    if (failure instanceof Error) throw failure
    return failure
  })
  for (const expectedCode of [230020, undefined, undefined, 99991663]) {
    await assert.rejects(() => transport.update({ card: syntheticCard }, 'om_synthetic_card'), error => {
      assert.ok(error instanceof DeliveryError)
      assert.equal(error.code, expectedCode)
      assert.equal(error.response, undefined)
      assert.equal(error.cause, undefined)
      assert.equal(String(error).includes(syntheticSecret), false)
      assert.equal(String(error).includes(syntheticToken), false)
      return true
    })
  }
  assert.equal(index, failures.length)
  assert.deepEqual(logs, [])
})

for (const [domain, origin] of [['feishu', 'https://open.feishu.cn'], ['lark', 'https://open.larksuite.com']]) {
  test(`recall uses the real ${domain} DELETE endpoint and accepts numeric success with empty data`, async t => {
    const { transport, logs } = transportFixture(t, { domain })
    let attempts = 0
    const requests = stubHttp(t, async options => {
      assert.equal(options.url, `${origin}/open-apis/im/v1/messages/om_synthetic_card`)
      assert.equal(options.method, 'DELETE')
      assert.deepEqual(options.data, {}, 'the real SDK normalizes an omitted DELETE body')
      attempts += 1
      return attempts === 1 ? { code: 0, data: {}, msg: syntheticSecret } : { code: 0 }
    })
    assert.deepEqual(await transport.recall('om_synthetic_card'), { messageId: 'om_synthetic_card' })
    assert.deepEqual(await transport.recall('om_synthetic_card'), { messageId: 'om_synthetic_card' })
    assert.equal(requests.length, 3, 'one isolated token request followed by two recalls')
    assert.deepEqual(logs, [])
  })
}

for (const code of [230011, 230110]) {
  test(`recall treats the officially documented already-cleaned code ${code} as idempotent success`, async t => {
    const { transport, logs } = transportFixture(t)
    let attempts = 0
    stubHttp(t, async () => {
      attempts += 1
      const response = { code, msg: syntheticSecret }
      if (attempts === 1) return response
      throw Object.assign(new Error(syntheticSecret), { response: { data: response, headers: { Authorization: syntheticToken } } })
    })
    assert.deepEqual(await transport.recall('om_synthetic_card'), { messageId: 'om_synthetic_card' })
    assert.deepEqual(await transport.recall('om_synthetic_card'), { messageId: 'om_synthetic_card' })
    assert.equal(attempts, 2)
    assert.deepEqual(logs, [])
  })
}

test('recall sanitizes malformed responses, non-success API codes and network failures', async t => {
  const { transport, logs } = transportFixture(t)
  const failures = [
    [undefined, undefined], [null, undefined], [{}, undefined], [{ data: {} }, undefined],
    [{ code: '0' }, undefined], [{ code: null }, undefined], [{ code: false }, undefined], [{ code: [] }, undefined],
    [{ code: NaN }, undefined], [{ code: Infinity }, undefined],
    [{ code: '230011' }, undefined], [{ code: '230110' }, undefined],
    [{ code: 230009, msg: syntheticSecret }, 230009], [{ code: 230026, msg: syntheticSecret }, 230026],
    [new Error(syntheticSecret), undefined],
    [Object.assign(new Error(syntheticSecret), { response: { data: { code: 99991663, msg: syntheticSecret }, headers: { Authorization: syntheticToken } } }), 99991663],
    [Object.assign(new Error(syntheticSecret), { response: { data: { code: '230110' } } }), undefined],
  ]
  let response
  const requests = stubHttp(t, async () => {
    if (response instanceof Error) throw response
    return response
  })
  for (const [failure, code] of failures) {
    response = failure
    await assert.rejects(() => transport.recall('om_synthetic_card'), error => {
      assert.ok(error instanceof DeliveryError)
      assert.equal(error.code, code)
      assert.equal(error.response, undefined)
      assert.equal(error.cause, undefined)
      assert.equal(error.headers, undefined)
      assert.equal(String(error).includes(syntheticSecret), false)
      assert.equal(String(error).includes(syntheticToken), false)
      return true
    })
  }
  assert.equal(requests.length, 1 + failures.length)
  assert.deepEqual(logs, [])
})

test('recall rejects unsafe path ids and closed operations before resolving credentials or HTTP', async t => {
  let resolved = 0
  const { transport } = transportFixture(t, { credentials: { resolve: async () => { resolved += 1; return { value: syntheticSecret } } } })
  t.mock.method(lark.defaultHttpInstance, 'request', () => assert.fail('unexpected network boundary'))
  for (const id of [undefined, null, 1, {}, [], '', ' ', '\tom_test', 'om_test\n', 'om/other', '../other', 'om?query', 'om#fragment', 'om%2ftest', 'om\\other', 'x'.repeat(257)]) {
    await assert.rejects(() => transport.recall(id), DeliveryError)
  }
  assert.equal(resolved, 0)
  await transport.close()
  await assert.rejects(() => transport.recall('om_synthetic_card'), DeliveryError)
  assert.equal(resolved, 0)
})

test('recall sanitizes missing, rejected and API-shaped credential errors without swallowing them', async t => {
  t.mock.method(lark.defaultHttpInstance, 'request', () => assert.fail('unexpected network boundary'))
  for (const credentials of [
    { resolve: async () => undefined },
    { resolve: async () => { throw Object.assign(new Error(syntheticSecret), { headers: { Authorization: syntheticToken } }) } },
    { resolve: async () => { throw Object.assign(new Error(syntheticSecret), { response: { data: { code: 230110 } } }) } },
  ]) {
    const { transport, logs } = transportFixture(t, { credentials })
    await assert.rejects(() => transport.recall('om_synthetic_card'), error => {
      assert.ok(error instanceof DeliveryError)
      assert.equal(String(error).includes(syntheticSecret), false)
      assert.equal(String(error).includes(syntheticToken), false)
      assert.equal(error.headers, undefined)
      assert.equal(error.response, undefined)
      assert.equal(error.cause, undefined)
      return true
    })
    assert.deepEqual(logs, [])
  }
})

test('recall sanitizes SDK token-exchange failures and never reaches the message endpoint', async t => {
  const { transport, logs } = transportFixture(t)
  let attempts = 0
  t.mock.method(lark.defaultHttpInstance, 'request', async options => {
    attempts += 1
    assert.ok(options.url.endsWith('/auth/v3/tenant_access_token/internal'))
    throw Object.assign(new Error(syntheticSecret), { response: { data: { code: 10003, msg: syntheticSecret }, headers: { Authorization: syntheticToken } } })
  })
  await assert.rejects(() => transport.recall('om_synthetic_card'), error => {
    assert.ok(error instanceof DeliveryError)
    assert.equal(error.code, 10003)
    assert.equal(error.response, undefined)
    assert.equal(error.headers, undefined)
    assert.equal(error.cause, undefined)
    assert.equal(String(error).includes(syntheticSecret), false)
    assert.equal(String(error).includes(syntheticToken), false)
    return true
  })
  assert.equal(attempts, 1)
  assert.deepEqual(logs, [])
})

test('recall preserves isolated token caching and refreshes rotated or removed credentials', async t => {
  let secret = 'synthetic-first'
  let resolved = 0
  const { transport } = transportFixture(t, { credentials: { resolve: async () => { resolved += 1; return secret ? { value: secret } : undefined } } })
  const { transport: other } = transportFixture(t, { secret: 'synthetic-other' })
  const tokenSecrets = []
  const authorizations = []
  t.mock.method(lark.defaultHttpInstance, 'request', async options => {
    assert.equal(options.timeout, 15000)
    assert.ok(options.signal instanceof AbortSignal)
    assert.equal(options.signal.aborted, false)
    if (options.url.endsWith('/auth/v3/tenant_access_token/internal')) {
      tokenSecrets.push(options.data.app_secret)
      return { code: 0, tenant_access_token: `token:${options.data.app_secret}`, expire: 7200 }
    }
    assert.equal(options.method, 'DELETE')
    authorizations.push(options.headers.Authorization)
    return { code: 0, data: {} }
  })
  await transport.recall('om_first')
  await transport.recall('om_second')
  await other.recall('om_other')
  assert.notEqual(transport.tokenCache, other.tokenCache)
  secret = 'synthetic-rotated'
  await transport.recall('om_rotated')
  secret = undefined
  await assert.rejects(() => transport.recall('om_missing'), DeliveryError)
  assert.equal(transport.tokenCache, undefined)
  secret = 'synthetic-rotated'
  await transport.recall('om_restored')
  await other.recall('om_other_again')
  assert.equal(resolved, 5)
  assert.deepEqual(tokenSecrets, ['synthetic-first', 'synthetic-other', 'synthetic-rotated', 'synthetic-rotated'])
  assert.deepEqual(authorizations, ['synthetic-first', 'synthetic-first', 'synthetic-other', 'synthetic-rotated', 'synthetic-rotated', 'synthetic-other'].map(value => `Bearer token:${value}`))
})

for (const [domain, origin] of [['feishu', 'https://open.feishu.cn'], ['lark', 'https://open.larksuite.com']]) {
  test(`Typing feedback uses the real ${domain} reaction endpoints and exposes only its receipt`, async t => {
    const { transport, logs } = transportFixture(t, { domain })
    const messageId = 'om_original_user_message'
    const reactionId = 'ZCaCIjUBVVWSrm5L-3ZTw_synthetic'
    const requests = stubHttp(t, async options => {
      if (options.method === 'POST') {
        assert.equal(options.url, `${origin}/open-apis/im/v1/messages/${messageId}/reactions`)
        assert.deepEqual(options.data, { reaction_type: { emoji_type: 'Typing' } })
        return { code: 0, msg: syntheticSecret, data: { reaction_id: reactionId, operator: { operator_id: syntheticToken }, action_time: '0' } }
      }
      assert.equal(options.method, 'DELETE')
      assert.equal(options.url, `${origin}/open-apis/im/v1/messages/${messageId}/reactions/${reactionId}`)
      assert.deepEqual(options.data, {}, 'the real SDK normalizes an omitted DELETE body to an empty object')
      return { code: 0, data: {} }
    })
    assert.deepEqual(await transport.addTyping(messageId), { reactionId })
    assert.equal(await transport.removeTyping(messageId, reactionId), undefined)
    assert.equal(requests.length, 3, 'one isolated token request followed by create and delete')
    assert.equal(requests[0].url, `${origin}/open-apis/auth/v3/tenant_access_token/internal`)
    assert.deepEqual(logs, [])
  })
}

test('Typing feedback fails closed on malformed receipts, API rejection and SDK failures', async t => {
  const { transport, logs } = transportFixture(t)
  const failures = [
    [undefined, undefined], [null, undefined], [{}, undefined], [{ code: '0' }, undefined],
    [{ code: 231002, msg: syntheticSecret }, 231002],
    [new Error(syntheticSecret), undefined],
    [Object.assign(new Error(syntheticSecret), { response: { data: { code: 99991663, msg: syntheticSecret }, headers: { Authorization: syntheticToken } } }), 99991663],
    [Object.assign(new Error(syntheticSecret), { response: { data: { code: syntheticToken } } }), undefined],
  ]
  const receipts = [undefined, null, {}, { reaction_id: undefined }, { reaction_id: 123 }, { reaction_id: '' }, { reaction_id: ' ' }, { reaction_id: 'x'.repeat(257) }, { reaction_id: '../unexpected' }]
  let response
  const requests = stubHttp(t, async () => {
    if (response instanceof Error) throw response
    return response
  })
  const rejectsSanitized = async (operation, code) => assert.rejects(operation, error => {
    assert.ok(error instanceof DeliveryError)
    assert.equal(error.code, code)
    assert.equal(error.response, undefined)
    assert.equal(error.cause, undefined)
    assert.equal(error.headers, undefined)
    assert.equal(String(error).includes(syntheticSecret), false)
    assert.equal(String(error).includes(syntheticToken), false)
    return true
  })
  for (const [failure, code] of failures) {
    response = failure
    await rejectsSanitized(() => transport.addTyping('om_original'), code)
    await rejectsSanitized(() => transport.removeTyping('om_original', 'reaction_synthetic'), code)
  }
  for (const receipt of receipts) {
    response = { code: 0, data: receipt, msg: syntheticSecret }
    await rejectsSanitized(() => transport.addTyping('om_original'), undefined)
  }
  assert.equal(requests.length, 1 + failures.length * 2 + receipts.length)
  assert.deepEqual(logs, [], 'real SDK errors are silenced instead of forwarding their details')
})

test('Typing feedback validates bounded path ids before resolving credentials or reaching HTTP', async t => {
  let resolved = 0
  const { transport } = transportFixture(t, { credentials: { resolve: async () => { resolved += 1; return { value: syntheticSecret } } } })
  t.mock.method(lark.defaultHttpInstance, 'request', () => assert.fail('unexpected network boundary'))
  const invalidIds = [undefined, null, 1, {}, [], '', ' ', '\tom_test', 'om_test\n', 'om_test/other', 'om_test?query', 'om_test#fragment', 'om%2ftest', 'x'.repeat(257)]
  for (const id of invalidIds) {
    await assert.rejects(() => transport.addTyping(id), DeliveryError)
    await assert.rejects(() => transport.removeTyping(id, 'reaction_synthetic'), DeliveryError)
    await assert.rejects(() => transport.removeTyping('om_original', id), DeliveryError)
  }
  assert.equal(resolved, 0)
  await transport.close()
  await assert.rejects(() => transport.addTyping('om_original'), DeliveryError)
  await assert.rejects(() => transport.removeTyping('om_original', 'reaction_synthetic'), DeliveryError)
  assert.equal(resolved, 0, 'closed operations never resolve credentials')
})

test('Typing feedback rejects missing and failed credentials without exposing secret details', async t => {
  t.mock.method(lark.defaultHttpInstance, 'request', () => assert.fail('unexpected network boundary'))
  for (const credentials of [
    { resolve: async () => undefined },
    { resolve: async () => { throw Object.assign(new Error(syntheticSecret), { headers: { Authorization: syntheticToken } }) } },
  ]) {
    const { transport, logs } = transportFixture(t, { credentials })
    for (const operation of [
      () => transport.addTyping('om_original'),
      () => transport.removeTyping('om_original', 'reaction_synthetic'),
    ]) await assert.rejects(operation, error => {
      assert.ok(error instanceof DeliveryError)
      assert.equal(String(error).includes(syntheticSecret), false)
      assert.equal(String(error).includes(syntheticToken), false)
      assert.equal(error.headers, undefined)
      assert.equal(error.cause, undefined)
      return true
    })
    assert.deepEqual(logs, [])
  }
})

test('Typing feedback re-resolves credentials, isolates SDK tokens and invalidates rotated or removed secrets', async t => {
  let secret = 'synthetic-first'
  let resolved = 0
  const { transport } = transportFixture(t, { credentials: { resolve: async () => { resolved += 1; return secret ? { value: secret } : undefined } } })
  const { transport: other } = transportFixture(t, { secret: 'synthetic-other' })
  const tokenSecrets = []
  const authorizations = []
  t.mock.method(lark.defaultHttpInstance, 'request', async options => {
    assert.equal(options.timeout, 15000)
    assert.ok(options.signal instanceof AbortSignal)
    assert.equal(options.signal.aborted, false)
    if (options.url.endsWith('/auth/v3/tenant_access_token/internal')) {
      tokenSecrets.push(options.data.app_secret)
      return { code: 0, tenant_access_token: `token:${options.data.app_secret}`, expire: 7200 }
    }
    authorizations.push(options.headers.Authorization)
    return options.method === 'POST' ? { code: 0, data: { reaction_id: 'reaction_synthetic' } } : { code: 0, data: {} }
  })
  await transport.addTyping('om_original')
  await transport.removeTyping('om_original', 'reaction_synthetic')
  await other.addTyping('om_other')
  assert.deepEqual(tokenSecrets, ['synthetic-first', 'synthetic-other'])
  assert.notEqual(transport.tokenCache, other.tokenCache)
  secret = 'synthetic-rotated'
  await transport.removeTyping('om_original', 'reaction_synthetic')
  await transport.addTyping('om_original')
  secret = undefined
  await assert.rejects(() => transport.addTyping('om_original'), DeliveryError)
  await assert.rejects(() => transport.removeTyping('om_original', 'reaction_synthetic'), DeliveryError)
  assert.equal(transport.tokenCache, undefined)
  secret = 'synthetic-rotated'
  await transport.addTyping('om_original')
  await other.removeTyping('om_other', 'reaction_synthetic')
  assert.equal(resolved, 7)
  assert.deepEqual(tokenSecrets, ['synthetic-first', 'synthetic-other', 'synthetic-rotated', 'synthetic-rotated'])
  assert.deepEqual(authorizations, ['synthetic-first', 'synthetic-first', 'synthetic-other', 'synthetic-rotated', 'synthetic-rotated', 'synthetic-rotated', 'synthetic-other'].map(value => `Bearer token:${value}`))
})

for (const method of ['addTyping', 'removeTyping', 'recall']) {
  test(`close during ${method} credential resolution prevents its HTTP request`, async t => {
    let release
    const credentials = { resolve: () => new Promise(resolve => { release = resolve }) }
    const { transport } = transportFixture(t, { credentials })
    t.mock.method(lark.defaultHttpInstance, 'request', () => assert.fail('unexpected network boundary'))
    const operation = transport[method]('om_original', 'reaction_synthetic')
    const rejected = assert.rejects(operation, DeliveryError)
    await transport.close()
    release({ value: syntheticSecret })
    await rejected
  })

  test(`close aborts an in-flight ${method} HTTP request without leaking SDK details`, async t => {
    const { transport, logs } = transportFixture(t)
    let started
    const pending = new Promise(resolve => { started = resolve })
    const requests = stubHttp(t, options => new Promise((resolve, reject) => {
      started(options.signal)
      options.signal.addEventListener('abort', () => reject(Object.assign(new Error(syntheticSecret), { name: 'AbortError', headers: { Authorization: syntheticToken } })), { once: true })
    }))
    const operation = transport[method]('om_original', 'reaction_synthetic')
    const rejected = assert.rejects(operation, error => {
      assert.ok(error instanceof DeliveryError)
      assert.equal(error.headers, undefined)
      assert.equal(error.cause, undefined)
      assert.equal(String(error).includes(syntheticSecret), false)
      return true
    })
    const signal = await pending
    await transport.close()
    await rejected
    assert.equal(signal.aborted, true)
    assert.equal(requests.length, 2)
    assert.deepEqual(logs, [])
  })

  test(`a late successful ${method} response after close is rejected`, async t => {
    const { transport } = transportFixture(t)
    let release
    let started
    const pending = new Promise(resolve => { started = resolve })
    stubHttp(t, () => new Promise(resolve => { release = resolve; started() }))
    const operation = transport[method]('om_original', 'reaction_synthetic')
    const rejected = assert.rejects(operation, DeliveryError)
    await pending
    await transport.close()
    release({ code: 0, data: { reaction_id: 'reaction_synthetic' } })
    await rejected
  })
}

test('card updates validate input and closed or missing credentials before HTTP', async t => {
  t.mock.method(lark.defaultHttpInstance, 'request', () => assert.fail('unexpected network boundary'))
  const { transport } = transportFixture(t)
  for (const [record, messageId] of [
    [{}, 'om_test'], [{ card: null }, 'om_test'], [{ card: [] }, 'om_test'], [{ card: 'invalid' }, 'om_test'],
    [{ card: syntheticCard }, undefined], [{ card: syntheticCard }, ''], [{ card: syntheticCard }, '   '],
  ]) await assert.rejects(() => transport.update(record, messageId), DeliveryError)
  const cyclic = { ...syntheticCard }
  cyclic.cycle = cyclic
  await assert.rejects(() => transport.update({ card: cyclic }, 'om_test'), DeliveryError)
  for (const options of [
    { secret: null },
    { credentials: { resolve: async () => { throw Object.assign(new Error(syntheticSecret), { headers: { Authorization: syntheticToken } }) } } },
  ]) {
    const fixture = transportFixture(t, options)
    for (const operation of [
      () => fixture.transport.send({ card: syntheticCard, chatId: 'oc_test_only' }, 'unused'),
      () => fixture.transport.update({ card: syntheticCard }, 'om_test'),
    ]) await assert.rejects(operation, error => {
      assert.ok(error instanceof DeliveryError)
      assert.equal(String(error).includes(syntheticSecret), false)
      assert.equal(error.headers, undefined)
      return true
    })
  }
  await transport.close()
  await assert.rejects(() => transport.update({ card: syntheticCard }, 'om_test'), DeliveryError)
})

test('resource downloads use the SDK message resource stream and preserve exact bytes', async t => {
  const { transport, logs } = transportFixture(t)
  const bytes = Buffer.from('file bytes\0 unchanged')
  let stream
  stubHttp(t, options => {
    assert.equal(options.method, 'GET')
    assert.equal(options.url, 'https://open.feishu.cn/open-apis/im/v1/messages/om_original/resources/file_v3_test')
    assert.deepEqual(options.params, { type: 'file' })
    assert.equal(options.responseType, 'stream')
    assert.equal(options.$return_headers, true)
    stream = Readable.from([bytes.subarray(0, 4), bytes.subarray(4)])
    return { data: stream, headers: { 'content-length': String(bytes.length) } }
  })
  assert.deepEqual(await transport.downloadResource('om_original', { kind: 'file', key: 'file_v3_test', name: 'report.txt' }), bytes)
  assert.equal(stream.destroyed, true)
  assert.deepEqual(logs, [])
})

test('resource streams reject empty, declared oversized and actual oversized bodies and destroy the stream', async t => {
  for (const [name, chunks, headers] of [
    ['empty', [], {}],
    ['declared', [Buffer.from('small')], { 'content-length': String(MAX_MEDIA_BYTES + 1) }],
    ['actual', [Buffer.alloc(MAX_MEDIA_BYTES), Buffer.from('overflow')], {}],
  ]) await t.test(name, async t => {
    const { transport } = transportFixture(t)
    const stream = Readable.from(chunks)
    stubHttp(t, () => ({ data: stream, headers }))
    await assert.rejects(() => transport.downloadResource('om_original', { kind: 'image', key: 'img_v3_test' }), DeliveryError)
    assert.equal(stream.destroyed, true)
  })
})

test('native image and file upload use the real SDK multipart contract and returned resource keys', async t => {
  const { transport, logs } = transportFixture(t)
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jw9sAAAAASUVORK5CYII=', 'base64')
  const calls = []
  stubHttp(t, options => {
    calls.push(options)
    assert.equal(options.method, 'POST')
    assert.equal(options.headers['Content-Type'], 'multipart/form-data')
    if (options.url.endsWith('/images')) {
      assert.equal(options.data.image_type, 'message')
      assert.deepEqual(options.data.image, png)
      return { code: 0, data: { image_key: 'img_v3_uploaded' } }
    }
    assert.ok(options.url.endsWith('/files'))
    assert.equal(options.data.file_type, 'stream')
    assert.equal(options.data.file_name, 'report.txt')
    assert.deepEqual(options.data.file, Buffer.from('original bytes'))
    return { code: 0, data: { file_key: 'file_v3_uploaded' } }
  })
  assert.deepEqual(await transport.uploadMedia({ kind: 'image', name: 'shot.png', bytes: png }), { kind: 'image', key: 'img_v3_uploaded', name: 'shot.png' })
  assert.deepEqual(await transport.uploadMedia({ kind: 'file', name: 'report.txt', bytes: Buffer.from('original bytes') }), { kind: 'file', key: 'file_v3_uploaded', name: 'report.txt' })
  assert.equal(calls.length, 2)
  assert.deepEqual(logs, [])
})

test('images exceeding native image size limits upload as lossless file bytes', async t => {
  const { transport } = transportFixture(t)
  const bytes = Buffer.alloc(10 * 1024 * 1024 + 1, 1)
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes)
  stubHttp(t, options => {
    assert.ok(options.url.endsWith('/files'))
    assert.deepEqual(options.data.file, bytes)
    return { code: 0, data: { file_key: 'file_v3_large_image' } }
  })
  assert.deepEqual(await transport.uploadMedia({ kind: 'image', name: 'large.png', bytes }), { kind: 'file', key: 'file_v3_large_image', name: 'large.png' })
})

test('native media sends keep the same UUID across retries without uploading again', async t => {
  const { transport } = transportFixture(t)
  const uuid = '55555555-5555-5555-8555-555555555555'
  const calls = []
  stubHttp(t, options => {
    assert.ok(options.url.endsWith('/im/v1/messages'))
    calls.push(options.data)
    assert.equal(options.data.uuid, uuid)
    assert.equal(options.data.receive_id, 'oc_test_only')
    return { code: 0, data: { message_id: 'om_native' } }
  })
  const record = { chatId: 'oc_test_only', media: { kind: 'image', key: 'img_v3_uploaded' } }
  await transport.send(record, uuid)
  await transport.send(record, uuid)
  await transport.send({ ...record, media: { kind: 'file', key: 'file_v3_uploaded', name: 'report.txt' } }, uuid)
  assert.deepEqual(calls.map(call => [call.msg_type, JSON.parse(call.content)]), [['image', { image_key: 'img_v3_uploaded' }], ['image', { image_key: 'img_v3_uploaded' }], ['file', { file_key: 'file_v3_uploaded' }]])
})

test('invalid media requests fail before HTTP and raw SDK errors never escape', async t => {
  const { transport, logs } = transportFixture(t)
  t.mock.method(lark.defaultHttpInstance, 'request', () => assert.fail('invalid media must not reach HTTP'))
  for (const attachment of [{ kind: 'image', key: '../img_v3_bad' }, { kind: 'file', key: 'file_v3_bad?x=1' }]) await assert.rejects(() => transport.downloadResource('om_test', attachment), DeliveryError)
  await assert.rejects(() => transport.downloadResource('../om_bad', { kind: 'file', key: 'file_v3_ok' }), DeliveryError)
  for (const bytes of [Buffer.alloc(0), Buffer.alloc(MAX_MEDIA_BYTES + 1), 'raw path']) await assert.rejects(() => transport.uploadMedia({ kind: 'file', name: 'result.txt', bytes }), DeliveryError)
  await assert.rejects(() => transport.send({ chatId: 'oc_test', media: { kind: 'image', key: 'https://example.test/' } }, 'unused'), DeliveryError)
  const raw = Object.assign(new Error(`RAW ${syntheticSecret} ${syntheticToken}`), { response: { data: { code: 234001, msg: syntheticSecret } } })
  stubHttp(t, () => { throw raw })
  for (const operation of [() => transport.downloadResource('om_test', { kind: 'file', key: 'file_v3_ok' }), () => transport.uploadMedia({ kind: 'file', name: 'result.txt', bytes: Buffer.from('body') })]) await assert.rejects(operation, error => error instanceof DeliveryError && error.code === 234001 && !String(error).includes(syntheticSecret) && error.response === undefined)
  assert.deepEqual(logs, [])
})

test('close aborts a resource stream that is waiting for more bytes', async t => {
  const { transport } = transportFixture(t)
  const stream = new Readable({ read() {} })
  let started
  const pending = new Promise(resolve => { started = resolve })
  stubHttp(t, () => { started(); return { data: stream, headers: {} } })
  const download = transport.downloadResource('om_test', { kind: 'file', key: 'file_v3_test' })
  const rejected = assert.rejects(download, DeliveryError)
  await pending
  await new Promise(resolve => setImmediate(resolve))
  await transport.close()
  await rejected
  assert.equal(stream.destroyed, true)
})
