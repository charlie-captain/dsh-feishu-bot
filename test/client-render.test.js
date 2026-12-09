import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import React from 'react'
import { act, create } from 'react-test-renderer'
import { DEFAULT_MENU_COMMANDS, MENU_GROUPS, MENU_OPTIONS, MENU_NODE_LIMIT } from '../lib/menu.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const base = 'http://localhost:3080/'
const snapshot = config => ({
  config: structuredClone(config),
  menu: { groups: MENU_GROUPS, options: MENU_OPTIONS, defaultCommands: DEFAULT_MENU_COMMANDS, maxNodes: MENU_NODE_LIMIT },
  readiness: { configured: Boolean(config.appId), secretSet: Boolean(config.appId), connected: false, bindings: 0, subscriptions: 0, pendingMessages: 0, pendingNotifications: 0 },
  project: { path: '/projects/current' }, setup: { state: 'idle' },
})

// The actual client factory and actual React renderer; only the host services,
// HTTP responses and interval clock are controlled. No browser/DOM is emulated.
async function mount(t, options = {}) {
  let definition
  let now = Date.now()
  let nextTimer = 0
  const intervals = new Map()
  const delays = new Map()
  const clipboard = []
  const requests = []
  const config = {
    appId: '', domain: 'feishu', enabled: false,
    allowedOpenIds: [], allowedChatIds: [], workspaceRoots: [],
    includeResult: true, includeArtifacts: false, notifyFailures: true, defaultNotify: 'watched',
    ...options.config,
  }
  const fetch = async (url, init) => {
    const name = new URL(url).pathname.replace('/api/dsh-feishu-bot/', '')
    const body = JSON.parse(init.body)
    requests.push({ name, body })
    assert.equal(init.method, 'POST')
    assert.equal(init.credentials, 'same-origin')
    let value
    if (options.routes?.[name]) value = await options.routes[name](body, config)
    else if (name === 'describe') value = { ...snapshot(config), project: { path: '/projects/current', choices: options.choices ?? [] } }
    else if (name === 'save') { Object.assign(config, body); value = { saved: true } }
    else if (name === 'confirm') {
      Object.assign(config, { appId: body.appId, domain: body.domain, enabled: true })
      value = { saved: true }
    }
    else if (name === 'test') value = options.probe ?? { ok: true, activated: true }
    else if (name === 'logs') value = { available: true, capacity: 500, entries: [] }
    else throw new Error(`Unexpected client request: ${name}`)
    return Response.json({ ok: true, value })
  }
  new Function('window', 'document', 'fetch', 'setInterval', 'clearInterval', 'Date', 'setTimeout', 'navigator', source)(
    { __ModuleLoader__: { load: value => { definition = value } } }, { baseURI: base }, fetch,
    (fn, delay) => { intervals.set(++nextTimer, fn); delays.set(nextTimer, delay); return nextTimer }, id => { intervals.delete(id); delays.delete(id) },
    { now: () => now }, fn => { queueMicrotask(fn); return 0 },
    { clipboard: { writeText: async value => { if (options.copyFails) throw new Error('clipboard denied'); clipboard.push(value) } } },
  )
  const module = definition.factory(name => { assert.equal(name, 'react'); return React })
  const registrations = []
  const navigation = []
  const workspaceItems = options.workspaceItems ?? []
  const factoryCalls = []
  let factoryMounted = false
  function FactoryFixture() {
    React.useEffect(() => { factoryMounted = true; return () => { factoryMounted = false } }, [])
    return null
  }
  const renderFactorySlot = (name, input) => {
    assert.equal(name, 'workspace.picker')
    factoryCalls.push(input)
    return React.createElement(FactoryFixture)
  }
  const props = { base, ...(options.noFactory ? {} : { renderFactorySlot }) }
  module.apply({
    slots: { inject: (_name, run) => run(), register: (slot, component) => { registrations.push({ slot, component }) } },
    inject: (_names, run) => run({ effect: fn => fn(), get: () => ({ getSnapshot: () => ({ active: options.locale ?? 'zh' }), subscribe: () => () => {} }) }),
    get: name => {
      if (name === 'workspaces') return { list: { getSnapshot: () => ({ items: workspaceItems }) } }
      assert.equal(name, 'layout'); return { selectPanel: id => navigation.push(id) }
    },
  })
  const widget = registrations.find(({ slot }) => slot.name === 'main' && slot.key === 'feishu-bot').component
  let renderer
  await act(async () => { renderer = create(widget(props)) })
  t.after(async () => {
    await act(async () => renderer.unmount())
    assert.equal(intervals.size, 0, 'unmount must dispose every QR polling timer')
  })
  return {
    get root() { return renderer.root }, requests, config, intervals, clipboard, navigation, workspaceItems,
    get scanIntervals() { return new Map([...intervals].filter(([id]) => delays.get(id) === 2000)) },
    get picker() { return factoryCalls.at(-1) },
    get pickerMounted() { return factoryMounted },
    async navigateAwayAndBack() {
      await act(async () => renderer.update(null))
      assert.equal(intervals.size, 0, 'leaving the main panel must stop QR polling')
      await act(async () => renderer.update(widget(props)))
    },
    async poll(ms = 2000) {
      now += ms
      await act(async () => { for (const run of [...intervals.values()]) await run() })
    },
  }
}

const text = node => typeof node === 'string' ? node : (node?.children ?? []).map(text).join('')
const button = (app, label) => app.root.findAllByType('button').find(node => text(node) === label)
const field = (app, label) => {
  const match = app.root.findAllByType('label').find(node => node.findAllByType('span').some(span => text(span).startsWith(label)))
  assert.ok(match, `field must be rendered: ${label}`)
  return match.findAll(node => ['input', 'textarea', 'select'].includes(node.type))[0]
}
const change = (node, value) => act(async () => { node.props.onChange({ target: { value } }) })
const click = node => act(async () => { await node.props.onClick() })
const moduleSection = (app, title) => app.root.findAllByType('section').find(node => node.props['data-feishu-module'] && node.props['aria-label'] === title)
const disclosure = (app, title) => moduleSection(app, title).findAllByType('details')[0]
const toggleModule = (app, title, open) => act(async () => { disclosure(app, title).props.onToggle({ currentTarget: { open } }) })
const configured = { appId: 'cli_0123456789abcdef', enabled: true, allowedOpenIds: ['ou_existing'], workspaceRoots: ['/projects/current'] }

test('configured settings start compact and incomplete setup opens its relevant module', async t => {
  const ready = await mount(t, { config: configured })
  for (const title of ['应用与连接', '用户与聊天', '工作目录', '完成通知', '命令菜单与回复', '高级参数', '日志输出']) {
    assert.equal(disclosure(ready, title).props.open, false, title)
  }
  const fresh = await mount(t)
  assert.equal(disclosure(fresh, '应用与连接').props.open, true)
  assert.equal(disclosure(fresh, '用户与聊天').props.open, false)
  const needsUser = await mount(t, { config: { appId: configured.appId } })
  assert.equal(disclosure(needsUser, '应用与连接').props.open, false)
  assert.equal(disclosure(needsUser, '用户与聊天').props.open, true)
  const needsDirectory = await mount(t, { config: { ...configured, workspaceRoots: [] } })
  assert.equal(disclosure(needsDirectory, '工作目录').props.open, true)
})

