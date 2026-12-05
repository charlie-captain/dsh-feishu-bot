import test from 'node:test'
import assert from 'node:assert/strict'
import * as lark from '@larksuiteoapi/node-sdk'
import { messageCard, taskCard, interactionCard, parseCardEvent, truncateMarkdown, NAVIGATION } from '../lib/cards.js'

const now = 1_800_000_000_000
const config = { appId: 'cli_test', maxMessageAgeMinutes: 30 }
const event = () => ({ schema: '2.0', header: {
  app_id: 'cli_test', event_type: 'card.action.trigger', event_id: 'evt_card_1', create_time: String(now),
}, event: { operator: { open_id: 'ou_owner' }, context: { open_message_id: 'om_card', open_chat_id: 'oc_chat' },
  action: { value: { dsh_action: 'opaque_action_id' } }, token: 'callback_token' } })

test('cards use native buttons with only opaque action ids and stable server mappings', () => {
  const first = messageCard('card', { groups: [[{ label: '选择', name: 'use', argument: 'session-123' }]] })
  const second = messageCard('card', { groups: [[{ label: '选择', name: 'use', argument: 'session-123' }]] })
  assert.deepEqual(first, second)
  assert.equal(first.card.config.update_multi, true)
  assert.equal(first.card.config.enable_forward, false)
  assert.equal(first.card.schema, '2.0')
  const button = first.card.body.elements.find(element => element.tag === 'column_set').columns[0].elements[0]
  const behavior = button.behaviors[0]
  assert.equal(behavior.type, 'callback')
  assert.deepEqual(Object.keys(behavior.value), ['dsh_action'])
  assert.deepEqual(first.actions[behavior.value.dsh_action], { name: 'use', argument: 'session-123' })
  assert.doesNotMatch(JSON.stringify(behavior.value), /session-123|\/dsh/)
  assert.equal(first.card.body.elements.some(element => ['action', 'div', 'note'].includes(element.tag)), false)
})

test('the explicit control panel exposes a visible model settings button', () => {
  const panel = messageCard('home', { groups: [NAVIGATION] })
  const rows = panel.card.body.elements.filter(element => element.tag === 'column_set')
  const buttons = rows.flatMap(row => row.columns.flatMap(column => column.elements))
  const model = buttons.find(button => button.text.content === '模型设置')
  assert.ok(model)
  assert.deepEqual(panel.actions[model.behaviors[0].value.dsh_action], { name: 'model', argument: '' })
  assert.equal(buttons.length, NAVIGATION.length)
})

test('ordinary messages and every task phase omit fixed menu buttons', () => {
  const reply = messageCard('reply', { text: '已选择对话，直接发送任务即可。' })
  assert.deepEqual(reply.actions, {})
  assert.deepEqual(reply.card.body.elements.map(element => element.tag), ['markdown'])
  for (const phase of ['queued', 'thinking', 'tool', 'approval', 'completed', 'error', 'aborted', 'blocked', 'max-tokens']) {
    const task = taskCard(`task-${phase}`, 'session-123', {
      phase, title: '当前对话', cwd: '/tmp/project', startedAt: now, updatedAt: now,
      result: phase === 'completed' ? '**任务结果**' : '',
    }, 1000)
    assert.deepEqual(Object.values(task.actions).map(action => action.name), ['queued', 'thinking', 'tool', 'approval'].includes(phase) ? ['queue'] : [], phase)
    assert.ok(Object.values(task.actions).every(action => action.sessionId === 'session-123'), phase)
    assert.doesNotMatch(JSON.stringify(task.card), /继续这段对话|查看状态|切换对话|新建对话|通知设置/)
  }
})

