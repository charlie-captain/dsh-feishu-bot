import { randomUUID } from 'node:crypto'
import { allowedDirectory, authorized, stableUuid } from './security.js'
import { interactionCard, messageCard, escapeMarkdown } from './cards.js'

const values = table => [...table.entries()].map(([, value]) => value)
const questionError = (code, message = 'The user question is no longer waiting for an answer') =>
  Object.assign(new Error(message), { name: 'UserQuestionError', code })

/** Human answers go to the original Host waiter, never into a new model prompt. */
export class FeishuInteractions {
  constructor(bridge) {
    this.bridge = bridge
    this.pending = new Map()
    this.forwarded = new WeakSet()
    this.writes = Promise.resolve()
    this.closed = false
  }

  install(ctx) {
    const inputs = this
    for (const [kind, event] of [['approval', 'approval/request'], ['questions', 'user-questions/request']]) {
      ctx.on(event, function (request, next) {
        if (inputs.closed || inputs.forwarded.has(request)) return next()
        return inputs.request(kind, request, this, event, next)
      }, { prepend: true })
    }
  }

  async targets(request) {
    const b = this.bridge
    const agent = request.agent
    if (!agent?.id || !agent.session || agent.session.header?.origin === 'subagent') return []
    const cwd = b.ctx.workingDirectory.get(agent.session)
    await allowedDirectory(cwd, b.config.workspaceRoots)
    await b.requireSession(agent.id)
    const targets = new Map()
    for (const candidate of values(b.bindings)) {
      if (candidate.canonicalChatId) continue
      const target = b.canonicalTarget(candidate)
      const binding = b.binding(target)
      if (!authorized(b.config, target.userId, target.chatId, target.chatType)) continue
      if (binding.notify !== 'all' && !(binding.notify === 'watched' && binding.watched.includes(agent.id)) &&
          !b.hasTaskCard(target, agent.id)) continue
      targets.set(`${target.chatId}:${target.userId}`, target)
    }
    return [...targets.values()]
  }

  async request(kind, request, scope, event, next) {
    const b = this.bridge
    let targets, display, cards
    const id = randomUUID()
    try {
      if (b.closed || b.closing || this.closed) return next()
      targets = await this.targets(request)
      if (!targets.length) return next()
      const sessionId = request.agent.id
      const title = b.userTextOf(request.agent.session) ||
        (await b.ctx.sessionQuery.readTitle(sessionId, b.abort.signal).catch(() => undefined))?.title || sessionId
      const localized = request.displayReason
      display = { kind, sessionId, title,
        ...(kind === 'approval'
          ? { toolName: request.toolName, reason: localized?.zh_CN ?? localized?.['zh-CN'] ?? localized?.zh ?? localized?.en ?? request.reason ?? '' }
          : { questions: structuredClone(request.questions) }),
      }
      cards = targets.map(target => {
        const cardId = stableUuid(`interaction:${id}:${target.chatId}:${target.userId}`)
        return { id: cardId, target, presentation: interactionCard(cardId, display) }
      })
    } catch {
      // Oversized questions and unavailable storage/session views keep their original UI.
      b.ctx.logger.warn('飞书交互卡片暂未建立，本次确认继续由 DSH 处理。')
      return next()
    }
    if (this.closed || b.closed || b.closing) return next()
    const result = Promise.withResolvers()
    // The original request may abort while its cards are being persisted.
    void result.promise.catch(() => {})
    const state = { id, kind, request, display, cards, result, controller: new AbortController(), done: false, opening: Promise.resolve() }
    this.pending.set(id, state)
    const aborted = () => this.finish(state, kind === 'approval' ? 'cancelled' : undefined,
      '请求已取消或等待已结束。', kind === 'questions' ? request.signal?.reason ?? questionError('ASK_ABORTED') : undefined)
    state.aborted = aborted
    request.signal?.addEventListener('abort', aborted, { once: true })
    if (request.signal?.aborted) aborted()
    state.opening = this.open(state)
    try {
      await state.opening
    } catch {
      // Do not suppress the normal Web answerer after a failed durable write.
      state.done = true
      request.signal?.removeEventListener('abort', aborted)
      state.controller.abort()
      this.queueFinalCards(state, '卡片建立失败，请在 DSH 处理本次确认。', 'expired')
      b.ctx.logger.warn('飞书交互卡片保存失败，本次确认继续由 DSH 处理。')
      return next()
    }
    if (!state.done) {
      this.forward(state, scope, event)
      if (kind === 'questions' && request.wait?.timed) this.attachWait(state)
    }
    return result.promise
  }

  async open(state) {
    const b = this.bridge
    for (const entry of state.cards) {
      if (state.done || this.closed || b.closed || b.closing) break
      await b.writeOutbox(entry.id, current => {
        if (current || state.done) return
        const target = b.canonicalTarget(entry.target)
        return {
          id: entry.id, chatId: target.chatId, userId: target.userId, chatType: target.chatType,
          receiveId: target.receiveId, receiveIdType: target.receiveIdType,
          sessionId: state.display.sessionId, text: `${state.kind === 'approval' ? '等待权限确认' : '等待回答'} · ${state.display.title}`,
          ...entry.presentation, interaction: { id: state.id, kind: state.kind, state: 'pending',
            autoRecall: state.kind === 'approval' || state.display.questions.some(question => question.intent?.kind === 'approval') },
          status: 'pending', createdAt: b.now(), updatedAt: b.now(), attempts: 0, nextAt: 0, revision: 1,
        }
      })
    }
    b.scheduleOutbox()
  }