test('collapsing modules retains drafts and expansion choices across one combined save', async t => {
  const app = await mount(t, { config: configured })
  await toggleModule(app, '工作目录', true)
  await change(field(app, '允许访问的工作目录'), '/projects/draft')
  await toggleModule(app, '工作目录', false)
  await toggleModule(app, '完成通知', true)
  await change(field(app, '新聊天的默认完成通知'), 'off')
  await toggleModule(app, '完成通知', false)
  assert.match(text(moduleSection(app, '工作目录').findAllByType('summary')[0]), /有未保存的修改/)
  assert.equal(field(app, '允许访问的工作目录').props.value, '/projects/draft')
  await click(button(app, '保存设置'))
  assert.deepEqual(app.requests.filter(item => item.name === 'save').map(item => item.body), [{ workspaceRoots: ['/projects/draft'], defaultNotify: 'off' }])
  assert.equal(disclosure(app, '工作目录').props.open, false)
  assert.equal(disclosure(app, '完成通知').props.open, false)
  assert.equal(field(app, '新聊天的默认完成通知').props.value, 'off')
})

test('active and restored scans stay discoverable without restarting their poller', async t => {
  const app = await mount(t, { config: configured, routes: {
    'scan/start': () => ({ state: 'waiting', sessionId: 'module-scan', expireIn: 600, url: 'https://accounts.feishu.cn/mock', svg: '<svg/>' }),
    'scan/cancel': () => ({ state: 'idle' }),
  } })
  await click(button(app, '生成绑定二维码'))
  assert.equal(disclosure(app, '应用与连接').props.open, true)
  assert.match(text(moduleSection(app, '应用与连接').findAllByType('summary')[0]), /扫码进行中/)
  let prevented = false
  moduleSection(app, '应用与连接').findAllByType('summary')[0].props.onClick({ preventDefault: () => { prevented = true } })
  assert.equal(prevented, true)
  await toggleModule(app, '完成通知', true)
  await toggleModule(app, '完成通知', false)
  assert.equal(app.scanIntervals.size, 1)
  assert.equal(app.requests.filter(item => item.name === 'scan/start').length, 1)
  await click(button(app, '取消'))
  const restored = await mount(t, { config: configured, routes: { describe: (_body, config) => ({ ...snapshot(config), setup: {
    state: 'waiting', purpose: 'user', appId: configured.appId, domain: 'feishu', sessionId: 'restored-user', expireIn: 600, url: 'https://accounts.feishu.cn/mock', svg: '<svg/>',
  } }) } })
  assert.equal(disclosure(restored, '用户与聊天').props.open, true)
  assert.equal(restored.scanIntervals.size, 1)
})

test('validation and cross-module prerequisites reveal their related settings', async t => {
  const app = await mount(t, { config: configured })
  await change(field(app, '任务文字上限（字符）'), '99')
  assert.equal(disclosure(app, '高级参数').props.open, false)
  assert.match(text(moduleSection(app, '高级参数').findAllByType('summary')[0]), /需要检查/)
  await click(button(app, '保存设置'))
  assert.equal(disclosure(app, '高级参数').props.open, true)
  assert.equal(app.requests.filter(item => item.name === 'save').length, 0)
  await change(field(app, '任务文字上限（字符）'), '12000')
  await change(field(app, 'App Secret'), 'unsaved-secret-with-sixteen-characters')
  await click(button(app, '保存设置'))
  assert.equal(disclosure(app, '应用与连接').props.open, true)
  await act(async () => field(app, '通知已选会话').props.onChange({ target: { checked: true } }))
  await toggleModule(app, '命令菜单与回复', false)
  assert.equal(button(app, '保存设置').props.disabled, true)
  await click(button(app, '命令菜单与回复'))
  assert.equal(disclosure(app, '命令菜单与回复').props.open, true)
  const missing = await mount(t, { config: { appId: configured.appId } })
  await toggleModule(missing, '用户与聊天', false)
  await click(button(missing, '前往用户与聊天'))
  assert.equal(disclosure(missing, '用户与聊天').props.open, true)
})

test('log filters and pause state survive collapsing the diagnostic module', async t => {
  const app = await mount(t, { config: configured })
  await toggleModule(app, '日志输出', true)
  await change(field(app, '日志级别'), 'warn')
  await click(button(app, '暂停'))
  await toggleModule(app, '日志输出', false)
  await toggleModule(app, '日志输出', true)
  assert.equal(field(app, '日志级别').props.value, 'warn')
  assert.ok(button(app, '继续刷新'))
  assert.equal(app.intervals.size, 0)
})

test('English settings expose translated module headers', async t => {
  const app = await mount(t, { locale: 'en', config: configured })
  assert.equal(field(app, 'New conversation').props.checked, true)
  assert.deepEqual(app.root.findAllByType('section').filter(node => node.props['data-feishu-module']).map(node => node.props['aria-label']), [    'App and connection', 'Users and chats', 'Working directories', 'Completion notices', 'Command menu and replies', 'Advanced parameters', 'Log output',
  ])
})

const logSnapshot = entries => ({ available: true, capacity: 500, entries })
const logEntry = (id, level, message) => ({ id, level, message, time: 1700000000000 + id * 1000 })

test('the bottom log panel filters and copies visible entries without changing settings', async t => {
  const app = await mount(t, { routes: { logs: () => logSnapshot([
    logEntry(1, 'info', '连接成功'), logEntry(2, 'warn', '正在重新连接'), logEntry(3, 'error', '消息发送失败'),
  ]) } })
  const log = app.root.findByProps({ role: 'log' })
  assert.ok(text(log).indexOf('消息发送失败') < text(log).indexOf('连接成功'), 'newest first')
  await change(field(app, '日志级别'), 'warn')
  assert.match(text(log), /正在重新连接/)
  assert.doesNotMatch(text(log), /连接成功|消息发送失败/)
  await click(button(app, '复制日志'))
  assert.match(app.clipboard[0], /WARN 正在重新连接/)
  assert.doesNotMatch(app.clipboard[0], /连接成功|消息发送失败/)
  await change(field(app, '搜索日志'), 'absent')
  assert.ok(text(app.root).includes('没有匹配的日志'))
  assert.equal(button(app, '复制日志').props.disabled, true)
  await click(button(app, '重置筛选'))
  await change(field(app, '搜索日志'), '发送')
  assert.match(text(log), /消息发送失败/)
  assert.doesNotMatch(text(log), /连接成功/)
  assert.equal(app.requests.filter(request => request.name === 'save').length, 0)
})

test('log polling pauses, permits manual refresh while paused and stops when leaving', async t => {
  let count = 0
  const app = await mount(t, { routes: { logs: () => logSnapshot([logEntry(++count, 'info', `event ${count}`)]) } })
  assert.equal(count, 1)
  await app.poll(3000)
  assert.equal(count, 2)
  await click(button(app, '暂停'))
  await app.poll(3000)
  assert.equal(count, 2)
  assert.equal(app.intervals.size, 0)
  await click(button(app, '刷新日志'))
  assert.equal(count, 3)
  assert.ok(button(app, '继续刷新'))
  await click(button(app, '继续刷新'))
  assert.equal(count, 4)
  await app.navigateAwayAndBack()
  assert.equal(count, 5)
  assert.equal(app.intervals.size, 1)
})

test('a failed log refresh keeps prior entries and can recover without blocking settings', async t => {
  let fail = false
  const app = await mount(t, { routes: { logs: () => {
    if (fail) throw new Error('network unavailable')
    return logSnapshot([logEntry(1, 'info', 'retained event')])
  } } })
  fail = true
  await app.poll(3000)
  assert.ok(text(app.root).includes('日志读取失败'))
  assert.match(text(app.root.findByProps({ role: 'log' })), /retained event/)
  assert.equal(button(app, '保存设置').props.disabled, false)
  fail = false
  await click(button(app, '刷新日志'))
  assert.ok(!text(app.root).includes('日志读取失败'))
})

test('clipboard failures offer a readable fallback and empty logs disable copying', async t => {
  const empty = await mount(t)
  assert.ok(text(empty.root).includes('暂无日志'))
  assert.equal(button(empty, '复制日志').props.disabled, true)
  const app = await mount(t, { copyFails: true, routes: { logs: () => logSnapshot([logEntry(1, 'info', 'event')]) } })
  await click(button(app, '复制日志'))
  assert.ok(text(app.root).includes('复制失败，请选中日志后手动复制'))
  await app.poll(3000)
  assert.ok(text(app.root).includes('复制失败，请选中日志后手动复制'), 'background polling must preserve the fallback')
})