test('task controls pin stop to one turn and completed results to one saved answer', () => {
  const live = { phase: 'thinking', title: 'work', cwd: '/project', turn: 8, startedAt: now, updatedAt: now }
  const active = Object.values(taskCard('fixed', 'session-original', live, 4000).actions)
  assert.deepEqual(active, [
    { name: 'stop', argument: '', sessionId: 'session-original', turn: 8 },
    { name: 'queue', argument: '', sessionId: 'session-original' },
  ])
  const terminal = Object.values(taskCard('fixed', 'session-original', { ...live, phase: 'completed', result: 'answer', resultId: 'exact-result' }, 4000).actions)
  assert.deepEqual(terminal, [
    { name: 'result', argument: 'exact-result', sessionId: 'session-original' },
    { name: 'result-download', argument: 'exact-result', sessionId: 'session-original' },
  ])
})

test('serialized UTF-8 card budget handles escaping, controls and emoji', () => {
  for (const text of ['😀'.repeat(20_000), '\u0000'.repeat(20_000), '\\"'.repeat(20_000)]) {
    const { card, actions } = messageCard('long', { text, groups: [[{ label: '选择', name: 'use', argument: 'session-123' }]] })
    assert.ok(Buffer.byteLength(JSON.stringify(card)) <= 28_000)
    assert.match(card.body.elements[0].content, /内容已截断/)
    assert.ok(Object.keys(actions).length > 0)
    assert.equal(card.body.elements[0].content.includes('\ud83d\n'), false)
  }
})

test('task card shows phase, metadata and result without adding trace bodies', () => {
  const live = { phase: 'approval', title: 'A *title*', cwd: '/tmp/project', turn: 2, tools: 3, startedAt: now - 10_000, updatedAt: now,
    result: '', arguments: 'PRIVATE_ARGS', reasoning: 'PRIVATE_THOUGHT' }
  const waiting = taskCard('id', 'session-123', live, 1000)
  assert.equal(waiting.card.header.template, 'orange')
  assert.match(waiting.card.body.elements[0].content, /等待确认/)
  assert.match(waiting.card.body.elements[0].content, /10 秒/)
  assert.match(waiting.card.body.elements[0].content, /飞书权限确认卡或 DSH 的确认面板/)
  assert.doesNotMatch(JSON.stringify(waiting), /PRIVATE_ARGS|PRIVATE_THOUGHT/)
  const done = taskCard('id', 'session-123', { ...live, phase: 'completed', result: 'Visible result' }, 1000)
  assert.equal(done.card.header.template, 'green')
  assert.match(done.card.body.elements[0].content, /Visible result/)
})

test('task cards keep the session title above the latest task in every phase', () => {
  for (const phase of ['queued', 'thinking', 'tool', 'approval', 'completed', 'error', 'aborted', 'blocked', 'max-tokens']) {
    const live = { phase, sessionTitle: '项目 *对话*', title: '最新的 [任务]', cwd: '/project', startedAt: now, updatedAt: now }
    const { card } = taskCard(`titles-${phase}`, 'session-123', live, 2000)
    assert.ok(card.header.title.content.endsWith(' · 项目 *对话*'), phase)
    assert.doesNotMatch(card.header.title.content, /最新的/)
    assert.ok(card.body.elements[0].content.startsWith('**对话**　项目 \\*对话\\*\n**当前任务**　最新的 \\[任务\\]\n**状态**　'), phase)
  }
  const { card } = taskCard('legacy', 'session-123', {
    phase: 'thinking', sessionTitle: 'session-123', title: '旧记录中的任务', cwd: '/project', startedAt: now, updatedAt: now,
  }, 2000)
  assert.ok(card.header.title.content.endsWith(' · 未命名对话'))
  assert.ok(card.body.elements[0].content.startsWith('**对话**　未命名对话\n**当前任务**　旧记录中的任务\n'))
  assert.doesNotMatch(JSON.stringify(card), /session-123/)
  const anonymizedTask = taskCard('anonymized', 'session-123', {
    phase: 'thinking', sessionTitle: '项目对话', title: 'session-123', cwd: '/project', startedAt: now, updatedAt: now,
  }, 2000)
  assert.ok(anonymizedTask.card.body.elements[0].content.includes('**当前任务**　项目对话'))
  assert.doesNotMatch(JSON.stringify(anonymizedTask.card), /session-123/)
})

