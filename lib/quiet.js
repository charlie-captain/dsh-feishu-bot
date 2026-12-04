/**
 * Quiet hours: parse a per-chat window, format it back for display, and decide
 * whether a completion notification should be deferred (never dropped).
 * Pure functions only — no storage, no network, no timers. Local time fields
 * are used because the host and the user share one machine.
 */

const DAY_MINUTES = 24 * 60

/** Dashes users actually type, plus the en/em dashes formatQuietWindow emits. */
const SEPARATORS = '-~–—－～‐−'
const ENDPOINT = String.raw`(\d{1,2})(?::(\d{1,2}))?`
const WINDOW_PATTERN = new RegExp(`^${ENDPOINT}\\s*[${SEPARATORS}]\\s*${ENDPOINT}$`)

const OFF_WORDS = new Set(['off', 'none', '关闭', '取消'])

export const QUIET_FORMAT_HINT = '静默时段格式应为 22:00-08:00，或发送 off 关闭。'

function invalid() {
  return { kind: 'invalid', message: QUIET_FORMAT_HINT }
}

function toMinutes(hours, minutes) {
  const hour = Number(hours)
  const minute = minutes === undefined ? 0 : Number(minutes)
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return undefined
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) return undefined
  return hour * 60 + minute
}

/**
 * Read {start,end} minutes out of either supported shape:
 * the persisted form `{start, end}` or the parse result `{kind:'window', start, end}`.
 * Returns null for anything that is not an active window (off, equal endpoints, garbage).
 */
function windowBounds(value) {
  if (!value || typeof value !== 'object') return null
  if (value.kind !== undefined && value.kind !== 'window') return null
  const { start, end } = value
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null
  if (start < 0 || start >= DAY_MINUTES || end < 0 || end >= DAY_MINUTES) return null
  // Equal endpoints mean "off": a window that starts when it ends covers nothing.
  if (start === end) return null
  return { start, end }
}

function toTime(at) {
  if (at instanceof Date) return at.getTime()
  return typeof at === 'number' ? at : Number.NaN
}

function pad(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

/** 解析用户输入；返回 { kind:'off' } | { kind:'window', start, end } | { kind:'invalid', message }，start/end 为 0..1439 的分钟数。 */
export function parseQuietWindow(text) {
  if (typeof text !== 'string') return invalid()
  const trimmed = text.trim()
  if (!trimmed) return invalid()
  if (OFF_WORDS.has(trimmed.toLowerCase())) return { kind: 'off' }
  const match = trimmed.match(WINDOW_PATTERN)
  if (!match) return invalid()
  const start = toMinutes(match[1], match[2])
  const end = toMinutes(match[3], match[4])
  if (start === undefined || end === undefined) return invalid()
  if (start === end) return { kind: 'off' }
  return { kind: 'window', start, end }
}

/** '关闭' 或 '22:00–08:00'（中文可读文案，分钟补零）。window 为 parse 的 window 结果。 */
export function formatQuietWindow(window) {
  const bounds = windowBounds(window)
  return bounds ? `${pad(bounds.start)}–${pad(bounds.end)}` : '关闭'
}

/** 该时刻是否落在静默窗口内；起止相同视为关闭并恒为 false；支持跨零点窗口。 */
export function inQuietWindow(window, at) {
  const bounds = windowBounds(window)
  const time = toTime(at)
  if (!bounds || !Number.isFinite(time)) return false
  const date = new Date(time)
  const minute = date.getHours() * 60 + date.getMinutes()
  // A same-day window is [start, end); a window past midnight is [start, 24:00) ∪ [0, end).
  return bounds.start < bounds.end
    ? minute >= bounds.start && minute < bounds.end
    : minute >= bounds.start || minute < bounds.end
}

/** 若仍在窗口内，返回窗口结束那一刻的 epoch ms；否则返回 at 的 epoch ms（取整到分钟边界）。 */
export function quietUntil(window, at) {
  const time = toTime(at)
  if (!Number.isFinite(time)) return time
  const minuteStart = Math.floor(time / 60_000) * 60_000
  const bounds = windowBounds(window)
  if (!bounds || !inQuietWindow(bounds, minuteStart)) return minuteStart
  const date = new Date(minuteStart)
  const minute = date.getHours() * 60 + date.getMinutes()
  // Still before today's end minute → today; otherwise the window closes tomorrow.
  const dayOffset = minute < bounds.end ? 0 : 1
  return new Date(
    date.getFullYear(), date.getMonth(), date.getDate() + dayOffset,
    Math.floor(bounds.end / 60), bounds.end % 60, 0, 0,
  ).getTime()
}

/** 校验并规范化持久化结构（用于从 storage 读回的数据），非法返回 undefined。 */
export function normalizeQuiet(value) {
  const bounds = windowBounds(value)
  return bounds ? { start: bounds.start, end: bounds.end } : undefined
}