test('initial settings failure still leaves the independent log panel available', async t => {
  const app = await mount(t, { routes: {
    describe: () => { throw new Error('settings unavailable') },
    logs: () => logSnapshot([logEntry(1, 'error', 'diagnostic event')]),
  } })
  assert.match(text(app.root.findByProps({ role: 'log' })), /diagnostic event/)
  assert.ok(button(app, '刷新日志'))
})

test('initial log failure and a paused first read are never presented as an empty result', async t => {
  const failed = await mount(t, { routes: { logs: () => { throw new Error('first read failed') } } })
  assert.ok(text(failed.root).includes('日志读取失败，请点击刷新重试'))
  assert.ok(text(failed.root).includes('尚未读取到日志'))
  assert.ok(!text(failed.root).includes('暂无日志'))
  let finish
  const gate = new Promise(resolve => { finish = resolve })
  const app = await mount(t, { routes: { logs: async () => { await gate; return logSnapshot([logEntry(1, 'info', 'late event')]) } } })
  await click(button(app, '暂停'))
  assert.ok(text(app.root).includes('尚未读取到日志'))
  assert.ok(!text(app.root).includes('暂无日志'))
  await act(async () => { finish() })
  assert.ok(!text(app.root).includes('late event'), 'paused read ignores in-flight results')
})

test('new-chat notices fall back to all and keep explicitly saved scopes', async t => {
  for (const saved of [undefined, 'all', 'watched', 'off']) {
    const app = await mount(t, { config: { defaultNotify: saved } })
    assert.equal(field(app, '新聊天的默认完成通知').props.value, saved ?? 'all')
    assert.ok(text(app.root).includes('/dsh notify all'))
    assert.ok(text(app.root).includes('已有聊天保持原设置'))
  }
})

test('first successful describe renders the complete settings form without an effect initialization gap', async t => {
  const app = await mount(t)
  assert.deepEqual(app.root.findAllByType('section').filter(node => node.props['data-feishu-module']).map(node => node.props['aria-label']), [
    '应用与连接', '用户与聊天', '工作目录', '完成通知', '命令菜单与回复', '高级参数', '日志输出',
  ])
  assert.equal(app.root.findByType('h1').children.join(''), '飞书机器人')
  const panel = app.root.findAllByType('section').find(node => node.props['aria-label'] === '飞书机器人')
  assert.equal(panel.props.style.overflowY, 'auto')
  assert.ok(button(app, '←返回对话'))
  await click(button(app, '←返回对话'))
  assert.deepEqual(app.navigation, [null], 'returning to chat preserves the selected session')
  assert.equal(app.root.findAllByType('textarea').length, 3)
  assert.equal(app.root.findAllByType('select').length, 5)
  assert.equal(app.root.findAllByType('input').filter(node => node.props.type === 'checkbox').length, 18)
   assert.equal(field(app, '回传任务最终产物').props.checked, false)
   assert.equal(field(app, '任务文字上限（字符）').props.value, 12000)
  assert.equal(field(app, 'App ID').props.value, '')
  assert.ok(button(app, '保存应用并启用'))
  assert.ok(button(app, '检查凭据与机器人 API'))
  assert.ok(button(app, '保存设置'))
  assert.ok(text(app.root).includes('发布应用版本'))
})

test('initial load failure keeps return-to-chat and retry available in the main panel', async t => {
  let attempts = 0
  const app = await mount(t, { routes: {
    describe: (_body, config) => {
      if (++attempts === 1) throw new Error('test initial describe failure')
      return snapshot(config)
    },
  } })
  assert.ok(text(app.root).includes('test initial describe failure'))
  assert.ok(button(app, '←返回对话'))
  await click(button(app, '重试'))
  assert.equal(app.root.findByType('h1').children.join(''), '飞书机器人')
  assert.ok(button(app, '保存设置'))
})

test('leaving and reopening the sidebar panel restores a pending scan without leaking its timer or secret draft', async t => {
  let setup = { state: 'idle' }
  const app = await mount(t, { routes: {
    describe: (_body, config) => ({ ...snapshot(config), setup }),
    'scan/start': () => {
      setup = { state: 'waiting', domain: 'feishu', sessionId: 'restored-panel-scan', expireIn: 600, url: 'https://accounts.feishu.cn/mock', svg: '<svg/>' }
      return setup
    },
    'scan/cancel': () => { setup = { state: 'cancelled' }; return setup },
  } })
  await change(field(app, 'App Secret'), 'temporary-unsaved-secret')
  await click(button(app, '生成绑定二维码'))
  assert.equal(app.scanIntervals.size, 1)
  await app.navigateAwayAndBack()
  assert.equal(app.scanIntervals.size, 1, 'describe restores exactly one poller for the pending Host scan')
  assert.equal(field(app, 'App Secret').props.value, '', 'the password draft is not retained across page unmounts')
  assert.equal(app.requests.filter(req => req.name === 'scan/start').length, 1)
  assert.equal(app.requests.filter(req => req.name === 'describe').length, 2)
  assert.ok(text(app.root).includes('等待扫码'))
  await click(button(app, '取消'))
  assert.equal(app.scanIntervals.size, 0)
})

test('manual Lark binding refreshes credentials and preserves unsaved directory edits for a patch-only save', async t => {
  const app = await mount(t)
  await change(field(app, '允许访问的工作目录'), '/projects/draft')
  await change(field(app, 'App ID'), 'cli_new_application')
  await change(field(app, 'App Secret'), 'test-secret-with-more-than-sixteen-characters')
  await change(field(app, '开放平台'), 'lark')
  await click(button(app, '保存应用并启用'))
  assert.deepEqual(app.requests.find(req => req.name === 'confirm').body, {
    appId: 'cli_new_application', appSecret: 'test-secret-with-more-than-sixteen-characters', domain: 'lark',
  })
  assert.equal(field(app, 'App ID').props.value, 'cli_new_application')
  assert.equal(field(app, 'App Secret').props.value, '')
  assert.equal(field(app, '启用飞书机器人').props.checked, true)
  assert.equal(field(app, '允许访问的工作目录').props.value, '/projects/draft')
  assert.equal(app.root.findAllByType('a').find(node => text(node) === '打开应用管理').props.href, 'https://open.larksuite.com/app/cli_new_application')
  await click(button(app, '保存设置'))
  assert.deepEqual(app.requests.find(req => req.name === 'save').body, { workspaceRoots: ['/projects/draft'] })
  assert.equal(app.config.appId, 'cli_new_application')
  assert.equal(app.config.enabled, true)
  assert.equal(app.config.domain, 'lark')
})

test('QR binding uses the selected platform and a later save cannot restore stale app, user or enabled values', async t => {
  const app = await mount(t, { routes: {
    'scan/start': body => {
      assert.deepEqual(body, { domain: 'lark' })
      return { state: 'waiting', sessionId: 'qr-1', expireIn: 600, url: 'https://accounts.larksuite.com/mock', svg: '<svg/>' }
    },
    'scan/status': (_body, config) => {
      Object.assign(config, { appId: 'cli_scanned_app', domain: 'lark', enabled: true, allowedOpenIds: ['ou_scanner'] })
      return { state: 'bound', sessionId: 'qr-1' }
    },
  } })
  await change(field(app, '开放平台'), 'lark')
  await change(field(app, 'App ID'), 'cli_discarded_draft')
  await change(field(app, '允许使用的用户 open_id'), 'ou_stale')
  await change(field(app, '允许访问的工作目录'), '/projects/keep')
  await click(button(app, '生成绑定二维码'))
  assert.equal(app.scanIntervals.size, 1)
  await app.poll()
  assert.equal(app.scanIntervals.size, 0)
  assert.equal(field(app, 'App ID').props.value, 'cli_scanned_app')
  assert.equal(field(app, '允许使用的用户 open_id').props.value, 'ou_scanner')
  assert.equal(field(app, '启用飞书机器人').props.checked, true)
  await click(button(app, '保存设置'))
  assert.deepEqual(app.requests.find(req => req.name === 'save').body, { workspaceRoots: ['/projects/keep'] })
  assert.equal(app.config.appId, 'cli_scanned_app')
  assert.deepEqual(app.config.allowedOpenIds, ['ou_scanner'])
  assert.equal(app.config.enabled, true)
})