test('heartbeat time advances elapsed duration while preserving the age of real execution events', () => {
  const live = { phase: 'tool', title: 'long task', cwd: '/tmp/project', turn: 3, tools: 2, toolName: 'bash',
    startedAt: now - 90_000, updatedAt: now - 35_000, refreshedAt: now }
  const card = taskCard('heartbeat', 'session', live, 2000)
  const text = card.card.body.elements[0].content
  assert.match(text, /1 分 30 秒/)
  assert.match(text, /最近执行事件.*35 秒前/)
  assert.match(text, /当前工具.*bash/)
  assert.match(text, /第 3 轮.*2 次工具/)
  assert.match(card.card.body.elements[1].content, /每15秒检查刷新/)
  const done = taskCard('heartbeat', 'session', { ...live, phase: 'completed', result: 'finished' }, 2000)
  assert.match(done.card.body.elements[0].content, /55 秒/)
  assert.doesNotMatch(done.card.body.elements[0].content, /最近执行事件|1 分 30 秒/)
  assert.match(done.card.body.elements[1].content, /任务已结束/)
  assert.doesNotMatch(done.card.body.elements[1].content, /15秒/)
  const queued = taskCard('queued', 'session', { ...live, phase: 'queued' }, 2000)
  assert.match(queued.card.body.elements[1].content, /等待开始/)
  assert.doesNotMatch(queued.card.body.elements[1].content, /运行中每15秒/)
})

test('JSON 2.0 keeps Markdown headings, tables, lists, quotes, links and code intact', () => {
  const text = '# 标题\n\n**加粗** *斜体* ~~删除~~ `inline`\n\n- 列表\n\n> 引用\n\n[链接](https://example.com)\n\n| 列 A | 列 B |\n| --- | --- |\n| 甲 | 乙 |\n\n```javascript\nconsole.log("hello");\n```'
  const { card } = messageCard('markdown', { text, groups: [], note: 'plain *note*' })
  assert.deepEqual(card.body.elements[0], { tag: 'markdown', content: text })
  assert.equal(card.body.elements[1].text_size, 'notation')
  assert.equal(card.body.elements[1].content, 'plain \\*note\\*')
  const live = { phase: 'completed', cwd: '/tmp/example', startedAt: now, updatedAt: now, result: text }
  assert.ok(taskCard('task-markdown', 'session', live, 4000).card.body.elements[0].content.endsWith(text))
})

test('character and byte truncation close fenced code before the notice', () => {
  for (const fence of ['```', '~~~~', '`````']) {
    const text = `${fence}js\n${'😀 code line\n'.repeat(8000)}${fence}`
    const cut = truncateMarkdown(text, 300)
    assert.ok(Array.from(cut).length <= 300)
    assert.ok(cut.includes(`\n${fence}\n\n…`), fence)
    const { card } = messageCard('long-code', { text })
    assert.ok(Buffer.byteLength(JSON.stringify(card)) <= 28_000)
    assert.ok(card.body.elements[0].content.includes(`\n${fence}\n\n…`), fence)
    assert.equal(card.body.elements[0].content.includes('\ud83d\n'), false)
  }
  const complete = '```js\nconsole.log(1)\n```'
  assert.equal(truncateMarkdown(complete, 100), complete)
  assert.equal(truncateMarkdown('large', 0), '')
})

