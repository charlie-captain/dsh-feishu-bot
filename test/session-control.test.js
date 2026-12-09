import test from 'node:test'
import assert from 'node:assert/strict'

import { FeishuSessionControl } from '../lib/session-control.js'
import { InputError } from '../lib/security.js'
import { PAGE_SIZE } from '../lib/cards.js'

const SESSION = 'sess-111111'

const CATALOG = {
  default: { provider: 'deepseek', model: 'deepseek-chat' },
  routableProviders: ['deepseek'],
  groups: [
    {
      id: 'deepseek',
      name: 'DeepSeek',
      models: [
        { id: 'deepseek-chat', name: 'DeepSeek Chat', description: '通用对话' },
        {
          id: 'deepseek-reasoner',
          name: 'DeepSeek Reasoner',
          reasoning: { efforts: [{ id: 'low', name: '低' }, { id: 'high', name: '高' }], defaultEffort: 'high' }
        }
      ]
    },
    { id: 'offline', name: 'Offline Provider', models: [{ id: 'offline-model', name: 'Offline Model' }] }
  ],
  failures: [{ id: 'broken', name: 'Broken Provider', message: 'connect ECONNREFUSED 127.0.0.1:1 keyword=sk-secret' }]
}

const PRESETS = [
  { id: 'coder', name: 'Coder', description: '偏重代码' },
  { id: 'review', name: 'Review' },
  { id: 'broken-one', name: 'Broken', broken: '缺少模型配置' },
  { id: 'baseline', name: '默认', isDefault: true }
]

function manyModels(count) {
  const models = Array.from({ length: count }, (unused, index) => ({ id: `model-${index}`, name: `Model ${index}` }))
  return {
    default: { provider: 'deepseek', model: 'model-0' },
    routableProviders: ['deepseek'],
    groups: [{ id: 'deepseek', name: 'DeepSeek', models }],
    failures: []
  }
}

function fixture(options = {}) {
  const calls = {
    respond: [],
    saveBinding: [],
    modelCatalog: 0,
    selectModel: [],
    resolveAgent: [],
    find: [],
    execute: [],
    set: [],
    requireSession: [],
    agentsGet: []
  }
  const state = {
    catalog: options.catalog ?? CATALOG,
    current: options.current ?? { provider: 'deepseek', model: 'deepseek-chat' },
    presets: options.presets ?? PRESETS,
    planState: options.planState ?? { active: false },
    planResult: options.planResult ?? 'committed',
    execution: 'execution' in options ? options.execution : { commandId: 'c1', result: { kind: 'success', text: '已压缩 12 条消息' } },
    command: 'command' in options ? options.command : { id: 'compact', name: 'compact' },
    agentResult: options.agentResult,
    hooks: options.hooks ?? {}
  }
  const agent = { id: 'agent-1', model: { current: () => state.current } }
  const all = {
    sessionController: {
      async modelCatalog() {
        calls.modelCatalog += 1
        if (state.hooks.catalog) await state.hooks.catalog()
        return state.catalog
      },
      async selectModel(request) {
        calls.selectModel.push(request)
        if (state.hooks.select) await state.hooks.select(request)
        return { selected: { provider: request.provider, model: request.model } }
      },
      async resolveAgent(sessionId) {
        calls.resolveAgent.push(sessionId)
        if (state.hooks.resolveAgent) await state.hooks.resolveAgent(sessionId)
        return state.agentResult ?? { agent }
      }
    },
    agents: {
      get(sessionId) {
        calls.agentsGet.push(sessionId)
        return agent
      }
    },
    agentPresets: {
      async list() {
        return state.presets
      }
    },
    planMode: {
      get() {
        return state.planState
      },
      set(one, active) {
        calls.set.push([one, active])
        return state.planResult
      }
    },
    commands: {
      find(one, name) {
        calls.find.push(name)
        return state.command
      },
      async execute(one, line, attachments, signal) {
        calls.execute.push({ line, attachments, signal })
        if (state.hooks.execute) await state.hooks.execute()
        return state.execution
      }
    }
  }
  const services = {}
  for (const name of options.services ?? ['sessionController', 'agents', 'agentPresets', 'planMode', 'commands']) {
    services[name] = all[name]
  }
  const bridge = {
    ctx: { get: name => services[name] },
    config: { allowedOpenIds: ['owner'], allowedChatIds: [], maxReplyChars: 6000 },
    now: () => 0,
    abort: new AbortController(),
    closed: false,
    closing: false,
    inbox: new Map(),
    canonicalTarget: value => value,
    quotedSession: value => options.quoted ?? '',
    async resolveSession(selector) {
      return options.resolved ?? selector
    },
    async requireSession(sessionId) {
      calls.requireSession.push(sessionId)
      if (state.hooks.require) await state.hooks.require(sessionId)
    },
    async respond(value, text, extra = {}) {
      calls.respond.push({ item: value, text, ...extra })
      return { messageId: 'om_out' }
    },
    async saveBinding(next) {
      calls.saveBinding.push(next)
      return next
    }
  }
  const item = {
    id: 'om_in',
    userId: 'owner',
    chatId: 'chat',
    chatType: 'p2p',
    text: '/dsh model',
    cardAction: options.cardAction ?? null
  }
  const binding = {
    chatId: 'chat',
    userId: 'owner',
    chatType: 'p2p',
    receiveId: 'chat',
    receiveIdType: 'chat_id',
    sessionId: SESSION,
    watched: [],
    notify: 'all',
    sessions: [SESSION],
    directories: ['/Users/charlie/dev'],
    updatedAt: 0,
    ...options.binding
  }
  return { controls: new FeishuSessionControl(bridge), bridge, item, binding, calls, state }
}

