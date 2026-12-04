import test from 'node:test'
import assert from 'node:assert/strict'
import { parseQuietWindow, formatQuietWindow, inQuietWindow, quietUntil, normalizeQuiet } from '../lib/quiet.js'

// All instants are local constructions, never the wall clock.
const HINT = '静默时段格式应为 22:00-08:00，或发送 off 关闭。'
const OVERNIGHT = { kind: 'window', start: 22 * 60, end: 8 * 60 }
const WORKDAY = { kind: 'window', start: 9 * 60, end: 18 * 60 }

test('parses every accepted spelling into minute endpoints', () => {
  for (const text of ['22:00-08:00', '22:00~08:00', '22:00—08:00', '22:00–08:00', '  22:00 - 08:00  ', '22:00~ 08:00']) {
    assert.deepEqual(parseQuietWindow(text), { kind: 'window', start: 1320, end: 480 }, text)
  }
  assert.deepEqual(parseQuietWindow('9:30-18:00'), { kind: 'window', start: 570, end: 1080 })
  assert.deepEqual(parseQuietWindow('9-18'), { kind: 'window', start: 540, end: 1080 })
  assert.deepEqual(parseQuietWindow('0:00-23:59'), { kind: 'window', start: 0, end: 1439 })
})

test('accepts the off keywords case-insensitively and ignores surrounding space', () => {
  for (const text of ['off', 'OFF', 'Off', ' off ', 'none', 'None', 'NONE', '关闭', ' 关闭 ', '取消']) {
    assert.deepEqual(parseQuietWindow(text), { kind: 'off' }, text)
  }
})

test('rejects malformed input with a displayable Chinese message', () => {
  const bad = [
    '', '   ', 'abc', '22', '22:00', '22:00-', '-08:00', '22.00-08.00', '22:00--08:00',
    '22:00-08:00-09:00', '22:00-08:00,09:00', '2a:00-08:00', '22:0x-08:00', '22:00-8:0y',
    '22:00:00-08:00', '关闭呀',
  ]
  for (const text of bad) {
    const parsed = parseQuietWindow(text)
    assert.equal(parsed.kind, 'invalid', text)
    assert.equal(parsed.message, HINT, text)
  }
  assert.equal(parseQuietWindow(undefined).kind, 'invalid')
  assert.equal(parseQuietWindow(22).kind, 'invalid')
})

test('rejects out-of-range endpoints including 24:00, 25:00 and 0-24', () => {
  for (const text of ['24:00-08:00', '25:00-08:00', '0-24', '22:00-24:00', '22:60-08:00', '22:00-08:60', '99-1']) {
    const parsed = parseQuietWindow(text)
    assert.equal(parsed.kind, 'invalid', text)
    assert.equal(parsed.message, HINT, text)
  }
})

test('equal start and end means off rather than an error', () => {
  for (const text of ['08:00-08:00', '0-0', '23:15-23:15', ' 8:00 ~ 08:00 ']) {
    assert.deepEqual(parseQuietWindow(text), { kind: 'off' }, text)
  }
})

test('an overnight window is true late at night and early in the morning only', () => {
  assert.equal(inQuietWindow(OVERNIGHT, new Date(2026, 0, 5, 23, 30)), true)
  assert.equal(inQuietWindow(OVERNIGHT, new Date(2026, 0, 5, 22, 0)), true)
  assert.equal(inQuietWindow(OVERNIGHT, new Date(2026, 0, 6, 7, 30)), true)
  assert.equal(inQuietWindow(OVERNIGHT, new Date(2026, 0, 6, 0, 1)), true)
  assert.equal(inQuietWindow(OVERNIGHT, new Date(2026, 0, 5, 12, 0)), false)
  assert.equal(inQuietWindow(OVERNIGHT, new Date(2026, 0, 5, 21, 59)), false)
  // The end minute itself is outside: [start, 24:00) ∪ [0, end).
  assert.equal(inQuietWindow(OVERNIGHT, new Date(2026, 0, 6, 8, 0)), false)
  assert.equal(inQuietWindow(OVERNIGHT, new Date(2026, 0, 6, 8, 0, 30)), false)
})

test('a same-day window is half-open and boundaries land on the end minute', () => {
  assert.equal(inQuietWindow(WORKDAY, new Date(2026, 0, 5, 9, 0)), true)
  assert.equal(inQuietWindow(WORKDAY, new Date(2026, 0, 5, 17, 59)), true)
  assert.equal(inQuietWindow(WORKDAY, new Date(2026, 0, 5, 10, 15, 30)), true)
  assert.equal(inQuietWindow(WORKDAY, new Date(2026, 0, 5, 18, 0)), false)
  assert.equal(inQuietWindow(WORKDAY, new Date(2026, 0, 5, 8, 59)), false)
  assert.equal(inQuietWindow(WORKDAY, new Date(2026, 0, 5, 23, 0)), false)
})