test('saved secret can be kept for the same app but not reused with a new app', async t => {
  const app = await mount(t, { config: { appId: 'cli_saved_application', enabled: true } })
  await click(button(app, '保存应用并启用'))
  assert.equal(app.requests.filter(req => req.name === 'confirm').length, 1)
  assert.equal(app.requests.find(req => req.name === 'confirm').body.appSecret, '')
  await change(field(app, 'App ID'), 'cli_other_application')
  await click(button(app, '保存应用并启用'))
  assert.equal(app.requests.filter(req => req.name === 'confirm').length, 1)
  await click(button(app, '保存设置'))
  assert.equal(app.requests.filter(req => req.name === 'save').length, 0)
  assert.ok(text(app.root).includes('请先保存应用凭据'))
})

test('inactive bot is shown as a warning and probe explains its limited scope', async t => {
  const app = await mount(t, { config: { appId: 'cli_saved_application' }, probe: { ok: true, activated: false, ipWhiteList: true } })
  await click(button(app, '检查凭据与机器人 API'))
  assert.ok(text(app.root).includes('机器人尚未激活'))
  assert.ok(text(app.root).includes('IP 白名单'))
  assert.ok(text(app.root).includes('不验证长连接、事件订阅或消息收发'))
})

test('QR expiry stops polling and exposes a way to generate a new code', async t => {
  const app = await mount(t, { routes: {
    'scan/start': () => ({ state: 'waiting', sessionId: 'expiring', expireIn: 2, url: 'https://accounts.feishu.cn/mock', svg: '<svg/>' }),
  } })
  await click(button(app, '生成绑定二维码'))
  await app.poll(2001)
  assert.equal(app.scanIntervals.size, 0)
  assert.ok(text(app.root).includes('二维码已失效'))
  assert.ok(button(app, '生成绑定二维码'))
  assert.equal(app.requests.filter(req => req.name === 'scan/status').length, 0)
})

test('a refresh failure keeps local edits and blocks a second save until a successful retry', async t => {
  let describeCount = 0
  const app = await mount(t, { routes: {
    describe: (_body, config) => {
      if (++describeCount === 2) throw new Error('test network failure')
      return { config: structuredClone(config), readiness: { configured: false, bindings: 0, subscriptions: 0, pendingMessages: 0, pendingNotifications: 0 }, setup: { state: 'idle' } }
    },
  } })
  await change(field(app, '允许访问的工作目录'), '/projects/retry')
  await click(button(app, '保存设置'))
  assert.equal(field(app, '允许访问的工作目录').props.value, '/projects/retry')
  assert.equal(button(app, '保存设置').props.disabled, true)
  assert.equal(app.root.findByType('fieldset').props.disabled, true)
  assert.ok(text(app.root).includes('test network failure'))
  await click(button(app, '重试'))
  assert.equal(button(app, '保存设置').props.disabled, false)
  assert.equal(field(app, '允许访问的工作目录').props.value, '/projects/retry')
})

for (const finalState of ['bound', 'idle']) {
  test(`QR ${finalState} after Host restart refreshes binding, including after a failed refresh and retry`, async t => {
    let describes = 0
    const app = await mount(t, { routes: {
      describe: (_body, config) => {
        if (++describes === 2) throw new Error('one failed binding refresh')
        return snapshot(config)
      },
      'scan/start': () => ({ sessionId: 'retry-qr', expireIn: 600, url: 'https://accounts.feishu.cn/mock', svg: '<svg/>' }),
      'scan/status': (_body, config) => {
        Object.assign(config, { appId: 'cli_aaaabbbbccccdddd', enabled: true, allowedOpenIds: ['ou_a1b2c3d4'] })
        return { state: finalState }
      },
    } })
    await change(field(app, 'App ID'), 'cli_1111222233334444')
    await change(field(app, '允许使用的用户 open_id'), 'ou_0000')
    await change(field(app, '允许访问的工作目录'), '/projects/still-local')
    await click(button(app, '生成绑定二维码'))
    await app.poll()
    assert.equal(button(app, '保存设置').props.disabled, true)
    await click(button(app, '重试'))
    assert.equal(field(app, 'App ID').props.value, 'cli_aaaabbbbccccdddd')
    assert.equal(field(app, '允许使用的用户 open_id').props.value, 'ou_a1b2c3d4')
    assert.equal(field(app, '启用飞书机器人').props.checked, true)
    await click(button(app, '保存设置'))
    assert.deepEqual(app.requests.find(req => req.name === 'save').body, { workspaceRoots: ['/projects/still-local'] })
    assert.equal(app.config.appId, 'cli_aaaabbbbccccdddd')
    assert.deepEqual(app.config.allowedOpenIds, ['ou_a1b2c3d4'])
  })
}

test('saving an unchanged form reports no pending changes without an empty mutation', async t => {
  const app = await mount(t)
  await click(button(app, '保存设置'))
  assert.equal(app.requests.filter(req => req.name === 'save').length, 0)
  assert.ok(text(app.root).includes('没有待保存的改动'))
})

test('changing platforms requires app binding before general settings can be saved', async t => {
  const app = await mount(t, { config: { appId: 'cli_aaaabbbbccccdddd', enabled: true } })
  await change(field(app, '开放平台'), 'lark')
  await click(button(app, '保存设置'))
  assert.equal(app.requests.filter(req => req.name === 'save').length, 0)
  assert.equal(app.config.domain, 'feishu')
  assert.ok(text(app.root).includes('请先保存应用凭据'))
})

test('an active QR locks platform switching and manual saves until cancelled', async t => {
  const app = await mount(t, { routes: {
    'scan/start': () => ({ sessionId: 'locked', expireIn: 600, url: 'https://accounts.feishu.cn/mock', svg: '<svg/>' }),
    'scan/cancel': () => ({ state: 'idle' }),
  } })
  await click(button(app, '生成绑定二维码'))
  assert.equal(field(app, '开放平台').props.disabled, true)
  assert.equal(button(app, '保存应用并启用').props.disabled, true)
  assert.equal(button(app, '保存设置').props.disabled, true)
  await click(button(app, '取消'))
  assert.equal(app.scanIntervals.size, 0)
  assert.equal(field(app, '开放平台').props.disabled, false)
  assert.equal(button(app, '保存设置').props.disabled, false)
})

test('a QR for another platform is never revived from a settings snapshot', async t => {
  const app = await mount(t, { config: { domain: 'lark' }, routes: {
    describe: (_body, config) => ({ ...snapshot(config), setup: { state: 'waiting', domain: 'feishu', sessionId: 'other-platform', expireIn: 600, url: 'https://accounts.feishu.cn/mock', svg: '<svg/>' } }),
  } })
  assert.equal(app.scanIntervals.size, 0)
  assert.equal(field(app, '开放平台').props.value, 'lark')
  assert.ok(button(app, '生成绑定二维码'))
  assert.equal(button(app, '取消'), undefined)
})