function buttonsOf(response) {
  return (response.cardOptions?.groups || []).flat()
}

function labelsOf(response) {
  return buttonsOf(response).map(button => button.label)
}

// ------------------------------------------------------------------ 模型

test('model：渲染当前模型、分页按钮与不可路由提示', async () => {
  const f = fixture()
  await f.controls.model(f.item, f.binding)
  assert.equal(f.calls.respond.length, 1)
  const [response] = f.calls.respond
  assert.equal(response.sessionId, SESSION)
  assert.match(response.text, /当前模型/)
  assert.match(response.text, /deepseek \/ deepseek-chat/)
  assert.match(response.text, /当前不可路由：Offline Provider（offline）/)
  assert.match(response.text, /目录读取部分失败：Broken Provider/)
  // 只保留 provider 名与一句话，不回显 SDK 原文
  assert.ok(!response.text.includes('ECONNREFUSED'))
  assert.ok(!response.text.includes('sk-secret'))
  const buttons = buttonsOf(response)
  assert.ok(buttons.every(button => button.name === 'model'))
  assert.deepEqual(
    buttons.filter(button => button.argument).map(button => button.argument),
    ['deepseek deepseek-chat', 'deepseek deepseek-reasoner']
  )
  assert.ok(buttons.some(button => button.label.includes('✓')))
})

test('model：分页按 PAGE_SIZE 切分并提供上一页/下一页', async () => {
  const f = fixture({ catalog: manyModels(8) })
  await f.controls.model(f.item, f.binding, '', 0)
  const first = f.calls.respond.at(-1)
  const firstButtons = buttonsOf(first)
  assert.equal(firstButtons.filter(button => button.name === 'model' && button.argument).length, PAGE_SIZE)
  assert.ok(firstButtons.some(button => button.label === '下一页' && button.page === 1))
  assert.ok(!firstButtons.some(button => button.label === '上一页'))
  await f.controls.model(f.item, f.binding, '', 1)
  const second = f.calls.respond.at(-1)
  const secondButtons = buttonsOf(second)
  assert.equal(secondButtons.filter(button => button.name === 'model' && button.argument).length, 8 - PAGE_SIZE)
  assert.ok(secondButtons.some(button => button.label === '上一页' && button.page === 0))
  assert.match(second.text, /第 2\/2 页/)
})

test('model：非法模型被拒绝且不调用 selectModel', async () => {
  const f = fixture()
  await assert.rejects(f.controls.model(f.item, f.binding, 'deepseek ghost'), /模型不在当前可用目录中/)
  assert.equal(f.calls.selectModel.length, 0)
  assert.equal(f.calls.respond.length, 0)
})

