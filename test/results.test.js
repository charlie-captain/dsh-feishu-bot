import test from 'node:test'
import assert from 'node:assert/strict'
import { resultPages } from '../lib/results.js'

// Verify the original answer survives paging, including page breaks in long code lines.
test('answer paging is lossless for Unicode, code fences and long unbroken lines', () => {
  for (const text of ['', '😀'.repeat(10_000), `# 文档\n\n\`\`\`js\n${'😀 print("x")\n'.repeat(900)}\`\`\`\nend`, '~~~~text\n' + 'x'.repeat(15_000) + '\n~~~~']) {
    const pages = resultPages(text, 300)
    assert.equal(pages.map(page => page.raw).join(''), text)
    for (const page of pages) {
      assert.ok(Array.from(page.raw).length <= 300)
      assert.doesNotMatch(page.raw, /^\udc00|\udbff$/u)
    }
  }
})

test('continued fenced code is reopened for presentation without changing original bytes', () => {
  const text = '```js\n' + 'code line\n'.repeat(50) + '```\nfinished'
  const pages = resultPages(text, 100)
  assert.ok(pages.length > 3)
  assert.ok(pages[0].text.endsWith('\n```'))
  assert.ok(pages[1].text.startsWith('```js\n'))
  assert.equal(pages.map(page => page.raw).join(''), text)
  assert.ok(pages.at(-1).text.endsWith('finished'))
})