test('known directory checkboxes and the workspace factory draft grants until explicitly saved', async t => {
  const app = await mount(t, {
    config: { workspaceRoots: ['/projects/one'] },
    choices: [{ name: 'one', path: '/projects/one' }, { name: 'two', path: '/projects/two' }],
    workspaceItems: [{ workspaceId: 'ws-new', path: '/projects/new' }],
  })
  const checkbox = field(app, 'two')
  assert.equal(checkbox.props.checked, false)
  await act(async () => checkbox.props.onChange({ target: { checked: true } }))
  assert.equal(app.requests.filter(item => item.name === 'save').length, 0)
  await click(button(app, '选择其他目录…'))
  assert.equal(app.picker.open, true)
  assert.equal(typeof app.picker.onClose, 'function')
  const picked = app.picker.onPick
  await act(async () => app.picker.onClose())
  assert.equal(app.picker.open, false, 'the factory remains mounted after closing its menu, including while its directory flow runs')
  await act(async () => picked('ws-new'))
  assert.equal(field(app, 'new').props.checked, true)
  assert.deepEqual(app.config.workspaceRoots, ['/projects/one'], 'choosing a workspace is not an implicit grant')
  await click(button(app, '保存设置'))
  assert.deepEqual(app.requests.find(item => item.name === 'save').body, { workspaceRoots: ['/projects/one', '/projects/two', '/projects/new'] })
  assert.ok(text(app.root).includes('登记为 DSH 工作区'))
})

test('project search and selected-only filtering keep hidden grants selected', async t => {
  const app = await mount(t, {
    config: { workspaceRoots: ['/projects/alpha'] },
    choices: [
      { name: 'alpha', path: '/projects/alpha' },
      { name: 'beta', path: '/projects/beta' },
      { name: 'gamma', path: '/projects/gamma' },
    ],
  })
  const search = app.root.findAllByType('input').find(node => node.props.type === 'search')
  assert.ok(search)
  await act(async () => search.props.onChange({ target: { value: 'beta' } }))
  assert.ok(text(app.root).includes('/projects/beta'))
  assert.ok(!text(app.root).includes('/projects/gamma'))
  await act(async () => field(app, 'beta').props.onChange({ target: { checked: true } }))
  await act(async () => search.props.onChange({ target: { value: '' } }))
  const toolbarCheckbox = field(app, '仅看已选')
  await act(async () => toolbarCheckbox.props.onChange({ target: { checked: true } }))
  assert.ok(text(app.root).includes('/projects/alpha'))
  assert.ok(text(app.root).includes('/projects/beta'))
  assert.ok(!text(app.root).includes('/projects/gamma'))
})

test('a missing workspace snapshot does not accidentally grant an unresolved picker ID', async t => {
  const app = await mount(t)
  await act(async () => app.picker.onPick('ws-missing'))
  assert.ok(text(app.root).includes('未找到所选工作区的路径'))
  assert.equal(field(app, '允许访问的工作目录').props.value, '')
  assert.equal(app.requests.filter(item => item.name === 'save').length, 0)
})

test('a temporarily missing picker leaves directory text entry available', async t => {
  const app = await mount(t, { noFactory: true })
  assert.equal(button(app, '选择其他目录…').props.disabled, true)
  await change(field(app, '允许访问的工作目录'), '/projects/manual')
  await click(button(app, '保存设置'))
  assert.deepEqual(app.requests.find(item => item.name === 'save').body, { workspaceRoots: ['/projects/manual'] })
})

test('artifact return and advanced numeric settings save as a dirty patch', async t => {
  const app = await mount(t)
  await act(async () => field(app, '回传任务最终产物').props.onChange({ target: { checked: true } }))
  await change(field(app, '任务文字上限（字符）'), '15000')
  await change(field(app, '记录保留时间（天）'), '14')
  await click(button(app, '保存设置'))
  assert.deepEqual(app.requests.find(req => req.name === 'save').body, {
    includeArtifacts: true, maxPromptChars: 15000, retentionDays: 14,
  })
})

test('invalid advanced numeric settings block saving', async t => {
  const app = await mount(t)
  await change(field(app, '任务文字上限（字符）'), '99')
  await click(button(app, '保存设置'))
  assert.equal(app.requests.filter(req => req.name === 'save').length, 0)
  assert.ok(text(app.root).includes('任务文字上限（字符）'))
})

test('the new-chat completion policy is saved as a dirty patch', async t => {
  const app = await mount(t)
  await change(field(app, '新聊天的默认完成通知'), 'all')
  await click(button(app, '保存设置'))
  assert.deepEqual(app.requests.find(item => item.name === 'save').body, { defaultNotify: 'all' })
})

test('menu choices render saved checks and a matching ten-node preview without writing', async t => {
  const app = await mount(t, { config: { appId: 'cli_saved_application' } })
  assert.ok(text(app.root).includes('已选 8 个命令 · 菜单节点 10 / 10'))
  const preview = app.root.findByProps({ 'aria-label': '菜单结构预览' })
  assert.match(text(preview), /会话.*列出会话.*新建对话.*当前状态.*权限模式.*模型设置.*工作区.*完整菜单.*设置.*授权目录/)
  const choices = MENU_OPTIONS.map(item => field(app, item.i18n_name.zh_cn))
  assert.equal(choices.length, 13)
  assert.equal(choices.filter(item => item.props.checked).length, 9)
  assert.equal(field(app, '通知已选会话').props.checked, false)
  assert.equal(button(app, '安装／更新飞书命令菜单').props.disabled, false)
  assert.ok(app.requests.every(item => ['describe', 'logs'].includes(item.name)))
})

test('menu choices save a partial patch before installing the saved selection', async t => {
  const app = await mount(t, { config: { appId: 'cli_saved_application', menuCommands: ['dsh_help'] }, routes: {
    'menu/install': (body, config) => {
      assert.deepEqual(body, {})
      assert.deepEqual(config.menuCommands, ['dsh_status', 'dsh_help'])
      return { ok: true, publishRequired: true }
    },
  } })
  await act(async () => field(app, '当前状态').props.onChange({ target: { checked: true } }))
  assert.ok(text(app.root).includes('已选 2 个命令 · 菜单节点 2 / 10'))
  const preview = app.root.findByProps({ 'aria-label': '菜单结构预览' })
  assert.equal(preview.findAllByType('ul').length, 0, 'single commands are promoted to roots')
  assert.equal(button(app, '安装／更新飞书命令菜单').props.disabled, true)
  await click(button(app, '安装／更新飞书命令菜单'))
  assert.equal(app.requests.filter(item => item.name === 'menu/install').length, 0)
  await click(button(app, '保存设置'))
  assert.deepEqual(app.requests.find(item => item.name === 'save').body, { menuCommands: ['dsh_status', 'dsh_help'] })
  assert.ok(text(app.root).includes('菜单选择已保存'))
  assert.equal(button(app, '安装／更新飞书命令菜单').props.disabled, false)
  await click(button(app, '安装／更新飞书命令菜单'))
  assert.equal(app.requests.filter(item => item.name === 'menu/install').length, 1)
})

test('menu installation stays blocked until a timed-out save is verified on retry', async t => {
  let ready = false
  const app = await mount(t, { config: { appId: 'cli_saved_application', menuCommands: ['dsh_help'] }, routes: {
    save: (body, config) => {
      Object.assign(config, body)
      return { revision: 'menu-revision-2', previousInstanceId: 'old', changed: true }
    },
    describe: (_body, config) => ({ ...snapshot(config), application: ready
      ? { revision: 'menu-revision-2', instanceId: 'new' }
      : { revision: 'menu-revision-1', instanceId: 'old' } }),
    'menu/install': (_body, config) => {
      assert.deepEqual(config.menuCommands, ['dsh_status', 'dsh_help'])
      return { ok: true, publishRequired: true }
    },
  } })
  await act(async () => field(app, '当前状态').props.onChange({ target: { checked: true } }))
  await click(button(app, '保存设置'))
  assert.ok(text(app.root).includes('设置已保存，生效待验证'))
  assert.equal(field(app, '当前状态').props.checked, true, 'keep the menu draft after read-back timeout')
  assert.equal(button(app, '安装／更新飞书命令菜单').props.disabled, true)
  await click(button(app, '安装／更新飞书命令菜单'))
  assert.equal(app.requests.filter(item => item.name === 'menu/install').length, 0)
  ready = true
  await click(button(app, '重试'))
  assert.ok(text(app.root).includes('菜单选择已保存'))
  assert.equal(button(app, '安装／更新飞书命令菜单').props.disabled, false)
  await click(button(app, '安装／更新飞书命令菜单'))
  assert.equal(app.requests.filter(item => item.name === 'save').length, 1)
  assert.equal(app.requests.filter(item => item.name === 'menu/install').length, 1)
})