test('model：非路由提供方被拒绝', async () => {
  const f = fixture()
  await assert.rejects(f.controls.model(f.item, f.binding, 'offline offline-model'), /无法路由到提供方/)
  assert.equal(f.calls.selectModel.length, 0)
})

test('model：参数过多给出用法', async () => {
  const f = fixture()
  await assert.rejects(f.controls.model(f.item, f.binding, 'deepseek deepseek-chat low extra'), /用法：\/dsh model/)
})

test('model：selectModel 参数精确并使用 defaultEffort 回退', async () => {
  const f = fixture()
  await f.controls.model(f.item, f.binding, 'deepseek deepseek-reasoner')
  assert.deepEqual(f.calls.selectModel[0], {
    sessionId: SESSION,
    provider: 'deepseek',
    model: 'deepseek-reasoner',
    reasoningEffort: 'high'
  })
  const [response] = f.calls.respond
  assert.match(response.text, /只影响该会话的下一步/)
  assert.match(response.text, /正在执行的一步保持原路由/)
  assert.match(response.text, /默认值/)
})

test('model：显式推理强度原样传递', async () => {
  const f = fixture()
  await f.controls.model(f.item, f.binding, 'deepseek deepseek-reasoner low')
  assert.equal(f.calls.selectModel[0].reasoningEffort, 'low')
  assert.match(f.calls.respond[0].text, /推理强度：低（low）/)
})

test('model：无推理强度的模型拒绝 effort 参数', async () => {
  const f = fixture()
  await assert.rejects(f.controls.model(f.item, f.binding, 'deepseek deepseek-chat high'), /没有可选推理强度/)
  assert.equal(f.calls.selectModel.length, 0)
})

test('model：目录读取期间撤权后拒绝切换', async () => {
  const f = fixture()
  f.state.hooks.catalog = async () => {
    f.bridge.config.allowedOpenIds = []
  }
  await assert.rejects(f.controls.model(f.item, f.binding, 'deepseek deepseek-chat'), /不再有权控制/)
  assert.equal(f.calls.selectModel.length, 0)
  assert.equal(f.calls.respond.length, 0)
})

test('model：切换期间撤权则不回执成功', async () => {
  const f = fixture()
  f.state.hooks.select = async () => {
    f.bridge.closing = true
  }
  await assert.rejects(f.controls.model(f.item, f.binding, 'deepseek deepseek-chat'), /正在重连或停止/)
  assert.equal(f.calls.selectModel.length, 1)
  assert.equal(f.calls.respond.length, 0)
})

test('model：卡片按钮的会话已变化时提示重新打开面板', async () => {
  const f = fixture({ cardAction: { name: 'model', sessionId: 'sess-other', argument: 'deepseek deepseek-chat' } })
  await assert.rejects(f.controls.model(f.item, f.binding, 'deepseek deepseek-chat'), /当前选择的对话已变化/)
  assert.equal(f.calls.selectModel.length, 0)
})

test('model：服务缺失时抛 InputError 而不是 TypeError', async () => {
  const f = fixture({ services: ['agents'] })
  const error = await f.controls.model(f.item, f.binding).then(
    () => null,
    reason => reason
  )
  assert.ok(error instanceof InputError)
  assert.match(error.message, /暂未就绪/)
  assert.equal(f.calls.respond.length, 0)
})

test('model：目录为空时抛 InputError', async () => {
  const f = fixture()
  f.state.catalog = null
  await assert.rejects(f.controls.model(f.item, f.binding), /模型目录暂未就绪/)
})

// -------------------------------------------------------------- 推理强度

const REASONER = { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'low' }

test('effort：列出强度并标记当前项', async () => {
  const f = fixture({ current: REASONER })
  await f.controls.effort(f.item, f.binding)
  const [response] = f.calls.respond
  assert.match(response.text, /当前推理强度：低（low）/)
  assert.match(response.text, /可选推理强度/)
  const buttons = buttonsOf(response)
  assert.deepEqual(
    buttons.filter(button => button.name === 'effort' && button.argument && button.argument !== 'auto').map(button => button.argument),
    ['low', 'high']
  )
  assert.ok(buttons.some(button => button.label === '✓ 低'))
  assert.ok(buttons.some(button => button.argument === 'auto' && button.label === '使用默认'))
})

