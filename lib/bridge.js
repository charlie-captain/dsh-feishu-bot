import path from 'node:path'
import { opendir } from 'node:fs/promises'
import { InputError, allowedDirectory, authorized, incomingMessage, parseCommand, stableUuid, truncate, validOpenId } from './security.js'
import { MENU_NODES, MENU_OPTIONS, parseMenuEvent } from './menu.js'
import { FeishuInteractions } from './interactions.js'
import { FeishuControls } from './control.js'
import { FeishuResults } from './results.js'
import { FeishuMedia } from './media.js'
import { FeishuSessionControl } from './session-control.js'
import { parseQuietWindow, formatQuietWindow, inQuietWindow, quietUntil, normalizeQuiet, QUIET_FORMAT_HINT } from './quiet.js'
import { permissionCatalog, currentPermission, validatePermission, setPermission } from './permissions.js'
import { userMessageAt, userMessagePreview } from './projection.js'
import { messageCard, taskCard, parseCardEvent, truncateMarkdown, durationLabel, escapeMarkdown, NAVIGATION, NOTIFY_LABELS, PHASE_LABELS, TERMINAL_PHASES, PAGE_SIZE } from './cards.js'

export const HELP = `## DSH 飞书助手

通过飞书菜单栏“会话 → 列出会话”切换对话；“工作区 → 完整菜单”可打开全部命令按钮，“设置”可直接修改安全配置，“会话 → 新建对话”选择目录后创建对话。
私聊发送“菜单”“会话”“新建对话”“状态”“通知设置”“权限模式”“模型设置”也可打开对应面板。
控制命令、菜单和设置按钮均由系统直接处理，不经过 AI 思考；未知命令直接返回用法提示。
选好对话后直接发送任务；引用任务卡片回复可继续对应对话。只有任务文字、ask 和 reply 提交给 AI。

### 兼容原有命令

- \`/dsh sessions [关键词]\` — 列出可用对话
- \`/dsh use <编号或会话ID前缀>\` — 选择对话
- \`/dsh dirs [绝对目录]\` — 列出可选工作目录
- \`/dsh new <目录编号或绝对路径>\` — 在目录中新建对话
- \`/dsh ask <内容>\` — 继续当前对话
- \`/dsh reply <编号或ID前缀> <内容>\` — 向指定对话提交
- \`/dsh notify watched|all|off\` — 通知范围
- \`/dsh mode [模式]\` — 查看或修改当前会话的权限模式
- \`/dsh stop [编号或会话ID前缀]\` — 停止当前执行的一轮，保留排队消息
- \`/dsh queue\` — 查看待处理消息并按按钮移除
- \`/dsh result\` — 分页查看当前对话最近一份完整回答
- \`/dsh result download\` — 下载完整回答 Markdown
- \`/dsh results\` — 最近的完成结果列表
- \`/dsh model [供应商 模型]\` — 查看或切换当前对话的模型
- \`/dsh effort [档位]\` — 查看或设置推理强度
- \`/dsh preset [编号]\` — 新建会话使用的 DSH 预设
- \`/dsh plan [on|off]\` — 查看或切换计划模式
- \`/dsh compact\` — 压缩当前对话上下文
- \`/dsh notify quiet 22:00-08:00\` — 静默时段（\`off\` 关闭）
- \`/dsh diagnostics\` — 可复制的连接与运行诊断
- \`/dsh status\` — 当前对话及连接状态
- \`/dsh unbind\` — 解除绑定并清空订阅
- \`/dsh whoami\` — 查看飞书 open_id / chat_id
- \`/dsh whoami bind\` — 白名单为空时，在私聊中自动绑定当前用户

群聊请 @机器人 使用命令，或引用自己的任务卡片并 @机器人 回复。`

const bindingKey = item => stableUuid(`binding:${item.chatId}:${item.userId}`)
const menuChatId = userId => `menu:${userId}`
const personalChatId = (chatId, userId) => typeof chatId === 'string' && chatId.startsWith('oc_') && chatId !== userId
const values = table => [...table.entries()].map(([, value]) => value)
const backoff = attempts => Math.min(60_000, 1000 * 2 ** Math.min(attempts, 6))
const PROGRESS_EVENTS = new Set(['turn/start', 'user/message', 'step/start', 'tool/call', 'tool/result', 'approval/asked', 'approval/decided'])
const withoutExecutionOutput = ({ outputTail, outputJobs, outputGap, ...live }) => live
const withoutResults = live => ({ ...live, result: '', resultId: undefined })
const replyAnchor = item => item.id && !item.menuEventId && !item.cardAction
  ? { replyToMessageId: item.id } : {}
const continuation = target => target.chatType === 'group'
  ? '可引用本回执并 @机器人 回复文字，或 @机器人 /dsh ask 内容。'
  : '可直接发送文字继续此对话。'
const notificationHint = binding => binding.notify === 'off'
  ? '当前完成通知已关闭，可用 /dsh notify watched 开启。'
  : '任务结束后自动推送通知。'

export class FeishuBridge {
  constructor(ctx, config, domain, transport, now = Date.now, projection, env = {}) {
    this.ctx = ctx
    this.env = env
    this.projection = projection
    this.config = config
    this.transport = transport
    this.now = now
    this.bindings = domain.table('bindings')
    this.inbox = domain.table('inbox')
    this.outbox = domain.table('outbox')
    this.completions = domain.table('completions')
    this.admission = Promise.resolve()
    this.outWrites = Promise.resolve()
    this.notifications = Promise.resolve()
    this.routing = Promise.resolve()
    this.activity = Promise.resolve()
    this.typing = new Map()
    this.progressTurns = new Map()
    this.taskClaims = new Map()
    this.interactions = new FeishuInteractions(this)
    this.controls = new FeishuControls(this)
    this.results = new FeishuResults(this)
    this.media = new FeishuMedia(ctx, config, transport, now)
    this.sessionControl = new FeishuSessionControl(this)
    this.abort = new AbortController()
    this.closed = false
  }

  start() {
    if (this.closed || this.started) return
    this.started = true
    this.timer = setInterval(() => this.wake(), 1000)
    this.timer.unref?.()
    this.progressTimer = setInterval(() => {
      void this.refreshProgress().catch(() => this.ctx.logger.warn('飞书进度刷新暂时失败，稍后重试。'))
    }, 15_000)
    this.progressTimer.unref?.()
    this.wake()
    this.scheduleOutbox()
  }

  refreshableTask(record) {
    if (this.closed || this.closing || record?.status !== 'sent' || !record.messageId || record.attempts) return false
    const live = record.live
    if (!live || live.phase === 'queued' || TERMINAL_PHASES.has(live.phase) || !Number.isSafeInteger(live.turn) ||
        this.progressTurns.get(record.sessionId) !== live.turn) return false
    if (this.now() - Math.max(live.updatedAt, live.refreshedAt ?? 0) < 15_000) return false
    const target = this.canonicalTarget(record)
    return authorized(this.config, target.userId, target.chatId, target.chatType)
  }

  refreshProgress() {
    if (this.closed || this.closing) return Promise.resolve()
    if (this.progressFlight) return this.progressFlight
    // No request or extra queue boundary for idle bridges. Never create a new card.
    if (!values(this.outbox).some(record => this.refreshableTask(record))) return Promise.resolve()
    const operation = this.activity.then(async () => {
      const candidates = values(this.outbox).filter(record => this.refreshableTask(record))
      if (!candidates.length) return
      const rows = new Map((await this.sessionRows()).map(row => [row.sessionId, row]))
      for (const record of candidates) {
        if (this.closed || this.closing) break
        const row = rows.get(record.sessionId)
        if (!row?.running || row.cwd !== record.live.cwd || row.formatStatus === 'migration-required') continue
        await this.updateTask(record, record.sessionId, live => {
          // Events, completion, delivery failure or shutdown may have won the race.
          const current = this.outbox.get(record.id)
          if (!this.refreshableTask(current) || current.revision !== record.revision) return
          return { ...live, refreshedAt: this.now() }
        }, undefined, record.notification, { id: record.id })
      }
    })
    this.activity = operation.catch(() => {})
    this.progressFlight = operation.finally(() => { this.progressFlight = undefined })
    return this.progressFlight
  }

  scheduleOutbox(minDelay = 0) {
    clearTimeout(this.outTimer)
    this.outTimer = undefined
    if (!this.started || this.closed || this.closing || this.outFlight) return
    const pending = values(this.outbox).filter(record => record.status === 'pending')
    if (!pending.length) return
    const nextAt = pending.reduce((earliest, record) => Math.min(earliest, record.nextAt), Infinity)
    this.outTimer = setTimeout(() => {
      this.outTimer = undefined
      void this.processOutbox().catch(() => this.ctx.logger.warn('飞书推送队列暂时失败，稍后重试。'))
    }, Math.max(minDelay, Math.min(60_000, nextAt - this.now()), 0))
    this.outTimer.unref?.()
  }

  wake() {
    if (this.closed) return
    void this.processInbox().catch(() => this.ctx.logger.warn('飞书入站队列暂时失败，稍后重试。'))
    void this.processCompletions().catch(() => this.ctx.logger.warn('飞书完成通知队列暂时失败，稍后重试。'))
    void this.processOutbox().catch(() => this.ctx.logger.warn('飞书推送队列暂时失败，稍后重试。'))
    this.reconcileTyping()
  }

  startTyping(item) {
    if (this.closed || this.typing.has(item.id) || !this.transport.addTyping || !this.transport.removeTyping ||
        !authorized(this.config, item.userId, item.chatId, item.chatType)) return
    const state = { messageId: item.id, chatId: item.chatId, userId: item.userId, createdAt: this.now(), attempts: 0, nextAt: 0 }
    this.typing.set(item.id, state)
    // Feedback never holds the durable receipt, prompt admission or WebSocket ack.
    state.adding = Promise.resolve().then(() => this.transport.addTyping(item.id)).then(result => {
      state.reactionId = result?.reactionId
      if (!state.reactionId) throw new Error('Missing reaction receipt')
      if (state.stopped || this.closed) return this.stopTyping(item.id)
    }).catch(() => {
      if (!state.reactionId) this.typing.delete(item.id)
      this.warnTyping()
    })
  }

  warnTyping() {
    if (this.typingWarningAt !== undefined && this.now() - this.typingWarningAt < 300_000) return
    this.typingWarningAt = this.now()
    this.ctx.logger.warn('飞书处理提示暂未更新；请检查应用的 im:message.reactions:write_only 权限。任务仍正常处理。')
  }

  stopTyping(messageId) {
    const state = this.typing.get(messageId)
    if (!state) return Promise.resolve()
    state.stopped = true
    if (!state.reactionId) return Promise.resolve()
    if (state.removing) return state.removing
    state.removing = Promise.resolve().then(() => this.transport.removeTyping(messageId, state.reactionId)).then(() => {
      this.typing.delete(messageId)
    }).catch(() => {
      state.attempts += 1
      state.nextAt = this.now() + backoff(state.attempts)
      this.warnTyping()
    }).finally(() => { state.removing = undefined })
    return state.removing
  }

  reconcileTyping() {
    for (const state of this.typing.values()) {
      const item = this.inbox.get(state.messageId)
      // A bounded lifetime also clears feedback after lost events or a stuck turn.
      if (this.closed || this.now() - state.createdAt >= 30 * 60_000 ||
          (item?.status === 'done' && !state.sessionId)) state.stopped = true
      if (state.stopped && state.nextAt <= this.now()) void this.stopTyping(state.messageId)
    }
  }

  claimed({ sessionId, requestId, turn }) {
    if (this.closed || typeof requestId !== 'string' || !Number.isSafeInteger(turn) || turn < 0) return
    // A turn can start for a Web prompt ahead of ours. Bind only the exact
    // durable request the Host actually claimed, including pre-step rejection.
    for (const state of this.typing.values()) {
      if (!state.stopped && state.sessionId === sessionId && state.requestId === requestId) state.turn = turn
    }
    const key = `${sessionId}:${turn}`
    this.taskClaims.set(key, requestId)
    if (this.taskClaims.size > 256) this.taskClaims.delete(this.taskClaims.keys().next().value)
    // Persist the association independently of typing feedback and before the
    // first progress write. Queued receipts must keep their own quote anchors.
    for (const record of values(this.outbox)) {
      if (record.sessionId !== sessionId || !record.live?.lastRequest ||
          stableUuid(`${this.config.appId}:prompt:${record.live.lastRequest}`) !== requestId) continue
      void this.writeOutbox(record.id, current => current?.live ? {
        ...current, live: { ...current.live, claimedTurn: turn },
      } : undefined).catch(() => this.ctx.logger.warn('飞书任务轮次关联暂未保存，后续进度会继续同步。'))
    }
  }

  discarded({ sessionId, requestId }) {
    if (this.closed || typeof requestId !== 'string') return
    for (const state of this.typing.values()) {
      if (state.sessionId === sessionId && state.requestId === requestId) void this.stopTyping(state.messageId)
    }
    for (const record of values(this.outbox)) {
      if (record.sessionId !== sessionId || record.live?.phase !== 'queued' || !record.live.lastRequest ||
          stableUuid(`${this.config.appId}:prompt:${record.live.lastRequest}`) !== requestId) continue
      void this.updateTask(record, sessionId, live => live?.phase === 'queued' ? {
        ...live, phase: 'aborted', detail: '消息已从待处理队列移除。', updatedAt: this.now(),
      } : undefined, undefined, record.notification, { id: record.id })
        .catch(() => this.ctx.logger.warn('飞书排队消息的移除状态暂未保存。'))
    }
  }

