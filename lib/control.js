import { InputError, authorized, truncate } from './security.js'
import { escapeMarkdown, PAGE_SIZE } from './cards.js'

const PLACEMENTS = { queued: '下一轮', steering: '下一步 · 用户补充', context: '下一步 · 上下文' }
const UNCERTAIN_STOP = '停止请求的结果暂未确认；为避免停止后续任务，不会自动再次取消。请在 DSH 检查当前任务。待执行消息会保留。'
const UNCERTAIN_REMOVE = '移除请求的结果暂未确认，不会自动重复操作。下方已刷新 DSH 待执行队列，请核对该消息是否仍在。'

function preview(content, limit) {
  const text = (Array.isArray(content) ? content : [])
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text).join('\n').replace(/\s+/gu, ' ').trim()
  return escapeMarkdown(truncate(text || '（附件或非文本消息）', limit))
}

/** User-only controls over DSH's native inbox; no prompt or model is involved. */
export class FeishuControls {
  constructor(bridge) {
    this.bridge = bridge
    this.operations = new Map()
  }

  assertAuthorized(item) {
    const bridge = this.bridge
    if (bridge.closed || bridge.closing || bridge.abort?.signal?.aborted) {
      throw new InputError('机器人正在重连或停止，请稍后重新操作。')
    }
    const target = bridge.canonicalTarget ? bridge.canonicalTarget(item) : item
    if (!authorized(bridge.config, target.userId, target.chatId, target.chatType)) {
      throw new InputError('当前用户或聊天不再有权控制 DSH 对话。')
    }
  }

  async target(item, binding, selector = '', control) {
    this.assertAuthorized(item)
    let sessionId = control?.sessionId || item.cardAction?.sessionId
    if (!sessionId && selector) {
      sessionId = (await this.bridge.resolveSession(selector, binding)).sessionId
      this.assertAuthorized(item)
    }
    if (!sessionId) {
      const quoted = this.bridge.quotedSession(item)
      if ((item.parentId || item.rootId) && !quoted) {
        throw new InputError('这条引用无法匹配到你的 DSH 通知，请重新选择对话或指定会话 ID。')
      }
      sessionId = quoted || binding.sessionId
    }
    if (!sessionId) throw new InputError('请先选择对话，再查看待执行队列或停止任务。')
    // Revalidate even an exact card target and a previously persisted operation.
    const row = await this.bridge.requireSession(sessionId)
    this.assertAuthorized(item)
    return row
  }

  current(item) { return this.bridge.inbox.get(item.id) ?? item }

  async save(item, control) {
    await this.bridge.inbox.put(item.id, { ...this.current(item), control })
    return control
  }

  async single(item, operation) {
    if (this.operations.has(item.id)) return this.operations.get(item.id)
    const pending = Promise.resolve().then(operation)
    this.operations.set(item.id, pending)
    try { return await pending } finally {
      if (this.operations.get(item.id) === pending) this.operations.delete(item.id)
    }
  }

  boundary(sessionId) {
    const ctx = this.bridge.ctx
    const agents = ctx.get?.('agents') ?? ctx.agents
    if (!agents?.get || !agents.turnBoundaryOf) {
      throw new InputError('DSH 本轮状态服务暂未就绪，请在 DSH 停止任务，或稍后重新操作。')
    }
    const agent = agents.get(sessionId)
    if (!agent) return null
    const value = agents.turnBoundaryOf(agent.session)
    return {
      running: agent.status === 'running',
      turn: value.lastTurn,
      start: value.openTurnStartSeq,
    }
  }

  staleStop(control, boundary) {
    if (!boundary?.running || boundary.start === null) return '该轮任务已结束，当前没有需要停止的任务。待执行消息会保留。'
    if (boundary.turn !== control.turn || boundary.start !== control.turnStartSeq) {
      return `停止操作对应的第 ${control.turn} 轮已结束；当前任务未被停止。请使用当前任务卡片，或重新发送 /dsh stop。`
    }
    return ''
  }

