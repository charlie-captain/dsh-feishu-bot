import { InputError, authorized, truncate } from './security.js'
import { PAGE_SIZE, escapeMarkdown } from './cards.js'

const MODEL_USAGE = '/dsh model <提供方> <模型> [推理强度]'
const EFFORT_USAGE = '/dsh effort <推理强度|auto>'
const PLAN_USAGE = '/dsh plan on|off'
const PRESET_USAGE = '/dsh preset <预设>'

/** 空白分割；provider/model id 不含空格，因此 "p m [effort]" 可以安全切分。 */
function words(value) {
  return String(value ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
}

/** 目录的扁平化视图：分页与回执共用同一份行数据。 */
function catalogRows(catalog) {
  const rows = []
  for (const group of catalog?.groups || []) {
    for (const model of group.models || []) {
      rows.push({
        provider: group.id,
        group: group.name || group.id,
        id: model.id,
        name: model.name || model.id,
        description: model.description || '',
        efforts: model.reasoning?.efforts || [],
        defaultEffort: model.reasoning?.defaultEffort || ''
      })
    }
  }
  return rows
}

function findRow(catalog, provider, model) {
  return catalogRows(catalog).find(row => row.provider === provider && row.id === model)
}

function effortLabel(row, id) {
  const match = (row?.efforts || []).find(one => one.id === id)
  if (!match) return id
  return match.name ? `${match.name}（${match.id}）` : match.id
}

/** 只译 DSH 的失败码，不回显 SDK 原始 message（可能带凭据或堆栈）。 */
function failureText(error, fallback) {
  const code = typeof error?.code === 'string' ? error.code : ''
  if (code === 'session/model-unavailable') {
    return '该模型当前不可用（可能未配置凭据或已下线），请重新打开模型设置选择其他模型。'
  }
  if (code === 'session/agent-unavailable' || code === 'session/not-found') {
    return '该对话当前未挂载，请在 DSH 打开此对话后重试。'
  }
  return code ? `${fallback}（${code}）` : fallback
}

export class FeishuSessionControl {
  constructor(bridge) {
    this.bridge = bridge
  }

  service(name) {
    const ctx = this.bridge.ctx
    return ctx?.get?.(name) ?? ctx?.[name]
  }

  sessionController() {
    const controller = this.service('sessionController')
    if (!controller) throw new InputError('DSH 会话服务暂未就绪，请在 DSH 中操作或稍后重试。')
    return controller
  }

  assertAuthorized(item) {
    const bridge = this.bridge
    const target = bridge.canonicalTarget?.(item) || item
    if (bridge.closed || bridge.closing || bridge.abort?.signal?.aborted) {
      throw new InputError('机器人正在重连或停止，请稍后重新操作。')
    }
    if (!authorized(bridge.config, target.userId, target.chatId, target.chatType)) {
      throw new InputError('当前用户或聊天不再有权控制 DSH 对话。')
    }
  }

  /**
   * 解析并校验本次操作的会话：卡片按钮 → 选择器 → 引用消息 → 绑定会话。
   * 每个 await 之后都复检授权，避免撤权期间写入 DSH。
   */
  async target(item, binding, selector = '', { required = true } = {}) {
    this.assertAuthorized(item)
    const cardSession = item.cardAction?.sessionId || ''
    if (cardSession && cardSession !== binding.sessionId) {
      throw new InputError('当前选择的对话已变化，请重新打开该设置面板再操作。')
    }
    let sessionId = cardSession
    if (!sessionId && selector) {
      sessionId = await this.bridge.resolveSession(selector, binding)
      this.assertAuthorized(item)
    }
    if (!sessionId) {
      const quoted = this.bridge.quotedSession?.(item) || ''
      if (quoted) sessionId = quoted
    }
    if (!sessionId) sessionId = binding.sessionId || ''
    if (!sessionId) {
      if (!required) return ''
      throw new InputError('请先选择对话，或引用该对话的消息后重新发送此命令。')
    }
    await this.bridge.requireSession(sessionId)
    this.assertAuthorized(item)
    return sessionId
  }

  /** 只读当前选择；不激活冷会话（agent 缺席时 current 为 undefined）。 */
  selection(sessionId) {
    const agents = this.service('agents')
    const agent = agents?.get?.(sessionId)
    const current = agent?.model?.current?.()
    return { agent, current }
  }

  async catalog(item) {
    const controller = this.sessionController()
    if (!controller.modelCatalog) throw new InputError('DSH 模型目录服务暂未就绪，请在 DSH 中操作或稍后重试。')
    const catalog = await controller.modelCatalog()
    this.assertAuthorized(item)
    if (!catalog) throw new InputError('DSH 模型目录暂未就绪，请在 DSH 中操作或稍后重试。')
    return catalog
  }

  /** 挂载中的 Agent；与 planMode / commands 一样只接受已恢复的会话。 */
  async agentFor(item, sessionId, action) {
    const controller = this.sessionController()
    if (!controller.resolveAgent) throw new InputError('DSH 会话服务暂未就绪，请在 DSH 中操作或稍后重试。')
    let result
    try {
      result = await controller.resolveAgent(sessionId)
    } catch {
      result = undefined
    }
    this.assertAuthorized(item)
    if (result?.error || !result?.agent) {
      throw new InputError(`该对话当前未挂载，无法${action}：请在 DSH 打开此对话后重试。`)
    }
    return result.agent
  }

  offset(page) {
    const value = Number(page)
    return Number.isInteger(value) && value > 0 ? value : 0
  }

  slice(list, page) {
    const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE))
    const index = Math.min(this.offset(page), pages - 1)
    return { rows: list.slice(index * PAGE_SIZE, index * PAGE_SIZE + PAGE_SIZE), index, pages, total: list.length }
  }

  /** 按钮组每 3 个一行，与既有面板保持一致。 */
  chunk(buttons, size = 3) {
    const groups = []
    for (let index = 0; index < buttons.length; index += size) groups.push(buttons.slice(index, index + size))
    return groups
  }

  button(label, name, sessionId, extra = {}) {
    return { label: truncate(label, 36), name, ...(sessionId ? { sessionId } : {}), ...extra }
  }

  navigation(name, sessionId, page, pages, label) {
    const buttons = []
    if (page > 0) buttons.push(this.button('上一页', name, sessionId, { page: page - 1 }))
    if (page < pages - 1) buttons.push(this.button('下一页', name, sessionId, { page: page + 1 }))
    buttons.push(this.button(label, name, sessionId, { page }))
    return buttons
  }

  async reply(item, sessionId, title, text, groups = []) {
    return this.bridge.respond(item, text, {
      ...(sessionId ? { sessionId } : {}),
      cardOptions: { title, groups: groups.filter(group => group && group.length) }
    })
  }

  // ---------------------------------------------------------------- 模型

  async model(item, binding, argument = '', page = 0) {
    const sessionId = await this.target(item, binding)
    const catalog = await this.catalog(item)
    const { current } = this.selection(sessionId)
    const chosen = words(argument)
    if (!chosen.length) return this.modelPanel(item, sessionId, catalog, current, page)
    const [provider, model, rawEffort, ...rest] = chosen
    if (!provider || !model || rest.length) throw new InputError(`用法：${MODEL_USAGE}`)
    const row = findRow(catalog, provider, model)
    if (!row) {
      throw new InputError(
        `模型不在当前可用目录中：${escapeMarkdown(provider)}/${escapeMarkdown(model)}。请重新打开模型设置查看可选模型。`
      )
    }
    if (!(catalog.routableProviders || []).includes(provider)) {
      throw new InputError(`当前无法路由到提供方 ${escapeMarkdown(provider)}，请检查该提供方的配置后重试。`)
    }
    const picked = this.pickEffort(row, rawEffort)
    this.assertAuthorized(item)
    const controller = this.sessionController()
    const request = { sessionId, provider, model, ...(picked.effort ? { reasoningEffort: picked.effort } : {}) }
    try {
      await controller.selectModel(request)
    } catch (error) {
      throw new InputError(failureText(error, '模型切换失败，请稍后在 DSH 中重试。'))
    }
    this.assertAuthorized(item)
    const lines = [
      `已选择模型：${escapeMarkdown(row.name)}（${escapeMarkdown(provider)}/${escapeMarkdown(model)}）`,
      picked.effort
        ? `推理强度：${escapeMarkdown(effortLabel(row, picked.effort))}${picked.derived ? '（未指定，已采用该模型默认值）' : ''}`
        : '推理强度：未设置（沿用模型默认）',
      '',
      '只影响该会话的下一步；正在执行的一步保持原路由。',
      `需要别的强度：${EFFORT_USAGE}`
    ]
    return this.reply(item, sessionId, '模型设置', lines.join('\n'))
  }

  pickEffort(row, raw) {
    const value = String(raw || '').trim()
    const efforts = row.efforts || []
    if (!value || value === 'auto' || value === 'default') {
      if (efforts.length && row.defaultEffort) return { effort: row.defaultEffort, derived: true }
      return { effort: '', derived: false }
    }
    if (!efforts.length) {
      throw new InputError('该模型没有可选推理强度，请去掉该参数，或先用 /dsh effort 查看。')
    }
    if (!efforts.some(one => one.id === value)) {
      throw new InputError(
        `推理强度 ${escapeMarkdown(value)} 不在该模型的选项内：${efforts.map(one => escapeMarkdown(one.id)).join('、')}。`
      )
    }
    return { effort: value, derived: false }
  }

  async modelPanel(item, sessionId, catalog, current, page) {
    const rows = catalogRows(catalog)
    const routable = new Set(catalog?.routableProviders || [])
    const view = this.slice(rows, page)
    const selected = current ? `${current.provider} ${current.model}` : ''
    const sentinel = current ? findRow(catalog, current.provider, current.model) : undefined
    const strength = current?.reasoningEffort
      ? escapeMarkdown(effortLabel(sentinel, current.reasoningEffort))
      : '未设置'
    const lines = [
      '**当前对话**',
      `- 会话：${escapeMarkdown(sessionId)}`,
      `- 当前模型：${current ? `${escapeMarkdown(current.provider)} / ${escapeMarkdown(current.model)}` : '尚未读取到（可在 DSH 中确认）'}`,
      `- 推理强度：${strength}`
    ]
    lines.push('', `**可选模型**（共 ${view.total} 个，第 ${view.index + 1}/${view.pages} 页）`)
    for (const row of view.rows) {
      const mark = `${row.provider} ${row.id}` === selected ? ' · 当前' : ''
      const blocked = routable.has(row.provider) ? '' : ' · 当前不可选'
      lines.push(`- ${escapeMarkdown(row.name)}（${escapeMarkdown(row.provider)}/${escapeMarkdown(row.id)}）${blocked}${mark}`)
    }
    const blockedProviders = [...new Set(rows.map(row => row.provider).filter(id => !routable.has(id)))]
    const providerLabel = id => {
      const group = (catalog?.groups || []).find(one => one.id === id)
      return group?.name && group.name !== id ? `${escapeMarkdown(group.name)}（${escapeMarkdown(id)}）` : escapeMarkdown(id)
    }
    const failures = (catalog?.failures || []).map(one => one.name || one.id).filter(Boolean)
    if (blockedProviders.length) {
      lines.push('', `> 当前不可路由：${blockedProviders.map(providerLabel).join('、')}。`)
    }
    if (failures.length) {
      lines.push(`> 目录读取部分失败：${failures.map(one => escapeMarkdown(one)).join('、')}，其模型可能不完整。`)
    }
    lines.push('', `选择：${MODEL_USAGE}`)
    const buttons = view.rows
      .filter(row => routable.has(row.provider))
      .map(row => {
        const mark = `${row.provider} ${row.id}` === selected ? '✓ ' : ''
        return this.button(`${mark}${row.name}`, 'model', sessionId, { argument: `${row.provider} ${row.id}` })
      })
    const groups = this.chunk(buttons)
    groups.push(this.navigation('model', sessionId, view.index, view.pages, '刷新模型'))
    return this.reply(item, sessionId, '模型设置', lines.join('\n'), groups)
  }

  // ---------------------------------------------------------------- 推理强度

  async effort(item, binding, argument = '', page = 0) {
    const sessionId = await this.target(item, binding)
    const catalog = await this.catalog(item)
    const { current } = this.selection(sessionId)
    if (!current) throw new InputError('尚未读取到该对话的当前模型，请稍后在 DSH 中重试。')
    const row = findRow(catalog, current.provider, current.model)
    const efforts = row?.efforts || []
    const chosen = String(argument || '').trim()
    if (!chosen) return this.effortPanel(item, sessionId, current, row, page)
    const controller = this.sessionController()
    const request = { sessionId, provider: current.provider, model: current.model }
    let text
    if (chosen === 'auto' || chosen === 'default') {
      text = '已清空推理强度，改用该模型的默认设置。'
    } else {
      if (!efforts.length) throw new InputError('当前模型没有可选推理强度，无需设置。')
      if (!efforts.some(one => one.id === chosen)) {
        throw new InputError(
          `推理强度 ${escapeMarkdown(chosen)} 不在当前模型的选项内：${efforts.map(one => escapeMarkdown(one.id)).join('、')}。`
        )
      }
      request.reasoningEffort = chosen
      text = `已选择推理强度：${escapeMarkdown(effortLabel(row, chosen))}`
    }
    this.assertAuthorized(item)
    try {
      await controller.selectModel(request)
    } catch (error) {
      throw new InputError(failureText(error, '推理强度设置失败，请稍后在 DSH 中重试。'))
    }
    this.assertAuthorized(item)
    const lines = [text, '', '只影响该会话的下一步；正在执行的一步保持原路由。', `当前模型：${escapeMarkdown(current.provider)} / ${escapeMarkdown(current.model)}`]
    return this.reply(item, sessionId, '推理强度', lines.join('\n'))
  }

  async effortPanel(item, sessionId, current, row, page) {
    const efforts = row?.efforts || []
    const lines = [
      '**当前对话**',
      `- 会话：${escapeMarkdown(sessionId)}`,
      `- 当前模型：${escapeMarkdown(current.provider)} / ${escapeMarkdown(current.model)}`,
      `- 当前推理强度：${current.reasoningEffort ? escapeMarkdown(effortLabel(row, current.reasoningEffort)) : '未设置（模型默认）'}`
    ]
    if (!row) {
      lines.push('', '当前模型不在可用目录中，暂时无法列出推理强度。')
      return this.reply(item, sessionId, '推理强度', lines.join('\n'))
    }
    if (!efforts.length) {
      lines.push('', '当前模型没有可选推理强度。', '', `切换模型：${MODEL_USAGE}`)
      return this.reply(item, sessionId, '推理强度', lines.join('\n'))
    }
    const view = this.slice(efforts, page)
    lines.push('', `**可选推理强度**（共 ${view.total} 个，第 ${view.index + 1}/${view.pages} 页）`)
    for (const one of view.rows) {
      const mark = one.id === current.reasoningEffort ? ' · 当前' : ''
      const extra = one.description ? `：${escapeMarkdown(truncate(one.description, 80))}` : ''
      lines.push(`- ${escapeMarkdown(one.name || one.id)}（${escapeMarkdown(one.id)}）${extra}${mark}`)
    }
    lines.push('', `设置：${EFFORT_USAGE}；/dsh effort auto 回到模型默认。`)
    const buttons = view.rows.map(one => {
      const mark = one.id === current.reasoningEffort ? '✓ ' : ''
      return this.button(`${mark}${one.name || one.id}`, 'effort', sessionId, { argument: one.id })
    })
    const groups = this.chunk(buttons)
    groups.push([this.button('使用默认', 'effort', sessionId, { argument: 'auto' })])
    groups.push(this.navigation('effort', sessionId, view.index, view.pages, '刷新强度'))
    return this.reply(item, sessionId, '推理强度', lines.join('\n'), groups)
  }

  // ---------------------------------------------------------------- 新建会话预设

  async preset(item, binding, argument = '', page = 0) {
    this.assertAuthorized(item)
    const sessionId = item.cardAction?.sessionId || binding.sessionId || ''
    const service = this.service('agentPresets')
    if (!service?.list) throw new InputError('DSH 预设服务暂未就绪，请在 DSH 中操作或稍后重试。')
    const presets = (await service.list()) || []
    this.assertAuthorized(item)
    const chosen = String(argument || '').trim()
    if (!chosen) return this.presetPanel(item, binding, sessionId, presets, page)
    const applied = binding.newPreset || ''
    if (chosen === 'default') {
      this.assertAuthorized(item)
      await this.bridge.saveBinding({ ...binding, newPreset: '' })
      this.assertAuthorized(item)
      const lines = [
        `新建会话将使用 DSH 默认预设（原本：${applied ? escapeMarkdown(applied) : 'DSH 默认'}）。`,
        '',
        '只影响之后用 /dsh new 新建的会话；已有会话不变。'
      ]
      return this.reply(item, sessionId, '新建会话预设', lines.join('\n'))
    }
    const row = presets.find(one => one.id === chosen)
    if (!row) throw new InputError('该预设不存在或已被删除，请重新打开预设面板。')
    if (row.broken) {
      throw new InputError(`该预设当前不可用：${escapeMarkdown(truncate(String(row.broken), 120))}`)
    }
    this.assertAuthorized(item)
    await this.bridge.saveBinding({ ...binding, newPreset: row.id })
    this.assertAuthorized(item)
    const lines = [
      `新建会话将使用预设：${escapeMarkdown(row.name || row.id)}（${escapeMarkdown(row.id)}）`,
      '',
      '只影响之后用 /dsh new 新建的会话；已有会话不变。'
    ]
    if (row.description) lines.splice(1, 0, escapeMarkdown(truncate(row.description, 160)))
    return this.reply(item, sessionId, '新建会话预设', lines.join('\n'))
  }

  async presetPanel(item, binding, sessionId, presets, page) {
    const applied = binding.newPreset || ''
    const hit = presets.find(one => one.id === applied)
    const lines = [
      '**新建会话预设**',
      `- 当前：${applied ? `${escapeMarkdown(applied)}${hit?.name ? `（${escapeMarkdown(hit.name)}）` : ''}` : 'DSH 默认'}`,
      applied && !hit ? '> 该预设已不在列表中，新建会话时会退回 DSH 默认。' : ''
    ].filter(Boolean)
    const view = this.slice(presets, page)
    if (!presets.length) {
      lines.push('', '当前没有可用的 agent 预设。')
      return this.reply(item, sessionId, '新建会话预设', lines.join('\n'))
    }
    lines.push('', `**可用预设**（共 ${view.total} 个，第 ${view.index + 1}/${view.pages} 页）`)
    for (const one of view.rows) {
      const bits = [`- ${escapeMarkdown(one.name || one.id)}（${escapeMarkdown(one.id)}）`]
      if (one.id === applied) bits.push(' · 当前')
      if (one.broken) bits.push(` · 不可用：${escapeMarkdown(truncate(String(one.broken), 80))}`)
      if (one.description) bits.push(`：${escapeMarkdown(truncate(one.description, 80))}`)
      lines.push(bits.join(''))
    }
    lines.push('', `设置：${PRESET_USAGE}；/dsh preset default 回到 DSH 默认。`)
    lines.push('只影响之后用 /dsh new 新建的会话；已有会话不变。')
    const buttons = view.rows
      .filter(one => !one.broken)
      .map(one => this.button(`${one.id === applied ? '✓ ' : ''}${one.name || one.id}`, 'preset', sessionId, { argument: one.id }))
    const groups = this.chunk(buttons)
    groups.push([this.button('使用默认', 'preset', sessionId, { argument: 'default' })])
    groups.push(this.navigation('preset', sessionId, view.index, view.pages, '刷新预设'))
    return this.reply(item, sessionId, '新建会话预设', lines.join('\n'), groups)
  }

  // ---------------------------------------------------------------- 计划模式

  async plan(item, binding, argument = '') {
    const sessionId = await this.target(item, binding)
    const planMode = this.service('planMode')
    if (!planMode?.get || !planMode?.set) {
      throw new InputError('DSH 计划模式服务暂未就绪，请在 DSH 中操作或稍后重试。')
    }
    const agent = await this.agentFor(item, sessionId, '切换计划模式')
    const chosen = String(argument || '').trim().toLowerCase()
    const state = planMode.get(agent) || {}
    if (!chosen) {
      const lines = [
        '**计划模式**',
        `- 会话：${escapeMarkdown(sessionId)}`,
        `- 当前状态：${state.active ? '开启' : '关闭'}`
      ]
      if (state.pending) lines.push('- 排队中：有切换将在下一步生效。')
      lines.push('', '开启后 DSH 会在执行前先进入计划阶段；本命令只切换开关，不发送任何消息。', `切换：${PLAN_USAGE}`)
      return this.reply(item, sessionId, '计划模式', lines.join('\n'))
    }
    const flag = ['on', 'true'].includes(chosen) ? true : ['off', 'false'].includes(chosen) ? false : undefined
    if (flag === undefined) throw new InputError(`用法：${PLAN_USAGE}`)
    const outcome = planMode.set(agent, flag)
    this.assertAuthorized(item)
    const label = flag ? '开启' : '关闭'
    const texts = {
      committed: `计划模式已${label}。`,
      queued: `已排队：计划模式将在下一步${label}，正在执行的这一步不受影响。`,
      cancelled: `已取消之前排队的相反选择；计划模式当前仍为${state.active ? '开启' : '关闭'}。`,
      noop: `计划模式已经是${label}状态，无需改动。`
    }
    if (!texts[outcome]) throw new InputError('计划模式切换未生效，请在 DSH 中确认当前状态后重试。')
    return this.reply(item, sessionId, '计划模式', [texts[outcome], '', `当前状态：${flag ? '开启' : '关闭'}`].join('\n'))
  }

  // ---------------------------------------------------------------- 压缩对话

  async compact(item, binding) {
    const sessionId = await this.target(item, binding)
    const commands = this.service('commands')
    if (!commands?.find || !commands?.execute) {
      throw new InputError('DSH 命令服务暂未就绪，无法执行 /compact。')
    }
    const agent = await this.agentFor(item, sessionId, '执行 /compact')
    if (!commands.find(agent, 'compact')) throw new InputError('当前 DSH 未挂载 /compact 命令。')
    this.assertAuthorized(item)
    let execution
    try {
      execution = await commands.execute(agent, '/compact', [], this.bridge.abort?.signal)
    } catch (error) {
      throw new InputError(failureText(error, '/compact 执行失败，请稍后在 DSH 中重试。'))
    }
    this.assertAuthorized(item)
    if (!execution) throw new InputError('/compact 没有返回结果，请稍后在 DSH 中重试。')
    const result = execution.result
    if (result?.kind === 'error') {
      const detail = typeof result.text === 'string' && result.text.trim()
        ? truncate(result.text.trim(), 400)
        : '/compact 执行失败，请在 DSH 中查看详情。'
      throw new InputError(detail)
    }
    const detail = typeof result?.text === 'string' && result.text.trim() ? truncate(result.text.trim(), 600) : '压缩完成。'
    const lines = [
      detail,
      '',
      '压缩由 DSH 后端执行，可能需要一点时间；期间新消息会排队。',
      '本操作不会产生模型回复。'
    ]
    return this.reply(item, sessionId, '压缩对话', lines.join('\n'))
  }
}