  async accept(data) {
    if (this.closed) return
    const item = incomingMessage(data, this.config, this.now())
    if (!item) return
    // Plain group replies are admitted only when their quote points at a persisted
    // bot message for this exact user and chat. Unknown quoted group chatter is ignored.
    if (item.chatType === 'group' && !parseCommand(item.text) && !this.hasKnownQuote(item)) return
    // Serialize only receipt writes. Commands never delay WebSocket acknowledgements.
    const operation = this.admission.then(async () => {
      if (this.closed || this.inbox.get(item.id)) return
      if (item.chatType === 'p2p' && personalChatId(item.chatId, item.userId)) await this.rememberPersonalChat(item.userId, item.chatId)
      const records = values(this.inbox)
      if (parseCommand(item.text)?.name === 'whoami' && records.some(record =>
        record.chatId === item.chatId && record.userId === item.userId &&
        parseCommand(record.text)?.name === 'whoami' && record.createdAt > this.now() - 60_000)) return
      if (records.filter(record => record.status === 'pending').length >= 500) throw new Error('Inbox capacity reached')
      await this.inbox.put(item.id, item)
      this.startTyping(item)
    })
    this.admission = operation.catch(() => {})
    await operation
    // Do not await DSH or network work inside the event handler.
    queueMicrotask(() => this.wake())
  }

  hasKnownQuote(item) {
    const ids = new Set([item.parentId, item.rootId].filter(Boolean))
    if (!ids.size) return false
    return values(this.outbox).some(record => record.messageId && record.sessionId &&
      this.canonicalTarget(record).chatId === item.chatId && record.userId === item.userId && ids.has(record.messageId))
  }

  knownPersonalChats(userId) {
    const ids = new Set()
    const add = record => {
      if (record?.userId !== userId || record.chatType !== 'p2p') return
      if (personalChatId(record.chatId, userId)) ids.add(record.chatId)
      if (personalChatId(record.canonicalChatId, userId)) ids.add(record.canonicalChatId)
    }
    for (const record of values(this.bindings)) add(record)
    for (const record of values(this.inbox)) add(record)
    for (const record of values(this.outbox)) add(record)
    for (const completion of values(this.completions)) for (const target of completion.targets) add(target)
    return [...ids]
  }

  menuTarget(userId) {
    const known = this.knownPersonalChats(userId)
    const chats = this.config.allowedChatIds.length
      ? known.filter(chatId => this.config.allowedChatIds.includes(chatId))
      : known
    if (chats.length) return { chatId: chats[0], receiveId: chats[0], receiveIdType: 'chat_id', identityOnly: false }
    return {
      chatId: menuChatId(userId), receiveId: userId, receiveIdType: 'open_id',
      identityOnly: this.config.allowedChatIds.length > 0,
    }
  }

  async acceptMenu(data) {
    if (this.closed) return { accepted: false, reason: 'closed' }
    const menu = parseMenuEvent(data, this.config, this.now())
    if (!menu || !this.config.allowedOpenIds.includes(menu.userId)) return { accepted: false, reason: 'ignored' }
    const operation = this.admission.then(async () => {
      if (this.closed) return 'closed'
      const existing = this.inbox.get(menu.id)
      if (existing) {
        if (existing.status === 'pending') await this.menuFeedback(existing)
        return 'duplicate'
      }
      const records = values(this.inbox)
      if (records.filter(record => record.status === 'pending').length >= 500) throw new Error('Inbox capacity reached')
      const target = this.menuTarget(menu.userId)
      const item = {
        id: menu.id, menuEventId: menu.eventId, eventKey: menu.eventKey,
        chatId: target.chatId, userId: menu.userId, chatType: 'p2p', text: menu.text,
        receiveId: target.receiveId, receiveIdType: target.receiveIdType,
        identityOnly: target.identityOnly, status: 'pending', createdAt: menu.createdAt,
        attempts: 0, nextAt: 0,
      }
      await this.inbox.put(menu.id, item)
      // Persist visible feedback before queue work; never wait for Feishu HTTP here.
      await this.menuFeedback(item)
      return 'accepted'
    })
    this.admission = operation.catch(() => {})
    const result = await operation
    if (result === 'accepted') queueMicrotask(() => this.wake())
    return { accepted: result === 'accepted', duplicate: result === 'duplicate', reason: result === 'duplicate' ? 'duplicate' : undefined }
  }

  async acceptCard(data) {
    const clicked = parseCardEvent(data, this.config, this.now())
    const toast = (type, content) => ({ toast: { type, content } })
    if (this.closed || !clicked) return toast('error', '卡片事件已失效，请重新打开菜单。')
    const operation = this.admission.then(async () => {
      if (this.closed) return toast('error', '机器人正在重连，请稍后点击。')
      const record = values(this.outbox).find(row => row.messageId === clicked.messageId &&
        row.userId === clicked.userId && (clicked.chatId === undefined || this.canonicalTarget(row).chatId === clicked.chatId))
      if (!record || record.createdAt < this.now() - this.config.retentionDays * 86_400_000 ||
        !authorized(this.config, clicked.userId, this.canonicalTarget(record).chatId, record.chatType)) return toast('error', '请使用自己聊天中的最新卡片。')
      if (record.interaction && record.interaction.state !== 'pending') return toast('info', '这次等待已结束，请查看最新消息。')
      if (!Object.hasOwn(record.actions ?? {}, clicked.token)) return toast('error', '请使用自己聊天中的最新卡片。')
      const action = record.actions[clicked.token]
      if (action.name === 'respond') return this.interactions.answer(record, clicked, action)
      // Mutating controls are one-shot per button, even for distinct rapid clicks.
      const id = ['new', 'stop', 'queue-remove', 'result-download'].includes(action.name)
        ? stableUuid(`card:${action.name}:${clicked.messageId}:${clicked.token}`) : clicked.id
      if (this.inbox.get(id)) return toast('success', '此操作已接收。')
      if (values(this.inbox).filter(item => item.status === 'pending').length >= 500) throw new Error('Inbox capacity reached')
      await this.inbox.put(id, {
        id, chatId: this.canonicalTarget(record).chatId, userId: clicked.userId, chatType: record.chatType,
        text: '', cardAction: action,
        ...(action.page !== undefined ? { updateMessageId: record.messageId } : {}),
        status: 'pending', createdAt: this.now(), attempts: 0, nextAt: 0,
      })
      return toast('success', '已接收，正在处理。')
    })
    this.admission = operation.catch(() => {})
    const result = await operation
    queueMicrotask(() => this.wake())
    return result
  }

  canonicalTarget(item) {
    if (item.chatType !== 'p2p' || item.chatId !== menuChatId(item.userId)) return item
    const alias = this.bindings.get(bindingKey(item))
    let chatId = alias?.canonicalChatId
    if (!personalChatId(chatId, item.userId)) {
      // A real binding can be durable before its alias pointer write succeeds.
      // Recover only an unambiguous, equally recent/newer personal destination.
      const candidates = values(this.bindings).filter(binding => !binding.canonicalChatId &&
        binding.chatType === 'p2p' && binding.userId === item.userId && personalChatId(binding.chatId, item.userId) &&
        binding.updatedAt >= (alias?.updatedAt ?? 0))
      if (candidates.length === 1) chatId = candidates[0].chatId
    }
    return personalChatId(chatId, item.userId)
      ? { ...item, chatId, receiveId: chatId, receiveIdType: 'chat_id' } : item
  }

  binding(item) {
    const target = this.canonicalTarget(item)
    return this.bindings.get(bindingKey(target)) ?? {
      chatId: target.chatId, userId: target.userId, chatType: target.chatType,
      receiveId: target.receiveId, receiveIdType: target.receiveIdType,
      sessionId: null, watched: [], notify: ['watched', 'all', 'off'].includes(this.config.defaultNotify) ? this.config.defaultNotify : 'all',
      sessions: [], directories: [], updatedAt: this.now(),
    }
  }

  async saveBinding(binding) {
    await this.routing
    const target = this.canonicalTarget(binding)
    await this.bindings.put(bindingKey(target), { ...target, updatedAt: this.now() })
  }

  rememberPersonalChat(userId, chatId) {
    if (!personalChatId(chatId, userId)) return Promise.resolve()
    const operation = this.routing.then(async () => {
      const alias = { chatId: menuChatId(userId), userId, chatType: 'p2p' }
      const source = this.bindings.get(bindingKey(alias))
      if (source?.canonicalChatId === chatId) return
      const target = { chatId, userId, chatType: 'p2p' }
      const existing = this.bindings.get(bindingKey(target))
      if (source && !source.canonicalChatId) {
        const preferred = existing && existing.updatedAt > source.updatedAt ? existing : source
        const merged = { ...preferred, ...target, receiveId: chatId, receiveIdType: 'chat_id',
          watched: [...new Set([...(source.watched || []), ...(existing?.watched || [])])].slice(-50),
          updatedAt: Math.max(source.updatedAt, existing?.updatedAt || 0),
        }
        delete merged.canonicalChatId
        await this.bindings.put(bindingKey(target), merged)
      }
      // Keep a durable alias instead of rewriting queue IDs. Completion fan-out
      // keys and already-attempted send UUID/recipient pairs remain unchanged.
      await this.bindings.put(bindingKey(alias), { ...this.binding(alias), ...alias, canonicalChatId: chatId, updatedAt: this.now() })
    })
    this.routing = operation.catch(() => {})
    return operation
  }

  async linkSessionWorkspace(row) {
    const registry = this.ctx.get('workspaceRegistry')
    if (!registry?.create) return false
    if (registry.archivedSessionIds.includes(row.sessionId)) {
      throw new InputError('此对话已在 DSH 归档，请先在 DSH 恢复后再选择。')
    }
    if (registry.list().some(workspace => workspace.sessionIds.includes(row.sessionId))) return true
    const workspace = await registry.create(row.cwd)
    await workspace.attachSession(row.sessionId)
    return true
  }

  async bind(binding, sessionId, row) {
    row ??= await this.requireSession(sessionId)
    const linked = await this.linkSessionWorkspace(row)
    const operation = this.routing.then(async () => {
      // Workspace I/O can overlap a personal-chat merge or settings change.
      // Read the canonical binding on the routing chain before applying selection.
      const current = this.binding(binding)
      const next = { ...current, sessionId, watched: [...new Set([...current.watched, sessionId])].slice(-50),
        workspaceLinkedSessionId: linked ? sessionId : undefined, updatedAt: this.now() }
      await this.bindings.put(bindingKey(next), next)
      return next
    })
    this.routing = operation.catch(() => {})
    return operation
  }

  async sessionRows() {
    const { items } = await this.ctx.sessionController.list({}, this.abort.signal)
    // Share filesystem checks only within this observation. Later actions still
    // revalidate changed roots, removed directories and retargeted symlinks.
    const directories = new Map()
    const results = await Promise.all(items.filter(row => row.origin !== 'subagent' && row.cwd).map(async row => {
      if (!directories.has(row.cwd)) directories.set(row.cwd, allowedDirectory(row.cwd, this.config.workspaceRoots))
      try { return { ...row, cwd: await directories.get(row.cwd) } } catch (error) {
        if (error instanceof InputError) return null
        throw error
      }
    }))
    return results.filter(Boolean)
  }

  async requireSession(sessionId) {
    const row = (await this.sessionRows()).find(row => row.sessionId === sessionId)
    if (!row) throw new InputError('该对话不存在、不可见，或工作目录不在允许范围内。请重新 /dsh sessions。')
    if (row.formatStatus === 'migration-required') {
      throw new InputError('该对话当前无法接收消息，请先在 DSH 中恢复或升级此对话。')
    }
    return row
  }

  async resolveSession(selector, binding) {
    if (!selector) throw new InputError('请指定对话编号或会话 ID 前缀，例如 /dsh use 1。')
    if (/^\d+$/.test(selector)) {
      const sessionId = binding.sessions[Number(selector) - 1]
      if (!sessionId) throw new InputError('编号无效，请先 /dsh sessions。')
      return this.requireSession(sessionId)
    }
    if (selector.length < 6) throw new InputError('会话 ID 前缀至少需要 6 个字符。')
    const rows = (await this.sessionRows()).filter(row => row.sessionId.startsWith(selector))
    if (rows.length !== 1) throw new InputError('未找到唯一对话，请使用更长的 ID，或先列出对话再按编号选择。')
    return this.requireSession(rows[0].sessionId)
  }

  writeOutbox(id, transform) {
    const operation = this.outWrites.then(async () => {
      if (this.closed) return
      const next = transform(this.outbox.get(id))
      if (next) {
        await this.outbox.put(id, next)
        this.scheduleOutbox()
      }
      return next
    })
    this.outWrites = operation.catch(() => {})
    return operation
  }

  async enqueue(id, target, text, extra = {}) {
    const { cardOptions, updateExisting = false, ...metadata } = extra
    return this.writeOutbox(id, current => {
      if (current && !updateExisting && (!current.commandPending || metadata.commandPending)) return
      const body = truncateMarkdown(text, this.config.maxReplyChars)
      const presentation = messageCard(id, { text: body, ...(metadata.identity ? { groups: [] } : {}), ...cardOptions })
      if (current) return {
        ...current, ...metadata, ...presentation, text: body, commandPending: false,
        status: 'pending', updatedAt: this.now(), revision: current.revision + 1,
        // Preserve an ambiguous send's retry deadline and original recipient.
        nextAt: current.attempts ? current.nextAt : 0,
      }
      return {
        id, chatId: this.canonicalTarget(target).chatId, userId: target.userId, chatType: target.chatType,
        receiveId: target.receiveId, receiveIdType: target.receiveIdType,
        ...replyAnchor(target), text: body, identity: false, ...presentation,
        status: 'pending', createdAt: this.now(), updatedAt: this.now(), revision: 1,
        attempts: 0, nextAt: 0, ...metadata,
      }
    })
  }

  async enqueueMedia(id, target, media, extra = {}) {
    return this.writeOutbox(id, current => current ? undefined : {
      id, chatId: this.canonicalTarget(target).chatId, userId: target.userId, chatType: target.chatType,
      receiveId: target.receiveId, receiveIdType: target.receiveIdType,
      ...replyAnchor(target), text: media.name, media, identity: false, notification: false,
      status: 'pending', createdAt: this.now(), updatedAt: this.now(), revision: 1,
      attempts: 0, nextAt: 0, ...extra,
    })
  }

  async respond(item, text, extra = {}) {
    const source = item.updateMessageId
      ? values(this.outbox).find(row => row.messageId === item.updateMessageId && row.userId === item.userId && this.canonicalTarget(row).chatId === this.canonicalTarget(item).chatId)
      : undefined
    return this.enqueue(source?.id ?? stableUuid(`reply:${item.id}`), item, text, source ? { ...extra, updateExisting: true } : extra)
  }