  /** Freeze the target and turn before admitting a non-idempotent cancellation. */
  async stop(item, binding, selector = '') {
    return this.single(item, async () => {
      let control = this.current(item).control
      if (control && control.kind !== 'stop') throw new InputError('该操作记录与停止请求不匹配，请重新发送命令。')
      const row = await this.target(item, binding, selector.trim(), control)
      const sessionId = row.sessionId
      if (!control) {
        const boundary = this.boundary(sessionId)
        const cardTurn = item.cardAction?.turn
        control = { kind: 'stop', sessionId, attempted: false, done: false }
        if (item.cardAction && !Number.isSafeInteger(cardTurn)) {
          control = { ...control, done: true, note: '此停止按钮缺少本轮标识，请使用当前任务卡片，或发送 /dsh stop。' }
        } else if (!boundary?.running || boundary.start === null) {
          control = { ...control, done: true, note: '当前对话没有正在执行的任务。待执行消息会保留。' }
        } else if (!Number.isSafeInteger(boundary.turn) || !Number.isSafeInteger(boundary.start)) {
          throw new InputError('DSH 当前轮次暂未确认，请在 DSH 检查后再停止任务。')
        } else {
          control = { ...control, turn: cardTurn ?? boundary.turn, turnStartSeq: boundary.start }
          const note = this.staleStop(control, boundary)
          if (note) control = { ...control, done: true, note }
        }
        await this.save(item, control)
      }
      if (control.done) return this.stopPanel(item, control)
      if (control.attempted) return this.stopPanel(item, { ...control, note: UNCERTAIN_STOP })

      // Native cancel has no request id. Write before the call; a lost acknowledgement
      // or plugin restart must never replay it against the next turn.
      control = await this.save(item, { ...control, attempted: true })
      await this.target(item, binding, '', control)
      // No await between this final live boundary check and native cancel.
      const note = this.staleStop(control, this.boundary(sessionId))
      if (note) {
        control = await this.save(item, { ...control, done: true, note })
        return this.stopPanel(item, control)
      }
      // Permissions and shutdown can change while the final target check awaits.
      this.assertAuthorized(item)
      let result
      try {
        result = this.bridge.ctx.sessionController.cancel({ sessionId })
        await result
      } catch (error) {
        const message = error?.code === 'session/not-found'
          ? '该轮任务已结束，当前没有需要停止的任务。待执行消息会保留。' : UNCERTAIN_STOP
        control = await this.save(item, { ...control, done: true, note: message })
        return this.stopPanel(item, control)
      }
      control = await this.save(item, {
        ...control, done: true,
        note: `已请求停止第 ${control.turn} 轮任务。DSH 待执行消息已保留，可通过“待执行消息”查看或移除。`,
      })
      return this.stopPanel(item, control)
    })
  }

  stopPanel(item, control) {
    this.assertAuthorized(item)
    return this.bridge.respond(item, `${control.note || UNCERTAIN_STOP}\n会话：${escapeMarkdown(control.sessionId)}`, {
      sessionId: control.sessionId,
      cardOptions: { title: 'DSH · 停止任务', groups: [[{ label: '待执行消息', name: 'queue', sessionId: control.sessionId }]] },
    })
  }

  /** Read the controller's real pending occurrences, including next-step placement. */
  async queue(item, binding, argument = '', page = 0) {
    const command = argument.trim().match(/^remove(?:\s+([\s\S]+))?$/i)
    if (command) return this.remove(item, binding, command[1] ?? '')
    const row = await this.target(item, binding, argument.trim())
    return this.queuePanel(item, row.sessionId, page)
  }

