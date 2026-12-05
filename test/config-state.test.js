import test from 'node:test'
import assert from 'node:assert/strict'
import { publicConfig, configRevision } from '../lib/config-state.js'
import { DEFAULT_MENU_COMMANDS } from '../lib/menu.js'

test('legacy config defaults disable automatic artifacts and preserve result sync and advanced defaults', () => {
  const config = publicConfig({})
  assert.equal(config.includeResult, true)
  assert.equal(config.includeArtifacts, false)
  assert.equal(config.maxPromptChars, 12000)
  assert.equal(config.maxReplyChars, 4000)
  assert.equal(config.maxMessageAgeMinutes, 30)
  assert.equal(config.retentionDays, 7)
  assert.equal(configRevision({}), configRevision(config))
  for (const includeArtifacts of [undefined, false, null, 1, 'true']) {
    assert.equal(publicConfig({ includeArtifacts }).includeArtifacts, false)
  }
})

test('menu defaults preserve old configuration and explicit empty selections participate in read-back', () => {
  const defaults = publicConfig({})
  assert.deepEqual(defaults.menuCommands, DEFAULT_MENU_COMMANDS)
  defaults.menuCommands.pop()
  assert.deepEqual(publicConfig({}).menuCommands, DEFAULT_MENU_COMMANDS)
  const input = { menuCommands: ['dsh_help'] }
  const snapshot = publicConfig(input)
  snapshot.menuCommands.push('dsh_status')
  assert.deepEqual(input.menuCommands, ['dsh_help'])
  assert.deepEqual(publicConfig({ menuCommands: [] }).menuCommands, [])
  assert.notEqual(configRevision({}), configRevision(input))
  assert.notEqual(configRevision({}), configRevision({ menuCommands: [] }))
})

test('each artifact and advanced setting participates in the read-back revision', () => {
  const baseline = publicConfig({})
  const revision = configRevision(baseline)
  for (const [key, value] of Object.entries({ includeArtifacts: true, maxPromptChars: 20000,
    maxReplyChars: 6000, maxMessageAgeMinutes: 1440, retentionDays: 90 })) {
    const config = { ...baseline, [key]: value }
    assert.equal(publicConfig(config)[key], value)
    assert.notEqual(configRevision(config), revision, `${key} must change the revision`)
  }
  const independent = publicConfig({ includeResult: false, includeArtifacts: true })
  assert.equal(independent.includeResult, false)
  assert.equal(independent.includeArtifacts, true)
})