  async menuFeedback(item) {
    const target = this.canonicalTarget(item)
    if (item.identityOnly || !authorized(this.config, target.userId, target.chatId, target.chatType)) return
    const label = MENU_NODES.find(node => node.event_key === item.eventKey)?.default_name || '菜单命令'
    return this.respond(item, `已收到“${label}”，正在处理，请稍候。`, {
      commandPending: true, cardOptions: { title: 'DSH · 正在处理' },
    })
  }

  async sessionTitles(rows) {
    const titles = new Map()
    if (!rows.length) return titles
    const query = this.ctx.sessionQuery
    if (typeof query.readTitleSnapshots === 'function') {
      // One corpus observation shares metadata discovery and bounds cold-log I/O.
      const results = await query.readTitleSnapshots(rows.map(row => row.sessionId), this.abort.signal).catch(error => {
        if (this.abort.signal.aborted) throw error
        return []
      })
      for (const result of results) {
        if (result.status === 'fulfilled') titles.set(result.sessionId, result.value.title?.title)
      }
    } else {
      // Compatibility with older query services, without unbounded log reads.
      let next = 0
      await Promise.all(Array.from({ length: Math.min(4, rows.length) }, async () => {
        while (next < rows.length) {
          const row = rows[next++]
          try {
            const title = await query.readTitle(row.sessionId, this.abort.signal)
            titles.set(row.sessionId, title?.title)
          } catch (error) {
            if (this.abort.signal.aborted) throw error
          }
        }
      }))
    }
    return titles
  }

  async fullMenu(item, binding) {
    const groups = []
    const buttons = MENU_OPTIONS.filter(option => option.key !== 'dsh_full_menu').map(option => {
      const command = parseCommand(option.command)
      return { label: option.default_name, name: command.name, argument: command.argument }
    })
    for (let index = 0; index < buttons.length; index += 4) groups.push(buttons.slice(index, index + 4))
    return this.respond(item, '完整菜单：选择任意命令继续。', {
      cardOptions: { title: 'DSH · 完整菜单', groups },
    })
  }

  settingsSummary() {
    const mode = this.config.defaultPermissionMode || '沿用 DSH 默认'
    return `当前设置\n通知范围：${NOTIFY_LABELS[this.config.defaultNotify] || '全部可用对话'}\n回答摘要：${this.config.includeResult ? '开' : '关'}\n回传产物：${this.config.includeArtifacts ? '开' : '关'}\n失败与中止通知：${this.config.notifyFailures ? '开' : '关'}\n新会话权限：${mode}`
  }

  async updateGlobalSetting(item, patch, label) {
    if (typeof this.env.applyPatch !== 'function') throw new InputError('设置服务暂不可用，请在 DSH 设置页修改。')
    await this.env.applyPatch(patch)
    return this.settingsPanel(item, `已更新：${label}`)
  }

  async updateChatSetting(item, key, value) {
    return this.updateGlobalSetting(item, { [key]: value }, key === 'includeResult' ? '回答摘要' : key === 'includeArtifacts' ? '回传产物' : '失败与中止通知')
  }

  async settingsPanel(item, notice = '') {
    const bool = (label, name, value) => ({ label: `${label}：${value ? '开' : '关'}`, name })
    return this.respond(item, `${notice ? `${notice}\n\n` : ''}${this.settingsSummary()}`, {
      cardOptions: { title: 'DSH · 设置', groups: [
        [
          { label: `通知：${NOTIFY_LABELS[this.config.defaultNotify] || '全部可用对话'}`, name: 'settings-notify' },
          bool('回答摘要', 'settings-result', this.config.includeResult),
          bool('回传产物', 'settings-artifacts', this.config.includeArtifacts),
          bool('失败通知', 'settings-failures', this.config.notifyFailures),
        ],
        [
          { label: '新会话权限', name: 'settings-permission' },
          { label: '刷新设置', name: 'settings' },
        ],
      ] },
    })
  }

  async settingsNotifyPanel(item) {
    return this.respond(item, '选择新聊天的默认完成通知范围。', { cardOptions: { title: 'DSH · 默认通知', groups: [[
      { label: '选过的对话', name: 'settings-notify', argument: 'watched', primary: this.config.defaultNotify === 'watched' },
      { label: '全部可用对话', name: 'settings-notify', argument: 'all', primary: this.config.defaultNotify === 'all' },
      { label: '关闭通知', name: 'settings-notify', argument: 'off', primary: this.config.defaultNotify === 'off' },
    ]] } })
  }

  async settingsPermissionPanel(item) {
    const options = this.env.permissions?.()?.defaultOptions ?? []
    return this.respond(item, '选择新建会话的默认权限模式。', { cardOptions: { title: 'DSH · 新会话权限', groups: [options.map(option => ({ label: option.name, name: 'settings-permission', argument: option.value, primary: option.value === this.config.defaultPermissionMode }))] } })
  }

  async home(item, binding, title = 'DSH · 控制面板', intro = '') {
    const text = `${intro ? `${intro}\n\n` : ''}连接：${this.transport.status() === 'connected' ? '已连接' : '重连中'}\n当前对话：${binding.sessionId || '未选择'}\n通知：${NOTIFY_LABELS[binding.notify]}\n\n选择或新建对话后，直接发送你的任务即可。`
    return this.respond(item, text, { cardOptions: { title, groups: [NAVIGATION, [{ label: '刷新状态', name: 'status' }, { label: '使用帮助', name: 'help' }]] } })
  }

  async listSessions(item, binding, argument = '', page = 0) {
    const rows = await this.sessionRows()
    // Browsing needs titles only for the visible page. Text search deliberately
    // observes every allowed title, in one batch, to preserve complete results.
    const titles = argument ? await this.sessionTitles(rows) : undefined
    const matches = argument ? rows.filter(row => `${titles.get(row.sessionId) || (titles.has(row.sessionId) ? '未命名对话' : '')} ${row.sessionId} ${row.cwd}`.toLowerCase().includes(argument.toLowerCase())) : rows
    const incomplete = argument && rows.some(row => !titles.has(row.sessionId))
    const lastPage = Math.max(0, Math.ceil(matches.length / PAGE_SIZE) - 1)
    page = Math.min(page, lastPage)
    const pageRows = matches.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
    const pageTitles = titles || await this.sessionTitles(pageRows)
    const visible = pageRows.map(row => ({ ...row, title: pageTitles.get(row.sessionId) || (pageTitles.has(row.sessionId) ? '未命名对话' : '标题暂未读取') }))
    await this.saveBinding({ ...binding, sessions: matches.slice(0, 20).map(row => row.sessionId) })
    const text = visible.map((row, i) => `${page * PAGE_SIZE + i + 1}. **${escapeMarkdown(truncate(row.title.replace(/\s+/g, ' '), 80))}**${row.running ? ' · 运行中' : ''}\n   ${escapeMarkdown(row.sessionId)}\n   ${escapeMarkdown(truncate(row.cwd, 240))}`).join('\n\n')
    const pages = []
    if (page > 0) pages.push({ label: '上一页', name: 'sessions', argument, page: page - 1 })
    if (page < lastPage) pages.push({ label: '下一页', name: 'sessions', argument, page: page + 1 })
    const empty = incomplete ? '会话标题暂未读全，搜索暂未完成。' : argument ? '没有找到匹配的对话，请尝试其他关键词。' : '没有找到允许目录内的对话。请先确认 workspaceRoots 配置，再通过飞书菜单栏“工作区 → 授权目录”新建对话，或私聊发送“新建对话”。'
    const content = text ? `可用对话（第 ${page + 1}/${lastPage + 1} 页）\n${text}\n\n点击对话按钮选择，然后直接发送任务。` : empty
    return this.respond(item, content + (incomplete ? '\n\n部分对话标题暂未读取，搜索结果可能不完整，请稍后重试。' : ''), {
      cardOptions: { title: 'DSH · 选择对话', groups: [...visible.map(row => [{ label: `${row.running ? '运行中 · ' : ''}${truncate(row.title, 24)}`, name: 'use', argument: row.sessionId, primary: row.sessionId === binding.sessionId }]), pages] },
    })
  }

  async historyPanel(item, binding, argument = '', page = 0) {
    if (!this.config.includeResult) throw new InputError('结果同步已关闭，无法查看历史任务。')
    const sessionId = argument || item.cardAction?.sessionId || binding.sessionId
    if (!sessionId) throw new InputError('请先选择对话，再查看历史任务。')
    if (item.cardAction?.sessionId && item.cardAction.sessionId !== sessionId) throw new InputError('历史任务与当前选择的对话不一致。')
    if (!authorized(this.config, item.userId, this.canonicalTarget(item).chatId, item.chatType)) throw new InputError('当前用户或聊天无权查看历史任务。')
    const target = this.canonicalTarget(item)
    const records = values(this.completions).filter(record => record.sessionId === sessionId && record.kind !== 'artifacts' && record.createdAt >= this.now() - this.config.retentionDays * 86_400_000 && record.targets.some(candidate => {
      const route = this.canonicalTarget(candidate)
      return route.userId === target.userId && route.chatId === target.chatId && route.chatType === target.chatType
    })).sort((a, b) => b.seq - a.seq)
    const pageSize = 6
    const lastPage = Math.max(0, Math.ceil(records.length / pageSize) - 1)
    page = Math.min(Math.max(0, Number.isSafeInteger(page) ? page : 0), lastPage)
    const visible = records.slice(page * pageSize, (page + 1) * pageSize)
    const label = reason => reason === 'completed' ? '已完成' : reason === 'aborted' ? '已停止' : reason === 'error' ? '出错' : reason
    const summary = visible.map((record, index) => `${page * pageSize + index + 1}. 第 ${record.turn} 轮 · ${label(record.reason)}\n${truncate(record.userText || '未记录任务文字', 120)}\n${truncate(record.text || '无回答摘要', 180)}`).join('\n\n')
    const groups = visible.map(record => [{ label: `第 ${record.turn} 轮 · ${label(record.reason)}`, name: 'result', argument: record.id, sessionId: record.sessionId }])
    const pages = []
    if (page > 0) pages.push({ label: '上一页', name: 'history', argument: sessionId, page: page - 1, sessionId })
    if (page < lastPage) pages.push({ label: '下一页', name: 'history', argument: sessionId, page: page + 1, sessionId })
    return this.respond(item, summary ? `历史任务（第 ${page + 1}/${lastPage + 1} 页）\n\n${summary}` : '当前保留期内没有历史任务。', {
      sessionId, cardOptions: { title: 'DSH · 历史任务', groups: [...groups, pages] },
    })
  }

  async notificationsPanel(item, binding) {
    return this.respond(item, `当前通知：${NOTIFY_LABELS[binding.notify]}\n已关注 ${binding.watched.length} 个对话。选择下方范围后立即生效。`, {
      cardOptions: { title: 'DSH · 通知设置', groups: [[
        { label: '选过的对话', name: 'notify', argument: 'watched', primary: binding.notify === 'watched' },
        { label: '全部可用对话', name: 'notify', argument: 'all', primary: binding.notify === 'all' },
        { label: '关闭通知', name: 'notify', argument: 'off', primary: binding.notify === 'off' },
      ]] },
    })
  }

  processInbox() {
    if (this.inFlight) {
      this.inboxRequested = true
      return this.inFlight
    }
    this.inboxRequested = false
    this.inFlight = this.runInbox().finally(() => {
      this.inFlight = undefined
      // Admission during this batch must not lose its wake until the 1s poll.
      if (this.inboxRequested && !this.closed && !this.closing) queueMicrotask(() => this.wake())
    })
    return this.inFlight
  }

  async restoreCreatedWorkspaces() {
    if (this.workspacesRestored || this.workspaceRestoreAt > this.now()) return
    const registry = this.ctx.get('workspaceRegistry')
    if (!registry?.create) return
    const candidates = values(this.inbox).filter(item => item.status === 'done' &&
      item.plan?.kind === 'new' && item.plan.sessionId && !item.plan.workspaceLinked &&
      item.createdAt >= this.now() - this.config.retentionDays * 86_400_000)
    const bindings = values(this.bindings).filter(binding => binding.sessionId && !binding.canonicalChatId &&
      binding.workspaceLinkedSessionId !== binding.sessionId)
    let retry = false
    const rows = candidates.length || bindings.length ? await this.sessionRows() : []
    for (const binding of bindings) {
      if (this.closed || this.closing) return
      const target = this.canonicalTarget(binding)
      if (!authorized(this.config, target.userId, target.chatId, target.chatType)) continue
      const row = rows.find(row => row.sessionId === binding.sessionId)
      if (!row || row.formatStatus === 'migration-required') continue
      try {
        if (!await this.linkSessionWorkspace(row)) continue
        await this.routing
        const key = bindingKey(target)
        const current = this.bindings.get(key)
        // Routing may have merged this record while the workspace write awaited.
        // Keep its current selection, notification settings and recency intact.
        if (current?.sessionId === row.sessionId) {
          await this.bindings.put(key, { ...current, workspaceLinkedSessionId: row.sessionId })
        }
      } catch (error) {
        if (!(error instanceof InputError)) retry = true
      }
    }
    for (const item of candidates) {
      if (this.closed || this.closing) return
      const target = this.canonicalTarget(item)
      if (!authorized(this.config, target.userId, target.chatId, target.chatType)) continue
      const { sessionId } = item.plan
      const row = rows.find(row => row.sessionId === sessionId)
      if (!row || row.formatStatus === 'migration-required') continue
      try {
        const cwd = await allowedDirectory(item.plan.cwd, this.config.workspaceRoots)
        if (row.cwd !== cwd) continue
        const owned = registry.list().some(workspace => workspace.sessionIds.includes(sessionId))
        // Respect existing grouping and deliberate archival. Only confirmed,
        // plugin-created orphan sessions need their missing workspace account.
        if (!owned && !registry.archivedSessionIds.includes(sessionId)) {
          const workspace = await registry.create(cwd)
          await workspace.attachSession(sessionId)
        }
        const current = this.inbox.get(item.id)
        if (current) await this.inbox.put(item.id, { ...current, plan: { ...current.plan, workspaceLinked: true } })
      } catch (error) {
        if (!(error instanceof InputError)) retry = true
      }
    }
    this.workspacesRestored = !retry
    this.workspaceRestoreAt = retry ? this.now() + 60_000 : 0
    if (retry) this.ctx.logger.warn('飞书已建对话的工作区归属暂未补齐，稍后重试。')
  }