test('effort：设置写入 reasoningEffort', async () => {
  const f = fixture({ current: REASONER })
  await f.controls.effort(f.item, f.binding, 'high')
  assert.deepEqual(f.calls.selectModel[0], {
    sessionId: SESSION,
    provider: 'deepseek',
    model: 'deepseek-reasoner',
    reasoningEffort: 'high'
  })
  assert.match(f.calls.respond[0].text, /已选择推理强度：高（high）/)
})

test('effort：auto 清空且不带 reasoningEffort', async () => {
  const f = fixture({ current: REASONER })
  await f.controls.effort(f.item, f.binding, 'auto')
  assert.deepEqual(f.calls.selectModel[0], {
    sessionId: SESSION,
    provider: 'deepseek',
    model: 'deepseek-reasoner'
  })
  assert.match(f.calls.respond[0].text, /已清空推理强度/)
})

test('effort：非法强度被拒绝', async () => {
  const f = fixture({ current: REASONER })
  await assert.rejects(f.controls.effort(f.item, f.binding, 'turbo'), /不在当前模型的选项内/)
  assert.equal(f.calls.selectModel.length, 0)
})

test('effort：模型没有可选强度时说明', async () => {
  const f = fixture({ current: { provider: 'deepseek', model: 'deepseek-chat' } })
  await f.controls.effort(f.item, f.binding)
  assert.match(f.calls.respond[0].text, /没有可选推理强度/)
  await assert.rejects(f.controls.effort(f.item, f.binding, 'high'), /没有可选推理强度/)
})

test('effort：取不到当前模型时提示', async () => {
  const f = fixture()
  f.state.current = undefined
  await assert.rejects(f.controls.effort(f.item, f.binding), /尚未读取到该对话的当前模型/)
})

// -------------------------------------------------------------------- 预设

test('preset：列出预设并把 broken 标为不可用', async () => {
  const f = fixture()
  await f.controls.preset(f.item, f.binding)
  const [response] = f.calls.respond
  assert.match(response.text, /新建会话预设/)
  assert.match(response.text, /DSH 默认/)
  assert.match(response.text, /不可用：缺少模型配置/)
  assert.match(response.text, /只影响之后用 \/dsh new 新建的会话/)
  const buttons = buttonsOf(response)
  assert.deepEqual(
    buttons.filter(button => button.name === 'preset' && button.argument).map(button => button.argument),
    ['coder', 'review', 'baseline', 'default']
  )
  assert.ok(!buttons.some(button => button.argument === 'broken-one'))
  // 'default' 是保留字：清空回 DSH 默认，不与同名预设冲突
  assert.equal(buttons.filter(button => button.argument === 'default').length, 1)
})

test('preset：设置写入 newPreset 并保留其他字段', async () => {
  const f = fixture()
  await f.controls.preset(f.item, f.binding, 'review')
  assert.equal(f.calls.saveBinding.length, 1)
  const saved = f.calls.saveBinding[0]
  assert.equal(saved.newPreset, 'review')
  assert.equal(saved.sessionId, SESSION)
  assert.deepEqual(saved.sessions, [SESSION])
  assert.deepEqual(saved.directories, ['/Users/charlie/dev'])
  assert.match(f.calls.respond[0].text, /已有会话不变/)
})

test('preset：default 清空为 DSH 默认', async () => {
  const f = fixture({ binding: { newPreset: 'coder' } })
  await f.controls.preset(f.item, f.binding, 'default')
  assert.equal(f.calls.saveBinding[0].newPreset, '')
  assert.match(f.calls.respond[0].text, /DSH 默认/)
})

test('preset：未知 id 被拒绝', async () => {
  const f = fixture()
  await assert.rejects(f.controls.preset(f.item, f.binding, 'ghost'), /不存在或已被删除/)
  assert.equal(f.calls.saveBinding.length, 0)
})

test('preset：broken 预设被拒绝', async () => {
  const f = fixture()
  await assert.rejects(f.controls.preset(f.item, f.binding, 'broken-one'), /当前不可用/)
  assert.equal(f.calls.saveBinding.length, 0)
})

