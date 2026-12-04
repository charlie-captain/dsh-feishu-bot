/**
 * The row-level settings seat is addressed by `<package>#<rowId>`, where `rowId`
 * is the `id` this bundle's `cordis.patch.yml` declares. Nothing in DSH checks
 * that the two agree: rename the patch row and the card silently disappears from
 * the Plugins page while every other test still passes. Pin the coupling.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bridgeDomain } from '../lib/storage.js'

const root = new URL('../', import.meta.url)
const packageJson = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const patch = readFileSync(new URL('cordis.patch.yml', root), 'utf8')

/** Minimal reader for the one patch shape this bundle uses: a single `- insert:` list. */
function declaredRows(source) {
  const rows = []
  let current = null
  for (const raw of source.split('\n')) {
    const line = raw.replace(/#.*$/, '')
    const id = /^\s*-\s+id:\s*(.+?)\s*$/.exec(line)
    if (id) {
      current = { id: id[1].replace(/^['"]|['"]$/g, '') }
      rows.push(current)
      continue
    }
    const name = /^\s+name:\s*(.+?)\s*$/.exec(line)
    if (name && current) current.name = name[1].replace(/^['"]|['"]$/g, '')
  }
  return rows
}

test('the patch declares exactly one row, pointing at this package', () => {
  const rows = declaredRows(patch)
  assert.equal(rows.length, 1, 'a second insert row would need its own seat registration')
  assert.equal(rows[0].name, packageJson.name)
  assert.match(rows[0].id, /^[a-z0-9][a-z0-9-]*$/)
})

test('the client attaches its row-level card to the declared row id', () => {
  const source = readFileSync(new URL('client.js', root), 'utf8')
  const expected = `${packageJson.name}#${declaredRows(patch)[0].id}`
  assert.ok(
    source.includes(`'${expected}'`),
    `client.js must register the row seat under '${expected}'; otherwise the card never renders`,
  )
})

test('the bundle is declared web-only and exports the client entry', () => {
  assert.equal(packageJson.dsh.client.platform, 'web')
  assert.equal(packageJson.exports['./client'], './client.js')
  assert.equal(packageJson.dsh.bundle.patch, './cordis.patch.yml')
  assert.ok(packageJson.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-workspace'), 'the reused directory picker factory must arrive before this client')
  for (const dependency of packageJson.dsh.client.inject) {
    assert.match(dependency, /^@deepseek-ai\/dsh-client-(locale|ui-)/, `${dependency} must be a real client package`)
  }
})

test('the storage unit name satisfies the DSH name contract', () => {
  // `storageDomain.open()` rejects names outside this pattern, and the throw happens
  // inside apply(), so a bad name silently deactivates the whole plugin: no settings
  // page, no routes, no diagnostic in the plugin list.
  const UNIT_NAME = /^[a-z][a-z0-9_]*$/
  assert.match(bridgeDomain.name, UNIT_NAME)
  for (const table of Object.keys(bridgeDomain.tables)) assert.match(table, UNIT_NAME)
})