  async runInbox() {
    await this.restoreCreatedWorkspaces().catch(() => {
      this.workspaceRestoreAt = this.now() + 60_000
      this.ctx.logger.warn('飞书已建对话的工作区归属暂未补齐，稍后重试。')
    })
    const blocked = new Set()
    const pending = values(this.inbox).filter(item => item.status === 'pending').sort((a, b) => a.createdAt - b.createdAt)
    for (const item of pending.slice(0, 100)) {
      if (this.closed || this.closing) break
      const key = bindingKey(this.canonicalTarget(item))
      if (blocked.has(key)) continue
      if (item.nextAt > this.now()) { blocked.add(key); continue }
      try {
        await this.handle(item)
        await this.inbox.put(item.id, { ...this.inbox.get(item.id), status: 'done' })
      } catch (error) {
        if (this.closed || this.closing) break
        const current = this.inbox.get(item.id)
        const attempts = current.attempts + 1
        if (error instanceof InputError || attempts >= 5) {
          const menuFailure = item.eventKey?.startsWith('dsh_notify_')
            ? '通知设置暂未确认，可能已生效。请点击“当前状态”核对，或稍后重新点击此菜单。'
            : '菜单命令暂未完成，请稍后重新点击菜单；若仍失败，请在 DSH 检查插件连接状态。'
          await this.respond(item, error instanceof InputError ? error.message : item.menuEventId ? menuFailure : '提交暂未确认，请在 DSH 检查此对话。重投同一飞书消息不会重复提交；如重新发送文字，请先确认上一条是否已接收。')
          await this.inbox.put(item.id, { ...current, status: 'done', attempts })
          void this.stopTyping(item.id)
        } else {
          await this.inbox.put(item.id, { ...current, attempts, nextAt: this.now() + backoff(attempts) })
          blocked.add(key)
        }
      } finally {
        this.reconcileTyping()
      }
    }
  }