test('preset：没有绑定会话时也能读取与设置', async () => {
  const f = fixture({ binding: { sessionId: null, sessions: [] } })
  await f.controls.preset(f.item, f.binding)
  assert.equal(f.calls.requireSession.length, 0)
  assert.equal(f.calls.respond[0].sessionId, undefined)
  await f.controls.preset(f.item, f.binding, 'coder')
  assert.equal(f.calls.saveBinding[0].newPreset, 'coder')
})

test('preset：服务缺失时抛 InputError', async () => {
  const f = fixture({ services: ['sessionController', 'agents'] })
  const error = await f.controls.preset(f.item, f.binding).then(
    () => null,
    reason => reason
  )
  assert.ok(error instanceof InputError)
  assert.match(error.message, /预设服务暂未就绪/)
})

test('preset：设置期间撤权则不写绑定', async () => {
  const f = fixture()
  const originalSave = f.bridge.saveBinding
  f.bridge.saveBinding = async next => {
    f.bridge.config.allowedOpenIds = []
    return originalSave(next)
  }
  await assert.rejects(f.controls.preset(f.item, f.binding, 'review'), /不再有权控制/)
  assert.equal(f.calls.respond.length, 0)
})

// ---------------------------------------------------------------- 计划模式

test('plan：显示当前状态与用法', async () => {
  const f = fixture()
  await f.controls.plan(f.item, f.binding)
  const [response] = f.calls.respond
  assert.match(response.text, /当前状态：关闭/)
  assert.match(response.text, /\/dsh plan on\|off/)
  assert.equal(f.calls.set.length, 0)
})

test('plan：pending 时说明排队', async () => {
  const f = fixture({ planState: { active: false, pending: true } })
  await f.controls.plan(f.item, f.binding)
  assert.match(f.calls.respond[0].text, /排队中/)
})

test('plan：开启写入 true 且回执 committed', async () => {
  const f = fixture()
  await f.controls.plan(f.item, f.binding, 'on')
  assert.equal(f.calls.set.length, 1)
  assert.equal(f.calls.set[0][1], true)
  assert.equal(f.calls.set[0][0].id, 'agent-1')
  assert.match(f.calls.respond[0].text, /计划模式已开启/)
})

test('plan：off / false 都写入 false', async () => {
  for (const argument of ['off', 'false']) {
    const f = fixture()
    await f.controls.plan(f.item, f.binding, argument)
    assert.equal(f.calls.set[0][1], false)
    assert.match(f.calls.respond[0].text, /计划模式已关闭/)
  }
})

test('plan：四种返回值各有中文解释', async () => {
  const expectations = {
    committed: /已开启/,
    queued: /将在下一步开启/,
    cancelled: /已取消之前排队的相反选择/,
    noop: /已经是开启状态，无需改动/
  }
  for (const [planResult, pattern] of Object.entries(expectations)) {
    const f = fixture({ planResult })
    await f.controls.plan(f.item, f.binding, 'on')
    assert.match(f.calls.respond[0].text, pattern)
  }
})

test('plan：未知返回值给出提示', async () => {
  const f = fixture({ planResult: 'weird' })
  await assert.rejects(f.controls.plan(f.item, f.binding, 'on'), /未生效/)
})

test('plan：非法参数给出用法', async () => {
  const f = fixture()
  await assert.rejects(f.controls.plan(f.item, f.binding, 'maybe'), /用法：\/dsh plan on\|off/)
  assert.equal(f.calls.set.length, 0)
})

test('plan：对话未挂载时提示打开对话', async () => {
  const f = fixture({ agentResult: { error: { code: 'session/not-found' } } })
  await assert.rejects(f.controls.plan(f.item, f.binding, 'on'), /当前未挂载，无法切换计划模式/)
  assert.equal(f.calls.set.length, 0)
})

test('plan：服务缺失时抛 InputError', async () => {
  const f = fixture({ services: ['sessionController', 'agents'] })
  const error = await f.controls.plan(f.item, f.binding).then(
    () => null,
    reason => reason
  )
  assert.ok(error instanceof InputError)
  assert.match(error.message, /计划模式服务暂未就绪/)
})

// -------------------------------------------------------------------- 压缩

