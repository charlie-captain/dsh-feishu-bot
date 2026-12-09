import test from 'node:test'
import assert from 'node:assert/strict'
import * as lark from '@larksuiteoapi/node-sdk'
import { DEFAULT_MENU_COMMANDS, MENU_OPTIONS, MENU_COMMANDS, MENU_EVENT_TYPE, MENU_NODES, MenuConfigurationError, validateMenuCommands, botMenuConfiguration, parseMenuEvent, timestampMs } from '../lib/menu.js'

const now = Date.UTC(2026, 11, 3, 2, 13, 0)
const config = { appId: 'cli_menu_test_only', maxMessageAgeMinutes: 30 }

function menuEvent() {
  return {
    schema: '2.0',
    header: {
      event_id: 'menu-event-test-only', event_type: MENU_EVENT_TYPE,
      app_id: config.appId, create_time: String(now),
    },
    event: {
      event_key: 'dsh_sessions', timestamp: String(now / 1000),
      operator: { operator_id: { open_id: 'ou_menu_test_only' } },
    },
  }
}

const quietLogger = Object.fromEntries(['error', 'warn', 'info', 'debug', 'trace'].map(name => [name, () => {}]))

test('event timestamp normalization accepts official integer units without unsafe coercions', () => {
  for (const [value, expected] of [
    [1669364458, 1669364458000], // bot menu's event.timestamp example (seconds)
    [1608725989000, 1608725989000], // bot menu's header.create_time example (milliseconds)
    [1603977298000000, 1603977298000], // v2 card callback's header.create_time example (microseconds)
    [now * 1000 + 789, now],
  ]) {
    assert.equal(timestampMs(value), expected)
    assert.equal(timestampMs(String(value)), expected)
  }
  for (const value of [undefined, null, true, {}, [now], '', ' ', '0x123', '1e9', '1.5', 1.5, 0, -1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(timestampMs(value), undefined, `invalid timestamp ${String(value)}`)
  }
})

test('bot menu fits the API ten-node limit and three-by-five two-level contract', () => {
  // application.v7.applicationAbility.patch limits the entire flat array to ten,
  // including both parent groups and actionable leaves.
  assert.ok(MENU_NODES.length > 0 && MENU_NODES.length <= 10, 'bot_menus supports at most ten total nodes')
  const roots = MENU_NODES.filter(node => !node.parent_menu_id)
  const ids = new Set(MENU_NODES.map(node => node.menu_id))
  assert.ok(roots.length > 0 && roots.length <= 3)
  assert.equal(ids.size, MENU_NODES.length, 'menu ids must be unique')
  assert.equal(new Set(roots.map(node => node.sort)).size, roots.length)
  for (const root of roots) {
    const children = MENU_NODES.filter(node => node.parent_menu_id === root.menu_id)
    if (root.menu_content_type === 2) {
      assert.equal(children.length, 0, 'an event menu cannot contain children')
    } else {
      assert.equal(root.menu_content_type, 3)
      assert.equal(root.event_key, undefined)
      assert.ok(children.length > 0 && children.length <= 5, root.menu_id)
    }
    assert.equal(new Set(children.map(node => node.sort)).size, children.length)
    for (const child of children) {
      assert.equal(child.menu_content_type, 2)
      assert.equal(MENU_NODES.some(node => node.parent_menu_id === child.menu_id), false, 'third level is unsupported')
    }
  }
  const eventKeys = MENU_NODES.filter(node => node.menu_content_type === 2).map(node => node.event_key)
  assert.equal(new Set(eventKeys).size, eventKeys.length)
  assert.deepEqual(eventKeys.slice().sort(), ['dsh_sessions', 'dsh_full_menu', 'dsh_settings', 'dsh_new', 'dsh_status', 'dsh_mode', 'dsh_model', 'dsh_dirs'].sort())
  for (const node of MENU_NODES) {
    assert.ok(typeof node.menu_id === 'string' && node.menu_id.length > 0 && node.menu_id.length <= 128)
    assert.ok(Number.isInteger(node.sort) && node.sort >= 0 && node.sort <= 999999)
    if (node.parent_menu_id) {
      assert.ok(node.parent_menu_id.length <= 128)
      assert.ok(roots.some(root => root.menu_id === node.parent_menu_id), 'no orphan nodes')
    }
    if (node.menu_content_type === 2) {
      assert.ok(Object.hasOwn(MENU_COMMANDS, node.event_key), node.event_key)
      assert.ok(node.event_key.length > 0 && node.event_key.length <= 256)
    }
    for (const name of [node.default_name, node.i18n_name.zh_cn, node.i18n_name.en_us]) {
      assert.ok(typeof name === 'string' && name.length > 0 && [...name].length <= 60)
    }
  }
  assert.deepEqual({ ...MENU_COMMANDS }, {
    dsh_sessions: '/dsh sessions', dsh_full_menu: '/dsh menu', dsh_settings: '/dsh settings', dsh_new: '/dsh new', dsh_dirs: '/dsh dirs', dsh_status: '/dsh status', dsh_mode: '/dsh mode', dsh_model: '/dsh model', dsh_help: '/dsh help',
    dsh_notify: '/dsh notifications',
    dsh_notify_watched: '/dsh notify watched', dsh_notify_all: '/dsh notify all', dsh_notify_off: '/dsh notify off',
  })
})

test('selected menus omit empty groups, promote single commands, and preserve stable event keys', () => {
  const input = ['dsh_notify_off', 'dsh_help', 'dsh_status', 'dsh_new']
  const before = [...input]
  const menu = botMenuConfiguration(input)
  assert.deepEqual(input, before)
  assert.deepEqual(menu.bot_menus.filter(node => node.event_key).map(node => node.event_key), ['dsh_new', 'dsh_status', 'dsh_help', 'dsh_notify_off'])
  assert.deepEqual(menu.bot_menus.filter(node => node.event_key).map(node => node.sort), [1, 2, 2, 3])
  assert.equal(menu.bot_menus.filter(node => node.menu_content_type === 3).length, 1)
  assert.deepEqual(validateMenuCommands(), DEFAULT_MENU_COMMANDS)
  assert.equal(MENU_OPTIONS.find(option => option.key === 'dsh_full_menu').default_name, '完整菜单')
  assert.equal(MENU_OPTIONS.find(option => option.key === 'dsh_full_menu').command, '/dsh menu')
  assert.equal(MENU_OPTIONS.find(option => option.key === 'dsh_settings').command, '/dsh settings')
  assert.equal(MENU_OPTIONS.find(option => option.key === 'dsh_new').default_name, '新建对话')
  assert.equal(MENU_OPTIONS.find(option => option.key === 'dsh_new').command, '/dsh new')
  assert.deepEqual(botMenuConfiguration([]), { bot_menu_enable: false, bot_menu_display_strategy: 1, bot_menus: [] })
})

test('the ten-node limit counts groups, accepts the exact boundary, and rejects malformed selections', () => {
  const boundary = [...DEFAULT_MENU_COMMANDS.filter(key => key !== 'dsh_full_menu'), 'dsh_notify_watched']
  assert.equal(botMenuConfiguration(boundary).bot_menus.length, 10)
  assert.throws(() => botMenuConfiguration([...boundary, 'dsh_notify_all']), /12.*10/)
  for (const value of [null, 'dsh_status', {}, [1], [null], Array(1), ['unknown'], ['__proto__'], ['toString'], ['dsh_status', 'dsh_status'], MENU_OPTIONS.map(item => item.key)]) {
    assert.throws(() => botMenuConfiguration(value), MenuConfigurationError, JSON.stringify(value))
  }
})

test('every supported selection either satisfies the Feishu topology or rejects before installation', () => {
  for (let mask = 0; mask < 2 ** MENU_OPTIONS.length; mask++) {
    const selection = MENU_OPTIONS.filter((_, index) => mask & (1 << index))
    const grouped = new Map()
    for (const item of selection) grouped.set(item.group, (grouped.get(item.group) ?? 0) + 1)
    const expectedCount = selection.length + [...grouped.values()].filter(count => count > 1).length
    if (expectedCount > 10) {
      assert.throws(() => botMenuConfiguration(selection.map(item => item.key)), MenuConfigurationError)
      continue
    }
    const menu = botMenuConfiguration(selection.map(item => item.key))
    assert.equal(menu.bot_menus.length, expectedCount)
    assert.equal(menu.bot_menu_enable, selection.length > 0)
    const roots = menu.bot_menus.filter(node => !node.parent_menu_id)
    assert.ok(roots.length <= 3)
    assert.deepEqual(menu.bot_menus.filter(node => node.menu_content_type === 2).map(node => node.event_key).sort(), selection.map(item => item.key).sort())
    for (const root of roots) assert.ok(menu.bot_menus.filter(node => node.parent_menu_id === root.menu_id).length <= 5)
  }
})

test('menu configuration returns independent nodes and locale names on every call', () => {
  const first = botMenuConfiguration()
  const before = structuredClone(MENU_NODES)
  assert.equal(first.bot_menu_enable, true)
  assert.equal(first.bot_menu_display_strategy, 1)
  assert.deepEqual(first.bot_menus, MENU_NODES)
  first.bot_menus[0].default_name = 'caller-only mutation'
  first.bot_menus[0].i18n_name.zh_cn = 'caller-only locale'
  first.bot_menus.pop()
  assert.deepEqual(MENU_NODES, before)
  assert.deepEqual(botMenuConfiguration().bot_menus, before)
})

test('raw event and actual SDK-flattened callback normalize to the same stable admission record', async () => {
  const raw = menuEvent()
  let flattened
  const dispatcher = new lark.EventDispatcher({ logger: quietLogger, loggerLevel: lark.LoggerLevel.error })
    .register({ [MENU_EVENT_TYPE]: data => { flattened = data } })
  await dispatcher.invoke(raw, { needCheck: false })
  assert.equal(flattened.header, undefined)
  assert.equal(flattened.event, undefined)
  assert.equal(flattened.app_id, config.appId)
  assert.equal(flattened.operator.operator_id.open_id, 'ou_menu_test_only')
  const parsed = parseMenuEvent(raw, config, now)
  assert.ok(parsed)
  assert.deepEqual(parseMenuEvent(flattened, config, now), parsed)
  assert.deepEqual({ ...parsed, id: '(stable id)' }, {
    id: '(stable id)', eventId: 'menu-event-test-only', userId: 'ou_menu_test_only',
    eventKey: 'dsh_sessions', text: '/dsh sessions', createdAt: now,
  })
  assert.match(parsed.id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(parseMenuEvent(raw, config, now + 1000).id, parsed.id, 'redelivery keeps its durable dedupe id')
  raw.header.event_id = 'another-menu-event'
  assert.notEqual(parseMenuEvent(raw, config, now).id, parsed.id)
})

test('microsecond event headers admit the same menu command before and after actual SDK flattening', async () => {
  const raw = menuEvent()
  // Newer v2 callbacks also use microsecond create_time values; retain sub-ms digits.
  raw.header.create_time = String(now * 1000 + 789)
  let flattened
  let admitted
  const dispatcher = new lark.EventDispatcher({ logger: quietLogger, loggerLevel: lark.LoggerLevel.error })
    .register({ [MENU_EVENT_TYPE]: data => {
      flattened = data
      admitted = parseMenuEvent(data, config, now)
    } })
  await dispatcher.invoke(raw, { needCheck: false })
  assert.equal(flattened.header, undefined)
  assert.equal(flattened.create_time, raw.header.create_time, 'the SDK preserves the timestamp unit')
  assert.ok(admitted, 'a fresh microsecond header must not look far in the future')
  assert.equal(admitted.text, '/dsh sessions')
  assert.equal(admitted.createdAt, now)
  assert.deepEqual(admitted, parseMenuEvent(raw, config, now))
  assert.equal(admitted.id, parseMenuEvent(menuEvent(), config, now).id, 'unit normalization keeps durable dedupe ids')
})

test('every supported event key maps to the fixed command without copying untrusted routing or text', () => {
  for (const [eventKey, command] of Object.entries(MENU_COMMANDS)) {
    const raw = menuEvent()
    Object.assign(raw.event, {
      event_key: eventKey, text: '/dsh new /attacker', command: '/dsh ask arbitrary',
      chat_id: 'oc_untrusted', chat_type: 'group', user_id: 'ou_untrusted',
    })
    Object.assign(raw, { text: '/dsh notify off', chatId: 'oc_untrusted', userId: 'ou_untrusted' })
    const parsed = parseMenuEvent(raw, config, now)
    assert.equal(parsed.text, command)
    assert.equal(parsed.userId, 'ou_menu_test_only')
    assert.equal(parsed.eventKey, eventKey)
    assert.deepEqual(Object.keys(parsed).sort(), ['createdAt', 'eventId', 'eventKey', 'id', 'text', 'userId'])
  }
})

test('unknown keys and inherited object names never become menu commands', () => {
  for (const eventKey of ['unknown', '/dsh status', 'dsh_status extra', '', 'toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    const raw = menuEvent()
    raw.event.event_key = eventKey
    assert.equal(parseMenuEvent(raw, config, now), null, `rejected event_key ${JSON.stringify(eventKey)}`)
  }
})

test('non-string JSON event keys are rejected instead of coerced into command names', () => {
  for (const eventKey of [null, 1, true, {}, ['dsh_status'], ['dsh_help']]) {
    const raw = menuEvent()
    raw.event.event_key = eventKey
    assert.equal(parseMenuEvent(raw, config, now), null, `rejected event_key ${JSON.stringify(eventKey)}`)
  }
})

test('menu events require the configured app, exact event type, bounded event id and nested open_id', () => {
  const invalid = [
    ['wrong app', raw => { raw.header.app_id = 'cli_other'; raw.app_id = config.appId; raw.event.app_id = config.appId }],
    ['missing app', raw => { delete raw.header.app_id }],
    ['wrong event type', raw => { raw.header.event_type = 'im.message.receive_v1'; raw.event_type = MENU_EVENT_TYPE }],
    ['missing event id', raw => { delete raw.header.event_id }],
    ['numeric event id', raw => { raw.header.event_id = 1 }],
    ['oversized event id', raw => { raw.header.event_id = 'e'.repeat(257) }],
    ['missing operator', raw => { delete raw.event.operator; raw.event.open_id = 'ou_menu_test_only'; raw.userId = 'ou_menu_test_only' }],
    ['wrong id kind', raw => { raw.event.operator.operator_id = { user_id: 'ou_menu_test_only' } }],
    ['numeric open id', raw => { raw.event.operator.operator_id.open_id = 123 }],
    ['empty open id', raw => { raw.event.operator.operator_id.open_id = '' }],
    ['oversized open id', raw => { raw.event.operator.operator_id.open_id = 'o'.repeat(257) }],
  ]
  for (const [label, mutate] of invalid) {
    const raw = menuEvent()
    mutate(raw)
    assert.equal(parseMenuEvent(raw, config, now), null, label)
  }
  for (const raw of [null, undefined, [], 'event', 1, {}]) assert.equal(parseMenuEvent(raw, config, now), null)
})

test('timestamps accept seconds or milliseconds and enforce both age and future boundaries', () => {
  for (const timestamp of [now, String(now), now / 1000, String(now / 1000)]) {
    const raw = menuEvent()
    delete raw.header.create_time
    raw.event.timestamp = timestamp
    assert.equal(parseMenuEvent(raw, config, now).createdAt, now)
  }
  const headerOnly = menuEvent()
  delete headerOnly.event.timestamp
  assert.equal(parseMenuEvent(headerOnly, config, now).createdAt, now)
  for (const delta of [-30 * 60_000, 300_000]) {
    const raw = menuEvent()
    raw.event.timestamp = now + delta
    raw.header.create_time = String(now + delta)
    assert.equal(parseMenuEvent(raw, config, now).createdAt, now + delta)
  }
  for (const delta of [-30 * 60_000 - 1, 300_001]) {
    for (const field of ['event', 'header']) {
      const raw = menuEvent()
      if (field === 'event') raw.event.timestamp = now + delta
      else raw.header.create_time = String(now + delta)
      assert.equal(parseMenuEvent(raw, config, now), null, `${field} timestamp at ${delta}`)
    }
  }
  const customAge = menuEvent()
  customAge.event.timestamp = now - 60_001
  assert.equal(parseMenuEvent(customAge, { ...config, maxMessageAgeMinutes: 1 }, now), null)
  assert.ok(parseMenuEvent(customAge, { ...config, maxMessageAgeMinutes: 0 }, now), 'invalid age setting falls back to thirty minutes')
})

test('microsecond timestamps retain both freshness checks and exact millisecond boundaries', () => {
  for (const delta of [-30 * 60_000, 300_000]) {
    const raw = menuEvent()
    raw.event.timestamp = (now + delta) * 1000 + 789
    raw.header.create_time = String((now + delta) * 1000 + 789)
    assert.equal(parseMenuEvent(raw, config, now)?.createdAt, now + delta)
  }
  for (const delta of [-30 * 60_000 - 1, 300_001]) {
    for (const field of ['event', 'header']) {
      const raw = menuEvent()
      if (field === 'event') raw.event.timestamp = (now + delta) * 1000
      else raw.header.create_time = String((now + delta) * 1000)
      assert.equal(parseMenuEvent(raw, config, now), null, `${field} microsecond timestamp at ${delta}`)
    }
  }
})

test('missing, malformed and non-scalar timestamps cannot supply event freshness', () => {
  for (const timestamp of [undefined, null, '', 'not-a-time', 0, -1, Infinity, NaN, {}, [now], [String(now / 1000)]]) {
    const raw = menuEvent()
    delete raw.header.create_time
    raw.event.timestamp = timestamp
    assert.equal(parseMenuEvent(raw, config, now), null, `rejected timestamp ${String(timestamp)}`)
  }
})
