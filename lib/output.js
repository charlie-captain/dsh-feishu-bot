import { stripVTControlCharacters } from 'node:util'

export const OUTPUT_LINES = 20
export const OUTPUT_CHARS = 4000

/** Bound work as well as storage, retaining the newest printable output. */
export function tailText(value, maxChars = OUTPUT_CHARS, maxLines = OUTPUT_LINES) {
  if (typeof value !== 'string' || maxChars <= 0 || maxLines <= 0) return ''
  const clean = stripVTControlCharacters(value.slice(-128_000).replace(/^[\udc00-\udfff]/, ''))
    .replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\n+$/, '')
  const lines = clean.split('\n').slice(-maxLines).map(line => {
    const points = Array.from(line)
    return points.length > 1000 ? `…${points.slice(-999).join('')}` : line
  })
  const points = Array.from(lines.join('\n'))
  return points.length > maxChars ? (maxChars === 1 ? '…' : `…${points.slice(-(maxChars - 1)).join('')}`) : points.join('')
}

/** Only the text surface of an actual tool result is an execution log. */
export function toolOutput(message) {
  if (message?.role !== 'tool' || !Array.isArray(message.content)) return ''
  // Walk backwards so a large structured result cannot grow an unbounded join.
  let text = ''
  for (let index = message.content.length - 1; index >= 0; index--) {
    const block = message.content[index]
    if (block?.type !== 'text' || typeof block.text !== 'string') continue
    text = `${block.text.slice(-128_000)}${text ? `\n${text}` : ''}`
    if (text.length >= 128_000) break
  }
  return tailText(text)
}

/** Replace a call's cumulative snapshot, then retain at most 20 lines in total. */
export function mergeOutputTail(previous = [], callId, text, replaceIds = []) {
  const next = tailText(text)
  if (!next || typeof callId !== 'string') return previous
  const unchanged = previous.find(entry => entry.callId === callId)?.text === next
  if (unchanged && !replaceIds.some(id => id !== callId && previous.some(entry => entry.callId === id))) return previous
  const entries = [...previous.filter(entry => entry.callId !== callId && !replaceIds.includes(entry.callId)), { callId, text: next }]
  const kept = []
  let characters = OUTPUT_CHARS, lines = OUTPUT_LINES
  for (let index = entries.length - 1; index >= 0 && characters > 0 && lines > 0; index--) {
    const text = tailText(entries[index].text, characters, lines)
    if (!text) continue
    kept.unshift({ callId: entries[index].callId, text })
    characters -= Array.from(text).length + 1
    lines -= text.split('\n').length
  }
  return kept
}

/** Keep output literal inside a fence, even when a command prints Markdown fences. */
export function outputMarkdown(entries, budget) {
  const heading = '\n\n**最近执行输出 · 最后 20 行**\n\n'
  const full = (entries ?? []).map(entry => entry.text).join('\n')
  const available = Math.max(0, budget - Array.from(heading).length - 32)
  const clipped = Array.from(full).length > available
  const note = clipped ? '（过长内容已截短）\n' : ''
  const text = tailText(full, Math.max(0, available - Array.from(note).length))
  if (!text) return ''
  const literal = text.replace(/^([ \t]*)(`{3,})/gm, '$1\u200b$2')
  return `${heading}${note}\`\`\`text\n${literal}\n\`\`\``
}
