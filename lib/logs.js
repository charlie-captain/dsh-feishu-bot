import { format } from 'node:util'

const CAPACITY = 500
const MAX_MESSAGE = 2000
const LEVELS = new Set(['debug', 'info', 'warn', 'error'])

function textOf(args) {
  // SDK errors can contain request bodies and headers. Never inspect objects.
  const safe = args.map(value => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? value : '[结构化详情已省略]')
  return format(...safe)
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .replace(/\bBearer\s+[^\s,;"']+/gi, 'Bearer [已隐藏]')
    .replace(/(["']?(?:app[_-]?secret|client[_-]?secret|(?:tenant_|app_|user_|refresh_|access_)?token|authorization|api[_-]?key|password)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;&]+)/gi, '$1[已隐藏]')
    .slice(0, MAX_MESSAGE)
}

/** A bounded, per-activation sink; Cordis disposes the exporter with this plugin. */
export function createLogBuffer(ctx) {
  const entries = []
  let sequence = 0
  const startedAt = Date.now()
  const available = typeof ctx.logger.exporter === 'function'
  if (available) ctx.logger.exporter({
    levels: { default: 3 },
    export(record) {
      // Include this fiber's injected contexts, excluding all other plugins.
      let owner = record.fiber?.deref()
      while (owner && owner !== ctx.fiber) {
        const parent = owner.parent?.fiber
        owner = parent === owner ? undefined : parent
      }
      if (!owner || !LEVELS.has(record.type)) return
      entries.push({ id: ++sequence, time: record.ts, level: record.type, message: textOf(record.args) })
      if (entries.length > CAPACITY) entries.splice(0, entries.length - CAPACITY)
    },
  })
  return () => ({ available, startedAt, capacity: CAPACITY, entries: entries.map(entry => ({ ...entry })) })
}
