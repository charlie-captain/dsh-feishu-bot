/** Verify the client factory and DSH slot registration contract without a browser. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const PACKAGE = '@chavezayne/dsh-feishu-bot'
const ROW_KEY = `${PACKAGE}#local-feishu-bot`

function load() {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let module
  const React = {
    createElement: () => null, useMemo: fn => fn(), useEffect() {}, useState: value => [value, () => {}],
    useReducer: (reducer, value) => [value, () => {}], useCallback: fn => fn, useRef: value => ({ current: value }),
  }
  const window = { __ModuleLoader__: { load: definition => { module = definition } } }
  new Function('window', 'document', source)(window, { baseURI: 'http://127.0.0.1:3080/' })
  assert.equal(module.id, PACKAGE, 'the client module id must be the package name')
  return module.factory(name => (name === 'react' ? React : undefined))
}

/** Inject/effect run synchronously; the owning context retains returned cleanup. */
function context({ locale = 'zh', subscribable = true } = {}) {
  const registered = []
  const cleanups = []
  const listeners = new Set()
  const face = { getSnapshot: () => ({ active: locale }) }
  if (subscribable) face.subscribe = listener => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  const effect = run => { cleanups.push(run()) }
  const ctx = {
    slots: {
      inject: (_name, run) => effect(run),
      register: (definition, component) => {
        const entry = { definition, component }
        registered.push(entry)
        return () => registered.splice(registered.indexOf(entry), 1)
      },
    },
    inject: (_names, run) => run({ effect, get: () => face, on: () => () => {} }),
    effect,
    on: () => () => {},
  }
  return {
    ctx, registered, listeners,
    setLocale(value) { locale = value; for (const listener of listeners) listener() },
    dispose() { for (const cleanup of cleanups.splice(0).reverse()) cleanup?.() },
  }
}

test('client half loads and exposes inject/apply', () => {
  const exports_ = load()
  assert.ok(Array.isArray(exports_.inject))
  assert.ok(exports_.inject.includes('slots'))
  assert.equal(typeof exports_.apply, 'function')
})

test('apply pairs a sidebar entry with its main panel and retains both configuration cards', () => {
  const exports_ = load()
  const { ctx, registered } = context()
  assert.doesNotThrow(() => exports_.apply(ctx))
  const byName = Object.fromEntries(registered.map(entry => [entry.definition.name, entry.definition]))
  assert.equal(registered.length, 4)
  assert.equal(byName['plugins.row.config'].key, ROW_KEY)
  assert.equal(byName['plugins.bundle.config'].key, PACKAGE)
  assert.equal(byName.main.key, 'feishu-bot')
  assert.equal(byName['sidebar.panellist'].id, byName.main.key)
  assert.equal(byName['sidebar.panellist'].label(), '飞书机器人')
  assert.ok(registered.findIndex(entry => entry.definition.name === 'main') < registered.findIndex(entry => entry.definition.name === 'sidebar.panellist'))
  assert.equal(byName['settings.plugins.tab'], undefined, 'the old settings tab is replaced by homepage navigation')
  for (const entry of registered) assert.equal(typeof entry.component, 'function')
})

test('the sidebar label follows host locale changes', () => {
  const exports_ = load()
  const app = context({ locale: 'en-US' })
  exports_.apply(app.ctx)
  const sidebar = app.registered.find(entry => entry.definition.name === 'sidebar.panellist')
  assert.equal(sidebar.definition.label(), 'Feishu bot')
  app.setLocale('zh-CN')
  assert.equal(sidebar.definition.label(), '飞书机器人')
})

test('the sidebar sees the new locale even when its subscriber runs before the plugin subscriber', () => {
  const app = context()
  let sidebar
  let cachedLabel
  // DSH's sidebar subscribes during its own startup, before this client applies.
  app.listeners.add(() => { cachedLabel = sidebar.definition.label() })
  load().apply(app.ctx)
  sidebar = app.registered.find(entry => entry.definition.name === 'sidebar.panellist')
  cachedLabel = sidebar.definition.label()
  assert.equal(cachedLabel, '飞书机器人')
  app.setLocale('en-US')
  assert.equal(cachedLabel, 'Feishu bot')
  app.setLocale('zh-CN')
  assert.equal(cachedLabel, '飞书机器人')
})

test('apply is safe with a locale service that has no subscribe', () => {
  const exports_ = load()
  const { ctx, registered } = context({ subscribable: false })
  assert.doesNotThrow(() => exports_.apply(ctx))
  assert.equal(registered.length, 4)
})

test('slot inject callbacks return cleanup for both navigation and settings', () => {
  const app = context()
  load().apply(app.ctx)
  assert.equal(app.registered.length, 4)
  assert.equal(app.listeners.size, 1)
  app.dispose()
  assert.equal(app.registered.length, 0)
  assert.equal(app.listeners.size, 0)
})