  async handle(item) {
    item = this.canonicalTarget(item)
    if (item.identityOnly) {
      return this.respond(item, '命令菜单尚未关联到允许的单聊。请私聊发送 /dsh whoami（或首次发送 /dsh whoami bind），再按提示配置白名单后点击菜单。', { identity: true })
    }
    const shortcuts = { 菜单: 'home', 面板: 'home', 设置: 'settings', 会话: 'sessions', 切换对话: 'sessions', 新建对话: 'dirs', 状态: 'status', 通知设置: 'notifications', 权限模式: 'mode', 模型设置: 'model', 帮助: 'help' }
    const shortcut = item.chatType === 'p2p' && !item.attachments?.length && !item.parentId && !item.rootId && Object.hasOwn(shortcuts, item.text.trim()) ? shortcuts[item.text.trim()] : undefined
    const command = item.cardAction || parseCommand(item.text) || (shortcut ? { name: shortcut, argument: '' } : null)
    if (command?.name === 'whoami') {
      const bindRequested = command.argument.toLowerCase() === 'bind'
      if (bindRequested) {
        if (item.chatType !== 'p2p') {
          await this.respond(item, '快速绑定仅支持私聊。请私聊机器人发送 /dsh whoami bind。', { identity: true })
          return
        }
        if (this.config.allowedChatIds.length > 0) {
          await this.respond(item, '当前设置了聊天白名单，快速绑定不会修改用户或聊天权限。请在插件设置页手动维护白名单。\nopen_id: ' + item.userId, { identity: true })
          return
        }
        if (!validOpenId(item.userId) || typeof this.env.bootstrapOpenId !== 'function') {
          await this.respond(item, '快速绑定暂不可用，请在插件设置页将此 open_id 加入白名单。\nopen_id: ' + item.userId, { identity: true })
          return
        }
        const result = await this.env.bootstrapOpenId(item.userId)
        if (result?.outcome !== 'bound') {
          await this.respond(item, `当前已有用户白名单或快速绑定已完成，未自动修改。请在插件设置页手动维护白名单。\nopen_id: ${item.userId}\nchat_id: ${item.chatId}`, { identity: true })
          return
        }
        await this.respond(item, `已提交当前用户绑定，配置正在自动重载。\nopen_id: ${item.userId}\nchat_id: ${item.chatId}\n重载完成后即可发送 /dsh sessions 或直接提交任务。`, { identity: true })
        return
      }
      await this.respond(item, `open_id: ${item.userId}\nchat_id: ${item.chatId}\nchat_type: ${item.chatType}\n请在插件 allowedOpenIds 中填写 open_id；allowedChatIds 为空时仅允许私聊，非空时须同时包含所有要使用的私聊和群聊 chat_id。也可在白名单为空时私聊发送 /dsh whoami bind 自动绑定。`, { identity: true })
      return
    }
    if (!authorized(this.config, item.userId, item.chatId, item.chatType)) return
    const binding = this.binding(item)
    if (!this.bindings.get(bindingKey(binding))) await this.saveBinding(binding)
    if (item.plan) return this.executePlan(item, binding)
    if (!command) return this.submit(item, binding, item.text)
    const { name, argument = '', page = 0 } = command
    if (name === 'home') return this.home(item, binding)
    if (name === 'menu') return this.fullMenu(item, binding)
    if (name === 'settings') return this.settingsPanel(item)
    if (name === 'settings-notify') {
      if (!argument) return this.settingsNotifyPanel(item)
      if (!['watched', 'all', 'off'].includes(argument)) throw new InputError('通知范围无效。')
      return this.updateGlobalSetting(item, { defaultNotify: argument }, '默认通知范围')
    }
    if (name === 'settings-result') return this.updateChatSetting(item, 'includeResult', !this.config.includeResult)
    if (name === 'settings-artifacts') return this.updateChatSetting(item, 'includeArtifacts', !this.config.includeArtifacts)
    if (name === 'settings-failures') return this.updateChatSetting(item, 'notifyFailures', !this.config.notifyFailures)
    if (name === 'settings-permission') {
      if (!argument) return this.settingsPermissionPanel(item)
      return this.updateGlobalSetting(item, { defaultPermissionMode: argument }, '新会话权限模式')
    }
    if (name === 'notifications') return this.notificationsPanel(item, binding)
    if (name === 'help') return this.respond(item, HELP, { cardOptions: { title: 'DSH · 使用帮助' } })
    if (name === 'sessions' || name === 'list') return this.listSessions(item, binding, argument, page)
    if (name === 'history') return this.historyPanel(item, binding, argument, page)
    if (name === 'use') {
      const row = item.cardAction ? await this.requireSession(argument) : await this.resolveSession(argument, binding)
      const selected = await this.bind(binding, row.sessionId, row)
      return this.respond(item, `已选择对话 ${row.sessionId}\n工作目录：${row.cwd}\n${continuation(item)}\n${notificationHint(selected)}`, { sessionId: row.sessionId,
        cardOptions: { groups: [[{ label: '查看历史任务', name: 'history', sessionId: row.sessionId }]] } })
    }
    if (name === 'mode' || name === 'permission') return this.permissionsPanel(item, binding, argument, page)
    if (name === 'stop') return this.controls.stop(item, binding, argument)
    if (name === 'queue') return this.controls.queue(item, binding, argument, page)
    if (name === 'queue-remove') return this.controls.remove(item, binding, argument)
    if (name === 'result') return argument === 'download'
      ? this.results.download(item, binding) : this.results.show(item, binding, argument, page)
    if (name === 'result-download') return this.results.download(item, binding, argument)
    if (name === 'results') return this.recentResults(item, binding, argument, page)
    if (name === 'model') return this.sessionControl.model(item, binding, argument, page)
    if (name === 'effort') return this.sessionControl.effort(item, binding, argument, page)
    if (name === 'preset') return this.sessionControl.preset(item, binding, argument, page)
    if (name === 'plan') return this.sessionControl.plan(item, binding, argument)
    if (name === 'compact') return this.sessionControl.compact(item, binding)
    if (name === 'diagnostics') return this.diagnostics(item, binding)
    if (name === 'dirs') return this.listDirectories(item, binding, argument, page)
    if (name === 'new' && !argument) return this.listDirectories(item, binding, '', page)
    if (name === 'new') {
      const candidate = /^\d+$/.test(argument) ? binding.directories[Number(argument) - 1] : argument
      if (!candidate) throw new InputError('请先 /dsh dirs，再 /dsh new 1；也可直接给出绝对目录。')
      const cwd = await allowedDirectory(candidate, this.config.workspaceRoots)
      const planned = { ...item, plan: { kind: 'new', cwd, permissionMode: this.config.defaultPermissionMode || '', ...(binding.newPreset ? { agentPreset: binding.newPreset } : {}) } }
      await this.inbox.put(item.id, planned)
      return this.executePlan(planned, binding)
    }
    if (name === 'ask') {
      if (!argument && !item.attachments?.length) throw new InputError('用法：/dsh ask 要提交的内容（也可附带图片或文件）')
      return this.submit(item, binding, argument)
    }
    if (name === 'reply') {
      const match = argument.match(/^(\S+)\s+([\s\S]+)$/)
      if (!match) throw new InputError('用法：/dsh reply <编号或ID前缀> <内容>')
      const row = await this.resolveSession(match[1], binding)
      return this.submit(item, binding, match[2], row.sessionId)
    }
    if (name === 'notify' || name === 'notifications') {
      const [scope, ...rest] = argument.split(/\s+/).filter(Boolean)
      if (scope === 'quiet' || scope === 'silent') return this.quietPanel(item, binding, rest.join(' '))
      if (!['watched', 'all', 'off'].includes(argument)) {
        if (item.cardAction) return this.notificationsPanel(item, binding)
        throw new InputError('用法：/dsh notify watched|all|off；静默时段用 /dsh notify quiet 22:00-08:00')
      }
      await this.saveBinding({ ...binding, notify: argument })
      const updated = { ...binding, notify: argument }
      return item.cardAction ? this.notificationsPanel(item, updated) : this.respond(item, argument === 'all' ? '已订阅允许工作目录内全部普通对话的后续完成通知。' : argument === 'off' ? '已关闭完成通知。' : '已订阅通过此聊天选择或提交过的对话。')
    }
    if (name === 'unbind') {
      await this.saveBinding({ ...binding, sessionId: null, watched: [], notify: 'off', sessions: [], directories: [] })
      return this.respond(item, '已解除绑定并清空完成通知订阅。')
    }
    if (name === 'status') {
      const chatOutbox = values(this.outbox).filter(record => this.canonicalTarget(record).chatId === item.chatId && record.userId === item.userId)
      const pendingRows = chatOutbox.filter(record => record.status === 'pending')
      const pendingUpdates = pendingRows.filter(record => record.messageId && record.card && record.revision > record.sentRevision).length
      const pendingSends = pendingRows.length - pendingUpdates
      const activeTaskUpdatePending = pendingRows.some(record => record.messageId && record.card && record.revision > record.sentRevision &&
        record.live && !TERMINAL_PHASES.has(record.live.phase))
      const failed = chatOutbox.filter(record => record.status === 'failed').length
      const sessionId = binding.sessionId
      const row = sessionId ? await this.requireSession(sessionId).catch(() => null) : null
      const latest = sessionId ? values(this.outbox).filter(record => record.live && record.sessionId === sessionId &&
        record.userId === item.userId && this.canonicalTarget(record).chatId === item.chatId).sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt))[0] : undefined
      const live = latest?.live
      const titles = sessionId ? await this.sessionTitles([{ sessionId }]) : new Map()
      const queriedTitle = titles.get(sessionId)
      const storedTitle = live?.sessionTitle
      const titleCandidate = [queriedTitle, storedTitle].find(title => typeof title === 'string' && title.trim() && title.trim() !== sessionId)?.trim()
      const sessionTitle = !sessionId ? '未选择' : titleCandidate || (titles.has(sessionId) ? '未命名对话' : '标题暂不可用')
      const mode = row ? await currentPermission(this.ctx, sessionId, this.abort.signal).catch(() => undefined) : undefined
      const taskActive = live && !TERMINAL_PHASES.has(live.phase)
      const taskTitleCandidate = typeof live?.title === 'string' ? live.title.trim() : ''
      const taskTitle = live
        ? taskTitleCandidate && taskTitleCandidate !== sessionId ? taskTitleCandidate : sessionTitle
        : row?.running ? '任务已开始，等待进度更新' : '暂无进行中的任务'
      const taskLabel = live && !taskActive && !row?.running ? '最近任务' : '当前任务'
      const phase = live ? PHASE_LABELS[live.phase] ?? PHASE_LABELS.thinking : row?.running ? '运行中' : '无任务记录'
      const execution = !sessionId ? '未选择对话'
        : taskActive ? live.phase === 'queued' ? '等待执行' : '运行中'
          : row?.running ? '运行中' : row ? '空闲' : '对话不可用'
      const cwd = row?.cwd || live?.cwd
      const connection = this.transport.status() === 'connected' ? '已连接' : '重连中'
      const progressAt = taskActive ? Math.max(live.updatedAt ?? 0, live.refreshedAt ?? 0) : (live?.updatedAt ?? 0)
      const elapsed = live ? durationLabel(Math.max(0, progressAt - (live.startedAt ?? progressAt))) : undefined
      const lines = [
        `**对话**　${escapeMarkdown(truncate(sessionTitle.replace(/\s+/g, ' ').trim(), 120))}`,
        `**${taskLabel}**　${escapeMarkdown(truncate(taskTitle, 120))}`,
        `**执行**　${execution}`,
        `**状态**　${phase}`,
        ...(cwd ? [`**目录**　${escapeMarkdown(truncate(cwd, 240))}`] : []),
        ...(sessionId ? [`**权限模式**　${escapeMarkdown(mode || '暂未读取')}`] : []),
        ...(live ? [`**进度**　${live.turn === undefined ? '等待开始' : `第 ${live.turn} 轮`} · 已执行 ${live.tools || 0} 次工具 · ${elapsed}`]
          : sessionId ? [`**进度**　${row?.running ? '等待任务状态更新' : '暂无任务进度'}`] : []),
        ...(live && taskActive && live.refreshedAt !== undefined ? [`**最近执行事件**　${durationLabel(Math.max(0, this.now() - (live.updatedAt ?? this.now())))}前`] : []),
        ...(live?.phase === 'tool' && live.toolName ? [`**当前工具**　${escapeMarkdown(live.toolName)}`] : []),
        ...(live?.detail ? [`**任务详情**　${escapeMarkdown(truncate(live.detail, 240))}`] : []),
        `**连接**　${connection}`,
        `**通知**　${NOTIFY_LABELS[binding.notify] ?? binding.notify} · 关注 ${binding.watched.length} 个对话`,
        `**消息推送**　待发送 ${pendingSends} 条 · 待更新 ${pendingUpdates} 条 · 失败 ${failed} 条`,
        ...(activeTaskUpdatePending ? ['**说明**　进行中的任务会持续更新原卡片；执行期间可能持续显示待更新。'] : []),
      ]
      const titlePrefix = live ? PHASE_LABELS[live.phase] ?? PHASE_LABELS.thinking : row?.running ? '运行中' : '当前状态'
      const title = sessionId ? `${titlePrefix} · ${truncate(sessionTitle, 60)}` : 'DSH · 当前状态'
      const color = live?.phase === 'completed' ? 'green' : live?.phase === 'approval' ? 'orange'
        : live && TERMINAL_PHASES.has(live.phase) ? 'red' : 'blue'
      return this.respond(item, lines.join('\n'), { cardOptions: { title, color } })
    }
    throw new InputError('未知命令。发送 /dsh help 查看用法。')
  }

  /** Delay (ms) applied to completion pushes while this chat is inside its quiet window. */
  quietDelay(binding) {
    const window = normalizeQuiet(binding?.quiet)
    if (!window) return 0
    const now = this.now()
    return inQuietWindow(window, now) ? Math.max(0, quietUntil(window, now) - now) : 0
  }

  async quietPanel(item, binding, argument = '') {
    if (!argument) {
      const window = normalizeQuiet(binding.quiet)
      const preset = window?.start === 1320 && window?.end === 480
      return this.respond(item, `静默时段：${formatQuietWindow(window)}\n时段内的任务完成与失败通知会延后到时段结束再推送；状态卡片、回复和排队不受影响。\n\n设置：/dsh notify quiet 22:00-08:00\n关闭：/dsh notify quiet off`, {
        cardOptions: { title: 'DSH · 静默时段', groups: [[
          { label: '关闭静默', name: 'notify', argument: 'quiet off', primary: !window },
          { label: '22:00–08:00', name: 'notify', argument: 'quiet 22:00-08:00', primary: preset },
        ]] },
      })
    }
    const parsed = parseQuietWindow(argument)
    if (parsed.kind === 'invalid') throw new InputError(parsed.message || QUIET_FORMAT_HINT)
    const quiet = parsed.kind === 'off' ? undefined : { start: parsed.start, end: parsed.end }
    await this.saveBinding({ ...binding, quiet })
    if (item.cardAction) return this.quietPanel(item, { ...binding, quiet }, '')
    return this.respond(item, quiet
      ? `静默时段已设为 ${formatQuietWindow(quiet)}；时段内的完成通知会延后到结束时刻推送。`
      : '已关闭静默时段，完成通知恢复即时推送。')
  }

  async recentResults(item, binding, argument = '', page = 0) {
    if (!this.config.includeResult) throw new InputError('结果同步已关闭，无法查看历史回答。')
    const target = this.canonicalTarget(item)
    const cutoff = this.now() - this.config.retentionDays * 86_400_000
    const rows = values(this.completions).filter(record => record.kind !== 'artifacts' && record.createdAt >= cutoff &&
      record.targets?.some(candidate => {
        const route = this.canonicalTarget(candidate)
        return route.userId === target.userId && route.chatId === target.chatId && route.chatType === target.chatType
      })).sort((a, b) => b.createdAt - a.createdAt).slice(0, 40)
    if (!rows.length) throw new InputError('保留期内还没有可查看的完成结果。')
    const lastPage = Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1)
    page = Math.min(Math.max(0, Number.isSafeInteger(page) ? page : 0), lastPage)
    const visible = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
    const labelFor = record => record.userText ? userMessagePreview(record.userText) : record.sessionId
    const lines = visible.map((record, i) => `${page * PAGE_SIZE + i + 1}. ${escapeMarkdown(truncate(labelFor(record), 60))} · 第 ${record.turn} 轮 · ${this.completionStatus(record.reason) ?? record.reason}${record.fullText ? '' : '（升级前记录，无全文）'}`)
    const pages = []
    if (page > 0) pages.push({ label: '上一页', name: 'results', page: page - 1 })
    if (page < lastPage) pages.push({ label: '下一页', name: 'results', page: page + 1 })
    const buttons = visible.filter(record => record.fullText && record.text).map(record => ({
      label: `查看 · ${truncate(labelFor(record), 20)}`,
      name: 'result', argument: record.id, sessionId: record.sessionId,
    }))
    const groups = []
    for (let i = 0; i < buttons.length; i += 3) groups.push(buttons.slice(i, i + 3))
    if (pages.length) groups.push(pages)
    return this.respond(item, `最近完成结果（第 ${page + 1}/${lastPage + 1} 页，保留 ${this.config.retentionDays} 天）\n${lines.join('\n')}`, {
      cardOptions: { title: 'DSH · 最近结果', groups },
    })
  }

  async diagnostics(item, binding) {
    const scoped = record => {
      const route = this.canonicalTarget(record)
      return route.userId === item.userId && route.chatId === item.chatId
    }
    const outbox = values(this.outbox).filter(scoped)
    const inbox = values(this.inbox).filter(scoped)
    const failure = this.transport?.failure?.()
    const appId = typeof this.config.appId === 'string' ? this.config.appId : ''
    const maskedId = appId ? (appId.length > 10 ? `${appId.slice(0, 8)}…${appId.slice(-4)}` : appId) : '未配置'
    const mask = value => typeof value === 'string' && value.length > 10 ? `${value.slice(0, 6)}…${value.slice(-4)}` : (value || '未知')
    const quiet = normalizeQuiet(binding.quiet)
    let task = '未选择'
    if (binding.sessionId) {
      const row = await this.requireSession(binding.sessionId).catch(() => null)
      const mode = row ? await currentPermission(this.ctx, binding.sessionId, this.abort.signal).catch(() => undefined) : undefined
      task = `${binding.sessionId}（${row ? (row.running ? '运行中' : '空闲') : '不可用'}${mode ? ` · ${mode}` : ''}）`
    }
    const lines = [
      '## DSH 飞书助手诊断',
      `- 插件：feishu-bot ${this.env.version?.() || '未知'} · DSH ${this.env.dshVersion?.() || '未知'}`,
      `- 应用：${this.domainOf()} · ${maskedId}`,
      `- 连接：${this.transport?.status?.() || '未知'}${failure ? `；最近失败 ${failure.stage}/${failure.code}（${new Date(failure.at).toISOString()}）` : '；近期无失败'}`,
      `- 聊天：${mask(item.chatId)} · ${item.chatType} · ${mask(item.userId)}`,
      `- 当前对话：${task}`,
      `- 通知：${NOTIFY_LABELS[binding.notify] ?? binding.notify}；静默：${formatQuietWindow(quiet)}；新建预设：${binding.newPreset || '默认'}`,
      `- 待推送：${outbox.filter(record => record.status === 'pending').length}；已失败：${outbox.filter(record => record.status === 'failed').length}；待处理消息：${inbox.filter(record => record.status === 'pending').length}`,
      `- 授权目录：${this.config.workspaceRoots.length} 个；结果同步：${this.config.includeResult ? '开' : '关'}；保留：${this.config.retentionDays} 天`,
      '',
      '本信息不含密钥或令牌，可直接复制反馈。',
    ]
    return this.respond(item, lines.join('\n'), { cardOptions: { title: 'DSH · 诊断' } })
  }

  domainOf() {
    return this.config.domain === 'lark' ? 'lark' : 'feishu'
  }

  async permissionsPanel(item, binding, mode = '', page = 0) {
    if (!binding.sessionId) return this.home(item, binding, 'DSH · 先选择对话', '选择对话后即可查看和修改权限模式。')
    if (item.cardAction?.sessionId && item.cardAction.sessionId !== binding.sessionId) {
      throw new InputError('当前选择的对话已变化，请重新打开“权限模式”再操作。')
    }
    const row = await this.requireSession(binding.sessionId)
    const catalog = permissionCatalog(this.ctx)
    if (!catalog.available) throw new InputError('DSH 权限模式服务暂未就绪，请稍后重试。')
    let note = ''
    let current
    if (mode) {
      const result = await setPermission(this.ctx, row.sessionId, mode)
      current = result.current
      note = result.persisted ? '权限模式已保存并生效。' : '权限模式已在当前实例生效，持久化回执待确认。'
    } else current = await currentPermission(this.ctx, row.sessionId, this.abort.signal)
    const options = catalog.options
    const lastPage = Math.max(0, Math.ceil(options.length / PAGE_SIZE) - 1)
    page = Math.min(page, lastPage)
    const buttons = options.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).filter(option => option.value !== current)
      .map(option => ({ label: option.name, name: 'mode', argument: option.value, sessionId: row.sessionId }))
    const groups = []
    for (let i = 0; i < buttons.length; i += 3) groups.push(buttons.slice(i, i + 3))
    const navigation = []
    if (page > 0) navigation.push({ label: '上一页', name: 'mode', page: page - 1, sessionId: row.sessionId })
    if (page < lastPage) navigation.push({ label: '下一页', name: 'mode', page: page + 1, sessionId: row.sessionId })
    navigation.push({ label: '刷新权限', name: 'mode', sessionId: row.sessionId })
    groups.push(navigation)
    return this.respond(item, `${note ? `${note}\n\n` : ''}当前对话：${row.sessionId}\n工作目录：${escapeMarkdown(row.cwd)}\n权限模式：${escapeMarkdown(current || '暂未读取')}\n\n仅修改此会话；已发出的确认仍需在对应确认卡处理。\n${options.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(option => `${option.value === current ? '✓ ' : ''}${escapeMarkdown(option.name)} · ${escapeMarkdown(truncate(option.description || option.value, 180))}`).join('\n\n')}`, {
      sessionId: row.sessionId, cardOptions: { title: 'DSH · 权限模式', groups },
    })
  }

  async listDirectories(item, binding, argument, page = 0) {
    const candidates = []
    if (argument) {
      const root = await allowedDirectory(argument, this.config.workspaceRoots)
      candidates.push(root)
      const directory = await opendir(root)
      for await (const entry of directory) {
        if (entry.name.startsWith('.')) continue
        if (entry.isDirectory() || entry.isSymbolicLink()) candidates.push(path.join(root, entry.name))
        if (candidates.length >= 100) break
      }
    } else {
      let workspaces = []
      try {
        const listed = this.ctx.get('workspaceRegistry')?.list?.()
        if (Array.isArray(listed)) workspaces = listed
      } catch { /* Optional workspace discovery grants nothing when unavailable. */ }
      candidates.push(...this.config.workspaceRoots, ...workspaces.map(workspace => workspace.path))
    }
    const valid = await Promise.all(candidates.map(candidate => allowedDirectory(candidate, this.config.workspaceRoots).catch(() => null)))
    const directories = [...new Set(valid.filter(Boolean))].slice(0, 40)
    await this.saveBinding({ ...binding, directories })
    const lastPage = Math.max(0, Math.ceil(directories.length / PAGE_SIZE) - 1)
    page = Math.min(page, lastPage)
    const visible = directories.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
    const pages = []
    if (page > 0) pages.push({ label: '上一页', name: 'dirs', argument, page: page - 1 })
    if (page < lastPage) pages.push({ label: '下一页', name: 'dirs', argument, page: page + 1 })
    return this.respond(item, directories.length
      ? `可选工作目录（第 ${page + 1}/${lastPage + 1} 页）\n${visible.map((directory, i) => `${page * PAGE_SIZE + i + 1}. ${escapeMarkdown(truncate(directory, 300))}`).join('\n\n')}\n\n点击“新建”直接创建并选中对话；点击“浏览”查看子目录。`
      : '尚无可用目录，请在 DSH 插件配置的 workspaceRoots 中加入允许的现有目录。', {
      cardOptions: { title: 'DSH · 选择工作目录', groups: [...visible.map(directory => [
        { label: `新建 · ${truncate(path.basename(directory) || directory, 24)}`, name: 'new', argument: directory, primary: true },
        { label: '浏览子目录', name: 'dirs', argument: directory },
      ]), pages] },
    })
  }

  quotedSession(item) {
    const records = values(this.outbox).filter(record => record.messageId && record.sessionId &&
      this.canonicalTarget(record).chatId === item.chatId && record.userId === item.userId)
    const parent = records.find(record => record.messageId === item.parentId)?.sessionId
    const root = records.find(record => record.messageId === item.rootId)?.sessionId
    if (parent && root && parent !== root) {
      throw new InputError('引用消息与话题根消息对应不同对话，请用 /dsh reply <对话> <内容> 明确指定。')
    }
    return parent || root
  }

  async submit(item, binding, text, explicitSession) {
    const quoted = explicitSession ? undefined : this.quotedSession(item)
    // An unknown quote must never silently fall through to an unrelated selected conversation.
    if (!explicitSession && (item.parentId || item.rootId) && !quoted) {
      throw new InputError('这条引用无法匹配到你的 DSH 通知，可能已超出保留期。请用 /dsh reply <对话> <内容> 明确指定。')
    }
    const sessionId = explicitSession || quoted || binding.sessionId
    if (!sessionId) return this.home(item, binding, 'DSH · 先选择对话', '任务已收到，请先点击“切换对话”或“新建对话”，选好后直接发送任务。')
    await this.requireSession(sessionId)
    const planned = { ...item, plan: { kind: 'prompt', sessionId, text } }
    await this.inbox.put(item.id, planned)
    return this.executePlan(planned, binding)
  }

  async executePlan(item, binding) {
    const plan = item.plan
    if (plan.kind === 'new') {
      const cwd = await allowedDirectory(plan.cwd, this.config.workspaceRoots)
      if (plan.permissionMode && !plan.permissionApplied) validatePermission(this.ctx, plan.permissionMode, true)
      let sessionId = plan.sessionId
      if (!sessionId && plan.createAttempted) {
        throw new InputError('上次新建对话的结果未能确认，已停止自动重建。请在 DSH 或 /dsh sessions 中检查是否已创建，再用 /dsh use 选择；确认没有后再发送新的 /dsh new。')
      }
      const registry = this.ctx.get('workspaceRegistry')
      if (!registry?.create) throw new InputError('DSH 工作区服务暂未就绪，请稍后重新发送新建命令。')
      // Register the exact canonical directory, rather than its allowlisted
      // ancestor. session.create({ cwd }) alone leaves it ungrouped in DSH.
      const workspace = await registry.create(cwd)
      if (!sessionId) {
        // create() has no idempotency key. Mark uncertainty before the external call;
        // retries must reconcile manually if create succeeds but saving its ID fails.
        const attempting = { ...item, plan: { ...plan, createAttempted: true } }
        await this.inbox.put(item.id, attempting)
        try {
          const created = await this.ctx.sessionController.create({
            workspaceId: workspace.id, ...(plan.agentPreset ? { agentPreset: plan.agentPreset } : {}),
          })
          sessionId = created.sessionId
        } catch (error) {
          // This typed failure proves creation succeeded and gives the exact ID.
          // Retain it before retrying only the failed membership write.
          if (error?.code !== 'session/workspace-attach-failed' || error.details?.workspaceId !== workspace.id ||
              typeof error.details.sessionId !== 'string' || !error.details.sessionId) throw error
          sessionId = error.details.sessionId
          await this.inbox.put(item.id, { ...attempting, plan: { ...attempting.plan, sessionId } })
          throw error
        }
        await this.inbox.put(item.id, { ...attempting, plan: { ...attempting.plan, sessionId } })
      }
      const row = await this.requireSession(sessionId)
      if (row.cwd !== cwd) throw new InputError('该对话的工作目录与新建记录不同，请在 DSH 检查后重新选择。')
      if (registry.archivedSessionIds.includes(sessionId)) throw new InputError('此对话已在 DSH 归档，请先在 DSH 恢复后再选择。')
      if (!workspace.sessionIds.includes(sessionId)) await workspace.attachSession(sessionId)
      const current = this.inbox.get(item.id)
      await this.inbox.put(item.id, { ...current, plan: { ...current.plan, workspaceLinked: true } })
      let permissionNote = ''
      if (plan.permissionMode && !plan.permissionApplied) {
        const result = await setPermission(this.ctx, sessionId, plan.permissionMode)
        permissionNote = `\n权限模式：${result.current}（${result.persisted ? '已保存并生效' : '当前实例生效，持久化回执待确认'}）`
        const current = this.inbox.get(item.id)
        await this.inbox.put(item.id, { ...current, plan: { ...current.plan, permissionApplied: result.persisted } })
      }
      const selected = await this.bind(binding, sessionId, row)
      const presetNote = plan.agentPreset ? `\n预设：${plan.agentPreset}` : ''
      return this.respond(item, `已新建并选择对话 ${sessionId}\n工作目录：${cwd}${presetNote}${permissionNote}\n已加入 DSH 对应工作区；发送首条任务并开始执行后，会显示在网页会话列表中。\n${continuation(item)}\n${notificationHint(selected)}`, { sessionId })
    }
    const row = await this.requireSession(plan.sessionId)
    // Subscribe before admission: even an immediately completing turn must have a destination.
    const selected = await this.bind(binding, plan.sessionId, row)
    // Persist the receipt before prompt admission, so an immediate turn/end can update it.
    await this.ensureTaskCard(item, row, `已提交到对话 ${plan.sessionId}${row.running ? '（已排队）' : ''}\n工作目录：${row.cwd}\n${notificationHint(selected)}`)
    const requestId = stableUuid(`${this.config.appId}:prompt:${item.id}`)
    const typing = this.typing.get(item.id)
    if (typing) Object.assign(typing, { sessionId: plan.sessionId, requestId })
    const content = await this.media.prepareInput(plan.sessionId, { ...item, text: plan.text })
    if (this.closed || this.closing) return
    if (item.attachments?.length) {
      await this.requireSession(plan.sessionId)
      if (this.closed || this.closing) return
      if (!authorized(this.config, item.userId, this.canonicalTarget(item).chatId, item.chatType)) throw new InputError('附件消息的访问权限已撤销。')
    }
    try {
      await this.ctx.sessionController.prompt({ requestId, sessionId: plan.sessionId, mode: 'queue', content }, this.abort.signal)
    } catch (error) {
      if (error?.code === 'session/attachment-invalid' && error.details?.reason === 'MODEL_DOES_NOT_SUPPORT_IMAGES') {
        throw new InputError('当前会话的模型不支持图片输入，请在 DSH 切换到支持图片的模型后重新发送。')
      }
      if (item.attachments?.length && error?.code === 'session/attachment-invalid' && error.details?.reason !== 'FILE_NOT_STAGED') {
        throw new InputError('DSH 未接受此附件，请检查格式、大小和当前模型能力后重新发送。')
      }
      throw error
    }
  }

  liveId(target, sessionId, turn) {
    const destination = this.canonicalTarget(target)
    let candidates = values(this.outbox).map((record, index) => ({ record, index })).filter(({ record }) =>
      record.live && record.status !== 'recalled' && record.status !== 'failed' && !TERMINAL_PHASES.has(record.live.phase) && record.sessionId === sessionId && record.userId === target.userId &&
      this.canonicalTarget(record).chatId === destination.chatId)
    if (Number.isSafeInteger(turn)) {
      const requestId = this.taskClaims.get(`${sessionId}:${turn}`)
      const exact = candidates.filter(({ record }) => record.live.turn === turn || record.live.claimedTurn === turn ||
        (requestId && record.live.lastRequest && stableUuid(`${this.config.appId}:prompt:${record.live.lastRequest}`) === requestId))
      // A Web turn has its own notification card; it cannot inherit a quote
      // from an unrelated Feishu task waiting in the same session's queue.
      candidates = exact.length ? exact : requestId ? candidates.filter(({ record }) => !record.replyToMessageId) : candidates
    }
    candidates.sort((a, b) => (b.record.updatedAt ?? b.record.createdAt) - (a.record.updatedAt ?? a.record.createdAt) || b.index - a.index)
    if (candidates[0]) return candidates[0].record.id
    const baseId = stableUuid(`activity:${bindingKey(destination)}:${sessionId}`)
    const base = this.outbox.get(baseId)
    if (base?.status === 'recalled' || base?.status === 'failed' || base?.recallAtCompletion) {
      return stableUuid(`activity:${bindingKey(destination)}:${sessionId}:${Number.isSafeInteger(turn) ? turn : this.now()}`)
    }
    return baseId
  }

  hasTaskCard(target, sessionId, turn) {
    const record = this.outbox.get(this.liveId(target, sessionId, turn))
    return !!(record?.live && !TERMINAL_PHASES.has(record.live.phase) && (!record.notification || record.messageId))
  }

  async updateTask(target, sessionId, change, text, notification = false, identity = {}) {
    const id = identity.id ?? this.liveId(target, sessionId)
    return this.writeOutbox(id, current => {
      const changed = change(current?.live)
      if (!changed) return
      const progress = withoutExecutionOutput(changed)
      const live = this.config.includeResult ? progress : withoutResults(progress)
      const presentation = taskCard(id, sessionId, live, this.config.maxReplyChars)
      return {
        id, chatId: this.canonicalTarget(target).chatId, userId: target.userId, chatType: target.chatType,
        receiveId: target.receiveId, receiveIdType: target.receiveIdType,
        identity: false, notification, createdAt: this.now(), attempts: 0,
        ...(identity.replyToMessageId ? { replyToMessageId: identity.replyToMessageId } : {}),
        ...current, ...presentation, live, sessionId,
        text: text ?? `${presentation.card.header.title.content}\n会话：${sessionId}\n目录：${live.cwd}${live.result ? `\n\n${live.result}` : ''}`,
        revision: (current?.revision ?? 0) + 1, updatedAt: this.now(), status: 'pending', attempts: current?.attempts ?? 0,
        nextAt: Math.max(current?.attempts ? current.nextAt : 0, TERMINAL_PHASES.has(live.phase) ? 0 : (current?.deliveredAt ?? 0) + 1500),
      }
    })
  }

  userTextOf(session) {
    return userMessageAt(this.projection?.stateOf(session))?.text
  }

  async sessionTitleOf(sessionId, fallback) {
    const title = (await this.ctx.sessionQuery.readTitle(sessionId, this.abort.signal).catch(() => undefined))?.title
    return userMessagePreview(title || fallback || sessionId)
  }

  async ensureTaskCard(item, row, text) {
    const sessionTitle = await this.sessionTitleOf(row.sessionId)
    const title = userMessagePreview(item.plan?.text ?? '') || sessionTitle
    // Recover an older in-flight receipt in place when replaying its inbox
    // record after upgrading; an ambiguous send must retain its delivery UUID.
    const existing = values(this.outbox).find(record => record.sessionId === row.sessionId &&
      record.live?.lastRequest === item.id && record.userId === item.userId &&
      this.canonicalTarget(record).chatId === this.canonicalTarget(item).chatId)
    return this.updateTask(item, row.sessionId, previous => {
      if (previous?.lastRequest === item.id) return
      const active = previous && !TERMINAL_PHASES.has(previous.phase)
      return {
        phase: 'queued', cwd: row.cwd, seq: previous?.seq ?? -1,
        tools: 0, activeTools: [], startedAt: this.now(),
        ...(active ? previous : {}), title, sessionTitle, result: undefined,
        detail: row.running ? '新消息已排队，将在当前任务后处理。' : undefined,
        updatedAt: this.now(), lastRequest: item.id,
      }
    }, text, false, { id: existing?.id ?? stableUuid(`task:${item.id}`), ...replyAnchor(item) })
  }

  progress(snapshot) {
    if (!PROGRESS_EVENTS.has(snapshot.type)) return Promise.resolve()
    const operation = this.activity.then(async () => {
      if (this.closed || snapshot.origin === 'subagent' || !snapshot.cwd) return
      try { await allowedDirectory(snapshot.cwd, this.config.workspaceRoots) } catch { return }
      if (Number.isSafeInteger(snapshot.turn) && snapshot.turn >= (this.progressTurns.get(snapshot.sessionId) ?? -1)) {
        this.progressTurns.set(snapshot.sessionId, snapshot.turn)
      }
      const turn = snapshot.turn
      for (const candidate of values(this.bindings)) {
        if (candidate.canonicalChatId) continue
        const target = this.canonicalTarget(candidate)
        const binding = this.binding(target)
        if (!authorized(this.config, target.userId, target.chatId, target.chatType)) continue
        if (binding.notify !== 'all' && !(binding.notify === 'watched' && binding.watched.includes(snapshot.sessionId)) &&
          !this.hasTaskCard(target, snapshot.sessionId, snapshot.turn)) continue
        const id = this.liveId(target, snapshot.sessionId, snapshot.turn)
        const previous = this.outbox.get(id)?.live
        if (previous && snapshot.seq <= previous.seq) continue
        // Non-start events after a reload may update a known card, but do not replay history.
        if (!previous && !['turn/start', 'user/message', 'approval/asked'].includes(snapshot.type)) continue
        const sessionTitle = !previous?.sessionTitle || ['turn/start', 'user/message'].includes(snapshot.type)
          ? await this.sessionTitleOf(snapshot.sessionId, previous?.sessionTitle) : previous.sessionTitle
        const title = (snapshot.userText ?? previous?.title) || sessionTitle
        await this.updateTask(target, snapshot.sessionId, current => {
          if (current && snapshot.seq <= current.seq) return
          if (current && TERMINAL_PHASES.has(current.phase) && snapshot.type !== 'turn/start') return
          const live = { phase: 'thinking', turn, cwd: snapshot.cwd, tools: 0, activeTools: [], approvals: [], startedAt: this.now(), ...current,
            title: userMessagePreview(title), sessionTitle, seq: snapshot.seq, updatedAt: this.now(), detail: undefined }
          if (snapshot.type === 'turn/start') Object.assign(live, { phase: 'thinking', turn, tools: 0, activeTools: [], approvals: [], result: undefined,
            refreshedAt: undefined, startedAt: this.now() })
          if (snapshot.type === 'tool/call' && typeof snapshot.callId === 'string') {
            live.activeTools = [...live.activeTools.filter(tool => tool.id !== snapshot.callId), { id: snapshot.callId, name: snapshot.toolName || 'tool' }].slice(-50)
            live.tools += 1
          }
          if (snapshot.type === 'tool/result') live.activeTools = live.activeTools.filter(tool => tool.id !== snapshot.callId)
          if (snapshot.type === 'approval/asked' && typeof snapshot.approvalId === 'string') live.approvals = [...new Set([...live.approvals, snapshot.approvalId])].slice(-50)
          if (snapshot.type === 'approval/decided') live.approvals = live.approvals.filter(id => id !== snapshot.approvalId)
          live.phase = live.approvals.length ? 'approval' : live.activeTools.length ? 'tool' : 'thinking'
          live.toolName = live.activeTools.at(-1)?.name
          return live
        }, undefined, true, { id })
      }
      this.wake()
    })
    this.activity = operation.catch(() => {})
    return operation
  }

  completed(snapshot) {
    if (snapshot.origin !== 'subagent' && this.progressTurns.get(snapshot.sessionId) === snapshot.turn) {
      this.progressTurns.delete(snapshot.sessionId)
    }
    const operation = this.notifications.then(async () => {
      await this.activity
      await this.admitCompletion(snapshot)
      await this.processCompletions()
    })
    this.notifications = operation.catch(() => {})
    return operation
  }

  async admitCompletion(snapshot) {
    if (this.closed || snapshot.origin === 'subagent' || !snapshot.cwd) return
    if (!this.completionStatus(snapshot.reason)) return
    try { await allowedDirectory(snapshot.cwd, this.config.workspaceRoots) } catch { return }
    for (const state of this.typing.values()) {
      if (state.sessionId === snapshot.sessionId && state.turn === snapshot.turn) void this.stopTyping(state.messageId)
    }
    const id = stableUuid(`completion:${snapshot.sessionId}:${snapshot.seq}`)
    if (this.completions.get(id)) return
    const recipients = new Map()
    for (const candidate of values(this.bindings)) {
      if (candidate.canonicalChatId) continue
      const target = this.canonicalTarget(candidate)
      const binding = this.binding(target)
      if (!authorized(this.config, target.userId, target.chatId, target.chatType)) continue
      if (binding.notify !== 'all' && !(binding.notify === 'watched' && binding.watched.includes(snapshot.sessionId)) &&
          !this.hasTaskCard(target, snapshot.sessionId, snapshot.turn)) continue
      if (snapshot.reason !== 'completed' && !this.config.notifyFailures && !this.hasTaskCard(target, snapshot.sessionId, snapshot.turn)) continue
      const { chatId, userId, chatType, receiveId, receiveIdType } = target
      recipients.set(bindingKey(target), { chatId, userId, chatType, receiveId, receiveIdType })
    }
    const targets = [...recipients.values()]
    if (!targets.length || this.closed) return
    await this.completions.put(id, {
      id, sessionId: snapshot.sessionId, cwd: snapshot.cwd, seq: snapshot.seq, turn: snapshot.turn,
      // Preserve exact answer bytes for paging/download. Only cards are truncated.
      reason: snapshot.reason, text: this.config.includeResult ? snapshot.text || '' : '', fullText: Boolean(this.config.includeResult),
      userText: snapshot.userText === undefined ? undefined : userMessagePreview(snapshot.userText),
      targets, status: 'pending', createdAt: this.now(), attempts: 0, nextAt: 0,
    })
  }

  presented(snapshot) {
    const operation = this.notifications.then(async () => {
      if (this.closed || this.closing || this.config.includeArtifacts !== true || snapshot.origin === 'subagent' || !snapshot.cwd) return
      try { await allowedDirectory(snapshot.cwd, this.config.workspaceRoots) } catch { return }
      const id = stableUuid(`artifacts:${snapshot.sessionId}:${snapshot.seq}`)
      if (this.completions.get(id)) return
      const files = (snapshot.files ?? []).slice(0, 4).filter(file => typeof file?.path === 'string' && file.path)
        .map(file => ({ path: path.resolve(snapshot.cwd, file.path), ...(typeof file.description === 'string' ? { description: file.description } : {}) }))
      if (!files.length) return
      const recipients = new Map()
      for (const candidate of values(this.bindings)) {
        if (candidate.canonicalChatId) continue
        const target = this.canonicalTarget(candidate), binding = this.binding(target)
        if (!authorized(this.config, target.userId, target.chatId, target.chatType)) continue
        if (binding.notify !== 'all' && !(binding.notify === 'watched' && binding.watched.includes(snapshot.sessionId)) &&
            !this.hasTaskCard(target, snapshot.sessionId, snapshot.turn)) continue
        const { chatId, userId, chatType, receiveId, receiveIdType } = target
        recipients.set(bindingKey(target), { chatId, userId, chatType, receiveId, receiveIdType })
      }
      if (!recipients.size || this.closed || this.closing || this.config.includeArtifacts !== true) return
      await this.completions.put(id, {
        id, kind: 'artifacts', reason: 'artifacts', text: '', files,
        sessionId: snapshot.sessionId, cwd: snapshot.cwd, seq: snapshot.seq, turn: snapshot.turn,
        targets: [...recipients.values()], status: 'pending', createdAt: this.now(), attempts: 0, nextAt: 0,
      })
      await this.processCompletions()
    })
    this.notifications = operation.catch(() => {})
    return operation
  }

  async notifyArtifacts(snapshot) {
    if (this.config.includeArtifacts !== true) return
    try { await this.requireSession(snapshot.sessionId) } catch (error) { if (error instanceof InputError) return; throw error }
    const targets = new Map()
    for (const candidate of snapshot.targets) {
      const target = this.canonicalTarget(candidate), binding = this.binding(target)
      if (!authorized(this.config, target.userId, target.chatId, target.chatType)) continue
      const task = this.outbox.get(this.liveId(target, snapshot.sessionId, snapshot.turn))
      const ownTask = task?.live && !task.notification && (task.live.turn === snapshot.turn || task.live.turn === undefined)
      if (!ownTask && binding.notify !== 'all' && !(binding.notify === 'watched' && binding.watched.includes(snapshot.sessionId))) continue
      targets.set(bindingKey(target), { target, notification: !ownTask })
    }
    if (!targets.size) return
    for (let index = 0; index < (snapshot.files?.length ?? 0); index++) {
      if (this.closed || this.closing || this.config.includeArtifacts !== true) return
      let latest = this.completions.get(snapshot.id), file = latest.files[index]
      if (!file.media && !file.error) {
        try { file = { ...file, media: await this.media.snapshotFile(file) } }
        catch (error) { if (!(error instanceof InputError)) throw error; file = { ...file, error: error.message } }
        // Freeze once before fan-out; later retries never reread a changed source file.
        latest = this.completions.get(snapshot.id)
        await this.completions.put(snapshot.id, { ...latest, files: latest.files.map((value, position) => position === index ? file : value) })
      }
      if (this.closed || this.closing || this.config.includeArtifacts !== true) return
      for (const { target, notification } of targets.values()) {
        if (this.closed || this.closing || this.config.includeArtifacts !== true) return
        const id = stableUuid(`artifact:${snapshot.id}:${index}:${bindingKey(target)}`)
        const extra = { sessionId: snapshot.sessionId, notification, artifactContent: true }
        if (file.media) await this.enqueueMedia(id, target, file.media, extra)
        else await this.enqueue(id, target, `产物“${truncate(path.basename(file.path), 100)}”未发送：${file.error}`, extra)
      }
    }
    this.wake()
  }

  completionStatus(reason) {
    return { completed: '任务完成', error: '任务出错', blocked: '任务受阻', aborted: '任务已停止', 'max-tokens': '任务达到输出上限' }[reason]
  }

  processCompletions() {
    if (this.completionFlight) return this.completionFlight
    this.completionFlight = this.runCompletions().finally(() => { this.completionFlight = undefined })
    return this.completionFlight
  }

  async runCompletions() {
    const pending = values(this.completions).filter(record => record.status === 'pending').sort((a, b) => a.createdAt - b.createdAt)
    for (const job of pending.slice(0, 50)) {
      if (this.closed || this.closing) break
      if (job.nextAt > this.now()) continue
      try {
        // A persisted completion and its original recipients survive partial fan-out and restarts.
        if (job.kind === 'artifacts') await this.notifyArtifacts(job)
        else await this.notifyCompleted(job)
        await this.completions.put(job.id, { ...this.completions.get(job.id), status: 'done' })
      } catch {
        if (this.closed || this.closing) break
        const attempts = job.attempts + 1
        await this.completions.put(job.id, { ...this.completions.get(job.id), attempts, nextAt: this.now() + backoff(attempts) })
        if (attempts === 1 || attempts % 10 === 0) this.ctx.logger.warn('飞书完成通知入队暂时失败，已保留任务稍后重试。')
      }
    }
  }

  async recallAfterCompletion(record) {
    const old = record?.recallAfterId ? this.outbox.get(record.recallAfterId) : undefined
    if (!old) {
      if (record?.recallAfterId) await this.writeOutbox(record.id, current => current ? { ...current, recallAfterId: undefined } : undefined)
      return
    }
    if (!old.messageId) {
      await this.writeOutbox(old.id, current => current ? { ...current, status: 'recalled', recallAtCompletion: true, sentRevision: current.revision, attempts: 0, nextAt: 0 } : undefined)
      await this.writeOutbox(record.id, current => current ? { ...current, recallAfterId: undefined } : undefined)
      return
    }
    if (old.status !== 'pending' || !old.recallAtCompletion) {
      await this.writeOutbox(old.id, current => current ? { ...current, status: 'pending', recallAtCompletion: true, nextAt: 0 } : undefined)
    }
    try {
      await this.transport.recall(old.messageId)
      await this.writeOutbox(old.id, current => current ? { ...current, status: 'recalled', recallAtCompletion: true, sentRevision: current.revision, attempts: 0, nextAt: 0 } : undefined)
      await this.writeOutbox(record.id, current => current ? { ...current, recallAfterId: undefined } : undefined)
    } catch (error) {
      await this.writeOutbox(old.id, current => current ? { ...current, status: 'pending', recallAtCompletion: true, attempts: current.attempts + 1, nextAt: this.now() + backoff(current.attempts + 1) } : undefined)
      if (error?.code === 230009) {
        try {
          await this.transport.update(old, old.messageId)
          await this.writeOutbox(old.id, current => current ? { ...current, status: 'failed', recallAtCompletion: true, recallBlocked: true, sentRevision: current.revision, attempts: 0, nextAt: 0 } : undefined)
          await this.writeOutbox(record.id, current => current ? { ...current, recallAfterId: undefined } : undefined)
          return
        } catch { /* retry the stale-card cleanup */ }
      }
      this.ctx.logger.warn('旧的飞书任务卡暂未撤回，将在后续队列中重试。')
    }
  }

  async notifyCompleted(snapshot) {
    try { await allowedDirectory(snapshot.cwd, this.config.workspaceRoots) } catch { return }
    const sessionTitle = await this.sessionTitleOf(snapshot.sessionId)
    const title = snapshot.userText || sessionTitle
    // Reuse the stored titles of the task card being finalized, so a failed title
    // read never replaces a known conversation title with the raw session id.
    const stored = live => live?.sessionTitle ? live : undefined
    const cardTitle = live => userMessagePreview((snapshot.userText ?? live?.title) || (live?.sessionTitle ? title : sessionTitle))
    const recipients = new Map()
    for (const target of snapshot.targets) {
      const key = bindingKey(this.canonicalTarget(target))
      const id = stableUuid(`complete:${target.chatId}:${target.userId}:${snapshot.sessionId}:${snapshot.seq}`)
      const candidates = recipients.get(key) ?? []
      candidates.push({ target, id, queued: this.outbox.get(id) })
      recipients.set(key, candidates)
    }
    for (const candidates of recipients.values()) {
      // Old persisted jobs may contain both the menu alias and the real chat.
      // Prefer an existing delivery, retaining its original recipient and UUID.
      const rank = candidate => !candidate.queued ? 4 : candidate.queued.status === 'sent' ? 0
        : candidate.queued.attempts > 0 ? 1 : candidate.queued.status === 'pending' ? 2 : 3
      candidates.sort((a, b) => rank(a) - rank(b))
      const { target, id } = candidates[0]
      for (const duplicate of candidates.slice(1)) {
        if (duplicate.queued?.status === 'pending') await this.outbox.put(duplicate.id, { ...duplicate.queued, status: 'failed' })
      }
      const routed = this.canonicalTarget(target)
      const binding = this.binding(routed)
      if (!authorized(this.config, routed.userId, routed.chatId, routed.chatType)) continue
      if (binding.notify !== 'all' && !(binding.notify === 'watched' && binding.watched.includes(snapshot.sessionId)) &&
          !this.hasTaskCard(target, snapshot.sessionId, snapshot.turn)) continue
      if (snapshot.reason !== 'completed' && !this.config.notifyFailures && !this.hasTaskCard(target, snapshot.sessionId, snapshot.turn)) continue
      const activityId = this.liveId(target, snapshot.sessionId, snapshot.turn)
      const activity = this.outbox.get(activityId)
      const header = `${this.completionStatus(snapshot.reason)} · ${stored(activity?.live)?.sessionTitle ?? sessionTitle}\n当前任务：${cardTitle(activity?.live)}\n会话：${snapshot.sessionId}\n目录：${truncate(snapshot.cwd, 240)}\n轮次：${snapshot.turn}`
      const footer = target.chatType === 'group'
        ? `\n\n引用本消息，并 @机器人 回复文字继续；或 @机器人 /dsh reply ${snapshot.sessionId} 内容。`
        : `\n\n引用本消息回复文字继续，或 /dsh reply ${snapshot.sessionId} 内容。`
      // Preserve the continuation instructions even when the answer is longer than the message budget.
      const budget = Math.max(0, this.config.maxReplyChars - Array.from(header + footer).length - 2)
      const result = snapshot.reason === 'completed' && this.config.includeResult && snapshot.text
        ? `\n\n${truncateMarkdown(snapshot.text, budget)}` : ''
      const live = { phase: snapshot.reason, title: cardTitle(activity?.live), sessionTitle: stored(activity?.live)?.sessionTitle ?? sessionTitle, cwd: snapshot.cwd,
        turn: snapshot.turn, seq: snapshot.seq, tools: 0, activeTools: [], startedAt: activity?.live?.startedAt ?? snapshot.createdAt, updatedAt: this.now(),
        result: snapshot.reason === 'completed' && this.config.includeResult ? snapshot.text : '',
        resultId: snapshot.reason === 'completed' && this.config.includeResult && snapshot.fullText && snapshot.text ? snapshot.id : undefined }
      if (activity?.live) {
        await this.updateTask(target, snapshot.sessionId, previous => previous && previous.seq < snapshot.seq &&
          (previous.turn === undefined || previous.turn <= snapshot.turn) ? live : undefined,
        header + result + footer, true, { id: activityId })
      }
      await this.enqueue(id, target, header + result + footer, {
        sessionId: snapshot.sessionId, notification: true, live,
        ...(activity?.live && !TERMINAL_PHASES.has(activity.live.phase) ? { recallAfterId: activityId } : {}),
        ...taskCard(id, snapshot.sessionId, live, this.config.maxReplyChars),
      })
    }
    this.wake()
  }

  isArtifactContent(record) {
    if (record.artifactContent === true) return true
    if (!record.resultContent) return false
    // Older queues used resultContent for both automatic artifacts and explicit
    // answer downloads. Only artifacts have source paths or notification flags.
    if (record.media?.sourcePath || record.notification) return true
    // Also recognize old artifact error notices and receipts without sourcePath
    // by their durable fan-out ID; explicit result downloads use a different ID.
    return values(this.completions).some(job => job.kind === 'artifacts' &&
      job.files?.some((_, index) => job.targets.some(target =>
        [target, this.canonicalTarget(target)].some(route =>
          record.id === stableUuid(`artifact:${job.id}:${index}:${bindingKey(route)}`)))))
  }

  outboundContentAllowed(record) {
    return this.isArtifactContent(record) ? this.config.includeArtifacts === true
      : !record.resultContent || this.config.includeResult
  }

  processOutbox() {
    if (this.outFlight) return this.outFlight
    clearTimeout(this.outTimer)
    this.outTimer = undefined
    let failed = false
    this.outFlight = this.runOutbox().catch(error => {
      failed = true
      throw error
    }).finally(() => {
      this.outFlight = undefined
      this.scheduleOutbox(failed ? 1000 : 0)
    })
    return this.outFlight
  }

  async runOutbox() {
    if (this.interactions.hasOrphans()) await this.interactions.expireOrphans()
    // A crash after the final notification was sent but before the old task
    // card was recalled is repaired from the durable relation on the final row.
    for (const record of values(this.outbox).filter(row => row.status === 'sent' && row.recallAfterId)) {
      const old = this.outbox.get(record.recallAfterId)
      if (old && old.status !== 'recalled' && old.status !== 'failed') {
        await this.writeOutbox(old.id, current => current ? { ...current, status: current.messageId ? 'pending' : 'recalled', recallAtCompletion: true, nextAt: 0 } : undefined)
      }
      await this.recallAfterCompletion(record)
    }
    const pending = values(this.outbox).filter(record => record.status === 'pending' && record.nextAt <= this.now()).sort((a, b) => a.createdAt - b.createdAt)
    for (const queued of pending.slice(0, 50)) {
      if (this.closed || this.closing) break
      let record = this.outbox.get(queued.id)
      if (!record || record.status !== 'pending' || record.nextAt > this.now()) continue
      // Quiet hours delay only completion pushes; replies, cards and queue state keep flowing.
      if (record.notification) {
        const quiet = normalizeQuiet(this.binding(this.canonicalTarget(record)).quiet)
        if (quiet && inQuietWindow(quiet, this.now())) {
          const until = quietUntil(quiet, this.now())
          await this.writeOutbox(record.id, current => current && current.status === 'pending' && current.nextAt < until
            ? { ...current, nextAt: until, delayedAt: current.delayedAt ?? this.now() } : undefined)
          continue
        }
      }
      // A held push never reached Feishu, so its retry window restarts when it is released.
      if (record.delayedAt) {
        record = await this.writeOutbox(record.id, current => current && current.status === 'pending'
          ? { ...current, createdAt: this.now(), updatedAt: this.now(), delayedAt: undefined } : undefined) ?? record
        if (record.status !== 'pending') continue
      }
      if (record.recallAtCompletion) {
        if (!record.messageId) {
          await this.writeOutbox(record.id, current => current ? { ...current, status: 'recalled', sentRevision: current.revision, attempts: 0, nextAt: 0 } : undefined)
          continue
        }
        try {
          await this.transport.recall(record.messageId)
          await this.writeOutbox(record.id, current => current ? { ...current, status: 'recalled', sentRevision: current.revision, attempts: 0, nextAt: 0 } : undefined)
        } catch (error) {
          if (this.closed || this.closing) break
          if (error?.code === 230009) {
            try {
              await this.transport.update(record, record.messageId)
              await this.writeOutbox(record.id, current => current ? { ...current, status: 'failed', sentRevision: current.revision, attempts: 0, nextAt: 0, recallAtCompletion: true } : undefined)
            } catch { /* retry disabling stale controls */ }
          } else {
            const updated = await this.writeOutbox(record.id, current => current ? { ...current, attempts: current.attempts + 1, nextAt: this.now() + backoff(current.attempts + 1) } : undefined)
            if (updated?.attempts === 1 || updated?.attempts % 10 === 0) this.ctx.logger.warn('旧的飞书任务卡暂未撤回，已保留在队列中重试。')
          }
        }
        continue
      }
      if (record.messageId && this.interactions.shouldRecall(record)) {
        // Cleanup uses only this bot's stored receipt. It must still work after
        // the task/session is gone or the notification subscription changes.
        try {
          await this.transport.recall(record.messageId)
          await this.writeOutbox(record.id, current => ({ ...current,
            status: 'recalled', sentRevision: current.revision, attempts: 0, nextAt: 0,
          }))
        } catch (error) {
          if (this.closed || this.closing) break
          if (error?.code === 230009) {
            // An administrator's recall window cannot be extended by retries.
            // Disable the remote options and leave a visible failure receipt.
            try {
              await this.transport.update(record, record.messageId)
              await this.writeOutbox(record.id, current => ({ ...current,
                status: 'failed', sentRevision: current.revision, attempts: 0, nextAt: 0,
                interaction: { ...current.interaction, recallBlocked: true },
              }))
              this.ctx.logger.warn('飞书权限卡片已超过企业撤回期限，已改为失效卡片。')
              continue
            } catch { /* Retry until at least the stale remote buttons are disabled. */ }
          }
          const updated = await this.writeOutbox(record.id, current => ({ ...current,
            attempts: current.attempts + 1, nextAt: this.now() + backoff(current.attempts + 1),
          }))
          if (updated?.attempts === 1 || updated?.attempts % 10 === 0) this.ctx.logger.warn('飞书权限卡片暂未撤回，已保留在队列中重试。')
        }
        continue
      }
      const binding = this.binding(record)
      const target = this.canonicalTarget(record)
      const allowed = record.identity || authorized(this.config, target.userId, target.chatId, target.chatType)
      const subscribed = !record.notification || (record.messageId && record.live) || binding.notify === 'all' || (binding.notify === 'watched' && binding.watched.includes(record.sessionId))
      if (!allowed || !subscribed || !this.outboundContentAllowed(record)) {
        await this.writeOutbox(record.id, current => ({ ...current, status: 'failed' })); continue
      }
      if (record.sessionId) {
        try { await this.requireSession(record.sessionId) } catch (error) {
          if (error instanceof InputError) { await this.writeOutbox(record.id, current => ({ ...current, status: 'failed' })); continue }
          throw error
        }
      }
      if (this.closed || this.closing) break
      // Creation uses Feishu's UUID deduplication window. Edits are idempotent by message ID.
      if (this.now() - (record.messageId ? record.updatedAt ?? record.createdAt : record.createdAt) > 50 * 60_000) {
        await this.writeOutbox(record.id, current => ({ ...current, status: 'failed' }))
        this.ctx.logger.warn('飞书推送超过重试窗口，请在 DSH 查看任务结果。')
        continue
      }
      try {
        if (!record.messageId && (record.interaction || record.commandPending)) {
          // Persist before network I/O, including a send that succeeds remotely
          // but loses its receipt. Restart/answer races can then recover by UUID.
          const started = await this.writeOutbox(record.id, current => {
            if (current.status !== 'pending' || current.revision !== record.revision) return
            return { ...current,
              ...(record.interaction ? { interaction: { ...current.interaction, sendStarted: true } } : {}),
              ...(record.commandPending ? { commandSendStarted: true } : {}),
            }
          })
          if (!started) continue
        }
        let delivery = record
        if (record.media) {
          if (record.media.sourcePath) await allowedDirectory(path.dirname(record.media.sourcePath), this.config.workspaceRoots)
          if (!record.media.key) {
            const bytes = await this.media.readSnapshot(record.media)
            if (this.closed || this.closing) break
            if (!this.outboundContentAllowed(record) || !authorized(this.config, target.userId, target.chatId, target.chatType)) {
              await this.writeOutbox(record.id, current => ({ ...current, status: 'failed' })); continue
            }
            const uploaded = await this.transport.uploadMedia({ kind: record.media.kind, name: record.media.name, bytes })
            if (typeof uploaded?.key !== 'string' || !uploaded.key) throw new Error('Missing media upload receipt')
            delivery = await this.writeOutbox(record.id, current => ({ ...current, media: { ...current.media, kind: uploaded.kind ?? current.media.kind, key: uploaded.key } }))
          }
          if (this.closed || this.closing) break
          if (record.sessionId) await this.requireSession(record.sessionId)
          if (record.media.sourcePath) await allowedDirectory(path.dirname(record.media.sourcePath), this.config.workspaceRoots)
          if (this.closed || this.closing) break
          const currentBinding = this.binding(record)
          const stillSubscribed = !record.notification || currentBinding.notify === 'all' || (currentBinding.notify === 'watched' && currentBinding.watched.includes(record.sessionId))
          if (!this.outboundContentAllowed(record) || !authorized(this.config, target.userId, target.chatId, target.chatType) || !stillSubscribed) {
            await this.writeOutbox(record.id, current => ({ ...current, status: 'failed' })); continue
          }
        }
        if (record.live) {
          // Rebuild persisted cards too: retries from older versions may contain execution logs.
          const progress = withoutExecutionOutput(record.live)
          const live = this.config.includeResult ? progress : withoutResults(progress)
          const presentation = taskCard(record.id, record.sessionId, live, this.config.maxReplyChars)
          const completionTitle = TERMINAL_PHASES.has(live.phase) && this.completionStatus(live.phase)
            ? `${this.completionStatus(live.phase)} · ${live.sessionTitle ?? record.sessionId}`
            : presentation.card.header.title.content
          const taskTitle = live.title || live.sessionTitle || record.sessionId
          delivery = { ...record, ...presentation, live,
            text: `${completionTitle}\n当前任务：${taskTitle}\n会话：${record.sessionId}\n目录：${live.cwd}${live.result ? `\n\n${live.result}` : ''}` }
        }
        // Recheck after all asynchronous lookups, including non-media artifact notices.
        if (!this.outboundContentAllowed(record)) {
          await this.writeOutbox(record.id, current => ({ ...current, status: 'failed' })); continue
        }
        const result = record.messageId && record.card
          ? await this.transport.update(delivery, record.messageId)
          : await this.transport.send({ ...delivery, chatId: target.chatId }, stableUuid(`${this.config.appId}:send:${record.id}`))
        const messageId = typeof result === 'string' ? result : result?.messageId
        if (typeof messageId !== 'string' || !messageId) throw new Error('Missing delivery receipt')
        // A lost loading-card receipt may make this create return its old card
        // through UUID deduplication. Patch it before confirming the final reply.
        if (!record.messageId && record.commandPending === false && record.commandSendStarted) {
          await this.transport.update(delivery, messageId)
        }
        const chatId = typeof result === 'object' && personalChatId(result?.chatId, record.userId) ? result.chatId : target.chatId
        if (record.chatType === 'p2p' && (record.receiveIdType === 'open_id' || record.chatId === menuChatId(record.userId))) {
          await this.rememberPersonalChat(record.userId, chatId)
        }
        const saved = await this.writeOutbox(record.id, current => ({
          ...current,
          ...(record.live && current.revision === record.revision ? { card: delivery.card, actions: delivery.actions, live: delivery.live, text: delivery.text } : {}),
          chatId, messageId, sentRevision: record.revision, deliveredAt: this.now(), attempts: 0,
          status: current.revision === record.revision ? 'sent' : 'pending',
          nextAt: current.revision === record.revision || current.commandPending === false || TERMINAL_PHASES.has(current.live?.phase) || current.interaction?.state === 'answered' || current.interaction?.state === 'expired' ? 0 : this.now() + 1500,
        }))
        if (saved?.status === 'sent' && saved.recallAfterId) await this.recallAfterCompletion(saved)
      } catch (error) {
        if (this.closed || this.closing) break
        if (record.media && error instanceof InputError) {
          await this.writeOutbox(record.id, current => ({ ...current, status: 'failed' }))
          this.ctx.logger.warn('飞书附件未发送，文件快照或目录许可已不可用。')
          continue
        }
        const updated = await this.writeOutbox(record.id, current => {
          const attempts = current.attempts + 1
          return { ...current, attempts, nextAt: this.now() + backoff(attempts) }
        })
        if (updated?.attempts === 1 || updated?.attempts % 10 === 0) this.ctx.logger.warn('飞书发送暂未确认，已保留在推送队列中重试。')
      }
    }
    if (!this.closed) await this.prune()
  }

  async prune() {
    if (this.lastPrune && this.now() - this.lastPrune < 3_600_000) return
    const cutoff = this.now() - this.config.retentionDays * 86_400_000
    for (const table of [this.inbox, this.outbox, this.completions]) {
      const expired = [...table.entries()].filter(([, record]) => record.createdAt < cutoff && record.status !== 'pending').map(([key]) => key)
      if (expired.length) await table.deleteMany(expired)
    }
    this.lastPrune = this.now()
  }

  async drain() {
    await this.admission
    await this.processInbox()
    await this.activity
    await this.notifications
    await this.processCompletions()
    await this.interactions.writes
    await this.outWrites
    await this.processOutbox()
    await Promise.allSettled([...this.typing.values()].flatMap(state => [state.adding, state.removing]).filter(Boolean))
    this.reconcileTyping()
    await Promise.allSettled([...this.typing.values()].map(state => state.removing).filter(Boolean))
  }

  async close() {
    if (this.closed) return
    this.closing = true
    clearInterval(this.timer)
    clearInterval(this.progressTimer)
    clearTimeout(this.outTimer)
    this.outTimer = undefined
    await this.interactions.close()
    this.closed = true
    this.abort.abort()
    await Promise.allSettled([this.admission, this.activity, this.progressFlight, this.notifications, this.routing, this.outWrites, this.inFlight, this.completionFlight, this.outFlight])
    this.progressTurns.clear()
    await Promise.allSettled([...this.typing.values()].map(state => state.adding))
    await Promise.allSettled([...this.typing.keys()].map(id => this.stopTyping(id)))
    this.typing.clear()
  }
}