test('real SDK callback accepts microsecond headers without bypassing freshness or app checks', async () => {
  const raw = event()
  raw.header.create_time = String(now * 1000 + 999)
  let parsed
  const dispatcher = new lark.EventDispatcher({ loggerLevel: lark.LoggerLevel.fatal }).register({
    'card.action.trigger': data => { parsed = parseCardEvent(data, config, now) },
  })
  await dispatcher.invoke(raw, { needCheck: false })
  assert.deepEqual(parsed, parseCardEvent(event(), config, now))
  assert.deepEqual(parseCardEvent(raw, config, now), parsed)
  for (const time of [now - 30 * 60_000 - 1, now + 5 * 60_000 + 1]) {
    raw.header.create_time = String(time * 1000)
    assert.equal(parseCardEvent(raw, config, now), null)
  }
})

test('raw and real SDK-flattened callback enforce the same app and freshness checks', async () => {
  const raw = event()
  let flattened
  const dispatcher = new lark.EventDispatcher({ loggerLevel: lark.LoggerLevel.fatal }).register({
    'card.action.trigger': async data => { flattened = data },
  })
  await dispatcher.invoke(raw, { needCheck: false })
  assert.equal(flattened.header, undefined)
  assert.deepEqual(parseCardEvent(flattened, config, now), parseCardEvent(raw, config, now))
  for (const field of ['app_id', 'event_type', 'event_id', 'create_time']) {
    const bad = { ...flattened }
    delete bad[field]
    assert.equal(parseCardEvent(bad, config, now), null, field)
  }
  assert.equal(parseCardEvent({ ...flattened, app_id: 'other' }, config, now), null)
  assert.equal(parseCardEvent({ ...flattened, event_type: 'wrong' }, config, now), null)
  assert.equal(parseCardEvent({ ...flattened, create_time: String(now - 31 * 60_000) }, config, now), null)
  assert.equal(parseCardEvent({ ...flattened, create_time: String(now + 6 * 60_000) }, config, now), null)
  for (const value of [null, [], {}, '', '0x1234', 'NaN']) assert.equal(parseCardEvent({ ...flattened, create_time: value }, config, now), null)
  assert.ok(parseCardEvent({ ...flattened, create_time: String(now / 1000) }, config, now))
})

test('chat id is optional on callbacks but malformed supplied values are rejected', () => {
  const raw = event()
  delete raw.event.context.open_chat_id
  assert.equal(parseCardEvent(raw, config, now).chatId, undefined)
  raw.event.context.open_chat_id = 123
  assert.equal(parseCardEvent(raw, config, now), null)
  delete raw.event.context.open_chat_id
  raw.event.open_chat_id = 'oc_chat'
  assert.equal(parseCardEvent(raw, config, now).chatId, 'oc_chat')
})

const interaction = overrides => ({ kind: 'questions', sessionId: 'session_test', title: '当前任务', ...overrides })
const descendants = element => [element, ...(element.elements ?? []).flatMap(descendants), ...(element.columns ?? []).flatMap(descendants)]
const controls = presentation => presentation.card.body.elements.flatMap(descendants)

test('native approval interaction exposes exactly one-shot allow and cancel with opaque actions', () => {
  const request = interaction({ kind: 'approval', toolName: 'bash', reason: 'Write the requested build output.' })
  const card = interactionCard('permission-card', request)
  assert.deepEqual(interactionCard('permission-card', request), card)
  assert.equal(card.card.schema, '2.0')
  assert.equal(card.card.config.enable_forward, false)
  assert.equal(card.card.config.update_multi, true)
  const buttons = controls(card).filter(element => element.tag === 'button')
  assert.deepEqual(buttons.map(button => button.text.content), ['允许本次操作', '取消本次操作'])
  assert.deepEqual(Object.values(card.actions), [
    { name: 'respond', argument: 'allowed-once' }, { name: 'respond', argument: 'rejected' },
  ])
  assert.ok(buttons.every(button => Object.keys(button.behaviors[0].value).join() === 'dsh_action'))
  assert.doesNotMatch(JSON.stringify(buttons), /session_test|Write the requested|allowed-once|rejected/)
  assert.match(JSON.stringify(card.card), /Write the requested build output/)
  assert.equal(controls(card).some(element => ['form', 'input', 'select_static', 'multi_select_static'].includes(element.tag)), false)
})

