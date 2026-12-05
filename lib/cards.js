import { stableUuid, truncate } from './security.js'
import { timestampMs } from './menu.js'

export const NAVIGATION = [
  { label: '切换对话', name: 'sessions' },
  { label: '新建对话', name: 'dirs' },
  { label: '通知设置', name: 'notifications' },
  { label: '权限模式', name: 'mode' },
  { label: '模型设置', name: 'model' },
]
export const NOTIFY_LABELS = { watched: '选过的对话', all: '全部可用对话', off: '已关闭' }
export const PHASE_LABELS = {
  queued: '已接收 · 等待执行', thinking: '思考中', tool: '正在执行工具',
  approval: '等待确认', completed: '任务完成', error: '任务出错',
  aborted: '任务已停止', blocked: '任务受阻', 'max-tokens': '达到输出上限',
}
export const TERMINAL_PHASES = new Set(['completed', 'error', 'aborted', 'blocked', 'max-tokens'])
export const PAGE_SIZE = 6

export function escapeMarkdown(value) {
  return String(value ?? '').replace(/[\\`*_\[\]<>]/g, character => `\\${character}`)
}

// A truncated code fence must not swallow the truncation notice or later metadata.
function closeFence(text) {
  let open
  for (const line of text.split('\n')) {
    const match = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    if (!match) continue
    const [, fence, rest] = match
    if (!open) {
      if (fence[0] !== '`' || !rest.includes('`')) open = fence
    } else if (fence[0] === open[0] && fence.length >= open.length && !rest.trim()) open = undefined
  }
  return open ? `${text}\n${open}` : text
}

export function truncateMarkdown(text, limit) {
  const points = Array.from(text)
  if (points.length <= limit) return text
  const suffix = '\n\n…（已截断，请在 DSH 查看全文）'
  // The longest possible closing fence is bounded by the retained prefix.
  let end = Math.max(0, limit - Array.from(suffix).length)
  while (end > 0) {
    const prefix = closeFence(points.slice(0, end).join(''))
    const size = Array.from(prefix + suffix).length
    if (size <= limit) return prefix + suffix
    end -= Math.max(1, size - limit)
  }
  return limit > 0 ? '…' : ''
}

/** JSON 2.0 is required for full Markdown, including fenced code and tables. */
export function messageCard(id, { title = 'DSH 助手', text = '', color = 'blue', groups = [], note } = {}) {
  const actions = {}
  const markdown = { tag: 'markdown', content: text || '请选择下方操作。' }
  const elements = [markdown]
  if (note) elements.push({ tag: 'markdown', content: escapeMarkdown(note), text_size: 'notation' })
  for (const group of groups) {
    if (!group.length) continue
    // JSON 2.0 replaces action blocks with columns and explicit callback behaviors.
    elements.push({ tag: 'column_set', flex_mode: 'flow', columns: group.slice(0, 5).map((button, index) => {
      const action = { name: button.name, argument: button.argument ?? '', ...(button.page !== undefined ? { page: button.page } : {}), ...(button.sessionId ? { sessionId: button.sessionId } : {}), ...(button.turn !== undefined ? { turn: button.turn } : {}) }
      const key = stableUuid(`${id}:action:${elements.length}:${index}:${JSON.stringify(action)}`)
      actions[key] = action
      return {
        tag: 'column', width: 'auto', elements: [{
          tag: 'button', text: { tag: 'plain_text', content: truncate(button.label, 36) },
          type: button.primary ? 'primary' : 'default',
          behaviors: [{ type: 'callback', value: { dsh_action: key } }],
        }],
      }
    }) })
  }
  const card = {
    schema: '2.0',
    config: { width_mode: 'fill', enable_forward: false, update_multi: true },
    header: { template: color, title: { tag: 'plain_text', content: truncate(title, 100) } },
    body: { elements },
  }
  // Count serialized UTF-8 bytes, including JSON escaping and all action controls.
  if (Buffer.byteLength(JSON.stringify(card), 'utf8') > 28_000) {
    const characters = Array.from(markdown.content)
    const suffix = '\n\n…内容已截断，完整结果请在 DSH 查看。'
    let low = 0, high = characters.length
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      markdown.content = characters.slice(0, middle).join('') + suffix
      if (Buffer.byteLength(JSON.stringify(card), 'utf8') <= 28_000) low = middle
      else high = middle - 1
    }
    markdown.content = closeFence(characters.slice(0, low).join('')) + suffix
    // Closing a cut code fence adds bytes; trim again without splitting Unicode.
    while (Buffer.byteLength(JSON.stringify(card), 'utf8') > 28_000 && low > 0) {
      low = Math.max(0, low - (Buffer.byteLength(JSON.stringify(card), 'utf8') - 28_000))
      markdown.content = closeFence(characters.slice(0, low).join('')) + suffix
    }
  }
  return { card, actions }
}

export function durationLabel(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`
}

export function taskCard(id, sessionId, live, maxChars) {
  const phase = PHASE_LABELS[live.phase] ?? PHASE_LABELS.thinking
  const sessionTitleCandidate = typeof live.sessionTitle === 'string' ? live.sessionTitle.trim() : ''
  const sessionTitle = sessionTitleCandidate && sessionTitleCandidate !== sessionId ? sessionTitleCandidate : '未命名对话'
  const taskTitleCandidate = typeof live.title === 'string' ? live.title.trim() : ''
  const taskTitle = taskTitleCandidate && taskTitleCandidate !== sessionId ? taskTitleCandidate : sessionTitle
  const title = `${phase} · ${truncate(sessionTitle, 60)}`
  const active = !TERMINAL_PHASES.has(live.phase)
  const refreshedAt = active ? Math.max(live.updatedAt, live.refreshedAt ?? 0) : live.updatedAt
  const duration = durationLabel(refreshedAt - live.startedAt)
  const details = [
    `**对话**　${escapeMarkdown(truncate(sessionTitle, 120))}`,
    `**当前任务**　${escapeMarkdown(truncate(taskTitle, 120))}`,
    `**状态**　${phase}`,
    `**目录**　${escapeMarkdown(truncate(live.cwd, 240))}`,
    `**进度**　${live.turn === undefined ? '等待开始' : `第 ${live.turn} 轮`} · 已执行 ${live.tools || 0} 次工具 · ${duration}`,
  ]
  if (active && live.refreshedAt !== undefined) details.push(`**最近执行事件**　${durationLabel(refreshedAt - live.updatedAt)}前`)
  if (live.phase === 'tool' && live.toolName) details.push(`**当前工具**　${escapeMarkdown(live.toolName)}`)
  if (live.phase === 'approval') details.push('请在飞书权限确认卡或 DSH 的确认面板处理，确认后这里会继续更新。')
  if (live.detail) details.push(escapeMarkdown(live.detail))
  const header = details.join('\n')
  const result = live.result ? `\n\n---\n\n${truncateMarkdown(live.result, Math.max(0, maxChars - Array.from(header).length - 12))}` : ''
  const color = live.phase === 'completed' ? 'green' : live.phase === 'approval' ? 'orange'
    : TERMINAL_PHASES.has(live.phase) ? 'red' : 'blue'
  const groups = active ? [[
    ...(live.phase !== 'queued' && Number.isSafeInteger(live.turn) ? [{ label: '停止本轮', name: 'stop', sessionId, turn: live.turn }] : []),
    { label: '待处理消息', name: 'queue', sessionId },
  ]] : live.resultId && live.result ? [[
    { label: '查看全文', name: 'result', argument: live.resultId, sessionId, primary: true },
    { label: '下载 Markdown', name: 'result-download', argument: live.resultId, sessionId },
  ]] : []
  return messageCard(id, {
    title, text: header + result, color, groups,
    note: `${live.phase === 'queued' ? '等待开始，任务开始后会继续更新。' : active ? '运行中每15秒检查刷新，有新进展及时更新。' : '任务已结束。'}引用本卡片回复可继续对应对话；群聊请同时 @机器人。`,
  })
}

/** Pending Host interactions carry complete decision copy; never silently truncate it. */
export function interactionCard(id, request) {
  const actions = {}
  const makeButton = (label, argument, { primary = false, submit = false } = {}) => {
    if (typeof label !== 'string' || Array.from(label).length > 100) throw new RangeError('Interaction button label exceeds Feishu text limits')
    const action = { name: 'respond', argument }
    const token = stableUuid(`${id}:respond:${argument}`)
    actions[token] = action
    return {
      tag: 'button', text: { tag: 'plain_text', content: label }, type: primary ? 'primary' : 'default',
      ...(submit ? { name: 'submit', form_action_type: 'submit' } : {}),
      behaviors: [{ type: 'callback', value: { dsh_action: token } }],
    }
  }
  const buttonRow = buttons => ({ tag: 'column_set', flex_mode: 'flow', columns: buttons.map(button => ({
    tag: 'column', width: 'auto', elements: [button],
  })) })
  const metadata = `**对话**　${escapeMarkdown(request.title || request.sessionId)}\n**会话**　${escapeMarkdown(request.sessionId)}`
  const elements = [{ tag: 'markdown', content: metadata }]
  let title
  if (request.kind === 'approval') {
    title = 'DSH · 等待权限确认'
    elements.push({ tag: 'markdown', content: `**工具**　${escapeMarkdown(request.toolName)}\n\n${escapeMarkdown(request.reason || '该操作正在等待你的确认。')}` })
    elements.push(buttonRow([
      makeButton('允许本次操作', 'allowed-once', { primary: true }),
      makeButton('取消本次操作', 'rejected'),
    ]))
  } else if (request.kind === 'questions') {
    const questions = request.questions
    if (!Array.isArray(questions) || !questions.length || questions.length > 32) throw new RangeError('Question batch exceeds Feishu form limits')
    const permission = questions.some(question => question.intent?.kind === 'approval')
    if (permission) {
      const question = questions[0]
      const labels = [question.intent?.approve, question.intent?.reject, question.intent?.always].filter(label => label !== undefined)
      if (questions.length !== 1 || question.multiSelect || !question.detail || labels.length < 2 || new Set(labels).size !== labels.length ||
          question.options?.length !== labels.length || !labels.every(label => question.options.some(option => option.label === label))) {
        throw new RangeError('Approval question requires its exact fixed actions')
      }
      title = 'DSH · 等待权限确认'
      elements.push({ tag: 'markdown', content: `${question.header ? `**${escapeMarkdown(question.header)}**\n\n` : ''}${question.question}\n\n${question.detail}` })
      for (const option of question.options) {
        if (option.description) elements.push({ tag: 'markdown', content: `**${escapeMarkdown(option.label)}**\n${option.description}` })
      }
      elements.push(buttonRow(question.options.map((option, index) => makeButton(option.label, `option:${index}`, {
        primary: option.label === question.intent.approve,
      }))))
    } else {
      title = 'DSH · 等待你的回答'
      const fields = []
      questions.forEach((question, index) => {
        const options = question.options ?? []
        if (!Array.isArray(options) || options.length > 100) throw new RangeError('Question options exceed Feishu select limits')
        const prompt = `${question.header ? `**${escapeMarkdown(question.header)}**\n\n` : ''}${question.question}${question.detail ? `\n\n${question.detail}` : ''}`
        fields.push({ tag: 'markdown', content: `${questions.length > 1 ? `**问题 ${index + 1}**\n\n` : ''}${prompt}` })
        if (options.length) {
          const descriptions = options.flatMap(option => option.description ? [`**${escapeMarkdown(option.label)}**　${option.description}`] : [])
          if (descriptions.length) fields.push({ tag: 'markdown', content: descriptions.join('\n\n') })
          fields.push({
            tag: question.multiSelect ? 'multi_select_static' : 'select_static', name: `q_${index}`,
            placeholder: { tag: 'plain_text', content: question.multiSelect ? '请选择，可多选' : '请选择一项，或在下方填写文字' },
            options: options.map((option, optionIndex) => ({ text: { tag: 'plain_text', content: option.label }, value: String(optionIndex) })),
            required: false,
          })
        }
        fields.push({ tag: 'input', input_type: 'multiline_text', rows: 3, name: `q_${index}_custom`, required: false,
          placeholder: { tag: 'plain_text', content: options.length
            ? question.multiSelect ? '其他补充（可选）' : '其他回答（填写文字时请清空上方单选）'
            : '请填写你的回答' },
        })
      })
      fields.push(makeButton('提交回答', 'submit', { primary: true, submit: true }))
      elements.push({ tag: 'form', name: 'dsh_questions', elements: fields })
      elements.push(buttonRow([makeButton('跳过本次询问', 'skip')]))
      elements.push({ tag: 'markdown', content: '单选题请选择一项或填写文字；多选题可同时选择并补充文字。留空的题目按跳过处理。', text_size: 'notation' })
    }
  } else throw new TypeError('Unknown Host interaction kind')
  const card = {
    schema: '2.0', config: { width_mode: 'fill', enable_forward: false, update_multi: true },
    header: { template: 'orange', title: { tag: 'plain_text', content: title } }, body: { elements },
  }
  if (Buffer.byteLength(JSON.stringify(card), 'utf8') > 28_000) throw new RangeError('Interaction card exceeds Feishu byte budget')
  return { card, actions }
}

/** SDK callback envelope or raw v2 envelope. Never trust a client-supplied command. */
export function parseCardEvent(data, config, now) {
  try { return parseCardEnvelope(data, config, now) } catch { return null }
}

function parseCardEnvelope(data, config, now) {
  const event = data?.event ?? data
  const header = data?.header ?? data
  if (!header || header.event_type !== 'card.action.trigger') return null
  if (typeof header.app_id !== 'string' || !header.app_id || (config.appId && header.app_id !== config.appId)) return null
  const userId = event?.operator?.open_id
  const messageId = event?.context?.open_message_id
  const chatId = event?.context?.open_chat_id ?? event?.open_chat_id
  const token = event?.action?.value?.dsh_action
  const eventId = header.event_id
  const bounded = value => typeof value === 'string' && value.length > 0 && value.length <= 512
  if (![userId, messageId, token, eventId].every(bounded) || (chatId !== undefined && !bounded(chatId))) return null
  const timestamp = timestampMs(header.create_time)
  if (timestamp === undefined || now - timestamp > config.maxMessageAgeMinutes * 60_000 || timestamp > now + 5 * 60_000) return null
  const clicked = { id: stableUuid(`card:${eventId}:${messageId}:${token}`), userId, messageId, chatId, token }
  if (!Object.hasOwn(event.action, 'form_value')) return clicked
  // Form fields are user input, never another source of commands or action ids.
  const formValue = event.action.form_value
  if (!formValue || typeof formValue !== 'object' || Array.isArray(formValue)) return null
  const prototype = Object.getPrototypeOf(formValue)
  if (prototype !== Object.prototype && prototype !== null) return null
  const fields = Reflect.ownKeys(formValue)
  if (fields.length > 64 || fields.some(key => typeof key !== 'string' || !key.length || key.length > 80 || ['__proto__', 'prototype', 'constructor'].includes(key))) return null
  const boundedText = value => typeof value === 'string' && value.length <= 12_000
  const boundedArray = value => {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > 128 || Reflect.ownKeys(value).length !== value.length + 1) return false
    for (let index = 0; index < value.length; index++) {
      const entry = Object.getOwnPropertyDescriptor(value, String(index))
      if (!entry?.enumerable || !Object.hasOwn(entry, 'value') || !boundedText(entry.value)) return false
    }
    return true
  }
  for (const key of fields) {
    const field = Object.getOwnPropertyDescriptor(formValue, key)
    if (!field?.enumerable || !Object.hasOwn(field, 'value') || (!boundedText(field.value) && !boundedArray(field.value))) return null
  }
  try {
    if (Buffer.byteLength(JSON.stringify(formValue), 'utf8') > 30_000) return null
  } catch { return null }
  return { ...clicked, formValue }
}