test('overflow blocks save and install and restoring defaults repairs the draft locally', async t => {
  const app = await mount(t, { config: { appId: 'cli_saved_application' } })
  await act(async () => field(app, '通知已选会话').props.onChange({ target: { checked: true } }))
  assert.ok(text(app.root).includes('菜单节点 11 / 10'))
  assert.ok(text(app.root).includes('当前共有 11 个菜单节点'))
  assert.equal(button(app, '保存设置').props.disabled, true)
  assert.equal(button(app, '安装／更新飞书命令菜单').props.disabled, true)
  await click(button(app, '保存设置'))
  await click(button(app, '安装／更新飞书命令菜单'))
  assert.ok(app.requests.every(item => ['describe', 'logs'].includes(item.name)))
  await click(button(app, '恢复默认菜单'))
  assert.equal(field(app, '通知已选会话').props.checked, false)
  assert.equal(button(app, '保存设置').props.disabled, false)
  assert.equal(button(app, '安装／更新飞书命令菜单').props.disabled, false)
  assert.ok(text(app.root).includes('菜单节点 10 / 10'))
})

test('deselecting all menus persists an explicit empty array and warns that updating disables them', async t => {
  const app = await mount(t, { config: { appId: 'cli_saved_application' } })
  await click(button(app, '全部取消'))
  assert.ok(text(app.root).includes('菜单节点 0 / 10'))
  assert.ok(text(app.root).includes('更新后将关闭飞书命令菜单'))
  assert.equal(button(app, '安装／更新飞书命令菜单').props.disabled, true)
  await click(button(app, '保存设置'))
  assert.deepEqual(app.requests.find(item => item.name === 'save').body, { menuCommands: [] })
  assert.ok(text(app.root).includes('菜单节点 0 / 10'), 'read-back must preserve the empty selection')
})

test('English menu choices and preview use translated catalog labels', async t => {
  const app = await mount(t, { locale: 'en', config: { menuCommands: ['dsh_help', 'dsh_notify_off'] } })
  assert.ok(text(app.root).includes('2 commands selected · Menu nodes 2 / 10'))
  assert.equal(field(app, 'Help').props.checked, true)
  assert.equal(field(app, 'Turn notifications off').props.checked, true)
  const preview = app.root.findByProps({ 'aria-label': 'Menu structure preview' })
  assert.match(text(preview), /Help.*Turn notifications off/)
  assert.doesNotMatch(text(preview), /帮助|通知/)
})

test('menu installation requires saved credentials and reports publication on full success', async t => {
  let installs = 0
  const app = await mount(t, { config: { appId: 'cli_saved_application' }, routes: {
    'menu/install': () => { installs += 1; return { ok: true, publishRequired: true } },
  } })
  await click(button(app, '安装／更新飞书命令菜单'))
  assert.equal(installs, 1)
  assert.ok(text(app.root).includes('命令菜单配置已提交'))
  await change(field(app, 'App ID'), 'cli_unsaved_application')
  assert.equal(button(app, '安装／更新飞书命令菜单').props.disabled, true)
})

test('a partial menu permission error explains the missing scope without reporting success', async t => {
  const app = await mount(t, { config: { appId: 'cli_saved_application' }, routes: {
    'menu/install': () => ({ ok: false, eventSubscription: { ok: true, code: 0 }, menu: { ok: false, code: 99991672 }, publishRequired: true }),
  } })
  await click(button(app, '安装／更新飞书命令菜单'))
  assert.ok(text(app.root).includes('菜单更新未全部完成'))
  assert.ok(text(app.root).includes('99991672'))
  assert.ok(text(app.root).includes('application:application:patch'))
})

for (const [locale, installLabel, parameterHint] of [
  ['zh', '安装／更新飞书命令菜单', '参数校验失败'],
  ['en', 'Install / update Feishu command menu', 'rejected the configuration parameters'],
]) {
  for (const code of [99992402, 210011]) {
    test(`menu validation error ${code} gives parameter guidance in ${locale}`, async t => {
      const app = await mount(t, { locale, config: { appId: 'cli_saved_application' }, routes: {
        'menu/install': () => ({ ok: false, eventSubscription: { ok: true, code: 0 }, menu: { ok: false, code }, publishRequired: true }),
      } })
      await click(button(app, installLabel))
      const rendered = text(app.root)
      assert.ok(rendered.includes(String(code)))
      assert.ok(rendered.includes(parameterHint))
      assert.ok(rendered.includes('10'))
      assert.ok(rendered.includes('application.bot.menu_v6'))
      assert.ok(rendered.includes('card.action.trigger'))
      assert.equal(rendered.includes('application:application:patch'), false, 'parameter errors must not request extra permissions')
      assert.equal(rendered.includes('{hint}'), false)
    })
  }
}

test('unknown menu failures preserve the code and offer manual setup without diagnosing missing permissions', async t => {
  const app = await mount(t, { config: { appId: 'cli_saved_application' }, routes: {
    'menu/install': () => ({ ok: false, eventSubscription: { ok: true, code: 0 }, menu: { ok: false, code: 210035 }, publishRequired: true }),
  } })
  await click(button(app, '安装／更新飞书命令菜单'))
  const rendered = text(app.root)
  assert.ok(rendered.includes('事件订阅: OK; 菜单配置: 210035'))
  assert.ok(rendered.includes('application.bot.menu_v6'))
  assert.ok(rendered.includes('card.action.trigger'))
  assert.equal(rendered.includes('application:application:patch'), false)
})

test('an event failure shows that the menu step was not attempted', async t => {
  const app = await mount(t, { config: { appId: 'cli_saved_application' }, routes: {
    'menu/install': () => ({ ok: false, eventSubscription: { ok: false, code: 99991672 }, menu: { ok: false, code: 'not-attempted' } }),
  } })
  await click(button(app, '安装／更新飞书命令菜单'))
  assert.ok(text(app.root).includes('事件订阅: 99991672; 菜单配置: 未执行'))
  assert.ok(text(app.root).includes('application:application:patch'))
})


test('saving suspends the directory factory and ignores its old pick callbacks after unlocking', async t => {
  let finishSave
  let saving
  const app = await mount(t, {
    workspaceItems: [{ workspaceId: 'ws_delayed', path: '/projects/delayed' }],
    routes: { save: body => new Promise(resolve => { finishSave = () => resolve({ saved: true }) }) },
  })
  await click(button(app, '选择其他目录…'))
  const oldPicker = app.picker
  assert.equal(oldPicker.open, true)
  assert.equal(app.pickerMounted, true)
  await change(field(app, '允许访问的工作目录'), '/projects/already-selected')
  await act(async () => { saving = button(app, '保存设置').props.onClick() })
  assert.equal(app.pickerMounted, false, 'portalled menus and directory flows must unmount while saving')
  await act(async () => { oldPicker.onPick('ws_delayed') })
  assert.equal(field(app, '允许访问的工作目录').props.value, '/projects/already-selected')
  await act(async () => { finishSave(); await saving })
  assert.equal(app.pickerMounted, true)
  assert.equal(app.picker.open, false)
  await act(async () => { oldPicker.onPick('ws_delayed') })
  assert.equal(field(app, '允许访问的工作目录').props.value, '', 'the completed save reload cleared the draft; an old callback cannot restore it')
  assert.deepEqual(app.requests.filter(item => item.name === 'save').map(item => item.body), [{ workspaceRoots: ['/projects/already-selected'] }])
})

