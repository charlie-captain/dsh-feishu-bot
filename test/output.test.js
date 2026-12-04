import test from 'node:test'
import assert from 'node:assert/strict'
import { tailText, toolOutput, mergeOutputTail, outputMarkdown } from '../lib/output.js'
import { taskCard } from '../lib/cards.js'

test('output tails retain the last 20 real lines and normalize terminal controls and Unicode', () => {
  const text = Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\r\n') + '\r\n'
  assert.equal(tailText(text), Array.from({ length: 20 }, (_, i) => `line ${i + 40}`).join('\n'))
  assert.equal(tailText('\x1b[31mred\x1b[0m\u0000\u202e\rnext\u2028last'), 'red\nnext\nlast')
  assert.equal(tailText('abc', 1), '…')
  assert.equal(tailText('abc', 0), '')
  const large = tailText('😀'.repeat(200_000))
  assert.ok(Array.from(large).length <= 1000)
  assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/u.test(large))
  assert.ok(Array.from(tailText(('x'.repeat(999) + '\n').repeat(30))).length <= 4000)
})

test('only visible text of actual tool results is selected, including bounded multipart tails', () => {
  const content = [
    { type: 'reasoning', text: 'PRIVATE_REASONING' }, { type: 'text', text: 'visible one' },
    { type: 'image', data: 'PRIVATE_IMAGE' }, { type: 'text', text: 'visible two' },
  ]
  assert.equal(toolOutput({ role: 'tool', content, arguments: 'PRIVATE_ARGS', meta: 'PRIVATE_META' }), 'visible one\nvisible two')
  assert.equal(toolOutput({ role: 'assistant', content }), '')
  assert.equal(toolOutput({ role: 'tool', content: [{ type: 'text', text: 'x'.repeat(200_000) }, { type: 'text', text: 'last' }] }).split('\n').at(-1), 'last')
})

test('per-call snapshots replace their own output and obey global line and character caps', () => {
  const lines = prefix => Array.from({ length: 15 }, (_, i) => `${prefix}${i}`).join('\n')
  let entries = mergeOutputTail([], 'a', lines('A'))
  entries = mergeOutputTail(entries, 'b', lines('B'))
  assert.equal(entries.map(e => e.text).join('\n').split('\n').length, 20)
  assert.equal(entries[0].text.split('\n')[0], 'A10')
  assert.equal(mergeOutputTail(entries, 'b', lines('B')), entries, 'unchanged streams do not reorder output')
  assert.equal(mergeOutputTail(entries, 'root', ''), entries, 'empty outer results preserve nested output')
  entries = mergeOutputTail(entries, 'a', 'A final')
  assert.equal(entries.at(-1).text, 'A final')
  assert.equal(entries.filter(e => e.callId === 'a').length, 1)
  for (let i = 0; i < 25; i++) entries = mergeOutputTail(entries, String(i), 'z'.repeat(10_000))
  assert.ok(entries.length <= 20)
  assert.ok(Array.from(entries.map(e => e.text).join('\n')).length <= 4000)
})

test('legacy output formatting stays bounded but task cards omit execution logs', () => {
  const text = 'first\n```\n# printed heading\n```text\n' + '末'.repeat(3000)
  const entries = [{ callId: 'call', text }]
  const markdown = outputMarkdown(entries, 900)
  assert.ok(Array.from(markdown).length <= 900)
  assert.match(markdown, /过长内容已截短/)
  const fenced = outputMarkdown([{ callId: 'fence', text: '```\n# printed\n```text' }], 900)
  assert.equal(fenced.split('\n').filter(line => /^```/.test(line)).length, 2, 'printed fences cannot close the literal block')
  assert.equal(outputMarkdown(entries, 0), '')
  assert.equal(outputMarkdown([], 900), '')
  const card = taskCard('id', 'session', { phase: 'completed', title: 'task', cwd: '/project', tools: 1,
    startedAt: 1, updatedAt: 1000, outputTail: entries, outputGap: true, result: 'Final answer' }, 1000)
  const body = card.card.body.elements[0].content
  assert.doesNotMatch(body, /最近执行输出|输出缓存有截断|printed heading|```text/)
  assert.match(body, /Final answer/)
  assert.ok(Buffer.byteLength(JSON.stringify(card.card)) <= 28_000)
})