test('approval cards escape the complete visible reason and tool name', () => {
  const presentation = interactionCard('escaped-permission', interaction({
    kind: 'approval', toolName: 'build_tool', reason: 'Write *output* to <directory>.\n[Label](https://example.com)',
  }))
  const copy = controls(presentation).filter(element => element.tag === 'markdown').map(element => element.content)
  assert.ok(copy.includes('**工具**　build\\_tool\n\nWrite \\*output\\* to \\<directory\\>.\n\\[Label\\](https://example.com)'))
})

test('permission questions preserve exact original option labels and offer no custom or skip route', () => {
  const options = [
    { label: '仅在本次运行使用', description: '只执行当前操作。' },
    { label: '保留当前权限' }, { label: '始终对这个目录允许' },
  ]
  const question = { id: 'perm', question: '是否授予目录访问？', detail: 'Scope: /workspace/output', options,
    intent: { kind: 'approval', approve: options[0].label, reject: options[1].label, always: options[2].label } }
  const presentation = interactionCard('scope-card', interaction({ questions: [question] }))
  const buttons = controls(presentation).filter(element => element.tag === 'button')
  assert.deepEqual(buttons.map(button => button.text.content), options.map(option => option.label))
  assert.deepEqual(Object.values(presentation.actions), options.map((_, index) => ({ name: 'respond', argument: `option:${index}` })))
  assert.equal(controls(presentation).some(element => ['form', 'input', 'select_static', 'multi_select_static'].includes(element.tag)), false)
  assert.doesNotMatch(JSON.stringify(presentation.actions), /skip|allowed-once|rejected/)
  assert.throws(() => interactionCard('invalid-scope', interaction({ questions: [{ ...question, multiSelect: true }] })), RangeError)
  assert.throws(() => interactionCard('invalid-scope', interaction({ questions: [{ ...question, options: [...options, { label: 'Other' }] }] })), RangeError)
  assert.throws(() => interactionCard('invalid-scope', interaction({ questions: [question, { id: 'extra', question: 'Extra?' }] })), RangeError)
})

test('native question form maps option indices while preserving copy, multiselect and custom fields', () => {
  const request = interaction({ questions: [
    { id: 'single', header: '格式', question: '选择输出格式', options: [{ label: '文档 (Recommended)', description: '包含 Markdown 表格。' }, { label: 'JSON' }] },
    { id: 'multi', question: '选择内容', multiSelect: true, options: [{ label: '日志' }, { label: '指标' }] },
    { id: 'text', question: '补充说明', detail: '# 完整背景\n\n请保留。' },
  ] })
  const presentation = interactionCard('questions-card', request)
  const form = presentation.card.body.elements.find(element => element.tag === 'form')
  const select = form.elements.find(element => element.name === 'q_0')
  const multi = form.elements.find(element => element.name === 'q_1')
  assert.equal(select.tag, 'select_static')
  assert.equal(multi.tag, 'multi_select_static')
  assert.deepEqual(select.options, request.questions[0].options.map((option, index) => ({ text: { tag: 'plain_text', content: option.label }, value: String(index) })))
  assert.equal(Object.hasOwn(select, 'initial_option'), false)
  assert.equal(Object.hasOwn(multi, 'initial_options'), false)
  assert.equal(Object.hasOwn(select, 'initial_index'), false)
  assert.equal(Object.hasOwn(select, 'selected_value'), false)
  assert.equal(Object.hasOwn(multi, 'selected_values'), false)
  assert.ok(form.elements.filter(element => ['input', 'select_static', 'multi_select_static'].includes(element.tag))
    .every(element => !Object.hasOwn(element, 'behaviors') && !Object.hasOwn(element, 'value') && !Object.hasOwn(element, 'default_value')))
  assert.equal(form.elements.some(element => element.tag === 'form'), false)
  assert.deepEqual(form.elements.filter(element => element.tag === 'input').map(input => input.name), ['q_0_custom', 'q_1_custom', 'q_2_custom'])
  assert.ok(form.elements.filter(element => element.tag === 'input').every(input => input.input_type === 'multiline_text' && input.rows === 3))
  const submit = form.elements.find(element => element.tag === 'button')
  assert.equal(submit.form_action_type, 'submit')
  assert.equal(Object.hasOwn(submit, 'action_type'), false)
  assert.deepEqual(presentation.actions[submit.behaviors[0].value.dsh_action], { name: 'respond', argument: 'submit' })
  assert.deepEqual(Object.values(presentation.actions).filter(action => action.argument === 'skip'), [{ name: 'respond', argument: 'skip' }])
  assert.match(JSON.stringify(presentation.card), /完整背景/)
  assert.match(JSON.stringify(presentation.card), /包含 Markdown 表格/)
  assert.doesNotMatch(JSON.stringify(submit.behaviors[0].value), /single|questions-card|submit/)
})