test('off, equal-ended and garbage windows never suppress anything', () => {
  const at = new Date(2026, 0, 5, 0, 30)
  for (const window of [{ kind: 'off' }, undefined, null, {}, { start: 30, end: 30 }, { start: -5, end: 10 }]) {
    assert.equal(inQuietWindow(window, at), false)
  }
  assert.equal(inQuietWindow(OVERNIGHT, new Date(Number.NaN)), false)
})

test('quietUntil defers an overnight window to the next morning', () => {
  assert.equal(quietUntil(OVERNIGHT, new Date(2026, 0, 5, 23, 30)), new Date(2026, 0, 6, 8, 0).getTime())
  // Seconds and milliseconds of the sampled instant never leak into the result.
  assert.equal(quietUntil(OVERNIGHT, new Date(2026, 0, 5, 23, 30, 45, 123)), new Date(2026, 0, 6, 8, 0).getTime())
  assert.equal(quietUntil(OVERNIGHT, new Date(2026, 0, 5, 22, 0, 1)), new Date(2026, 0, 6, 8, 0).getTime())
})

test('quietUntil closes at the same day end minute early in the morning', () => {
  assert.equal(quietUntil(OVERNIGHT, new Date(2026, 0, 6, 7, 30)), new Date(2026, 0, 6, 8, 0).getTime())
  assert.equal(quietUntil(OVERNIGHT, new Date(2026, 0, 6, 0, 0)), new Date(2026, 0, 6, 8, 0).getTime())
  assert.equal(quietUntil(WORKDAY, new Date(2026, 0, 5, 10, 15, 12, 500)), new Date(2026, 0, 5, 18, 0).getTime())
})

test('quietUntil returns the minute-aligned instant unchanged when outside the window', () => {
  const shown = new Date(2026, 0, 5, 12, 34, 56, 789)
  assert.equal(quietUntil(OVERNIGHT, shown), new Date(2026, 0, 5, 12, 34).getTime())
  assert.equal(quietUntil(OVERNIGHT, new Date(2026, 0, 6, 8, 0, 30)), new Date(2026, 0, 6, 8, 0).getTime())
  assert.equal(quietUntil({ kind: 'off' }, shown), new Date(2026, 0, 5, 12, 34).getTime())
  assert.equal(quietUntil(OVERNIGHT, new Date(2026, 0, 5, 12, 34).getTime()), new Date(2026, 0, 5, 12, 34).getTime())
})

test('normalizeQuiet keeps valid stored shapes and rejects everything else without throwing', () => {
  assert.deepEqual(normalizeQuiet({ start: 1320, end: 480 }), { start: 1320, end: 480 })
  assert.deepEqual(normalizeQuiet({ kind: 'window', start: 570, end: 1080 }), { start: 570, end: 1080 })
  assert.deepEqual(normalizeQuiet({ start: 0, end: 1439 }), { start: 0, end: 1439 })
  assert.deepEqual(normalizeQuiet({ kind: 'window', start: 1320, end: 480, extra: true }), { start: 1320, end: 480 })

  const rejected = [
    { kind: 'off' }, { kind: 'invalid' }, { start: 480, end: 480 }, { start: 1320, end: 1320 },
    { start: -1, end: 100 }, { start: 1440, end: 100 }, { start: 100, end: 1440 },
    { start: 1.5, end: 100 }, { start: '540', end: 100 }, { start: Number.NaN, end: 100 },
    { start: 540 }, { end: 540 }, {}, [], null, undefined, 'off', 42, true,
  ]
  for (const value of rejected) {
    assert.equal(normalizeQuiet(value), undefined, JSON.stringify(value) ?? String(value))
  }
})

test('formatQuietWindow pads to two digits and round-trips through the parser', () => {
  assert.equal(formatQuietWindow({ kind: 'off' }), '关闭')
  assert.equal(formatQuietWindow(undefined), '关闭')
  assert.equal(formatQuietWindow({ start: 480, end: 480 }), '关闭')
  assert.equal(formatQuietWindow(OVERNIGHT), '22:00–08:00')
  assert.equal(formatQuietWindow({ kind: 'window', start: 570, end: 1080 }), '09:30–18:00')
  assert.equal(formatQuietWindow({ start: 0, end: 480 }), '00:00–08:00')
  assert.equal(formatQuietWindow({ start: 5, end: 490 }), '00:05–08:10')

  for (const text of ['22:00-08:00', '9:30-18:00', '0:00-23:59', '8:05~9:00']) {
    const parsed = parseQuietWindow(text)
    assert.deepEqual(parseQuietWindow(formatQuietWindow(parsed)), parsed, text)
  }
})