test('test delivery sends to a saved user and displays the actual message receipt', async t => {
  const app = await mount(t, { config: { appId: 'cli_a1b2c3d4e5f60718', allowedOpenIds: ['ou_1234abcd', 'ou_5678abcd'], defaultNotify: 'off' },
    routes: { 'message/test': () => ({ messageId: 'om_test_ack' }) } })
  assert.equal(button(app, '发送测试消息').props.disabled, false)
  await change(field(app, '测试消息接收目标'), 'ou_5678abcd')
  await click(button(app, '发送测试消息'))
  const sent = app.requests.filter(request => request.name === 'message/test')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].body.receiveIdType, 'open_id')
  assert.equal(sent[0].body.receiveId, 'ou_5678abcd')
  assert.match(sent[0].body.requestId, /^[A-Za-z0-9_-]{8,128}$/)
  assert.ok(text(app.root).includes('飞书已接收发往 ou_5678abcd'))
  assert.ok(text(app.root).includes('消息回执：om_test_ack'))
  assert.equal(app.requests.filter(request => request.name === 'save').length, 0)
  assert.equal(app.config.defaultNotify, 'off')
  await click(button(app, '发送测试消息'))
  const again = app.requests.filter(request => request.name === 'message/test')
  assert.notEqual(again[0].body.requestId, again[1].body.requestId, 'a successful next click starts a new test message')
})

test('test recipients switch to saved chat IDs when chat restrictions are configured', async t => {
  const app = await mount(t, { config: { appId: 'cli_a1b2c3d4e5f60718', allowedOpenIds: ['ou_1234abcd'], allowedChatIds: ['oc_abc123', 'oc_def456'] },
    routes: { 'message/test': () => ({ messageId: 'om_chat_test' }) } })
  const select = field(app, '测试消息接收目标')
  assert.deepEqual(select.findAllByType('option').map(option => option.props.value), ['oc_abc123', 'oc_def456'])
  await change(select, 'oc_def456')
  await click(button(app, '发送测试消息'))
  const request = app.requests.find(request => request.name === 'message/test')
  assert.equal(request.body.receiveIdType, 'chat_id')
  assert.equal(request.body.receiveId, 'oc_def456')
})

test('test pushes stay disabled until credentials and recipient changes are saved', async t => {
  const empty = await mount(t)
  assert.equal(button(empty, '发送测试消息').props.disabled, true)
  const app = await mount(t, { config: { appId: 'cli_a1b2c3d4e5f60718', allowedOpenIds: ['ou_1234abcd'] } })
  await change(field(app, '允许使用的用户 open_id'), 'ou_5678abcd')
  assert.equal(button(app, '发送测试消息').props.disabled, true)
  await click(button(app, '发送测试消息'))
  assert.equal(app.requests.filter(request => request.name === 'message/test').length, 0)
  await change(field(app, '允许使用的用户 open_id'), 'ou_1234abcd')
  assert.equal(button(app, '发送测试消息').props.disabled, false)
  await change(field(app, 'App Secret'), 'new-secret-not-saved')
  assert.equal(button(app, '发送测试消息').props.disabled, true)
  assert.ok(text(app.root).includes('请先保存应用凭据和用户／聊天白名单'))
})

test('an in-flight test push locks configuration and coalesces rapid double clicks', async t => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const app = await mount(t, { config: { appId: 'cli_a1b2c3d4e5f60718', allowedOpenIds: ['ou_1234abcd'] },
    routes: { 'message/test': async () => { await gate; return { messageId: 'om_once' } } } })
  let pending
  const action = button(app, '发送测试消息')
  await act(async () => { pending = action.props.onClick(); void action.props.onClick() })
  assert.equal(app.requests.filter(request => request.name === 'message/test').length, 1)
  assert.equal(button(app, '正在发送测试消息…').props.disabled, true)
  assert.equal(button(app, '保存设置').props.disabled, true)
  assert.equal(app.root.findByType('fieldset').props.disabled, true)
  await act(async () => { release(); await pending })
  assert.equal(button(app, '发送测试消息').props.disabled, false)
  assert.equal(button(app, '保存设置').props.disabled, false)
})

test('an uncertain test push displays the failure and retries with the original identifier', async t => {
  let attempts = 0
  const app = await mount(t, { config: { appId: 'cli_a1b2c3d4e5f60718', allowedOpenIds: ['ou_1234abcd'] },
    routes: { 'message/test': () => { if (++attempts === 1) throw new Error('synthetic timeout'); return { messageId: 'om_retry' } } } })
  await click(button(app, '发送测试消息'))
  assert.ok(text(app.root).includes('测试消息发送未确认：synthetic timeout'))
  assert.ok(!text(app.root).includes('飞书已接收'))
  assert.equal(app.root.findAllByProps({ role: 'alert' }).length, 1)
  await click(button(app, '发送测试消息'))
  const sent = app.requests.filter(request => request.name === 'message/test')
  assert.equal(sent[0].body.requestId, sent[1].body.requestId)
  assert.ok(text(app.root).includes('消息回执：om_retry'))
})

test('a test result without a receipt never displays success', async t => {
  const app = await mount(t, { config: { appId: 'cli_a1b2c3d4e5f60718', allowedOpenIds: ['ou_1234abcd'] }, routes: { 'message/test': () => ({}) } })
  await click(button(app, '发送测试消息'))
  assert.ok(text(app.root).includes('未取得消息回执'))
  assert.ok(!text(app.root).includes('飞书已接收'))
})


test('permission choices use only DSH default options and save as a partial patch', async t => {
  const app = await mount(t, { routes: { describe: (_body, config) => ({ ...snapshot(config), permissions: {
    available: true, defaultOptions: [{ value: 'workspace-write', name: 'Workspace' }], options: [{ value: 'auto', name: 'Auto' }],
  } }) } })
  const mode = field(app, '飞书新建会话权限模式')
  assert.equal(mode.props.value, '')
  assert.deepEqual(mode.findAllByType('option').map(option => option.props.value), ['', 'workspace-write'])
  await change(mode, 'workspace-write')
  await click(button(app, '保存设置'))
  assert.deepEqual(app.requests.find(request => request.name === 'save').body, { defaultPermissionMode: 'workspace-write' })
})

test('save waits for both revision and new instance before announcing application', async t => {
  let reads = 0
  const app = await mount(t, { routes: {
    save: (body, config) => {
      Object.assign(config, body)
      return { revision: 'new-revision', previousInstanceId: 'old-instance', changed: true }
    },
    describe: (_body, config) => ({ ...snapshot(config), application: ++reads < 3
      ? { revision: 'new-revision', instanceId: 'old-instance' }
      : { revision: 'new-revision', instanceId: 'new-instance' } }),
  } })
  await change(field(app, '允许访问的工作目录'), '/projects/applied')
  await click(button(app, '保存设置'))
  assert.equal(reads, 3)
  assert.ok(text(app.root).includes('设置已保存并重载生效'))
  assert.equal(button(app, '保存设置').props.disabled, false)
})

test('read-back timeout retains draft and retry verifies the original save without another mutation', async t => {
  let ready = false
  const app = await mount(t, { routes: {
    save: (body, config) => {
      Object.assign(config, body)
      return { revision: 'revision-2', previousInstanceId: 'old', changed: true }
    },
    describe: (_body, config) => ({ ...snapshot(config), application: ready
      ? { revision: 'revision-2', instanceId: 'new' }
      : { revision: 'revision-1', instanceId: 'old' } }),
  } })
  await change(field(app, '允许访问的工作目录'), '/projects/pending')
  await click(button(app, '保存设置'))
  assert.ok(text(app.root).includes('设置已保存，生效待验证'))
  assert.ok(!text(app.root).includes('设置已保存并重载生效'))
  assert.equal(button(app, '保存设置').props.disabled, true)
  assert.equal(field(app, '允许访问的工作目录').props.value, '/projects/pending')
  ready = true
  await click(button(app, '重试'))
  assert.ok(text(app.root).includes('设置已保存并重载生效'))
  assert.equal(app.requests.filter(request => request.name === 'save').length, 1)
})