test('plan-review retains the complete plan and explicit options in the question form', () => {
  const plan = '# Migration plan\n\n1. Back up files.\n2. Apply the requested change.\n3. Run validation.'
  const question = { id: 'plan', question: 'Proceed with this plan?', detail: plan,
    options: [{ label: 'Proceed' }, { label: 'Discuss first' }], intent: { kind: 'plan-review', approve: 'Proceed' } }
  const presentation = interactionCard('plan-card', interaction({ questions: [question] }))
  assert.ok(controls(presentation).some(element => element.tag === 'markdown' && element.content.includes(plan)))
  assert.ok(controls(presentation).some(element => element.tag === 'input' && element.name === 'q_0_custom'))
  assert.ok(controls(presentation).some(element => element.tag === 'select_static'))
})

test('decision text and unsupported large forms fall back instead of truncating permission context', () => {
  const question = { id: 'plain', question: 'Choose', detail: 'x'.repeat(28_000), options: [{ label: 'A' }] }
  assert.throws(() => interactionCard('too-long', interaction({ questions: [question] })), RangeError)
  assert.throws(() => interactionCard('too-long', interaction({ kind: 'approval', reason: '😀'.repeat(8_000) })), RangeError)
  assert.throws(() => interactionCard('too-many-options', interaction({ questions: [{ ...question, detail: '', options: Array.from({ length: 101 }, (_, index) => ({ label: `Choice ${index}` })) }] })), RangeError)
  assert.throws(() => interactionCard('too-many-fields', interaction({ questions: Array.from({ length: 33 }, (_, index) => ({ id: `q${index}`, question: '?' })) })), RangeError)
  assert.throws(() => interactionCard('empty', interaction({ questions: [] })), RangeError)
  const longLabel = 'A'.repeat(101)
  assert.throws(() => interactionCard('long-permission-label', interaction({ questions: [{
    id: 'perm', question: 'Grant permission?', detail: 'Visible scope', options: [{ label: longLabel }, { label: 'Keep current' }],
    intent: { kind: 'approval', approve: longLabel, reject: 'Keep current' },
  }] })), RangeError)
})

test('card callback parses bounded native form answers without changing button-only callbacks', () => {
  const raw = event()
  const expected = parseCardEvent(raw, config, now)
  assert.equal(Object.hasOwn(expected, 'formValue'), false)
  raw.event.action.form_value = { q_0: '1', q_0_custom: '', q_1: ['0', '2'], q_1_custom: '细节' }
  assert.deepEqual(parseCardEvent(raw, config, now), { ...expected, formValue: raw.event.action.form_value })
  const nullPrototype = Object.assign(Object.create(null), { q_0: '0' })
  raw.event.action.form_value = nullPrototype
  assert.equal(parseCardEvent(raw, config, now).formValue, nullPrototype)
  raw.event.action.form_value = {}
  assert.deepEqual(parseCardEvent(raw, config, now).formValue, {})
})