  forward(state, scope, event) {
    const b = this.bridge
    const signal = state.request.signal
      ? AbortSignal.any([state.request.signal, state.controller.signal]) : state.controller.signal
    const copy = { ...state.request, signal }
    this.forwarded.add(copy)
    // Cordis next() is zero-argument. Redispatch a copy through the public scoped
    // waterfall so the other answerers get their own cancellable lifetime without
    // mutating the borrowed request or appending a second approval audit pair.
    const fallback = () => state.kind === 'approval' ? 'unavailable' : Promise.reject(questionError('NO_PROVIDER'))
    void Promise.resolve().then(() => b.ctx.waterfall(scope, event, copy, fallback)).then(value => {
      if (state.done || (state.kind === 'approval' && !['allowed-once', 'rejected', 'cancelled'].includes(value))) return
      this.finish(state, value, '已在 DSH 处理本次确认。')
    }, error => {
      if (state.done) return
      if (['ASK_ABORTED', 'ASK_TIMED_OUT', 'ASK_CANCELLED'].includes(error?.code)) this.finish(state, undefined,
        error.code === 'ASK_TIMED_OUT' ? '等待时间已结束，请在 DSH 查看后续问题。' : '请求已取消。', error)
      // A disconnected or missing Web answerer must not close the Feishu waiter.
    })
  }

  attachWait(state) {
    const b = this.bridge
    const service = b.ctx.get?.('userQuestions')
    if (!service?.attachWait) return
    const signal = state.controller.signal
    state.waiting = (async () => {
      for await (const frame of service.attachWait(state.request.agent, state.request.wait.callId, signal)) {
        if (state.done || !Number.isFinite(frame.remainingMs)) break
        state.timer = setTimeout(() => this.finish(state, undefined,
          '等待时间已结束，请在 DSH 查看后续问题。', questionError('ASK_TIMED_OUT')),
        Math.max(0, Math.min(frame.remainingMs, 2_147_483_647)))
        state.timer.unref?.()
      }
    })().catch(() => {})
  }

  finish(state, value, summary, error) {
    if (state.done) return false
    state.done = true // Synchronous latch: distinct rapid clicks and competing UIs settle once.
    state.request.signal?.removeEventListener('abort', state.aborted)
    clearTimeout(state.timer)
    state.controller.abort(questionError('ASK_ABORTED'))
    const expired = error || value === 'cancelled' || value === 'unavailable'
    this.queueFinalCards(state, summary, expired ? 'expired' : 'answered')
    if (error) state.result.reject(error)
    else state.result.resolve(value)
    return true
  }

  finalCard(record, summary, state = 'expired') {
    return messageCard(record.id, {
      title: state === 'answered' ? 'DSH · 已处理' : 'DSH · 等待已结束',
      text: `**对话**　${escapeMarkdown(record.sessionId)}\n\n${escapeMarkdown(summary)}`,
      color: state === 'answered' ? 'green' : 'grey',
    })
  }

  queueFinalCards(state, summary, status) {
    const operation = this.writes.then(async () => {
      await state.opening.catch(() => {})
      for (const entry of state.cards) await this.retire(entry.id, summary, status)
    })
    this.writes = operation.catch(() => this.bridge.ctx.logger.warn('飞书确认结果卡片暂未更新，旧选项已停止接收。'))
    void this.writes.then(() => { this.pending.delete(state.id) })
  }

  shouldRecall(record) {
    const interaction = record.interaction
    return Boolean(interaction && !interaction.recallBlocked && interaction.state !== 'pending' &&
      (interaction.kind === 'approval' || interaction.autoRecall))
  }

  retire(id, summary, status = 'expired') {
    const b = this.bridge
    return b.writeOutbox(id, current => {
      if (!current?.interaction || current.interaction.state !== 'pending') return
      // Older permission questions have no flag, but their server-side actions
      // still distinguish explicit permission options from ordinary forms.
      const autoRecall = current.interaction.autoRecall ?? (current.interaction.kind === 'approval' ||
        Object.values(current.actions ?? {}).some(action => action.name === 'respond' && /^option:\d+$/.test(action.argument)))
      const retired = { ...current, ...this.finalCard(current, summary, status), text: summary,
        interaction: { ...current.interaction, autoRecall, state: status },
        revision: current.revision + 1, updatedAt: b.now(),
        status: current.messageId ? 'pending' : 'failed',
        nextAt: current.attempts ? current.nextAt : 0,
      }
      if (this.shouldRecall(retired)) {
        // Never create an unseen card just to remove it. An attempted send may
        // already exist remotely: recover its receipt with the same UUID first.
        retired.status = current.messageId || current.interaction.sendStarted || current.attempts ? 'pending' : 'recalled'
        retired.nextAt = 0
      }
      return retired
    })
  }

