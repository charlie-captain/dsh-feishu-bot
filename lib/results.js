import { InputError, authorized, stableUuid } from './security.js'
import { escapeMarkdown } from './cards.js'

/** Keep the original slices lossless; synthetic fences belong only to the display. */
export function resultPages(text, size = 3000) {
  const points = Array.from(text)
  const pages = []
  let offset = 0, fence, line = ''
  while (offset < points.length) {
    let end = Math.min(points.length, offset + Math.max(32, size))
    if (end < points.length) {
      const newline = points.slice(offset, end).lastIndexOf('\n')
      if (newline >= Math.floor((end - offset) / 2)) end = offset + newline + 1
    }
    const raw = points.slice(offset, end).join('')
    const before = fence
    for (const character of raw) {
      if (character !== '\n') { line += character; continue }
      const match = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
      if (match) {
        if (!fence && (match[1][0] !== '`' || !match[2].includes('`'))) fence = { marker: match[1], opening: line }
        else if (fence && match[1][0] === fence.marker[0] && match[1].length >= fence.marker.length && !match[2].trim()) fence = undefined
      }
      line = ''
    }
    // A closing fence at EOF is complete even without a trailing newline.
    if (end === points.length && fence) {
      const match = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/)
      if (match && match[1][0] === fence.marker[0] && match[1].length >= fence.marker.length) fence = undefined
    }
    pages.push({ raw, text: `${before ? `${before.opening}\n` : ''}${raw}${fence ? `\n${fence.marker}` : ''}` })
    offset = end
  }
  return pages.length ? pages : [{ raw: '', text: '本轮没有可显示的助手回答。' }]
}

export class FeishuResults {
  constructor(bridge) { this.bridge = bridge }

  async resolve(item, binding, id = '') {
    const bridge = this.bridge
    if (!bridge.config.includeResult) throw new InputError('结果同步已关闭，无法查看或下载回答。')
    const target = bridge.canonicalTarget(item)
    const allowed = record => record.kind !== 'artifacts' && record.createdAt >= bridge.now() - bridge.config.retentionDays * 86_400_000 &&
      record.targets.some(candidate => {
        const route = bridge.canonicalTarget(candidate)
        return route.userId === target.userId && route.chatId === target.chatId && route.chatType === target.chatType
      })
    let record
    if (id) record = bridge.completions.get(id)
    else {
      const quoted = bridge.quotedSession(item)
      if ((item.parentId || item.rootId) && !quoted) throw new InputError('这条引用无法匹配，请引用自己的任务卡片或先选择对话。')
      const sessionId = item.cardAction?.sessionId || quoted || binding.sessionId
      if (!sessionId) throw new InputError('请先选择对话，再使用 /dsh result。')
      record = [...bridge.completions.entries()].map(([, value]) => value)
        .filter(value => value.sessionId === sessionId && allowed(value)).sort((a, b) => b.seq - a.seq)[0]
    }
    if (!record || !allowed(record) || (item.cardAction?.sessionId && item.cardAction.sessionId !== record.sessionId) ||
        !authorized(bridge.config, target.userId, target.chatId, target.chatType)) {
      throw new InputError('全文不存在、已过保留期，或不属于当前用户和聊天。')
    }
    await bridge.requireSession(record.sessionId)
    if (!record.fullText) throw new InputError('这份记录来自升级前，未保留完整回答。请在 DSH 查看原文；新完成的回答支持全文和下载。')
    return record
  }

  async show(item, binding, id = '', page = 0) {
    const record = await this.resolve(item, binding, id)
    const bridge = this.bridge
    const pages = resultPages(record.text, Math.min(3000, Math.max(100, bridge.config.maxReplyChars - 900)))
    page = Math.min(Math.max(0, Number.isSafeInteger(page) ? page : 0), pages.length - 1)
    const controls = []
    if (page > 0) controls.push({ label: '上一页', name: 'result', argument: record.id, page: page - 1, sessionId: record.sessionId })
    if (page + 1 < pages.length) controls.push({ label: '下一页', name: 'result', argument: record.id, page: page + 1, sessionId: record.sessionId })
    controls.push({ label: '下载完整 Markdown', name: 'result-download', argument: record.id, sessionId: record.sessionId })
    return bridge.respond(item, `**完整回答 · 第 ${page + 1}/${pages.length} 页**\n会话：${escapeMarkdown(record.sessionId)} · 第 ${record.turn} 轮\n\n${pages[page].text}`, {
      sessionId: record.sessionId, resultContent: true,
      cardOptions: { title: 'DSH · 完整回答', groups: [controls] },
    })
  }

  async download(item, binding, id = '') {
    const record = await this.resolve(item, binding, id)
    const bytes = Buffer.from(record.text, 'utf8')
    if (!bytes.length) throw new InputError('本轮没有可下载的助手回答。')
    const media = await this.bridge.media.snapshotBytes(bytes, `DSH-${record.sessionId.slice(0, 40).replace(/[^a-zA-Z0-9_-]/g, '_')}-turn-${record.turn}.md`)
    return this.bridge.enqueueMedia(stableUuid(`result-download:${item.id}:${record.id}`), item, media, { sessionId: record.sessionId, resultContent: true })
  }
}