test('an identical saved configuration can verify the current instance without claiming a reload', async t => {
  const app = await mount(t, { routes: {
    save: (body, config) => {
      Object.assign(config, body)
      return { revision: 'same-revision', previousInstanceId: 'same-instance', changed: false }
    },
    describe: (_body, config) => ({ ...snapshot(config), application: { revision: 'same-revision', instanceId: 'same-instance' } }),
  } })
  await change(field(app, '允许访问的工作目录'), '')
  await click(button(app, '保存设置'))
  assert.ok(text(app.root).includes('设置与当前运行配置一致，已确认生效'))
  assert.ok(!text(app.root).includes('已保存并重载生效'))
  assert.equal(button(app, '保存设置').props.disabled, false)
})

test('saved credentials expose the identity authorization button and send the saved app target', async t => {
  const appId = 'cli_0123456789abcdef'
  const calls = []
  const app = await mount(t, { config: { appId, domain: 'feishu', enabled: true, allowedOpenIds: ['ou_existing'] }, routes: {
    'scan/start': body => {
      calls.push(body)
      return { state: 'waiting', purpose: 'user', appId, domain: 'feishu', sessionId: 'user-qr-1', expireIn: 600, url: 'https://accounts.feishu.cn/mock', svg: '<svg/>' }
    },
  } })
  const start = button(app, '扫码授权自己')
  assert.ok(start)
  assert.equal(start.props.disabled, false)
  await click(start)
  assert.deepEqual(calls, [{ domain: 'feishu', purpose: 'user', appId }])
  assert.equal(app.scanIntervals.size, 1)
  assert.ok(text(app.root).includes('等待扫码'))
})

test('identity binding verifies the durable receipt, clears only its allowlist draft, and keeps directory edits', async t => {
  const appId = 'cli_0123456789abcdef'
  const app = await mount(t, { config: { appId, domain: 'feishu', enabled: true, allowedOpenIds: ['ou_existing'] }, routes: {
    'scan/start': () => ({ state: 'waiting', purpose: 'user', appId, domain: 'feishu', sessionId: 'user-qr-2', expireIn: 600, url: 'https://accounts.feishu.cn/mock', svg: '<svg/>' }),
    'scan/status': (_body, config) => {
      Object.assign(config, { allowedOpenIds: ['ou_existing', 'ou_abcd1234'], lastUserBinding: { scanId: 'user-qr-2', openId: 'ou_abcd1234' } })
      return { state: 'bound', purpose: 'user', appId, domain: 'feishu', sessionId: 'user-qr-2', receipt: { revision: 'identity-revision', previousInstanceId: 'old', changed: true } }
    },
    describe: (_body, config) => ({ ...snapshot(config), application: { revision: 'identity-revision', instanceId: 'new' } }),
  } })
  await change(field(app, '允许访问的工作目录'), '/projects/keep-local')
  const userStart = button(app, '扫码授权自己')
  assert.equal(userStart.props.disabled, false, JSON.stringify({ config: app.config, button: userStart.props }))
  await click(userStart)
  await app.poll()
  assert.equal(app.scanIntervals.size, 0)
  assert.ok(text(app.root).includes('本次扫码用户已授权'))
  assert.equal(field(app, '允许使用的用户 open_id').props.value, 'ou_existing\nou_abcd1234')
  assert.equal(field(app, '允许访问的工作目录').props.value, '/projects/keep-local')
  assert.ok(!text(app.root).includes('未确认本次扫码授权'))
})

test('identity binding remains unconfirmed when another session or a wrong durable receipt is returned', async t => {
  const appId = 'cli_0123456789abcdef'
  for (const mode of ['session', 'receipt']) {
    const app = await mount(t, { config: { appId, domain: 'feishu', enabled: true, allowedOpenIds: ['ou_existing'] }, routes: {
      'scan/start': () => ({ state: 'waiting', purpose: 'user', appId, domain: 'feishu', sessionId: `user-qr-${mode}`, expireIn: 600, url: 'https://accounts.feishu.cn/mock', svg: '<svg/>' }),
      'scan/status': (_body, config) => {
        Object.assign(config, { allowedOpenIds: ['ou_existing', 'ou_abcd1234'],
          appId: mode === 'receipt' ? 'cli_fedcba9876543210' : appId,
          lastUserBinding: { scanId: mode === 'session' ? 'other-scan' : `user-qr-${mode}`, openId: 'ou_abcd1234' } })
        return { state: 'bound', purpose: 'user', appId: mode === 'receipt' ? 'cli_fedcba9876543210' : appId, domain: 'feishu', sessionId: `user-qr-${mode}`, receipt: { revision: 'identity-revision', previousInstanceId: 'old', changed: true } }
      },
      describe: (_body, config) => ({ ...snapshot(config), application: { revision: 'identity-revision', instanceId: 'new' } }),
    } })
    await click(button(app, '扫码授权自己'))
    await app.poll()
    assert.ok(text(app.root).includes('未确认本次扫码授权'))
    assert.equal(app.scanIntervals.size, 0)
  }
})

test('identity authorization is disabled while credentials or allowlist drafts are unsaved', async t => {
  const empty = await mount(t)
  assert.equal(button(empty, '扫码授权自己').props.disabled, true)
  await change(field(empty, 'App ID'), 'cli_0123456789abcdef')
  assert.equal(button(empty, '扫码授权自己').props.disabled, true)
  const saved = await mount(t, { config: { appId: 'cli_0123456789abcdef', domain: 'feishu', enabled: true, allowedOpenIds: ['ou_existing'] } })
  await change(field(saved, '允许使用的用户 open_id'), 'ou_changed')
  assert.equal(button(saved, '扫码授权自己').props.disabled, true)
})

test('a saving identity scan keeps polling and cannot be cancelled from the QR panel', async t => {
  const appId = 'cli_0123456789abcdef'
  const app = await mount(t, { config: { appId, domain: 'feishu', enabled: true, allowedOpenIds: ['ou_existing'] }, routes: {
    'scan/start': () => ({ state: 'waiting', purpose: 'user', appId, domain: 'feishu', sessionId: 'user-saving', expireIn: 600, url: 'https://accounts.feishu.cn/mock', svg: '<svg/>' }),
    'scan/status': () => ({ state: 'saving', purpose: 'user', appId, domain: 'feishu', sessionId: 'user-saving' }),
  } })
  await click(button(app, '扫码授权自己'))
  await app.poll(2000)
  assert.equal(app.scanIntervals.size, 1)
  assert.ok(button(app, '取消').props.disabled)
  assert.ok(text(app.root).includes('正在核对身份并保存授权'))
})

test('unmount disposes both the user scan poller and its in-flight status timer', async t => {
  const appId = 'cli_0123456789abcdef'
  const app = await mount(t, { config: { appId, domain: 'feishu', enabled: true, allowedOpenIds: ['ou_existing'] }, routes: {
    'scan/start': () => ({ state: 'waiting', purpose: 'user', appId, domain: 'feishu', sessionId: 'user-unmount', expireIn: 600, url: 'https://accounts.feishu.cn/mock', svg: '<svg/>' }),
  } })
  await click(button(app, '扫码授权自己'))
  assert.equal(app.scanIntervals.size, 1)
  await app.navigateAwayAndBack()
  assert.equal(app.scanIntervals.size, 0)
})