test('compact：执行命令并回执后端文本', async () => {
  const f = fixture()
  await f.controls.compact(f.item, f.binding)
  assert.equal(f.calls.find[0], 'compact')
  assert.equal(f.calls.execute.length, 1)
  assert.equal(f.calls.execute[0].line, '/compact')
  assert.deepEqual(f.calls.execute[0].attachments, [])
  assert.equal(f.calls.execute[0].signal, f.bridge.abort.signal)
  const [response] = f.calls.respond
  assert.match(response.text, /已压缩 12 条消息/)
  assert.match(response.text, /期间新消息会排队/)
  assert.ok(!response.text.includes('零模型成本'))
})

test('compact：成功但无文本时给默认文案', async () => {
  const f = fixture({ execution: { commandId: 'c1', result: { kind: 'success' } } })
  await f.controls.compact(f.item, f.binding)
  assert.match(f.calls.respond[0].text, /压缩完成/)
})

test('compact：result.kind 为 error 时抛 InputError', async () => {
  const f = fixture({ execution: { commandId: 'c1', result: { kind: 'error', text: '上下文尚短，无需压缩。' } } })
  await assert.rejects(f.controls.compact(f.item, f.binding), /上下文尚短/)
  assert.equal(f.calls.respond.length, 0)
})

test('compact：命令未挂载时提示', async () => {
  const f = fixture({ command: null })
  await assert.rejects(f.controls.compact(f.item, f.binding), /未挂载 \/compact 命令/)
  assert.equal(f.calls.execute.length, 0)
})

test('compact：execute 返回 undefined 时提示重试', async () => {
  const f = fixture({ execution: null })
  await assert.rejects(f.controls.compact(f.item, f.binding), /没有返回结果/)
})

test('compact：命令服务缺失时抛 InputError', async () => {
  const f = fixture({ services: ['sessionController', 'agents'] })
  const error = await f.controls.compact(f.item, f.binding).then(
    () => null,
    reason => reason
  )
  assert.ok(error instanceof InputError)
  assert.match(error.message, /命令服务暂未就绪/)
})

test('compact：执行期间撤权则不回执', async () => {
  const f = fixture()
  f.state.hooks.execute = async () => {
    f.bridge.abort.abort()
  }
  await assert.rejects(f.controls.compact(f.item, f.binding), /正在重连或停止/)
  assert.equal(f.calls.respond.length, 0)
})

// ------------------------------------------------------------ 卡片契约

test('卡片按钮都带 sessionId 且不出现全局菜单', async () => {
  const f = fixture({ current: REASONER })
  await f.controls.model(f.item, f.binding)
  await f.controls.effort(f.item, f.binding)
  await f.controls.preset(f.item, f.binding)
  const forbidden = ['切换对话', '新建对话', '通知设置', '权限模式', '历史任务']
  for (const response of f.calls.respond) {
    const buttons = buttonsOf(response)
    assert.ok(buttons.length > 0)
    for (const button of buttons) {
      assert.equal(button.sessionId, SESSION)
      assert.ok(!forbidden.some(word => button.label.includes(word)))
    }
    assert.ok(!forbidden.some(word => response.text.includes(word)))
  }
})

test('面板在卡片会话与绑定会话不同时统一拒绝', async () => {
  const stale = { name: 'model', sessionId: 'sess-stale', argument: 'deepseek deepseek-chat' }
  const f = fixture({ cardAction: stale })
  await assert.rejects(f.controls.model(f.item, f.binding), /当前选择的对话已变化/)
  await assert.rejects(f.controls.effort(f.item, f.binding), /当前选择的对话已变化/)
  await assert.rejects(f.controls.plan(f.item, f.binding, 'on'), /当前选择的对话已变化/)
  await assert.rejects(f.controls.compact(f.item, f.binding), /当前选择的对话已变化/)
})

test('未绑定会话时缺少目标给出提示', async () => {
  const f = fixture({ binding: { sessionId: null, sessions: [] } })
  await assert.rejects(f.controls.model(f.item, f.binding), /请先选择对话/)
  await assert.rejects(f.controls.compact(f.item, f.binding), /请先选择对话/)
})

test('引用消息优先于绑定会话作为目标', async () => {
  const f = fixture({ quoted: 'sess-quoted' })
  await f.controls.compact(f.item, f.binding)
  assert.equal(f.calls.requireSession[0], 'sess-quoted')
  assert.equal(f.calls.respond[0].sessionId, 'sess-quoted')
})