  hasOrphans() {
    return values(this.bridge.outbox).some(record =>
      (record.interaction?.state === 'pending' && !this.pending.has(record.interaction.id)) ||
      (record.messageId && ['sent', 'failed'].includes(record.status) && this.shouldRecall(record)))
  }

  async expireOrphans() {
    await this.writes
    for (const record of values(this.bridge.outbox)) {
      if (record.interaction?.state === 'pending' && !this.pending.has(record.interaction.id)) {
        await this.retire(record.id, '这次等待已结束，旧选项已失效。请在 DSH 查看当前请求。')
      } else if (record.messageId && ['sent', 'failed'].includes(record.status) && this.shouldRecall(record)) {
        // Also retire delivered permission cards left by an earlier version,
        // including failed final edits whose original message still exists.
        await this.bridge.writeOutbox(record.id, current => ['sent', 'failed'].includes(current.status) && this.shouldRecall(current)
          ? { ...current, status: 'pending', nextAt: 0, updatedAt: this.bridge.now() } : undefined)
      }
    }
  }

  answerBatch(state, argument, form = {}) {
    const questions = state.display.questions
    if (argument.startsWith('option:')) {
      const question = questions[0]
      const index = argument.slice(7)
      if (questions.length !== 1 || question.intent?.kind !== 'approval' || !/^(0|[1-9]\d*)$/.test(index) ||
          !question.options?.[Number(index)]) throw new Error('Invalid approval option')
      return { answers: [{ id: question.id, selected: [question.options[Number(index)].label] }] }
    }
    if (questions.some(question => question.intent?.kind === 'approval') || !['submit', 'skip'].includes(argument)) throw new Error('Invalid question action')
    if (argument === 'skip') return { answers: questions.map(question => ({ id: question.id, selected: [] })) }
    const allowed = new Set(questions.flatMap((_, index) => [`q_${index}`, `q_${index}_custom`]))
    if (Object.keys(form).some(key => !allowed.has(key))) throw new Error('Unknown answer field')
    return { answers: questions.map((question, index) => {
      const raw = form[`q_${index}`]
      if (raw !== undefined && (question.multiSelect ? !Array.isArray(raw) : typeof raw !== 'string')) throw new Error('Invalid option shape')
      const indices = raw === undefined || raw === '' ? [] : Array.isArray(raw) ? raw : [raw]
      if (new Set(indices).size !== indices.length || (!question.multiSelect && indices.length > 1)) throw new Error('Duplicate answer')
      const selected = indices.map(value => {
        if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value) || !question.options?.[Number(value)]) throw new Error('Unoffered answer')
        return question.options[Number(value)].label
      })
      const custom = form[`q_${index}_custom`]
      if (custom !== undefined && (typeof custom !== 'string' || Array.from(custom).length > this.bridge.config.maxPromptChars)) throw new Error('Invalid custom answer')
      const text = custom?.trim()
      if (!question.multiSelect && selected.length && text) throw new Error('Choose one answer source')
      return { id: question.id, selected, ...(text ? { custom: text } : {}) }
    }) }
  }

  async answer(record, clicked, action) {
    const toast = (type, content) => ({ toast: { type, content } })
    const state = this.pending.get(record.interaction?.id)
    if (!state || state.done || record.interaction.state !== 'pending') return toast('info', '这次等待已结束，请查看最新消息。')
    try {
      const b = this.bridge
      await b.requireSession(record.sessionId)
      await allowedDirectory(b.ctx.workingDirectory.get(state.request.agent.session), b.config.workspaceRoots)
      if (state.done || this.closed || b.closed || b.closing) return toast('info', '这次等待已结束。')
      let answer
      if (state.kind === 'approval') {
        if (!['allowed-once', 'rejected'].includes(action.argument)) throw new Error('Invalid approval decision')
        answer = action.argument
      } else answer = this.answerBatch(state, action.argument, clicked.formValue)
      const summary = state.kind === 'approval'
        ? answer === 'allowed-once' ? '已在飞书允许本次操作。' : '已在飞书取消本次操作。'
        : action.argument === 'skip' ? '已跳过本次询问；空答案不会作为同意。' : '已在飞书提交回答。'
      if (!this.finish(state, answer, summary)) return toast('info', '这次等待已处理。')
      // A raw callback card can race the recall and resurrect the old message.
      if (state.kind === 'approval' || record.interaction.autoRecall) return toast('success', summary)
      return { ...toast('success', summary), card: { type: 'raw', data: this.finalCard(record, summary, 'answered').card } }
    } catch {
      return toast('error', '请检查选项与文字：单选题请只选一项或填写文字，然后重新提交。')
    }
  }

  async close() {
    this.closed = true
    const waits = []
    for (const state of this.pending.values()) {
      if (state.waiting) waits.push(state.waiting)
      this.finish(state, state.kind === 'approval' ? 'cancelled' : undefined,
        '机器人已重连或停止，本次等待已结束。', state.kind === 'questions' ? questionError('ASK_ABORTED') : undefined)
    }
    await this.writes
    await Promise.allSettled(waits)
  }
}