  async queuePanel(item, sessionId, page = 0, note = '') {
    const bridge = this.bridge
    this.assertAuthorized(item)
    await bridge.requireSession(sessionId)
    this.assertAuthorized(item)
    if (!bridge.ctx.sessionController.state) throw new InputError('DSH 原生队列服务暂未就绪，请稍后重试。')
    const state = await bridge.ctx.sessionController.state({ sessionId }, bridge.abort.signal)
    this.assertAuthorized(item)
    const items = state.queue ?? []
    const lastPage = Math.max(0, Math.ceil(items.length / PAGE_SIZE) - 1)
    page = Math.min(Math.max(0, Number.isSafeInteger(page) ? page : 0), lastPage)
    const visible = items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
    const limit = Math.min(240, Math.max(32, Math.floor(((bridge.config.maxReplyChars || 6000) - 1100) / PAGE_SIZE)))
    const entries = visible.map(value => `**${PLACEMENTS[value.placement] ?? '待执行'}**\nID：${escapeMarkdown(value.id)}\n${preview(value.content, limit)}`).join('\n\n')
    const status = state.running ? '运行中' : '空闲'
    const empty = state.queue === null
      ? '此对话当前未载入，DSH 未提供可读取的待执行队列。' : '当前没有 DSH 待执行消息。'
    const pages = []
    if (page > 0) pages.push({ label: '上一页', name: 'queue', sessionId, page: page - 1 })
    if (page < lastPage) pages.push({ label: '下一页', name: 'queue', sessionId, page: page + 1 })
    pages.push({ label: '刷新队列', name: 'queue', sessionId, page })
    return bridge.respond(item, `${note ? `${note}\n\n` : ''}会话：${escapeMarkdown(sessionId)} · ${status}\nDSH 待执行消息：${state.queue === null ? '暂不可读' : items.length}（第 ${page + 1}/${lastPage + 1} 页）\n\n${entries || empty}\n\n移除仅对上述精确消息 ID 生效；已经开始执行的消息无法从队列移除。`, {
      sessionId,
      cardOptions: { title: 'DSH · 待执行队列', groups: [
        ...visible.map(value => [{ label: `移除 · ${truncate(value.id, 22)}`, name: 'queue-remove', argument: value.id, sessionId }]),
        pages,
      ] },
    })
  }

  /** Remove one exact pending MessageId; never interpret an ordinal or RPC id. */
  async remove(item, binding, argument) {
    return this.single(item, async () => {
      let control = this.current(item).control
      if (control && control.kind !== 'queue-remove') throw new InputError('该操作记录与队列移除请求不匹配，请重新发送命令。')
      const itemId = control?.itemId || argument?.trim()
      if (!itemId || /\s/u.test(itemId)) throw new InputError('用法：/dsh queue remove <精确消息 ID>；也可点击待执行消息旁的移除按钮。')
      const row = await this.target(item, binding, '', control)
      const sessionId = row.sessionId
      if (!control) control = await this.save(item, { kind: 'queue-remove', sessionId, itemId, attempted: false, done: false })
      if (control.done) return this.queuePanel(item, sessionId, 0, control.note)
      if (control.attempted) return this.queuePanel(item, sessionId, 0, UNCERTAIN_REMOVE)
      const bridge = this.bridge
      if (!bridge.ctx.sessionController.state || !bridge.ctx.sessionController.updateQueue) {
        throw new InputError('DSH 原生队列服务暂未就绪，请稍后重试。')
      }
      const state = await bridge.ctx.sessionController.state({ sessionId }, bridge.abort.signal)
      this.assertAuthorized(item)
      if (!state.queue?.some(value => value.id === itemId)) {
        control = await this.save(item, { ...control, done: true, note: '该消息已开始执行、已被移除，或不再位于待执行队列；没有移除其他消息。' })
        return this.queuePanel(item, sessionId, 0, control.note)
      }
      control = await this.save(item, { ...control, attempted: true })
      await this.target(item, binding, '', control)
      this.assertAuthorized(item)
      let note
      try {
        await bridge.ctx.sessionController.updateQueue({ sessionId, itemId, action: { kind: 'remove' } })
        note = `已从 DSH 待执行队列移除消息 ${escapeMarkdown(itemId)}。`
      } catch (error) {
        note = error?.code === 'session/queue-item-not-found'
          ? '该消息已开始执行或已被移除；没有移除其他待执行消息。' : UNCERTAIN_REMOVE
      }
      control = await this.save(item, { ...control, done: true, note })
      return this.queuePanel(item, sessionId, 0, control.note)
    })
  }
}