test('real SDK preserves native form values and opaque action identity when flattening callbacks', async () => {
  const raw = event()
  raw.header.create_time = String(now * 1000)
  raw.event.action.form_value = { q_0: '1', q_0_custom: '', q_1: ['0', '2'], q_1_custom: '第一行\n第二行' }
  const expected = parseCardEvent(raw, config, now)
  let flattened
  const dispatcher = new lark.EventDispatcher({ loggerLevel: lark.LoggerLevel.fatal }).register({
    'card.action.trigger': data => { flattened = data },
  })
  await dispatcher.invoke(raw, { needCheck: false })
  assert.equal(flattened.header, undefined)
  assert.deepEqual(parseCardEvent(flattened, config, now), expected)
  assert.deepEqual(expected.formValue, raw.event.action.form_value)
  assert.equal(expected.token, 'opaque_action_id')
  assert.equal(parseCardEvent({ ...flattened, app_id: 'other' }, config, now), null)
  flattened.action.form_value.q_0 = { nested: '0' }
  assert.equal(parseCardEvent(flattened, config, now), null)
})

test('native form callback accepts each documented parser boundary without off-by-one failures', () => {
  const raw = event()
  raw.event.action.form_value = Object.fromEntries(Array.from({ length: 64 }, (_, index) => [`q_${index}`, '']))
  assert.ok(parseCardEvent(raw, config, now))
  raw.event.action.form_value = { ['q'.repeat(80)]: 'x'.repeat(12_000), q_1: Array.from({ length: 128 }, () => '0') }
  assert.ok(parseCardEvent(raw, config, now))
  const value = { q_0: 'x'.repeat(12_000), q_1: 'x'.repeat(12_000), q_2: '' }
  value.q_2 = 'x'.repeat(30_000 - Buffer.byteLength(JSON.stringify(value), 'utf8'))
  assert.equal(Buffer.byteLength(JSON.stringify(value), 'utf8'), 30_000)
  raw.event.action.form_value = value
  assert.ok(parseCardEvent(raw, config, now))
  value.q_2 += 'x'
  assert.equal(parseCardEvent(raw, config, now), null)
})

test('card callback rejects malformed or oversized form payloads and tolerates hostile objects', () => {
  const fields = Object.fromEntries(Array.from({ length: 65 }, (_, index) => [`q_${index}`, '0']))
  const invalid = [null, [], '0', 0, true, fields, { '': '0' }, { ['x'.repeat(81)]: '0' },
    JSON.parse('{"__proto__":"0"}'), { constructor: '0' }, { prototype: '0' },
    { q_0: null }, { q_0: 0 }, { q_0: true }, { q_0: {} }, { q_0: [1] }, { q_0: [['0']] },
    { q_0: Array.from({ length: 129 }, () => '0') }, { q_0: 'x'.repeat(12_001) },
    { q_0: ['x'.repeat(12_001)] }, { q_0: '😀'.repeat(6_000), q_1: '😀'.repeat(6_000) },
    Object.create({ q_0: '0' }), new Date(), new Proxy({}, { getPrototypeOf() { throw new Error('hostile') } }),
    { q_0: Array(1) }, { q_0: Object.assign(Array(1), { extra: '0' }) },
    { q_0: Object.assign(['0'], { extra: '0' }) }, { q_0: Object.setPrototypeOf(['0'], null) },
    { [Symbol('field')]: '0' }, Object.defineProperty({}, 'q_0', { value: '0' }),
    { get q_0() { return '0' } }, { q_0: Object.defineProperty([], '0', { get() { return '0' }, enumerable: true }) },
  ]
  for (const formValue of invalid) {
    const raw = event(); raw.event.action.form_value = formValue
    assert.equal(parseCardEvent(raw, config, now), null)
  }
  const raw = event()
  raw.event.action.form_value = { get q_0() { throw new Error('hostile getter') } }
  assert.equal(parseCardEvent(raw, config, now), null)
})
