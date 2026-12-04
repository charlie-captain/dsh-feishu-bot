/**
 * The App Secret is stored under a credential *reference* derived from the App ID.
 * Two code paths write it — the QR scan flow and the manual form. If they derive
 * the name differently, binding the same app twice leaves a stale secret under a
 * second name, and a later scan can silently keep using an old secret.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { credentialRefFor } from '../lib/setup.js'

const root = new URL('../', import.meta.url)

test('the reference is a stable, reference-safe name', () => {
  const ref = credentialRefFor('cli_a1b2c3d4e5f60718')
  assert.match(ref, /^[A-Za-z_][A-Za-z0-9_]*$/, 'credential refs must be usable as env var names')
  assert.ok(ref.length <= 100)
  assert.equal(ref, credentialRefFor('cli_a1b2c3d4e5f60718'), 'must be deterministic')
})

test('different apps never collide, and the secret tail is not the identity', () => {
  const a = credentialRefFor('cli_0000000000000001')
  const b = credentialRefFor('cli_0000000000000002')
  assert.notEqual(a, b)
  // The ref must not embed the App ID itself: it lands in config and log lines.
  assert.ok(!a.includes('0000000000000001'))
})

test('every writer derives the reference the same way', () => {
  for (const file of ['index.js', 'lib/settings.js']) {
    const source = readFileSync(new URL(file, root), 'utf8')
    assert.ok(
      source.includes('credentialRefFor('),
      `${file} must call credentialRefFor rather than hand-rolling a name`,
    )
    assert.ok(
      !/DSH_FEISHU_APP_SECRET_\$\{|appId\.slice\(-8\)/.test(source),
      `${file} still builds the reference inline; that is the drift this test exists to stop`,
    )
  }
})
