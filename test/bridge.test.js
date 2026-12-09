import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import { mkdtemp, mkdir, realpath, rm, symlink } from 'node:fs/promises'
import { Config, apply } from '../index.js'
import { FeishuBridge } from '../lib/bridge.js'
import { bridgeDomain } from '../lib/storage.js'
import { allowedDirectory, authorized, incomingMessage, InputError, stableUuid } from '../lib/security.js'
import { fold, initialState, projectionDefinition } from '../lib/projection.js'
import { MENU_COMMANDS } from '../lib/menu.js'

function memoryDomain() {
  const tables = new Map()
  return {
    table(name) {
      if (!tables.has(name)) {
        const records = new Map()
        const schema = bridgeDomain.tables[name].valueSchema
        tables.set(name, {
          get: key => records.has(key) ? structuredClone(records.get(key)) : undefined,
          entries: () => [...records.entries()].map(([key, value]) => [key, structuredClone(value)])[Symbol.iterator](),
          get size() { return records.size },
          put: async (key, value) => { records.set(key, schema.parse(structuredClone(value))) },
          deleteMany: async keys => { for (const key of keys) records.delete(key); return keys.length },
        })
      }
      return tables.get(name)
    },
    close: async () => {},
  }
}

async function fixture(t) {
  const tempParent = await realpath(os.tmpdir())
  const root = await mkdtemp(path.join(tempParent, 'dsh-feishu-test-'))
  t.after(async () => {
    // Delete only the exact temporary test directory created above.
    assert.equal(path.dirname(root), tempParent)
    assert.ok(path.basename(root).startsWith('dsh-feishu-test-'))
    await rm(root, { recursive: true, force: true })
  })
  const project = path.join(root, 'project with spaces')
  await mkdir(project)
  const config = Config({ appId: 'cli_test', allowedOpenIds: ['ou_owner'], workspaceRoots: [root] })
  let now = 1_800_000_000_000
  let nextId = 0
  const sessions = new Map([
    ['session-alpha', { sessionId: 'session-alpha', cwd: project, agentAvailable: false, running: false }],
    ['session-bravo', { sessionId: 'session-bravo', cwd: root, agentAvailable: true, running: true }],
    ['session-outside', { sessionId: 'session-outside', cwd: tempParent, agentAvailable: true }],
    ['session-child', { sessionId: 'session-child', cwd: root, agentAvailable: true, origin: 'subagent' }],
  ])
  const prompts = []
  const receipts = new Set()
  const creates = []
  const createRequests = []
  const workspaces = []
  const workspaceRegistry = {
    archivedSessionIds: [],
    list: () => [...workspaces],
    create: async directory => {
      const cwd = await realpath(directory)
      const existing = workspaces.find(workspace => workspace.path === cwd)
      if (existing) return existing
      const workspace = {
        id: `workspace-${workspaces.length + 1}`, path: cwd, sessionIds: [],
        attachSession: async sessionId => {
          assert.equal(sessions.get(sessionId)?.cwd, cwd, 'workspace membership requires the exact recorded directory')
          if (!workspace.sessionIds.includes(sessionId)) workspace.sessionIds.unshift(sessionId)
        },
      }
      workspaces.push(workspace)
      return workspace
    },
  }
  await (await workspaceRegistry.create(project)).attachSession('session-alpha')
  await (await workspaceRegistry.create(tempParent)).attachSession('session-outside')
  const ctx = {
    logger: { warn() {}, info() {} },
    get: name => name === 'workspaceRegistry' ? workspaceRegistry : undefined,
    sessionQuery: { readTitle: async sessionId => ({ title: `Title ${sessionId}` }) },
    sessionController: {
      list: async () => ({ items: [...sessions.values()] }),
      create: async request => {
        assert.ok(!(request.cwd !== undefined && request.workspaceId !== undefined), 'DSH create accepts cwd or workspaceId, never both')
        createRequests.push(request)
        const workspace = request.workspaceId && workspaces.find(workspace => workspace.id === request.workspaceId)
        if (request.workspaceId) assert.ok(workspace, 'requested workspace must already be registered')
        const cwd = workspace?.path ?? request.cwd
        const sessionId = `created-session-${++nextId}`
        sessions.set(sessionId, { sessionId, cwd, agentAvailable: true, blank: true })
        creates.push({ sessionId, cwd })
        if (workspace) {
          try { await workspace.attachSession(sessionId) } catch {
            throw Object.assign(new Error('session was created but workspace attachment failed'), {
              code: 'session/workspace-attach-failed', details: { sessionId, workspaceId: workspace.id },
            })
          }
        }
        return { sessionId }
      },
      prompt: async request => {
        if (!receipts.has(request.requestId)) {
          prompts.push(request)
          receipts.add(request.requestId)
        }
        return { accepted: true }
      },
    },
  }
  const sent = []
  const updates = []
  const recalls = []
  const transport = {
    status: () => 'connected',
    update: async (record, messageId) => {
      updates.push({ ...record, messageId })
      return { messageId }
    },
    send: async (record, uuid) => {
      const messageId = `om_sent_${sent.length + 1}`
      sent.push({ ...record, uuid, messageId })
      return messageId
    },
    recall: async messageId => { recalls.push(messageId); return { messageId } },
  }
  const domain = memoryDomain()
  const makeBridge = (env = {}) => {
    const bridge = new FeishuBridge(ctx, config, domain, transport, () => now, undefined, env)
    bridge.wake = () => {} // Deterministic test driving without timers or network.
    t.after(() => bridge.close())
    return bridge
  }
  const bridge = makeBridge()
  let msgIndex = 0
  function event(text, options = {}) {
    return {
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_owner' } },
      message: { message_id: `om_input_${++msgIndex}`, chat_id: 'oc_personal', chat_type: 'p2p',
        message_type: 'text', create_time: String(now), content: JSON.stringify({ text }), ...options },
    }
  }
  const send = async (text, options) => { await bridge.accept(event(text, options)); await bridge.drain() }
  return { root, project, config, ctx, domain, bridge, transport, sent, updates, recalls, prompts, creates, createRequests, workspaces, workspaceRegistry, sessions, makeBridge, event, send,
    advance: ms => { now += ms }, now: () => now }
}

function permissionServices(f, { persisted = true, mismatch = false } = {}) {
  const modes = new Map([['session-alpha', 'workspace-write'], ['session-bravo', 'danger-full-access']])
  const changes = [], restored = [], reads = [], flushed = []
  const options = [
    { value: 'workspace-write', name: 'Workspace write', description: 'Project files' },
    { value: 'danger-full-access', name: 'Full access', description: 'All files' },
    { value: 'auto', name: 'Auto', description: 'Current-session choice' },
  ]
  const service = {
    catalog: () => ({ options, defaultOptions: options.slice(0, 2), defaultPreset: 'workspace-write' }),
    current: session => mismatch ? 'custom' : modes.get(session.id),
    set: (session, mode) => { changes.push({ sessionId: session.id, mode }); modes.set(session.id, mode) },
  }
  const get = f.ctx.get
  f.ctx.get = name => name === 'permissionPresets' ? service : name === 'sessions'
    ? { flush: async session => { flushed.push(session.id); return persisted } } : get(name)
  f.ctx.sessionController.projections = async ({ sessionId }) => {
    reads.push(sessionId)
    return { kind: 'sequenced', values: { permissions: { currentValue: modes.get(sessionId) } } }
  }
  f.ctx.sessionController.resolveAgent = async sessionId => {
    restored.push(sessionId)
    return { agent: { session: { id: sessionId } } }
  }
  return { modes, changes, restored, reads, flushed }
}

test('permission query reads cold-session projections and pins every card action to that session', async t => {
  const f = await fixture(t), permissions = permissionServices(f)
  await f.send('/dsh use session-alpha')
  await f.send('/dsh mode')
  assert.match(f.sent.at(-1).text, /session-alpha[\s\S]*workspace-write/)
  assert.deepEqual(permissions.reads, ['session-alpha'])
  assert.deepEqual(permissions.restored, [])
  assert.deepEqual(permissions.changes, [])
  assert.equal(f.prompts.length, 0)
  const actions = Object.values(f.sent.at(-1).actions)
  assert.ok(actions.length > 1)
  assert.ok(actions.every(action => action.name === 'mode' && action.sessionId === 'session-alpha'))
})

test('explicit permission changes flush and read back only the current session without submitting a task', async t => {
  const f = await fixture(t), permissions = permissionServices(f)
  await f.send('/dsh use session-alpha')
  await f.send('/dsh mode danger-full-access')
  assert.deepEqual(permissions.changes, [{ sessionId: 'session-alpha', mode: 'danger-full-access' }])
  assert.deepEqual(permissions.flushed, ['session-alpha'])
  assert.match(f.sent.at(-1).text, /已保存并生效/)
  await f.send('/dsh use session-bravo')
  await f.send('a normal follow-up')
  assert.equal(permissions.changes.length, 1)
  assert.equal(f.prompts.length, 1)
  assert.equal(f.prompts[0].sessionId, 'session-bravo')
})

test('permission writes reject stale cards, unsupported modes and revoked directories before resolving an Agent', async t => {
  const f = await fixture(t), permissions = permissionServices(f)
  await f.send('/dsh use session-alpha')
  await f.send('/dsh mode')
  const old = f.sent.at(-1)
  await f.send('/dsh use session-bravo')
  await f.bridge.acceptCard(cardEvent(f, old, action => action.argument === 'danger-full-access', 'old_mode_card'))
  await f.bridge.drain()
  assert.match(f.sent.at(-1).text, /对话已变化/)
  await f.send('/dsh mode unknown-mode')
  assert.match(f.sent.at(-1).text, /当前不可选/)
  f.config.workspaceRoots = [f.project]
  await f.send('/dsh mode workspace-write')
  assert.match(f.sent.at(-1).text, /允许|白名单|不可用/)
  assert.deepEqual(permissions.restored, [])
  assert.deepEqual(permissions.changes, [])
})

test('permission controls report missing services and unconfirmed persistence without claiming durable success', async t => {
  const f = await fixture(t)
  await f.send('/dsh use session-alpha')
  await f.send('/dsh mode danger-full-access')
  assert.match(f.sent.at(-1).text, /权限模式服务暂未就绪/)
  const permissions = permissionServices(f, { persisted: false })
  await f.send('/dsh mode danger-full-access')
  assert.match(f.sent.at(-1).text, /持久化回执待确认/)
  assert.doesNotMatch(f.sent.at(-1).text, /已保存并生效/)
  assert.equal(permissions.changes.length, 1)
  assert.equal(f.prompts.length, 0)
})

test('a permission read-back mismatch is not announced as applied', async t => {
  const f = await fixture(t)
  permissionServices(f, { mismatch: true })
  await f.send('/dsh use session-alpha')
  await f.send('/dsh mode danger-full-access')
  assert.match(f.sent.at(-1).text, /回读与所选值不同/)
  assert.doesNotMatch(f.sent.at(-1).text, /已保存并生效/)
})

test('new-session permission overrides apply before the first prompt and preserve the workspace-only create contract', async t => {
  const f = await fixture(t), permissions = permissionServices(f)
  await f.send(`/dsh new ${f.project}`)
  assert.equal(permissions.changes.length, 0, 'empty default inherits DSH without an override')
  f.config.defaultPermissionMode = 'danger-full-access'
  await f.send(`/dsh new ${f.project}`)
  const id = f.creates.at(-1).sessionId
  assert.deepEqual(permissions.changes, [{ sessionId: id, mode: 'danger-full-access' }])
  assert.deepEqual(permissions.flushed, [id])
  assert.equal(permissions.modes.get('session-alpha'), 'workspace-write')
  assert.deepEqual(f.createRequests.at(-1), { workspaceId: f.workspaces.find(workspace => workspace.path === f.project).id })
  assert.equal(f.prompts.length, 0)
  await f.send('first task')
  assert.equal(f.prompts[0].sessionId, id)
  f.config.defaultPermissionMode = 'auto'
  await f.send(`/dsh new ${f.project}`)
  assert.equal(f.creates.length, 2, 'current-only modes fail validation before creating anything')
  assert.match(f.sent.at(-1).text, /当前不可选/)
})

test('safe configuration is inert without enabling a bot', async () => {
  const config = Config({})
  assert.equal(config.enabled, false)
  assert.deepEqual(config.allowedOpenIds, [])
  // A Host without the session/storage services must fail loudly instead of a TypeError.
  await assert.rejects(() => apply({}, config), /需要 DSH 会话与存储服务/)
})

test('authorization, freshness, bot loop prevention and explicit group commands', async t => {
  const f = await fixture(t)
  assert.equal(authorized(f.config, 'ou_stranger', 'oc_personal', 'p2p'), false)
  assert.equal(authorized(f.config, 'ou_owner', 'oc_group', 'group'), false)
  const event = f.event('hello')
  assert.ok(incomingMessage(event, f.config, f.now()))
  assert.equal(incomingMessage({ ...event, sender: { sender_type: 'app' } }, f.config, f.now()), null)
  assert.equal(incomingMessage(event, f.config, f.now() + 31 * 60_000), null)
  f.config.allowedChatIds.push('oc_group')
  assert.equal(incomingMessage(f.event('ambient', { chat_id: 'oc_group', chat_type: 'group' }), f.config, f.now()), null)
  assert.ok(incomingMessage(f.event('@_user_1 /dsh ask task', { chat_id: 'oc_group', chat_type: 'group', mentions: [{ key: '@_user_1' }] }), f.config, f.now()))
  const stranger = f.event('/dsh whoami')
  stranger.sender.sender_id.open_id = 'ou_abcd1234'
  await f.bridge.accept(stranger)
  await f.bridge.drain()
  assert.match(f.sent.at(-1).text, /ou_abcd1234/)
  assert.equal(f.prompts.length, 0)
})

test('whoami bind bootstraps only an empty private allowlist and never claims success for groups', async t => {
  const f = await fixture(t)
  const calls = []
  f.bridge.env.bootstrapOpenId = async openId => {
    calls.push(openId)
    return { outcome: 'bound' }
  }
  const stranger = f.event('/dsh whoami bind')
  stranger.sender.sender_id.open_id = 'ou_abcd1234'
  await f.bridge.accept(stranger)
  await f.bridge.drain()
  assert.deepEqual(calls, ['ou_abcd1234'])
  assert.match(f.sent.at(-1).text, /已提交当前用户绑定/)
  assert.equal(f.prompts.length, 0)

  const group = f.event('/dsh whoami bind', { chat_id: 'oc_group', chat_type: 'group' })
  group.sender.sender_id.open_id = 'ou_other'
  await f.bridge.accept(group)
  await f.bridge.drain()
  assert.deepEqual(calls, ['ou_abcd1234'])
  assert.match(f.sent.at(-1).text, /仅支持私聊/)
})

test('whoami bind reports an existing bootstrap claim without changing it', async t => {
  const f = await fixture(t)
  const calls = []
  f.bridge.env.bootstrapOpenId = async openId => {
    calls.push(openId)
    return { outcome: 'already-configured' }
  }
  const stranger = f.event('/dsh whoami bind')
  stranger.sender.sender_id.open_id = 'ou_abcd1234'
  await f.bridge.accept(stranger)
  await f.bridge.drain()
  assert.deepEqual(calls, ['ou_abcd1234'])
  assert.match(f.sent.at(-1).text, /未自动修改/)
  assert.equal(f.prompts.length, 0)
})

test('canonical directory whitelist rejects traversal, prefix collisions and symlink escape', async t => {
  const f = await fixture(t)
  assert.equal(await allowedDirectory(f.project, [f.root]), f.project)
  await assert.rejects(() => allowedDirectory(path.dirname(f.root), [f.root]), InputError)
  await assert.rejects(() => allowedDirectory('relative/project', [f.root]), InputError)
  const escape = path.join(f.root, 'escape')
  await symlink(path.dirname(f.root), escape, 'dir')
  await assert.rejects(() => allowedDirectory(escape, [f.root]), InputError)
  assert.equal(authorized({ ...f.config, allowedChatIds: ['oc_other'] }, 'ou_owner', 'oc_personal', 'p2p'), false)
})

test('cold sessions can be selected; outside-root and child sessions are not exposed', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions')
  assert.match(f.sent.at(-1).text, /session-alpha/)
  assert.doesNotMatch(f.sent.at(-1).text, /session-outside|session-child/)
  await f.send('/dsh use 1')
  await f.send('continue cold conversation')
  assert.equal(f.prompts.length, 1)
  assert.equal(f.prompts[0].sessionId, 'session-alpha')
  assert.equal(f.prompts[0].mode, 'queue')
  assert.deepEqual(f.prompts[0].content, [{ type: 'text', text: 'continue cold conversation' }])
})

test('session browsing batches only visible titles and preserves choices across pages', async t => {
  const f = await fixture(t)
  for (let i = 0; i < 38; i += 1) f.sessions.set(`session-extra-${i}`, { sessionId: `session-extra-${i}`, cwd: f.project })
  const allowed = [...f.sessions.values()].filter(row => !['session-outside', 'session-child'].includes(row.sessionId))
  const batches = []
  f.ctx.sessionQuery.readTitle = async () => assert.fail('native batch API must avoid individual title observations')
  f.ctx.sessionQuery.readTitleSnapshots = async (ids, signal) => {
    assert.equal(signal, f.bridge.abort.signal)
    batches.push(ids)
    return ids.map(sessionId => ({ sessionId, status: 'fulfilled', value: { title: { title: `Batch ${sessionId}` } } })).reverse()
  }
  await f.send('/dsh sessions')
  assert.deepEqual(batches, [allowed.slice(0, 6).map(row => row.sessionId)])
  assert.match(f.sent.at(-1).text, /第 1\/7 页[\s\S]*Batch session-alpha/)
  const expectedChoices = allowed.slice(0, 20).map(row => row.sessionId)
  assert.deepEqual(f.bridge.binding(f.sent.at(-1)).sessions, expectedChoices)
  const sessionsCard = f.sent.at(-1)
  const sentBeforePage = f.sent.length
  await f.bridge.acceptCard(cardEvent(f, sessionsCard, action => action.name === 'sessions' && action.page === 1, 'titles-next-page'))
  await f.bridge.drain()
  assert.equal(f.sent.length, sentBeforePage, 'paging updates the existing card instead of sending another card')
  assert.equal(f.updates.at(-1).messageId, sessionsCard.messageId)
  assert.match(f.updates.at(-1).text, /第 2\/7 页/)
  assert.deepEqual(batches[1], allowed.slice(6, 12).map(row => row.sessionId))
  assert.equal(batches.flat().length, 12, 'two pages must not read the remaining cold logs')
  assert.deepEqual(f.bridge.binding(f.sent.at(-1)).sessions, expectedChoices)
  assert.equal(f.prompts.length, 0)
})

test('title search batches all allowed sessions once and isolates individual title failures', async t => {
  const f = await fixture(t)
  for (let i = 0; i < 12; i += 1) f.sessions.set(`session-extra-${i}`, { sessionId: `session-extra-${i}`, cwd: f.project })
  const batches = []
  f.ctx.sessionQuery.readTitleSnapshots = async ids => {
    batches.push(ids)
    return ids.map(sessionId => sessionId === 'session-alpha'
      ? { sessionId, status: 'rejected', reason: new Error('unreadable title') }
      : { sessionId, status: 'fulfilled', value: { title: { title: sessionId === 'session-extra-11' ? 'needle title beyond first page' : sessionId } } })
  }
  await f.send('/dsh sessions needle')
  assert.equal(batches.length, 1)
  assert.equal(batches[0].length, 14)
  assert.ok(!batches[0].includes('session-outside') && !batches[0].includes('session-child'))
  assert.match(f.sent.at(-1).text, /needle title beyond first page/)
  assert.deepEqual(f.bridge.binding(f.sent.at(-1)).sessions, ['session-extra-11'])
  await f.send('/dsh sessions')
  assert.match(f.sent.at(-1).text, /标题暂未读取/)
  assert.equal(batches[1].length, 6)
})

test('title batch failures distinguish incomplete searches from no matches and missing directories', async t => {
  const f = await fixture(t)
  f.ctx.sessionQuery.readTitleSnapshots = async () => { throw new Error('private backend failure') }
  await f.send('/dsh sessions needle')
  assert.match(f.sent.at(-1).text, /搜索暂未完成[\s\S]*搜索结果可能不完整[\s\S]*重试/)
  assert.doesNotMatch(f.sent.at(-1).text, /workspaceRoots|新建对话|private backend failure/)
  await f.send('/dsh sessions')
  assert.match(f.sent.at(-1).text, /session-alpha[\s\S]*session-bravo/)
  assert.match(f.sent.at(-1).text, /标题暂未读取/)
  f.ctx.sessionQuery.readTitleSnapshots = async ids => ids.map(sessionId => ({ sessionId, status: 'fulfilled', value: {} }))
  await f.send('/dsh sessions')
  assert.match(f.sent.at(-1).text, /未命名对话/)
  await f.send('/dsh sessions needle')
  assert.match(f.sent.at(-1).text, /没有找到匹配的对话，请尝试其他关键词/)
  assert.doesNotMatch(f.sent.at(-1).text, /搜索暂未完成|workspaceRoots|新建对话/)
})

test('older query services keep title reads bounded and do no title work for an empty list', async t => {
  const f = await fixture(t)
  for (let i = 0; i < 10; i += 1) f.sessions.set(`session-extra-${i}`, { sessionId: `session-extra-${i}`, cwd: f.project })
  let active = 0, peak = 0, reads = 0
  f.ctx.sessionQuery.readTitle = async sessionId => {
    active += 1; reads += 1; peak = Math.max(peak, active)
    await new Promise(resolve => setImmediate(resolve))
    active -= 1
    return { title: `Title ${sessionId}` }
  }
  await f.send('/dsh sessions Title')
  assert.equal(reads, 12)
  assert.equal(peak, 4)
  f.sessions.clear()
  await f.send('/dsh sessions')
  assert.equal(reads, 12)
  assert.match(f.sent.at(-1).text, /没有找到/)
})

test('workspace choices remain stable and new sessions use the selected directory', async t => {
  const f = await fixture(t)
  await f.send('/dsh dirs')
  assert.match(f.sent.at(-1).text, /project with spaces/)
  await f.send('/dsh new 2')
  assert.equal(f.creates[0].cwd, f.project)
  const workspace = f.workspaces.find(workspace => workspace.path === f.project)
  assert.deepEqual(f.createRequests[0], { workspaceId: workspace.id })
  assert.ok(workspace.sessionIds.includes(f.creates[0].sessionId))
  assert.match(f.sent.at(-1).text, /已加入 DSH 对应工作区.*首条任务/s)
  assert.equal(f.prompts.length, 0)
  assert.equal(f.sessions.get(f.creates[0].sessionId).blank, true, 'new must not fabricate an initialization turn')
  await f.send('first task')
  assert.equal(f.prompts[0].sessionId, f.creates[0].sessionId)
  await f.send(`/dsh new ${f.project}`)
  assert.equal(f.creates.at(-1).cwd, f.project)
  await f.send(`/dsh new ${path.dirname(f.root)}`)
  assert.match(f.sent.at(-1).text, /白名单/)
  assert.equal(f.creates.length, 2)
})

test('new sessions register the exact canonical directory and reuse existing workspaces', async t => {
  const f = await fixture(t)
  const nested = path.join(f.project, 'nested')
  await mkdir(nested)
  await f.send(`/dsh new ${nested}`)
  const workspace = f.workspaces.find(workspace => workspace.path === nested)
  assert.ok(workspace, 'the allowed ancestor is not the workspace of a different cwd')
  assert.deepEqual(workspace.sessionIds, [f.creates[0].sessionId])
  assert.deepEqual(f.createRequests[0], { workspaceId: workspace.id })
  const alias = path.join(f.root, 'nested-alias')
  await symlink(nested, alias, 'dir')
  await f.send(`/dsh new ${alias}`)
  assert.equal(f.workspaces.filter(workspace => workspace.path === nested).length, 1)
  assert.equal(f.creates.at(-1).cwd, nested)
  assert.deepEqual(f.createRequests.at(-1), { workspaceId: workspace.id })
  assert.equal(workspace.sessionIds.length, 2)
})

test('workspace registration failure retries before attempting session creation', async t => {
  const f = await fixture(t)
  const createWorkspace = f.workspaceRegistry.create
  let fail = true
  f.workspaceRegistry.create = async directory => {
    if (fail) { fail = false; throw new Error('workspace store temporarily unavailable') }
    return createWorkspace(directory)
  }
  const event = f.event(`/dsh new ${f.project}`)
  await f.bridge.accept(event)
  await f.bridge.drain()
  assert.equal(f.creates.length, 0)
  assert.equal(f.domain.table('inbox').get(event.message.message_id).plan.createAttempted, false)
  f.advance(3000)
  await f.bridge.drain()
  assert.equal(f.creates.length, 1)
  assert.equal(f.domain.table('inbox').get(event.message.message_id).plan.workspaceLinked, true)
})

test('a confirmed create with a failed workspace attachment resumes the same session after restart', async t => {
  const f = await fixture(t)
  const workspace = f.workspaces.find(workspace => workspace.path === f.project)
  const attach = workspace.attachSession
  let fail = true
  workspace.attachSession = async sessionId => {
    if (fail) { fail = false; throw new Error('workspace membership write temporarily unavailable') }
    return attach(sessionId)
  }
  const event = f.event(`/dsh new ${f.project}`)
  await f.bridge.accept(event)
  await f.bridge.drain()
  const pending = f.domain.table('inbox').get(event.message.message_id)
  assert.equal(pending.status, 'pending')
  assert.equal(pending.plan.sessionId, f.creates[0].sessionId)
  assert.equal(pending.plan.workspaceLinked, false)
  await f.bridge.close()
  f.advance(3000)
  const resumed = f.makeBridge()
  await resumed.drain()
  assert.equal(f.creates.length, 1, 'retry attachment without calling session.create again')
  assert.equal(f.createRequests.length, 1)
  assert.ok(workspace.sessionIds.includes(pending.plan.sessionId))
  assert.equal(f.domain.table('inbox').get(event.message.message_id).plan.workspaceLinked, true)
  assert.equal(resumed.binding(pending).sessionId, pending.plan.sessionId)
})

test('legacy bot-created sessions are linked once without undoing a later deliberate removal', async t => {
  const f = await fixture(t)
  const created = await f.ctx.sessionController.create({ cwd: f.project })
  const item = incomingMessage(f.event(`/dsh new ${f.project}`), f.config, f.now())
  await f.domain.table('inbox').put(item.id, { ...item, status: 'done',
    plan: { kind: 'new', cwd: f.project, createAttempted: true, sessionId: created.sessionId } })
  const workspace = f.workspaces.find(workspace => workspace.path === f.project)
  assert.equal(workspace.sessionIds.includes(created.sessionId), false, 'legacy cwd-only creation was ungrouped')
  await f.bridge.drain()
  assert.ok(workspace.sessionIds.includes(created.sessionId))
  assert.equal(f.creates.length, 1, 'repair never creates another session')
  assert.equal(f.prompts.length, 0)
  assert.equal(f.domain.table('inbox').get(item.id).plan.workspaceLinked, true)
  workspace.sessionIds.splice(workspace.sessionIds.indexOf(created.sessionId), 1)
  const resumed = f.makeBridge()
  await resumed.drain()
  assert.equal(workspace.sessionIds.includes(created.sessionId), false)
})

test('legacy workspace repair respects current authorization, archival, cwd and ordinary-session fences', async t => {
  const f = await fixture(t)
  const workspace = f.workspaces.find(workspace => workspace.path === f.project)
  const cases = [
    { id: 'legacy-allowed' },
    { id: 'legacy-archived', archived: true },
    { id: 'legacy-revoked-user', userId: 'ou_revoked' },
    { id: 'legacy-outside', cwd: path.dirname(f.root) },
    { id: 'legacy-child', origin: 'subagent' },
    { id: 'legacy-mismatch', plannedCwd: f.root },
    { id: 'legacy-migration', formatStatus: 'migration-required' },
  ]
  for (const entry of cases) {
    f.sessions.set(entry.id, { sessionId: entry.id, cwd: entry.cwd ?? f.project,
      origin: entry.origin, formatStatus: entry.formatStatus })
    if (entry.archived) f.workspaceRegistry.archivedSessionIds.push(entry.id)
    const item = incomingMessage(f.event('/dsh new 1'), f.config, f.now())
    await f.domain.table('inbox').put(item.id, { ...item, status: 'done', userId: entry.userId ?? item.userId,
      plan: { kind: 'new', cwd: entry.plannedCwd ?? entry.cwd ?? f.project, sessionId: entry.id } })
  }
  await f.bridge.drain()
  assert.deepEqual(workspace.sessionIds, ['legacy-allowed', 'session-alpha'])
  assert.deepEqual(f.workspaceRegistry.archivedSessionIds, ['legacy-archived'])
  assert.equal(f.creates.length, 0)
  assert.equal(f.prompts.length, 0)
})

test('workspace repair failure leaves ordinary commands available and retries with backoff', async t => {
  const f = await fixture(t)
  f.sessions.set('legacy-orphan', { sessionId: 'legacy-orphan', cwd: f.project })
  const item = incomingMessage(f.event(`/dsh new ${f.project}`), f.config, f.now())
  await f.domain.table('inbox').put(item.id, { ...item, status: 'done',
    plan: { kind: 'new', cwd: f.project, sessionId: 'legacy-orphan' } })
  const workspace = f.workspaces.find(workspace => workspace.path === f.project)
  const attach = workspace.attachSession
  let attempts = 0
  workspace.attachSession = async sessionId => {
    if (++attempts === 1) throw new Error('temporary repair failure')
    return attach(sessionId)
  }
  await f.send('/dsh status')
  assert.match(f.sent.at(-1).text, /\*\*连接\*\*　已连接/)
  assert.equal(attempts, 1)
  await f.bridge.drain()
  assert.equal(attempts, 1)
  f.advance(60_000)
  await f.bridge.drain()
  assert.ok(workspace.sessionIds.includes('legacy-orphan'))
  assert.equal(f.domain.table('inbox').get(item.id).plan.workspaceLinked, true)
})

test('selecting an ungrouped session attaches its original ID to its exact workspace', async t => {
  const f = await fixture(t)
  await f.send('/dsh use session-bravo')
  const workspace = f.workspaces.find(workspace => workspace.path === f.root)
  assert.deepEqual(workspace.sessionIds, ['session-bravo'])
  const binding = f.bridge.binding({ chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' })
  assert.equal(binding.sessionId, 'session-bravo')
  assert.equal(binding.workspaceLinkedSessionId, 'session-bravo')
  assert.equal(f.creates.length, 0)
  assert.equal(f.prompts.length, 0, 'selection never fabricates a task to clear the Host blank filter')
  await f.send('continue the same conversation')
  assert.equal(f.prompts.at(-1).sessionId, 'session-bravo')
  assert.deepEqual(workspace.sessionIds, ['session-bravo'])
})

test('an explicit reply links the target before admission without creating or retargeting the session', async t => {
  const f = await fixture(t)
  const prompt = f.ctx.sessionController.prompt
  f.ctx.sessionController.prompt = async request => {
    assert.ok(f.workspaces.some(workspace => workspace.path === f.root && workspace.sessionIds.includes(request.sessionId)))
    return prompt(request)
  }
  await f.send('/dsh reply session-bravo continue history')
  assert.equal(f.prompts.length, 1)
  assert.equal(f.prompts[0].sessionId, 'session-bravo')
  assert.equal(f.prompts[0].mode, 'queue')
  assert.equal(f.creates.length, 0)
})

test('binding selection preserves a personal-chat merge and settings changed during workspace attachment', { timeout: 5000 }, async t => {
  const f = await fixture(t)
  const menu = { chatId: 'menu:ou_owner', userId: 'ou_owner', chatType: 'p2p', receiveId: 'ou_owner', receiveIdType: 'open_id' }
  const target = { chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }
  await f.bridge.saveBinding(f.bridge.binding(menu))
  const selectedBeforeAttach = f.bridge.binding(menu)
  const workspace = await f.workspaceRegistry.create(f.root)
  const attach = workspace.attachSession
  let entered, release
  const attachmentEntered = new Promise(resolve => { entered = resolve })
  const attachmentRelease = new Promise(resolve => { release = resolve })
  workspace.attachSession = async sessionId => {
    entered()
    await attachmentRelease
    return attach(sessionId)
  }
  const selection = f.bridge.bind(selectedBeforeAttach, 'session-bravo', f.sessions.get('session-bravo'))
  await attachmentEntered
  try {
    f.advance(1)
    await f.bridge.saveBinding({ ...f.bridge.binding(target), notify: 'off', watched: ['session-alpha'], sessions: ['session-alpha'] })
    await f.bridge.rememberPersonalChat('ou_owner', 'oc_personal')
  } finally {
    release()
  }
  const selected = await selection
  const current = f.bridge.binding(target)
  assert.equal(selected.chatId, 'oc_personal')
  assert.equal(current.sessionId, 'session-bravo')
  assert.equal(current.notify, 'off')
  assert.deepEqual(current.watched, ['session-alpha', 'session-bravo'])
  assert.deepEqual(current.sessions, ['session-alpha'])
  assert.equal(current.workspaceLinkedSessionId, 'session-bravo')
  assert.deepEqual(f.bridge.binding(menu), current)
  assert.equal(f.creates.length, 0)
  assert.equal(f.prompts.length, 0)
})

test('startup repairs the current legacy binding without an inbox record or recency changes', async t => {
  const f = await fixture(t)
  const target = { chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }
  await f.bridge.saveBinding({ ...f.bridge.binding(target), sessionId: 'session-bravo', watched: ['session-alpha'], notify: 'off' })
  const original = f.bridge.binding(target)
  f.advance(40 * 86_400_000)
  await f.bridge.drain()
  const workspace = f.workspaces.find(workspace => workspace.path === f.root)
  assert.deepEqual(workspace.sessionIds, ['session-bravo'])
  assert.deepEqual(f.bridge.binding(target), { ...original, workspaceLinkedSessionId: 'session-bravo' })
  assert.equal(f.sent.length, 0)
  assert.equal(f.creates.length, 0)
  assert.equal(f.prompts.length, 0)
  workspace.sessionIds.length = 0
  await f.bridge.close()
  const resumed = f.makeBridge()
  await resumed.drain()
  assert.deepEqual(workspace.sessionIds, [], 'a later deliberate removal is respected after repair is recorded')
})

test('current-binding repair preserves grouping and observes archive, authorization and session fences', async t => {
  const f = await fixture(t)
  const cases = [
    { id: 'current-allowed' }, { id: 'current-archived', archived: true },
    { id: 'current-revoked', userId: 'ou_revoked' }, { id: 'current-outside', cwd: path.dirname(f.root) },
    { id: 'current-child', origin: 'subagent' }, { id: 'current-migration', formatStatus: 'migration-required' },
    { id: 'current-watched-only', selected: false },
  ]
  for (const entry of cases) {
    f.sessions.set(entry.id, { sessionId: entry.id, cwd: entry.cwd ?? f.project,
      origin: entry.origin, formatStatus: entry.formatStatus })
    if (entry.archived) f.workspaceRegistry.archivedSessionIds.push(entry.id)
    const target = { chatId: `oc_${entry.id}`, userId: entry.userId ?? 'ou_owner', chatType: 'p2p' }
    await f.bridge.saveBinding({ ...f.bridge.binding(target), sessionId: entry.selected === false ? null : entry.id,
      watched: [entry.id], notify: 'watched' })
  }
  const target = { chatId: 'oc_already_grouped', userId: 'ou_owner', chatType: 'p2p' }
  await f.bridge.saveBinding({ ...f.bridge.binding(target), sessionId: 'session-alpha' })
  await f.bridge.drain()
  const workspace = f.workspaces.find(workspace => workspace.path === f.project)
  assert.deepEqual(workspace.sessionIds, ['current-allowed', 'session-alpha'], 'preexisting order remains intact')
  assert.deepEqual(f.workspaceRegistry.archivedSessionIds, ['current-archived'])
  assert.equal(f.bridge.binding(target).workspaceLinkedSessionId, 'session-alpha')
  assert.equal(f.creates.length, 0)
  assert.equal(f.prompts.length, 0)
})

test('binding repair retries transient attachment with backoff while preserving current routing', async t => {
  const f = await fixture(t)
  const target = { chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }
  await f.bridge.saveBinding({ ...f.bridge.binding(target), sessionId: 'session-bravo' })
  const workspace = await f.workspaceRegistry.create(f.root)
  const attach = workspace.attachSession
  let attempts = 0
  workspace.attachSession = async sessionId => {
    if (++attempts === 1) throw new Error('transient binding attachment failure')
    await f.bridge.saveBinding({ ...f.bridge.binding(target), notify: 'off' })
    return attach(sessionId)
  }
  await f.send('/dsh status')
  assert.equal(attempts, 1)
  assert.match(f.sent.at(-1).text, /\*\*连接\*\*　已连接/)
  assert.equal(f.bridge.binding(target).workspaceLinkedSessionId, undefined)
  await f.bridge.drain()
  assert.equal(attempts, 1)
  f.advance(60_000)
  await f.bridge.drain()
  assert.equal(attempts, 2)
  assert.deepEqual(workspace.sessionIds, ['session-bravo'])
  assert.equal(f.bridge.binding(target).notify, 'off', 'the repair receipt does not overwrite concurrent notification settings')
  assert.equal(f.bridge.binding(target).workspaceLinkedSessionId, 'session-bravo')
})

test('quoting a notification routes to its session after switching, while unknown quotes are refused', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions')
  await f.send('/dsh use 1')
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 10, turn: 1, reason: 'completed', text: 'answer alpha' })
  await f.bridge.drain()
  const notice = f.sent.find(record => record.notification)
  assert.match(notice.text, /answer alpha/)
  await f.send('/dsh use 2')
  await f.send('follow up alpha', { parent_id: notice.messageId })
  assert.equal(f.prompts.at(-1).sessionId, 'session-alpha')
  await f.send('must not fall through', { parent_id: 'om_unknown' })
  assert.equal(f.prompts.length, 1)
  assert.match(f.sent.at(-1).text, /无法匹配/)
  await f.send('/dsh reply 2 explicit target', { parent_id: 'om_unknown' })
  assert.equal(f.prompts.at(-1).sessionId, 'session-bravo')
})

test('duplicate Feishu delivery and ambiguous DSH acknowledgement cannot duplicate or retarget a prompt', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions')
  await f.send('/dsh use 1')
  const original = f.ctx.sessionController.prompt
  let failed = false
  f.ctx.sessionController.prompt = async (...args) => {
    const result = await original(...args)
    if (!failed) { failed = true; throw new Error('simulated dropped acknowledgement') }
    return result
  }
  const event = f.event('execute exactly one task')
  await f.bridge.accept(event)
  await f.bridge.drain()
  assert.equal(f.prompts.length, 1)
  // Simulate a later selection from another UI, then a process restart over persisted tables.
  const binding = f.bridge.binding({ chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' })
  await f.bridge.saveBinding({ ...binding, sessionId: 'session-bravo' })
  await f.bridge.close()
  f.advance(3000)
  const restarted = f.makeBridge()
  await restarted.accept(event)
  await restarted.drain()
  assert.equal(f.prompts.length, 1)
  assert.equal(f.prompts[0].sessionId, 'session-alpha')
  assert.equal(f.domain.table('inbox').get(event.message.message_id).status, 'done')
  assert.equal(restarted.binding(binding).sessionId, 'session-alpha')
})

test('notification policies are scoped and persist; delivered task cards keep updating after unsubscription', async t => {
  const f = await fixture(t)
  f.config.defaultNotify = 'watched'
  await f.send('/dsh sessions')
  await f.send('/dsh use 1')
  const snapshot = { sessionId: 'session-bravo', cwd: f.root, seq: 20, turn: 2, reason: 'completed', text: 'bravo' }
  await f.bridge.completed(snapshot)
  await f.bridge.drain()
  assert.equal(f.sent.filter(record => record.notification).length, 0)
  await f.send('/dsh notify all')
  await f.bridge.completed(snapshot)
  await f.bridge.drain()
  assert.equal(f.sent.filter(record => record.notification).length, 1)
  await f.bridge.completed(snapshot)
  await f.bridge.drain()
  assert.equal(f.sent.filter(record => record.notification).length, 1)
  const taskCard = f.sent.find(record => record.notification)
  await f.bridge.completed({ ...snapshot, seq: 21 })
  await f.bridge.drain()
  const completion = f.sent.findLast(record => record.notification)
  const active = tableValues(f.domain.table('outbox')).find(row => row.id === taskCard.id)
  assert.ok(completion)
  assert.notEqual(completion.messageId, taskCard.messageId)
  assert.equal(active.status, 'sent')
  assert.equal(f.recalls.length, 0, 'a terminal notification without an active progress card needs no recall')
  assert.equal(f.sent.filter(record => record.notification).length, 2)
})

test('result-free notices and revoked authorization do not leak task text', async t => {
  const f = await fixture(t)
  await f.send('/dsh notify all')
  f.config.includeResult = false
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 30, turn: 1, reason: 'completed', text: 'sensitive result' })
  await f.bridge.drain()
  assert.doesNotMatch(f.sent.at(-1).text, /sensitive result/)
  f.config.allowedOpenIds.length = 0
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 31, turn: 2, reason: 'completed', text: 'new result' })
  await f.bridge.drain()
  assert.equal(f.sent.filter(row => row.notification).length, 1)
})

test('outbox retries keep the same UUID and stop before Feishu deduplication expires', async t => {
  const f = await fixture(t)
  const attempts = []
  f.transport.send = async (record, uuid) => { attempts.push(uuid); throw new Error('network') }
  await f.send('/dsh help')
  f.advance(3000)
  await f.bridge.drain()
  assert.equal(attempts.length, 2)
  assert.equal(attempts[0], attempts[1])
  f.advance(51 * 60_000)
  await f.bridge.drain()
  assert.equal(attempts.length, 2)
  assert.equal([...f.domain.table('outbox').entries()][0][1].status, 'failed')
})



test('ambiguous new-session creation is not repeated after an uncertain retry', async t => {
  const f = await fixture(t)
  await f.send('/dsh dirs')
  let first = true
  const create = f.ctx.sessionController.create
  f.ctx.sessionController.create = async request => {
    if (first) { first = false; await create(request); throw new Error('dropped create acknowledgement') }
    return create(request)
  }
  await f.bridge.accept(f.event('/dsh new 1'))
  await f.bridge.drain()
  assert.equal(f.creates.length, 1)
  const inbox = f.domain.table('inbox').get('om_input_2')
  assert.equal(inbox.plan.createAttempted, true)
  f.advance(3000)
  await f.bridge.drain()
  assert.equal(f.creates.length, 1)
  assert.match(f.sent.at(-1).text, /结果未能确认|停止自动重建/)
})

test('completion fan-out resumes after one recipient enqueue fails', async t => {
  const f = await fixture(t)
  await f.send('/dsh notify all')
  const second = { chatId: 'oc_second', userId: 'ou_owner', chatType: 'p2p', sessionId: null, watched: [], notify: 'all', sessions: [], directories: [], updatedAt: f.now() }
  await f.bridge.saveBinding(second)
  const originalPut = f.domain.table('outbox').put
  let failed = false
  f.domain.table('outbox').put = async (key, value) => {
    if (!failed && value.chatId === 'oc_second' && value.notification) { failed = true; throw new Error('temporary storage failure') }
    return originalPut(key, value)
  }
  const snapshot = { sessionId: 'session-alpha', cwd: f.project, seq: 90, turn: 1, reason: 'completed', text: 'fan out' }
  await f.bridge.completed(snapshot)
  await f.bridge.drain()
  assert.equal(failed, true)
  assert.equal(f.domain.table('completions').get(stableUuid('completion:session-alpha:90')).status, 'pending')
  f.domain.table('outbox').put = originalPut
  f.advance(3000)
  await f.bridge.drain()
  assert.equal(f.sent.filter(row => row.notification).length, 2)
  assert.equal(f.domain.table('completions').get(stableUuid('completion:session-alpha:90')).status, 'done')
})

test('a quote whose parent and root point to different sessions is rejected', async t => {
  const f = await fixture(t)
  await f.send('/dsh notify all')
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 101, turn: 1, reason: 'completed', text: 'alpha' })
  await f.bridge.completed({ sessionId: 'session-bravo', cwd: f.root, seq: 102, turn: 2, reason: 'completed', text: 'bravo' })
  await f.bridge.drain()
  const notices = f.sent.filter(row => row.notification)
  const reply = f.event('follow up', { parent_id: notices[1].messageId, root_id: notices[0].messageId })
  await f.bridge.accept(reply)
  await f.bridge.drain()
  assert.equal(f.prompts.length, 0)
  assert.match(f.sent.at(-1).text, /不同对话|明确指定/)
})

test('projection captures exact completed turn text and excludes reasoning, tool output and interrupted text', () => {
  let state = initialState()
  const events = [
    { type: 'turn/start', seq: 1, data: { turn: 1 } },
    { type: 'tool/result', seq: 2, data: { turn: 1, text: 'secret tool output' } },
    { type: 'assistant/message', seq: 3, data: { turn: 1, message: { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'reasoning', text: 'secret reasoning' }, { type: 'text', text: 'visible answer' }] } } },
    { type: 'assistant/message', seq: 4, data: { turn: 1, interrupted: true, message: { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: 'unfinished' }] } } },
    { type: 'turn/end', seq: 5, data: { turn: 1 } },
    { type: 'turn/start', seq: 6, data: { turn: 2 } },
    { type: 'assistant/message', seq: 7, data: { turn: 2, message: { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: 'next answer' }] } } },
    { type: 'turn/end', seq: 8, data: { turn: 2 } },
  ]
  for (const event of events) state = fold(state, event)
  assert.deepEqual(state.completed, [{ seq: 5, turn: 1, text: 'visible answer' }, { seq: 8, turn: 2, text: 'next answer' }])
  assert.doesNotMatch(JSON.stringify(state), /secret|unfinished/)
  projectionDefinition.stateSchema.parse(state)
  assert.equal(stableUuid('one message'), stableUuid('one message'))
  assert.notEqual(stableUuid('one message'), stableUuid('another message'))
})


function menuEvent(f, eventKey, eventId = eventKey) {
  return {
    schema: '2.0',
    header: { event_id: `menu-${eventId}`, event_type: 'application.bot.menu_v6', app_id: f.config.appId, create_time: String(f.now()) },
    event: { event_key: eventKey, timestamp: String(f.now() / 1000), operator: { operator_id: { open_id: 'ou_owner' } } },
  }
}

const tableValues = table => [...table.entries()].map(([, value]) => value)

test('new chats default to all web completions while an existing off policy survives a default change', async t => {
  const f = await fixture(t)
  assert.equal(f.config.defaultNotify, 'all')
  await f.send('/dsh status')
  assert.equal(f.bridge.binding({ chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }).notify, 'all')
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 200, turn: 1, reason: 'completed', text: 'web-started task result' })
  await f.bridge.drain()
  assert.equal(f.sent.filter(item => item.notification).length, 1, 'all includes web tasks without selecting a session first')
  await f.send('/dsh notify off')
  f.config.defaultNotify = 'watched'
  await f.send('/dsh status')
  assert.match(f.sent.at(-1).text, /\*\*通知\*\*　已关闭/)
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 201, turn: 2, reason: 'completed', text: 'must stay muted' })
  await f.bridge.drain()
  assert.equal(f.sent.filter(item => item.notification).length, 1)

  const other = await fixture(t)
  other.config.defaultNotify = 'off'
  await other.send('/dsh sessions')
  await other.send('/dsh use 1')
  assert.equal(other.bridge.binding({ chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }).notify, 'off')
  await other.bridge.completed({ sessionId: 'session-alpha', cwd: other.project, seq: 202, turn: 1, reason: 'completed', text: 'muted from first use' })
  await other.bridge.drain()
  assert.equal(other.sent.filter(item => item.notification).length, 0)
})

test('saved watched and off scopes survive restarting with the all default', async t => {
  for (const notify of ['watched', 'off']) {
    const f = await fixture(t)
    f.config.defaultNotify = 'watched'
    await f.send('/dsh sessions')
    await f.send('/dsh use 1')
    await f.send(`/dsh notify ${notify}`)
    await f.bridge.close()
    f.config.defaultNotify = 'all'
    const restarted = f.makeBridge()
    const binding = restarted.binding({ chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' })
    assert.equal(binding.notify, notify)
    assert.deepEqual(binding.watched, ['session-alpha'])
    await restarted.completed({ sessionId: 'session-bravo', cwd: f.root, seq: 210, turn: 1, reason: 'completed', text: 'unselected web task' })
    await restarted.drain()
    assert.equal(f.sent.filter(item => item.notification).length, 0)
    await restarted.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 211, turn: 1, reason: 'completed', text: 'selected web task' })
    await restarted.drain()
    assert.equal(f.sent.filter(item => item.notification).length, notify === 'watched' ? 1 : 0)
  }
})

test('a slow native menu shows durable feedback before query completion and updates the same card', async t => {
  const f = await fixture(t)
  const entered = Promise.withResolvers(), gate = Promise.withResolvers()
  f.ctx.sessionQuery.readTitleSnapshots = async ids => {
    entered.resolve()
    await gate.promise
    return ids.map(sessionId => ({ sessionId, status: 'fulfilled', value: { title: { title: `Title ${sessionId}` } } }))
  }
  const event = menuEvent(f, 'dsh_sessions', 'slow-list')
  assert.equal((await f.bridge.acceptMenu(event)).accepted, true)
  assert.equal(f.sent.length, 0, 'admission does not wait for Feishu HTTP')
  const pending = tableValues(f.domain.table('outbox'))[0]
  assert.equal(pending.commandPending, true)
  assert.match(pending.text, /已收到“列出会话”[\s\S]*正在处理/)
  const processing = f.bridge.processInbox()
  await entered.promise
  try {
    await f.bridge.processOutbox()
    assert.equal(f.sent.length, 1, 'loading feedback is deliverable while titles are still blocked')
    assert.deepEqual(f.sent[0].actions, {})
    assert.equal((await f.bridge.acceptMenu(event)).duplicate, true)
    assert.equal(f.domain.table('outbox').size, 1)
  } finally { gate.resolve() }
  await processing
  await f.bridge.processOutbox()
  assert.equal(f.sent.length, 1)
  assert.equal(f.updates.length, 1)
  assert.equal(f.updates[0].messageId, f.sent[0].messageId)
  assert.match(f.updates[0].text, /session-alpha/)
  assert.equal(f.domain.table('outbox').get(pending.id).commandPending, false)
  assert.equal(f.prompts.length, 0)
})

test('a menu result completed during loading delivery bypasses progress throttling', async t => {
  const f = await fixture(t)
  const entered = Promise.withResolvers(), gate = Promise.withResolvers()
  const send = f.transport.send
  f.transport.send = async (record, uuid) => {
    entered.resolve()
    await gate.promise
    return { messageId: await send(record, uuid), chatId: 'oc_personal' }
  }
  await f.bridge.acceptMenu(menuEvent(f, 'dsh_sessions', 'inflight-loading'))
  const delivery = f.bridge.processOutbox()
  await entered.promise
  try { await f.bridge.processInbox() } finally { gate.resolve() }
  await delivery
  const reply = tableValues(f.domain.table('outbox'))[0]
  assert.equal(reply.nextAt, 0, 'final controls must not inherit the 1500ms task-progress throttle')
  await f.bridge.processOutbox()
  assert.equal(f.sent.length, 1)
  assert.equal(f.updates.length, 1)
  assert.match(f.updates[0].text, /可用对话/)
  assert.equal(f.updates[0].messageId, f.sent[0].messageId)
  assert.deepEqual(f.bridge.binding({ chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }).sessions, ['session-alpha', 'session-bravo'])
})

test('lost loading receipts recover by UUID after reload and still patch the final result', async t => {
  const f = await fixture(t)
  const attempts = []
  let remote
  f.transport.send = async (record, uuid) => {
    attempts.push({ uuid, receiveId: record.receiveId, receiveIdType: record.receiveIdType })
    if (!remote) {
      remote = { text: record.text, messageId: 'om_lost_loading', uuid }
      throw new Error('loading was created remotely but its receipt was lost')
    }
    assert.equal(uuid, remote.uuid)
    return { messageId: remote.messageId, chatId: 'oc_personal' }
  }
  const update = f.transport.update
  f.transport.update = async (record, messageId) => {
    remote.text = record.text
    return update(record, messageId)
  }
  await f.bridge.acceptMenu(menuEvent(f, 'dsh_sessions', 'lost-loading'))
  await f.bridge.processOutbox()
  assert.match(remote.text, /正在处理/)
  await f.bridge.processInbox()
  const pending = tableValues(f.domain.table('outbox'))[0]
  assert.equal(pending.commandSendStarted, true)
  assert.equal(pending.commandPending, false)
  assert.equal(pending.attempts, 1)
  assert.ok(pending.nextAt > f.now(), 'completing the query must preserve transport backoff')
  await f.bridge.close()
  const restarted = f.makeBridge()
  f.advance(3000)
  await restarted.drain()
  assert.equal(attempts.length, 2)
  assert.deepEqual(attempts[0], attempts[1])
  assert.equal(f.updates.length, 1)
  assert.match(remote.text, /可用对话[\s\S]*session-alpha/)
  assert.equal(f.domain.table('outbox').get(pending.id).status, 'sent')
})

test('persisted menu feedback survives restart and an input failure replaces it with a final error', async t => {
  const f = await fixture(t)
  await f.bridge.acceptMenu(menuEvent(f, 'dsh_sessions', 'loading-restart'))
  await f.bridge.processOutbox()
  const loading = f.sent[0]
  await f.bridge.close()
  f.ctx.sessionController.list = async () => { throw new InputError('会话暂不可用，请重试。') }
  const restarted = f.makeBridge()
  await restarted.drain()
  assert.equal(f.sent.length, 1)
  assert.equal(f.updates.length, 1)
  assert.equal(f.updates[0].messageId, loading.messageId)
  assert.match(f.updates[0].text, /会话暂不可用/)
  assert.equal(f.domain.table('outbox').get(loading.id).commandPending, false)
})

test('terminal native menu failures replace loading with control-specific recovery guidance', async t => {
  for (const eventKey of ['dsh_sessions', 'dsh_notify_off']) {
    const f = await fixture(t)
    await f.bridge.acceptMenu(menuEvent(f, eventKey, 'terminal-failure'))
    await f.bridge.processOutbox()
    f.bridge.handle = async () => { throw new Error('private backend failure') }
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await f.bridge.drain()
      f.advance(60_000)
    }
    assert.equal(f.sent.length, 1)
    assert.equal(f.updates.length, 1)
    const reply = f.updates[0]
    assert.equal(reply.messageId, f.sent[0].messageId)
    assert.doesNotMatch(reply.text, /提交暂未确认|重投同一飞书消息|private backend failure/)
    assert.match(reply.text, eventKey === 'dsh_sessions' ? /菜单命令暂未完成[\s\S]*重新点击菜单/ : /通知设置暂未确认[\s\S]*可能已生效[\s\S]*当前状态/)
  }
})

test('native menu first contact routes by open_id then preserves numbered choices at the real chat', async t => {
  const f = await fixture(t)
  f.config.appId = 'cli_0123456789abcdef'
  f.config.defaultNotify = 'all'
  const send = f.transport.send
  f.transport.send = async (record, uuid) => ({ messageId: await send(record, uuid), chatId: 'oc_personal' })
  const event = menuEvent(f, 'dsh_sessions')
  assert.equal((await f.bridge.acceptMenu(event)).accepted, true)
  await f.bridge.drain()
  assert.equal(f.sent[0].chatId, 'menu:ou_owner')
  assert.equal(f.sent[0].receiveIdType, 'open_id')
  assert.equal(f.sent[0].receiveId, 'ou_owner')
  assert.match(f.sent[0].text, /session-alpha/)
  const binding = f.bridge.binding({ chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' })
  assert.deepEqual(binding.sessions, ['session-alpha', 'session-bravo'])
  assert.equal(binding.notify, 'all')
  assert.equal((await f.bridge.acceptMenu(event)).duplicate, true)
  await f.bridge.drain()
  assert.equal(f.sent.length, 1)

  const restarted = f.makeBridge()
  await restarted.accept(f.event('/dsh use 1'))
  await restarted.drain()
  assert.equal(restarted.binding({ chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }).sessionId, 'session-alpha')
  f.ctx.sessionQuery.readTitle = async () => ({ title: '项目对话' })
  await restarted.acceptMenu(menuEvent(f, 'dsh_status'))
  await restarted.drain()
  assert.equal(f.sent.at(-1).receiveIdType, 'chat_id')
  assert.equal(f.sent.at(-1).receiveId, 'oc_personal')
  assert.match(f.sent.at(-1).text, /\*\*对话\*\*　项目对话/)
  assert.doesNotMatch(f.sent.at(-1).text, /当前对话：|session-alpha/)
  await restarted.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 203, turn: 1, reason: 'completed', text: 'one completion' })
  await restarted.drain()
  assert.equal(f.sent.filter(item => item.notification).length, 1, 'the durable menu alias is never a second notification subscriber')
  const notice = f.sent.find(item => item.notification)
  await restarted.accept(f.event('/dsh use 2'))
  await restarted.drain()
  await restarted.accept(f.event('continue the completed alpha', { parent_id: notice.messageId }))
  await restarted.drain()
  assert.equal(f.prompts.at(-1).sessionId, 'session-alpha')
})

test('the settings shortcut returns safe editable settings without exposing credentials', async t => {
  const f = await fixture(t)
  f.config.includeResult = true
  f.config.includeArtifacts = false
  f.config.defaultNotify = 'all'
  f.config.defaultPermissionMode = 'workspace-write'
  await f.send('设置')
  const panel = f.sent.at(-1)
  assert.match(panel.card.header.title.content, /设置/)
  assert.match(panel.text, /回答摘要：开/)
  assert.match(panel.text, /新会话权限：workspace-write/)
  assert.doesNotMatch(JSON.stringify(panel.card), /App Secret|appSecret|allowedOpenIds/)
  assert.ok(Object.values(panel.actions).some(action => action.name === 'settings-result'))
  assert.ok(Object.values(panel.actions).some(action => action.name === 'settings-notify'))
})

test('settings card actions persist safe global changes and return the updated panel', async t => {
  const f = await fixture(t)
  f.config.includeResult = true
  f.config.defaultNotify = 'all'
  f.bridge.env.applyPatch = async patch => { Object.assign(f.config, patch); return { changed: true } }
  const panel = await f.send('设置').then(() => f.sent.at(-1))
  const click = async predicate => {
    const result = await f.bridge.acceptCard(cardEvent(f, panel, predicate, `settings-${Math.random()}`))
    assert.equal(result.toast.type, 'success')
    await f.bridge.drain()
  }
  await click(action => action.name === 'settings-result')
  assert.equal(f.config.includeResult, false)
  const notificationPanel = await f.send('设置').then(() => f.sent.at(-1))
  await f.bridge.acceptCard(cardEvent(f, notificationPanel, action => action.name === 'settings-notify', 'settings-open-notify'))
  await f.bridge.drain()
  const choices = f.sent.at(-1)
  await f.bridge.acceptCard(cardEvent(f, choices, action => action.name === 'settings-notify' && action.argument === 'off', 'settings-off'))
  await f.bridge.drain()
  assert.equal(f.config.defaultNotify, 'off')
})

test('the full menu command returns every command as card buttons without changing the native node budget', async t => {
  const f = await fixture(t)
  await f.bridge.acceptMenu(menuEvent(f, 'dsh_full_menu'))
  await f.bridge.drain()
  const card = f.updates.at(-1)?.card ?? f.sent.at(-1).card
  assert.match(card.header.title.content, /完整菜单/)
  const labels = card.body.elements.flatMap(element => element.columns ?? []).flatMap(column => column.elements ?? [])
    .map(column => column.text?.content).filter(Boolean)
  assert.ok(labels.includes('列出会话'))
  assert.ok(labels.includes('新建对话'))
  assert.ok(labels.includes('权限模式'))
  assert.ok(labels.includes('关闭通知'))
  assert.ok(labels.length >= 10)
  assert.equal(f.creates.length, 0)
})

test('the new conversation menu opens the allowed directory picker without creating a session immediately', async t => {
  const f = await fixture(t)
  await f.bridge.acceptMenu(menuEvent(f, 'dsh_new'))
  await f.bridge.drain()
  assert.match(f.sent.at(-1).text, /可选工作目录/)
  assert.equal(f.creates.length, 0)
  assert.match(f.sent.at(-1).card.header.title.content, /选择工作目录/)
  assert.match(JSON.stringify(f.sent.at(-1).card), /新建 ·/)
})

test('menu events with an unknown allowlisted chat expose only identity guidance until the real chat is allowed', async t => {
  const f = await fixture(t)
  f.config.appId = 'cli_0123456789abcdef'
  f.config.allowedChatIds = ['oc_other']
  const send = f.transport.send
  f.transport.send = async (record, uuid) => ({ messageId: await send(record, uuid), chatId: 'oc_personal' })
  await f.bridge.acceptMenu(menuEvent(f, 'dsh_sessions'))
  await f.bridge.drain()
  assert.equal(f.sent.length, 1)
  assert.equal(f.sent[0].identity, true)
  assert.equal(f.sent[0].receiveIdType, 'open_id')
  assert.doesNotMatch(f.sent[0].text, /session-alpha|project with spaces/)
  assert.match(f.sent[0].text, /whoami/)
  assert.equal(tableValues(f.domain.table('bindings')).filter(item => !item.canonicalChatId && item.sessions.length).length, 0)
  await f.bridge.acceptMenu(menuEvent(f, 'dsh_dirs'))
  await f.bridge.drain()
  assert.doesNotMatch(f.sent.at(-1).text, /project with spaces/)
  f.config.allowedChatIds.push('oc_personal')
  await f.bridge.acceptMenu(menuEvent(f, 'dsh_sessions', 'now-allowed'))
  await f.bridge.drain()
  assert.match(f.sent.at(-1).text, /session-alpha/)
  assert.equal(f.sent.at(-1).receiveIdType, 'chat_id')

  const stranger = menuEvent(f, 'dsh_sessions', 'stranger')
  stranger.event.operator.operator_id.open_id = 'ou_stranger'
  const size = f.domain.table('inbox').size
  assert.equal((await f.bridge.acceptMenu(stranger)).accepted, false)
  assert.equal(f.domain.table('inbox').size, size)
})

test('menu notify commands reuse the real personal chat and persist without a second binding', async t => {
  const f = await fixture(t)
  f.config.appId = 'cli_0123456789abcdef'
  await f.send('/dsh sessions')
  await f.send('/dsh use 1')
  await f.bridge.acceptMenu(menuEvent(f, 'dsh_notify_off'))
  await f.bridge.drain()
  assert.equal(f.sent.at(-1).receiveId, 'oc_personal')
  assert.equal(f.bridge.binding({ chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }).notify, 'off')
  await f.bridge.acceptMenu(menuEvent(f, 'dsh_notify_all'))
  await f.bridge.drain()
  assert.equal(f.bridge.binding({ chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }).notify, 'all')
  assert.equal(tableValues(f.domain.table('bindings')).filter(item => !item.canonicalChatId).length, 1)
  await f.bridge.completed({ sessionId: 'session-bravo', cwd: f.root, seq: 204, turn: 2, reason: 'completed', text: 'unselected task' })
  await f.bridge.drain()
  assert.equal(f.sent.filter(item => item.notification).length, 1)
})

test('plain group quotes route by both user and chat and never fall through on an unknown quote', async t => {
  const f = await fixture(t)
  f.config.allowedOpenIds.push('ou_other')
  f.config.allowedChatIds = ['oc_group', 'oc_other_group']
  const group = { chat_id: 'oc_group', chat_type: 'group' }
  await f.send('/dsh sessions', group)
  await f.send('/dsh use 1', group)
  const receipt = f.sent.at(-1)
  await f.send('/dsh use 2', group)
  await f.send('@_bot_ continue alpha', { ...group, parent_id: receipt.messageId, mentions: [{ key: '@_bot_' }] })
  assert.equal(f.prompts.at(-1).sessionId, 'session-alpha')
  assert.deepEqual(f.prompts.at(-1).content, [{ type: 'text', text: 'continue alpha' }])
  const inputCount = f.domain.table('inbox').size
  const sentCount = f.sent.length
  await f.send('ambient unknown quote', { ...group, parent_id: 'om_unknown' })
  await f.send('cross-chat quote', { chat_id: 'oc_other_group', chat_type: 'group', parent_id: receipt.messageId })
  const otherUser = f.event('cross-user quote', { ...group, parent_id: receipt.messageId })
  otherUser.sender.sender_id.open_id = 'ou_other'
  await f.bridge.accept(otherUser)
  await f.bridge.drain()
  assert.equal(f.domain.table('inbox').size, inputCount)
  assert.equal(f.sent.length, sentCount)
  assert.equal(f.prompts.length, 1)
})

test('ambiguous menu send keeps its UUID and open_id recipient when real chat routing becomes known', async t => {
  const f = await fixture(t)
  f.config.appId = 'cli_0123456789abcdef'
  let first = true
  const attempts = []
  const send = f.transport.send
  f.transport.send = async (record, uuid) => {
    attempts.push({ receiveId: record.receiveId, receiveIdType: record.receiveIdType, uuid })
    if (first) { first = false; throw new Error('simulated dropped send acknowledgment') }
    return { messageId: await send(record, uuid), chatId: 'oc_personal' }
  }
  await f.bridge.acceptMenu(menuEvent(f, 'dsh_sessions'))
  await f.bridge.drain()
  const pending = tableValues(f.domain.table('outbox')).find(item => item.status === 'pending')
  assert.equal(pending.receiveIdType, 'open_id')
  const restarted = f.makeBridge()
  await restarted.accept(f.event('/dsh whoami'))
  await restarted.drain()
  f.advance(3000)
  await restarted.drain()
  const retried = attempts.filter(item => item.uuid === attempts[0].uuid)
  assert.equal(retried.length, 2)
  assert.deepEqual(retried[1], retried[0], 'routing migration must not change the idempotent API destination')
  assert.equal(f.domain.table('outbox').get(pending.id).status, 'sent')
  assert.equal(f.domain.table('outbox').get(pending.id).chatId, 'oc_personal')
})

test('failed canonical binding persistence retries a menu receipt without losing its session choices', async t => {
  const f = await fixture(t)
  f.config.appId = 'cli_0123456789abcdef'
  const bindings = f.domain.table('bindings')
  const put = bindings.put
  let failOnce = true
  bindings.put = async (key, value) => {
    if (failOnce && value.chatId === 'oc_personal' && !value.canonicalChatId) { failOnce = false; throw new Error('simulated storage failure') }
    return put(key, value)
  }
  const send = f.transport.send
  f.transport.send = async (record, uuid) => ({ messageId: await send(record, uuid), chatId: 'oc_personal' })
  await f.bridge.acceptMenu(menuEvent(f, 'dsh_sessions'))
  await f.bridge.drain()
  const pending = tableValues(f.domain.table('outbox')).find(item => item.status === 'pending')
  assert.ok(pending)
  f.advance(3000)
  await f.bridge.drain()
  const sends = f.sent.filter(item => item.id === pending.id)
  assert.equal(sends.length, 2)
  assert.equal(sends[0].uuid, sends[1].uuid)
  assert.equal(sends[0].receiveIdType, sends[1].receiveIdType)
  assert.deepEqual(f.bridge.binding({ chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }).sessions, ['session-alpha', 'session-bravo'])
  assert.equal(f.domain.table('outbox').get(pending.id).status, 'sent')
})


test('partial migration after the real binding write cannot duplicate a completion', async t => {
  const f = await fixture(t)
  f.config.appId = 'cli_0123456789abcdef'
  f.config.defaultNotify = 'all'
  const bindings = f.domain.table('bindings')
  const put = bindings.put
  let failOnce = true
  bindings.put = async (key, value) => {
    if (failOnce && value.canonicalChatId === 'oc_personal') { failOnce = false; throw new Error('simulated alias pointer failure') }
    return put(key, value)
  }
  const send = f.transport.send
  f.transport.send = async (record, uuid) => ({ messageId: await send(record, uuid), chatId: 'oc_personal' })
  await f.bridge.acceptMenu(menuEvent(f, 'dsh_sessions'))
  await f.bridge.drain()
  const active = tableValues(bindings).filter(item => !item.canonicalChatId)
  assert.equal(active.length, 2, 'the second write left two physical records without an alias marker')
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 205, turn: 1, reason: 'completed', text: 'one result despite partial migration' })
  await f.bridge.drain()
  assert.equal(tableValues(f.domain.table('completions'))[0].targets.length, 1)
  assert.equal(f.sent.filter(item => item.notification).length, 1)
  assert.equal(f.sent.find(item => item.notification).chatId, 'oc_personal')
  f.advance(3000)
  await f.bridge.drain()
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 205, turn: 1, reason: 'completed', text: 'redelivered completion' })
  await f.bridge.drain()
  assert.equal(f.sent.filter(item => item.notification).length, 1)
})

for (const firstSource of ['menu', 'message']) {
  test(`canonical private-chat queue preserves policy order when the older ${firstSource} command is retrying`, async t => {
    const f = await fixture(t)
    f.config.appId = 'cli_0123456789abcdef'
    const old = firstSource === 'menu' ? menuEvent(f, 'dsh_notify_off') : f.event('/dsh notify off')
    const oldId = firstSource === 'menu' ? stableUuid(`feishu-menu:${old.header.event_id}`) : old.message.message_id
    const handle = f.bridge.handle.bind(f.bridge)
    let failOnce = true
    f.bridge.handle = async item => {
      if (item.id === oldId && failOnce) { failOnce = false; throw new Error('simulated command failure') }
      return handle(item)
    }
    if (firstSource === 'menu') await f.bridge.acceptMenu(old)
    else await f.bridge.accept(old)
    await f.bridge.processInbox()
    assert.equal(f.domain.table('inbox').get(oldId).status, 'pending')
    f.advance(1)
    if (firstSource === 'menu') await f.bridge.accept(f.event('/dsh notify all'))
    else await f.bridge.acceptMenu(menuEvent(f, 'dsh_notify_all'))
    await f.bridge.processInbox()
    assert.equal(tableValues(f.domain.table('inbox')).filter(item => item.status === 'pending').length, 2,
      'newer commands in the same canonical chat wait behind its retrying head')
    f.advance(3000)
    await f.bridge.drain()
    assert.equal(f.bridge.binding({ chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }).notify, 'all')
  })
}

test('status counts an alias outbox retry in its canonical personal chat', async t => {
  const f = await fixture(t)
  f.config.appId = 'cli_0123456789abcdef'
  const send = f.transport.send
  let failOnce = true
  f.transport.send = async (record, uuid) => {
    if (failOnce) { failOnce = false; throw new Error('simulated uncertain send') }
    return { messageId: await send(record, uuid), chatId: 'oc_personal' }
  }
  await f.bridge.acceptMenu(menuEvent(f, 'dsh_sessions'))
  await f.bridge.drain()
  await f.send('/dsh status')
  assert.match(f.sent.at(-1).text, /\*\*消息推送\*\*　待发送 1 条 · 待更新 0 条 · 失败 0 条/)
  assert.equal(tableValues(f.domain.table('outbox')).filter(item => item.status === 'pending').length, 1)
})

test('status distinguishes pending sends from updates to delivered task cards', async t => {
  const f = await fixture(t)
  const target = { chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }
  const common = { ...target, createdAt: f.now(), attempts: 0, nextAt: f.now() + 60_000, status: 'pending', text: 'queued' }
  await f.domain.table('outbox').put('pending-send', { ...common, id: 'pending-send' })
  await f.domain.table('outbox').put('pending-update', {
    ...common, id: 'pending-update', sessionId: 'session-alpha', messageId: 'om_existing_card', card: {}, revision: 2, sentRevision: 1,
    live: { phase: 'tool', title: 'Run task', cwd: f.project, startedAt: f.now(), updatedAt: f.now() },
  })
  await f.send('/dsh status')
  const status = f.sent.at(-1).text
  assert.match(status, /\*\*消息推送\*\*　待发送 1 条 · 待更新 1 条 · 失败 0 条/)
  assert.match(status, /进行中的任务会持续更新原卡片；执行期间可能持续显示待更新/)
})

for (const withExistingAttempt of [false, true]) test(`restored duplicate completion targets deliver once and preserve prior attempts (${withExistingAttempt})`, async t => {
  const f = await fixture(t)
  f.config.defaultNotify = 'all'
  const destination = 'oc_personal'
  f.transport.send = async record => {
    f.sent.push(record)
    return { messageId: `om_setup_${f.sent.length}`, chatId: destination }
  }
  await f.bridge.acceptMenu(menuEvent(f, 'dsh_status', 'legacy-setup'))
  await f.bridge.drain()
  const alias = { chatId: 'menu:ou_owner', userId: 'ou_owner', chatType: 'p2p', receiveId: 'ou_owner', receiveIdType: 'open_id' }
  const real = { chatId: destination, userId: 'ou_owner', chatType: 'p2p', receiveId: destination, receiveIdType: 'chat_id' }
  const snapshot = { sessionId: 'session-alpha', cwd: f.project, origin: 'user', seq: 197, turn: 1, reason: 'completed', text: 'result' }
  await f.bridge.admitCompletion(snapshot)
  const job = tableValues(f.domain.table('completions'))[0]
  await f.domain.table('completions').put(job.id, { ...job, targets: [alias, real] })
  const aliasId = stableUuid(`complete:${alias.chatId}:${alias.userId}:session-alpha:197`)
  const realId = stableUuid(`complete:${real.chatId}:${real.userId}:session-alpha:197`)
  const attempts = []
  f.transport.send = async (record, uuid) => {
    attempts.push({ ...record, uuid })
    if (withExistingAttempt && attempts.length === 1) throw new Error('test delivery not acknowledged')
    return { messageId: `om_completion_${attempts.length}`, chatId: destination }
  }
  if (withExistingAttempt) {
    await f.bridge.enqueue(aliasId, alias, '任务完成', { sessionId: 'session-alpha', notification: true })
    await f.bridge.processOutbox()
    await f.bridge.enqueue(realId, real, '任务完成', { sessionId: 'session-alpha', notification: true })
  }
  const resumed = f.makeBridge()
  await resumed.processCompletions()
  const queued = tableValues(f.domain.table('outbox')).filter(record => record.notification && record.status === 'pending')
  assert.equal(queued.length, 1)
  if (withExistingAttempt) {
    assert.equal(queued[0].id, aliasId)
    assert.equal(f.domain.table('outbox').get(realId).status, 'failed')
  }
  f.advance(60_000)
  await resumed.drain()
  assert.equal(attempts.length, withExistingAttempt ? 2 : 1)
  if (withExistingAttempt) {
    assert.equal(attempts[0].uuid, attempts[1].uuid)
    assert.equal(attempts[0].receiveIdType, attempts[1].receiveIdType)
    assert.equal(attempts[0].receiveId, attempts[1].receiveId)
  }
  assert.equal(tableValues(f.domain.table('outbox')).filter(record => record.notification && record.status === 'sent').length, 1)
})

function cardEvent(f, record, predicate, eventId = 'card_click') {
  const token = Object.entries(record.actions).find(([, action]) => predicate(action))?.[0]
  assert.ok(token, 'expected server action exists')
  return { schema: '2.0', header: { app_id: f.config.appId || 'cli_test', event_type: 'card.action.trigger', event_id: eventId, create_time: String(f.now()) },
    event: { operator: { open_id: record.userId }, context: { open_message_id: record.messageId, open_chat_id: record.chatId }, action: { value: { dsh_action: token } } } }
}
const progressEvent = (f, type, seq, extra = {}) => ({ sessionId: 'session-alpha', cwd: f.project, origin: 'user', turn: 1, type, seq, ...extra })

test('all control commands and shortcuts complete while the model entry point is unavailable', async t => {
  const f = await fixture(t)
  permissionServices(f)
  const prompt = t.mock.method(f.ctx.sessionController, 'prompt', () => { throw new Error('model entry point is offline') })
  const commands = [
    '/dsh', '/DSH HELP', '/dsh home', '/dsh sessions', '/dsh list', '/dsh sessions alpha',
    '/dsh use 1', '/dsh dirs', '/dsh new 1', '/dsh mode', '/dsh mode workspace-write',
    '/dsh permission', '/dsh notifications', '/dsh notify off', '/dsh notify watched',
    '/dsh notify all', '/dsh status', '/dsh unbind', '/dsh use session-alpha', '/dsh whoami',
    '菜单', '面板', '会话', '切换对话', '新建对话', '状态', '通知设置', '权限模式', '帮助',
    '/dsh unknown please think about this', '/dsh mode nonexistent-mode', '/dsh notify invalid',
    '/dsh use nonexistent-session', '/dsh new', '/dsh ask', '/dsh reply',
  ]
  for (const command of commands) {
    const sentBefore = f.sent.length
    await f.send(command)
    assert.equal(prompt.mock.callCount(), 0, command)
    assert.equal(f.sent.length, sentBefore + 1, `system reply for ${command}`)
    assert.ok(tableValues(f.domain.table('inbox')).every(item => item.status === 'done'), command)
  }
  assert.match(f.sent.find(item => item.text.startsWith('未知命令。')).text, /dsh help/)
  assert.equal(f.creates.length, 1, 'new creates an empty session through the controller')
  assert.ok(tableValues(f.domain.table('inbox')).every(item => item.plan?.kind !== 'prompt'))
  assert.ok(tableValues(f.domain.table('outbox')).every(record => !record.live), 'controls never create an AI task card')
})

test('native menus and control buttons work with zero model calls', async t => {
  const f = await fixture(t)
  const permissions = permissionServices(f)
  const prompt = t.mock.method(f.ctx.sessionController, 'prompt', () => { throw new Error('model entry point is offline') })
  const send = f.transport.send
  f.transport.send = async (record, uuid) => ({ messageId: await send(record, uuid), chatId: 'oc_personal' })
  await f.send('/dsh use session-alpha')
  for (const key of Object.keys(MENU_COMMANDS)) {
    const identity = { chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }
    const notifyBefore = f.bridge.binding(identity).notify
    assert.equal((await f.bridge.acceptMenu(menuEvent(f, key))).accepted, true, key)
    await f.bridge.drain()
    assert.equal(prompt.mock.callCount(), 0, key)
    if (key === 'dsh_notify') {
      assert.equal(f.bridge.binding(identity).notify, notifyBefore, 'opening notification choices does not change the policy')
      const panel = f.sent.at(-1)
      assert.match(panel.card.header.title.content, /通知设置/)
      assert.deepEqual(Object.values(panel.actions).filter(action => action.name === 'notify').map(action => action.argument).sort(), ['all', 'off', 'watched'])
    }
  }
  const click = async (predicate, id) => {
    assert.equal((await f.bridge.acceptCard(cardEvent(f, f.sent.at(-1), predicate, id))).toast.type, 'success')
    await f.bridge.drain()
    assert.equal(prompt.mock.callCount(), 0, id)
  }
  await f.send('菜单')
  await click(action => action.name === 'sessions', 'native-open-sessions')
  await click(action => action.name === 'use' && action.argument === 'session-bravo', 'native-select-session')
  assert.equal(f.bridge.binding({ chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }).sessionId, 'session-bravo')
  await f.send('权限模式')
  await click(action => action.name === 'mode' && action.argument === 'workspace-write', 'native-set-permission')
  assert.equal(permissions.modes.get('session-bravo'), 'workspace-write')
  await f.send('通知设置')
  await click(action => action.name === 'notify' && action.argument === 'off', 'native-disable-notifications')
  assert.equal(f.bridge.binding({ chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }).notify, 'off')
  await f.send('新建对话')
  await click(action => action.name === 'new' && action.argument === f.project, 'native-create-session')
  assert.equal(f.creates.length, 1)
  assert.ok(tableValues(f.domain.table('inbox')).every(item => item.status === 'done' && item.plan?.kind !== 'prompt'))
  assert.ok(tableValues(f.domain.table('outbox')).every(record => !record.live))
})

test('only task text, ask, reply and quoted answers submit model work after system controls', async t => {
  const f = await fixture(t)
  await f.send('/dsh use session-alpha')
  assert.equal(f.prompts.length, 0)
  const selection = f.sent.at(-1)
  await f.send('/dsh status', { parent_id: selection.messageId })
  assert.equal(f.prompts.length, 0, 'an explicit control command takes precedence over its quote')
  await f.send('/dsh ask task one')
  await f.send('/dsh reply session-bravo task two')
  await f.send('task three')
  await f.send('状态', { parent_id: selection.messageId })
  assert.deepEqual(f.prompts.map(request => [request.sessionId, request.content[0].text]), [
    ['session-alpha', 'task one'], ['session-bravo', 'task two'],
    ['session-bravo', 'task three'], ['session-alpha', '状态'],
  ])
})

test('selected session exposes concise history tasks and opens the existing full result flow', async t => {
  const f = await fixture(t)
  await f.send('/dsh use session-alpha')
  await f.send('/dsh notify all')
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 300, turn: 1, reason: 'completed', userText: 'first task ' + 'x'.repeat(200), text: 'first concise answer' })
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 301, turn: 2, reason: 'error', userText: 'second task', text: 'second failure details' })
  await f.bridge.drain()
  await f.send('/dsh use session-alpha')
  const selected = f.sent.at(-1)
  assert.ok(Object.values(selected.actions).some(action => action.name === 'history' && action.sessionId === 'session-alpha'))
  const historyAction = cardEvent(f, selected, action => action.name === 'history' && action.sessionId === 'session-alpha', 'open-history')
  assert.equal((await f.bridge.acceptCard(historyAction)).toast.type, 'success')
  await f.bridge.drain()
  const history = f.updates.at(-1) ?? f.sent.at(-1)
  assert.match(history.card.header.title.content, /历史任务/)
  assert.match(history.text, /第 1 轮.*已完成/)
  assert.doesNotMatch(history.text, /x{100}/)
  const resultAction = cardEvent(f, history, action => action.name === 'result' && action.argument, 'open-result')
  assert.equal((await f.bridge.acceptCard(resultAction)).toast.type, 'success')
  await f.bridge.drain()
  assert.match((f.updates.at(-1) ?? f.sent.at(-1)).card.header.title.content, /完整回答/)
})

test('button-only session choice uses exact ids even after ordinal lists change', async t => {
  const f = await fixture(t)
  await f.send('菜单')
  assert.match(f.sent.at(-1).card.header.title.content, /控制面板/)
  const panel = f.sent.at(-1)
  await f.bridge.acceptCard(cardEvent(f, panel, action => action.name === 'sessions', 'open_sessions'))
  await f.bridge.drain()
  const list = f.sent.at(-1)
  const click = cardEvent(f, list, action => action.name === 'use' && action.argument === 'session-alpha', 'select_alpha')
  const binding = tableValues(f.domain.table('bindings')).find(row => row.chatId === 'oc_personal')
  await f.bridge.saveBinding({ ...binding, sessions: ['session-bravo', 'session-alpha'] })
  assert.equal((await f.bridge.acceptCard(click)).toast.type, 'success')
  await f.bridge.drain()
  await f.send('继续这个任务')
  assert.equal(f.prompts.at(-1).sessionId, 'session-alpha')
})

test('selected chats stay menu-free and the native menu still switches conversations', async t => {
  const f = await fixture(t)
  const noMenu = record => {
    assert.ok(Object.values(record.actions).every(action => ['stop', 'queue', 'result', 'result-download', 'history'].includes(action.name)))
    const buttons = record.card.body.elements.filter(element => element.tag === 'column_set').flatMap(element => element.columns).flatMap(column => column.elements)
    assert.ok(buttons.every(button => !['切换对话', '新建对话', '通知设置'].includes(button.text?.content)))
  }
  await f.send('会话')
  const choices = f.sent.at(-1)
  await f.bridge.acceptCard(cardEvent(f, choices, action => action.name === 'use' && action.argument === 'session-alpha', 'initial_selection'))
  await f.bridge.drain()
  noMenu(f.sent.at(-1))
  for (const command of ['/dsh status', '/dsh help', '/dsh notify watched']) {
    await f.send(command)
    noMenu(f.sent.at(-1))
    if (command === '/dsh help') assert.match(f.sent.at(-1).text, /飞书菜单栏“会话 → 列出会话”/)
  }
  await f.send('执行当前任务')
  noMenu(f.sent.at(-1))
  assert.equal(f.prompts.at(-1).sessionId, 'session-alpha')
  await f.bridge.progress(progressEvent(f, 'turn/start', 1))
  f.advance(1600); await f.bridge.drain()
  noMenu(f.updates.at(-1))
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 2), reason: 'completed', text: '**任务结果**' })
  await f.bridge.drain()
  noMenu(f.updates.at(-1))
  assert.match(JSON.stringify(f.updates.at(-1).card), /任务结果/)

  assert.equal((await f.bridge.acceptMenu(menuEvent(f, 'dsh_sessions', 'switch-after-selection'))).accepted, true)
  await f.bridge.drain()
  const nextChoices = f.sent.at(-1)
  assert.ok(Object.values(nextChoices.actions).every(action => ['use', 'sessions'].includes(action.name)))
  await f.bridge.acceptCard(cardEvent(f, nextChoices, action => action.name === 'use' && action.argument === 'session-bravo', 'switch_to_bravo'))
  await f.bridge.drain()
  noMenu(f.sent.at(-1))
  await f.send('切换后的任务')
  assert.equal(f.prompts.at(-1).sessionId, 'session-bravo')
  noMenu(f.sent.at(-1))
})

test('explicit selection panels contain only their contextual choices', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1')
  for (const [command, names] of [
    ['会话', ['use', 'sessions']],
    ['新建对话', ['new', 'dirs']],
    ['通知设置', ['notify']],
  ]) {
    await f.send(command)
    const actions = Object.values(f.sent.at(-1).actions)
    assert.ok(actions.length > 0)
    assert.ok(actions.every(action => names.includes(action.name)), command)
  }
  f.sessions.clear()
  await f.send('会话')
  assert.deepEqual(f.sent.at(-1).actions, {})
  assert.match(f.sent.at(-1).text, /飞书菜单栏“工作区 → 授权目录”/)
  assert.doesNotMatch(f.sent.at(-1).text, /点击“新建对话”/)
})

test('directory and notification buttons work without typed commands and duplicate creation is deduplicated', async t => {
  const f = await fixture(t)
  await f.send('新建对话')
  const directories = f.sent.at(-1)
  const click = cardEvent(f, directories, action => action.name === 'new' && action.argument === f.project, 'create_project')
  delete click.event.context.open_chat_id // Official SDK permits this field to be absent.
  await f.bridge.acceptCard(click)
  await f.bridge.acceptCard(click)
  const doubleClick = structuredClone(click)
  doubleClick.header.event_id = 'another_real_click'
  await f.bridge.acceptCard(doubleClick)
  await f.bridge.drain()
  assert.equal(f.creates.length, 1)
  assert.equal(f.creates[0].cwd, f.project)
  await f.send('通知设置')
  await f.bridge.acceptCard(cardEvent(f, f.sent.at(-1), action => action.name === 'notify' && action.argument === 'off', 'turn_off'))
  await f.bridge.drain()
  assert.match(f.sent.at(-1).text, /已关闭/)
})

test('card callbacks reject tampering, other users, cross-chat clicks, expiry and revoked access', async t => {
  const f = await fixture(t)
  await f.send('会话')
  const card = f.sent.at(-1)
  const valid = cardEvent(f, card, action => action.name === 'use', 'guard')
  for (const change of [
    event => { event.event.operator.open_id = 'ou_other' },
    event => { event.event.context.open_chat_id = 'oc_other' },
    event => { event.event.action.value.dsh_action = 'constructor' },
    event => { event.event.action.value = { command: '/dsh new /tmp' } },
    event => { event.header.app_id = 'cli_other' },
    event => { event.header.create_time = String(f.now() - 31 * 60_000) },
  ]) {
    const event = structuredClone(valid); change(event)
    assert.equal((await f.bridge.acceptCard(event)).toast.type, 'error')
  }
  f.config.allowedOpenIds = []
  assert.equal((await f.bridge.acceptCard(valid)).toast.type, 'error')
  assert.equal(f.prompts.length + f.creates.length, 0)
})

test('task cards show the session title before the latest task and refresh on later web user messages', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1'); await f.send('/dsh ask 最新的 *用户问题*')
  const receipt = f.sent.at(-1)
  assert.equal(receipt.live.title, '最新的 *用户问题*')
  assert.equal(receipt.live.sessionTitle, 'Title session-alpha')
  assert.match(receipt.card.header.title.content, /Title session-alpha/)
  assert.doesNotMatch(receipt.card.header.title.content, /用户问题/)
  assert.ok(receipt.card.body.elements[0].content.startsWith('**对话**　Title session-alpha\n**当前任务**　最新的 \\*用户问题\\*\n'))
  assert.doesNotMatch(JSON.stringify(receipt.card), /\/dsh ask/)
  await f.bridge.progress(progressEvent(f, 'turn/start', 1, { userText: '最新的 *用户问题*' }))
  await f.bridge.progress(progressEvent(f, 'user/message', 2, { userText: '网页里补充的最新问题' }))
  await f.bridge.progress(progressEvent(f, 'tool/call', 3, { callId: 'call', toolName: 'read' }))
  f.advance(1600); await f.bridge.drain()
  assert.equal(f.updates.at(-1).messageId, receipt.messageId)
  assert.equal(f.updates.at(-1).live.title, '网页里补充的最新问题')
  assert.equal(f.updates.at(-1).live.sessionTitle, 'Title session-alpha')
  assert.ok(f.updates.at(-1).card.body.elements[0].content.includes('**当前任务**　网页里补充的最新问题'))
  f.ctx.sessionQuery.readTitle = async () => ({ title: '项目对话' })
  await f.send('/dsh status')
  const status = f.sent.at(-1)
  const statusText = status.card.body.elements[0].content
  assert.match(status.card.header.title.content, /项目对话/)
  assert.doesNotMatch(JSON.stringify(status.card), /session-alpha/)
  assert.match(statusText, /\*\*当前任务\*\*　网页里补充的最新问题/)
  assert.match(statusText, /\*\*当前工具\*\*　read/)
  assert.match(statusText, /\*\*进度\*\*/)
  assert.match(statusText, /\*\*权限模式\*\*/)
  assert.match(statusText, /\*\*连接\*\*　已连接/)
  assert.match(statusText, /\*\*通知\*\*/)
  assert.match(statusText, /\*\*消息推送\*\*/)
  f.ctx.sessionQuery.readTitle = async sessionId => ({ title: `Title ${sessionId}` })
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 4), reason: 'completed', userText: '网页里补充的最新问题', text: '旧轮结果' })
  await f.bridge.drain()
  await f.bridge.progress(progressEvent(f, 'turn/start', 5, { turn: 2 }))
  const secondTurnStart = f.domain.table('outbox').get(receipt.id).live
  assert.equal(secondTurnStart?.turn, 1)
  assert.ok(f.sent.findLast(record => record.notification)?.live?.turn === 1)
  assert.equal(tableValues(f.domain.table('outbox')).some(row => row.live?.turn === 2 && row.status === 'sent'), false)
  assert.equal(secondTurnStart.seq, 4)
  await f.bridge.progress(progressEvent(f, 'user/message', 6, { turn: 2, userText: '第二轮的新问题' }))
  await f.bridge.drain()
  const secondUserMessage = tableValues(f.domain.table('outbox')).find(row => row.live?.turn === 2)
  assert.equal(secondUserMessage?.live.seq, 6)
  assert.equal(secondUserMessage?.live.title, '第二轮的新问题')
  f.advance(1600); await f.bridge.drain()
  const nextTurn = f.updates.findLast(row => row.live?.turn === 2) ?? f.sent.findLast(row => row.live?.turn === 2)
  assert.equal(nextTurn.live.title, '第二轮的新问题')
  assert.equal(nextTurn.live.sessionTitle, 'Title session-alpha')
  assert.equal(f.domain.table('completions').get(stableUuid('completion:session-alpha:4')).text, '旧轮结果')
})

test('session renames refresh separately from the task and tool events retain the saved titles', async t => {
  const f = await fixture(t)
  await f.send('/dsh use session-alpha'); await f.send('最初任务')
  const receipt = f.sent.at(-1)
  f.ctx.sessionQuery.readTitle = async () => ({ title: '重命名后的对话' })
  await f.bridge.progress(progressEvent(f, 'turn/start', 1, { userText: '最初任务' }))
  await f.bridge.progress(progressEvent(f, 'user/message', 2, { userText: '继续处理最新任务' }))
  await f.bridge.close()
  let titleReads = 0
  f.ctx.sessionQuery.readTitle = async () => { titleReads++; throw new Error('temporary title read failure') }
  const resumed = f.makeBridge()
  await resumed.progress(progressEvent(f, 'tool/call', 3, { callId: 'call', toolName: 'read' }))
  f.advance(1600); await resumed.drain()
  const updated = f.updates.at(-1)
  assert.equal(titleReads, 0, 'tool events reuse the saved session title')
  assert.equal(updated.messageId, receipt.messageId)
  assert.equal(updated.live.sessionTitle, '重命名后的对话')
  assert.equal(updated.live.title, '继续处理最新任务')
  assert.ok(updated.card.body.elements[0].content.startsWith('**对话**　重命名后的对话\n**当前任务**　继续处理最新任务\n'))
})

test('a missing session title uses a friendly label while retaining the latest task', async t => {
  const f = await fixture(t)
  f.ctx.sessionQuery.readTitle = async () => { throw new Error('temporary title read failure') }
  await f.send('/dsh use session-alpha'); await f.send('仍然显示这个任务')
  const receipt = f.sent.at(-1)
  assert.equal(receipt.live.sessionTitle, 'session-alpha')
  assert.equal(receipt.live.title, '仍然显示这个任务')
  assert.doesNotMatch(JSON.stringify(receipt.card), /session-alpha/)
  assert.ok(receipt.card.body.elements[0].content.startsWith('**对话**　未命名对话\n**当前任务**　仍然显示这个任务\n'))
  await f.send('/dsh status')
  const status = f.sent.at(-1)
  assert.match(status.text, /\*\*对话\*\*　标题暂不可用/)
  assert.doesNotMatch(JSON.stringify(status.card), /session-alpha/)
})

test('a failed title read during completion keeps the card conversation title and task', async t => {
  const f = await fixture(t)
  await f.send('/dsh use session-alpha')
  await f.bridge.progress(progressEvent(f, 'turn/start', 1, { userText: '完成前的最新任务' }))
  await f.bridge.drain()
  const receipt = f.sent.at(-1)
  f.ctx.sessionQuery.readTitle = async () => { throw new Error('temporary title read failure') }
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 5), reason: 'completed', text: '最终结果' })
  await f.bridge.drain()
  const updated = f.updates.at(-1)
  assert.equal(updated.messageId, receipt.messageId)
  assert.equal(updated.live.sessionTitle, 'Title session-alpha')
  assert.equal(updated.live.title, '完成前的最新任务')
  assert.ok(updated.card.body.elements[0].content.startsWith('**对话**　Title session-alpha\n**当前任务**　完成前的最新任务\n'))
  assert.ok(updated.text.startsWith('任务完成 · Title session-alpha\n当前任务：完成前的最新任务\n会话：session-alpha\n'))
  assert.ok(updated.card.header.title.content.endsWith('Title session-alpha'))
  assert.ok(!updated.card.header.title.content.includes('完成前的最新任务'))
})

test('completion retries retain the captured user preview across reload and changed session titles', async t => {
  const f = await fixture(t)
  await f.send('/dsh status')
  await f.bridge.admitCompletion({ ...progressEvent(f, 'turn/end', 100), reason: 'completed', userText: '完成时的用户追问', text: '对应结果' })
  assert.equal(tableValues(f.domain.table('completions'))[0].userText, '完成时的用户追问')
  await f.bridge.close()
  f.ctx.sessionQuery.readTitle = async () => ({ title: '后续的新会话标题' })
  const resumed = f.makeBridge()
  await resumed.drain()
  const card = f.sent.findLast(record => record.notification)
  assert.equal(card.live.title, '完成时的用户追问')
  assert.match(card.text, /完成时的用户追问/)
  assert.equal(card.live.sessionTitle, '后续的新会话标题')
  assert.match(card.card.header.title.content, /后续的新会话标题/)
  assert.ok(card.card.body.elements[0].content.startsWith('**对话**　后续的新会话标题\n**当前任务**　完成时的用户追问\n'))
})

test('a new human message after reload creates a live card without replaying old events', async t => {
  const f = await fixture(t)
  await f.send('/dsh status')
  await f.bridge.progress(progressEvent(f, 'user/message', 100, { userText: '重载后最新输入' }))
  await f.bridge.drain()
  assert.equal(f.sent.at(-1).live.title, '重载后最新输入')
  assert.equal(f.sent.at(-1).live.turn, 1)
})

test('a latest non-text user message clears the old preview and falls back to the session title', async t => {
  const f = await fixture(t)
  await f.send('/dsh status')
  await f.bridge.progress(progressEvent(f, 'turn/start', 1, { userText: '此前问题' }))
  await f.bridge.progress(progressEvent(f, 'user/message', 2, { userText: '' }))
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 3), reason: 'completed', userText: '', text: '完成' })
  await f.bridge.drain()
  const card = f.sent.findLast(record => record.notification)
  assert.equal(card.live.title, 'Title session-alpha')
  assert.doesNotMatch(JSON.stringify(card.card), /此前问题/)
})

test('task lifecycle edits one card, keeps approval while tools finish, and reuses the card for later turns', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1'); await f.send('执行任务')
  const initial = f.sent.at(-1)
  const originalCount = f.sent.length
  assert.equal(initial.live.phase, 'queued')
  await f.bridge.progress(progressEvent(f, 'turn/start', 1))
  await f.bridge.progress(progressEvent(f, 'tool/call', 2, { callId: 'call_1', toolName: 'read', arguments: 'SECRET_ARGS' }))
  await f.bridge.progress(progressEvent(f, 'approval/asked', 3, { approvalId: 'approval_1' }))
  await f.bridge.progress(progressEvent(f, 'tool/result', 4, { callId: 'call_1', text: 'SECRET_OUTPUT' }))
  f.advance(1600); await f.bridge.drain()
  assert.equal(f.sent.length, originalCount)
  assert.equal(f.updates.at(-1).messageId, initial.messageId)
  assert.equal(f.updates.at(-1).live.phase, 'approval')
  assert.doesNotMatch(JSON.stringify(f.updates), /SECRET_ARGS|SECRET_OUTPUT/)
  await f.bridge.progress(progressEvent(f, 'approval/decided', 5, { approvalId: 'approval_1' }))
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 6), reason: 'completed', text: '第一轮结果' })
  await f.bridge.drain()
  const completed = f.sent.findLast(record => record.notification)
  assert.equal(completed.live.phase, 'completed')
  assert.match(JSON.stringify(completed.card), /第一轮结果/)
  assert.equal(f.domain.table('outbox').get(initial.id).status, 'recalled')
  await f.bridge.progress(progressEvent(f, 'turn/start', 7, { turn: 2 }))
  await f.bridge.drain()
  assert.equal(f.sent.length, originalCount + 2)
  assert.notEqual(f.sent.findLast(record => record.notification).messageId, initial.messageId)
  assert.equal(f.domain.table('outbox').get(initial.id).status, 'recalled')
  assert.equal(f.domain.table('outbox').get(completed.id).live.result, '第一轮结果')
  assert.equal(f.domain.table('completions').get(stableUuid('completion:session-alpha:6')).text, '第一轮结果')
})

test('queued Feishu tasks keep separate native quote anchors across Web turns and restart', async t => {
  const f = await fixture(t)
  await f.send('/dsh use session-alpha')
  assert.equal(f.sent.at(-1).replyToMessageId, 'om_input_1', 'commands quote the real inbound message too')
  await f.send('task A'); const first = f.sent.at(-1)
  await f.send('task B'); const second = f.sent.at(-1)
  assert.notEqual(first.id, second.id)
  assert.equal(first.replyToMessageId, 'om_input_2')
  assert.equal(second.replyToMessageId, 'om_input_3')

  // The Host emits turn/start then claims the exact request synchronously.
  const webStart = f.bridge.progress(progressEvent(f, 'turn/start', 1))
  f.bridge.claimed({ sessionId: 'session-alpha', requestId: 'web-request', turn: 1 })
  await webStart
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 2), reason: 'completed', text: 'Web answer' })
  await f.bridge.drain()
  const web = f.sent.at(-1)
  assert.equal(web.replyToMessageId, undefined, 'Web work cannot quote a queued Feishu message')
  assert.equal(f.domain.table('outbox').get(first.id).live.phase, 'queued')
  assert.equal(f.domain.table('outbox').get(second.id).live.phase, 'queued')

  const firstStart = f.bridge.progress(progressEvent(f, 'turn/start', 3, { turn: 2 }))
  f.bridge.claimed({ sessionId: 'session-alpha', requestId: f.prompts[0].requestId, turn: 2 })
  await firstStart
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 4, { turn: 2 }), reason: 'completed', text: 'answer A' })
  await f.bridge.drain()
  assert.equal(f.updates.at(-1).messageId, first.messageId)
  assert.equal(f.updates.at(-1).replyToMessageId, first.replyToMessageId)
  assert.equal(f.domain.table('outbox').get(second.id).live.phase, 'queued')

  const secondStart = f.bridge.progress(progressEvent(f, 'turn/start', 5, { turn: 3 }))
  f.bridge.claimed({ sessionId: 'session-alpha', requestId: f.prompts[1].requestId, turn: 3 })
  await secondStart
  await f.bridge.close()
  const restarted = f.makeBridge()
  await restarted.completed({ ...progressEvent(f, 'turn/end', 6, { turn: 3 }), reason: 'completed', text: 'answer B' })
  await restarted.drain()
  const completed = f.domain.table('outbox').get(second.id)
  assert.equal(completed.messageId, second.messageId)
  assert.equal(completed.replyToMessageId, second.replyToMessageId)
  assert.equal(completed.live.result, 'answer B')
  assert.equal(f.domain.table('outbox').get(first.id).live.result, 'answer A')
})

test('task errors retain their own receipt and new messages receive a new quoted card', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1'); await f.send('first task')
  const card = f.sent.at(-1)
  const sentCount = f.sent.length
  await f.bridge.progress(progressEvent(f, 'turn/start', 1, { userText: 'first task' }))
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 2), reason: 'error', text: '' })
  await f.bridge.drain()
  assert.equal(f.sent.length, sentCount + 1)
  assert.notEqual(f.sent.findLast(record => record.notification).messageId, card.messageId)
  assert.equal(f.domain.table('outbox').get(card.id).status, 'recalled')
  assert.equal(f.sent.findLast(record => record.notification).live.phase, 'error')
  assert.match(f.sent.findLast(record => record.notification).card.header.title.content, /任务出错/)

  await f.send('second task')
  const second = f.sent.at(-1)
  assert.equal(f.sent.length, sentCount + 2)
  assert.notEqual(second.messageId, card.messageId)
  assert.notEqual(second.replyToMessageId, card.replyToMessageId)
  f.bridge.claimed({ sessionId: 'session-alpha', requestId: f.prompts[1].requestId, turn: 2 })
  await f.bridge.progress(progressEvent(f, 'turn/start', 3, { turn: 2, userText: 'second task' }))
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 4, { turn: 2 }), reason: 'error', text: '' })
  await f.bridge.drain()
  assert.equal(f.sent.length, sentCount + 3)
  assert.notEqual(f.sent.findLast(record => record.notification).messageId, second.messageId)
  assert.equal(f.sent.findLast(record => record.notification).live.phase, 'error')
  assert.equal(f.domain.table('outbox').get(second.id).status, 'recalled')
})

test('new revision during initial send survives the receipt and is patched without a second create', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1')
  const send = f.transport.send
  let release, started
  const waiting = new Promise(resolve => { started = resolve })
  f.transport.send = async (record, uuid) => {
    if (!record.live) return send(record, uuid)
    started()
    await new Promise(resolve => { release = resolve })
    return send(record, uuid)
  }
  await f.bridge.accept(f.event('slow delivery'))
  await f.bridge.processInbox()
  const delivery = f.bridge.processOutbox()
  await waiting
  await f.bridge.progress(progressEvent(f, 'turn/start', 100))
  release(); await delivery
  const record = tableValues(f.domain.table('outbox')).find(row => row.live)
  assert.equal(record.status, 'pending')
  assert.ok(record.revision > record.sentRevision)
  const sentCount = f.sent.length
  f.advance(1600); await f.bridge.drain()
  assert.equal(f.sent.length, sentCount)
  assert.equal(f.updates.at(-1).live.phase, 'thinking')
  assert.equal(f.domain.table('outbox').get(record.id).status, 'sent')
})

test('pending task-card edits survive restart, preserve quotes and obey retry backoff', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1'); await f.send('run')
  const card = f.sent.at(-1)
  await f.bridge.progress(progressEvent(f, 'turn/start', 1))
  assert.equal(f.bridge.quotedSession({ chatId: card.chatId, userId: card.userId, parentId: card.messageId }), 'session-alpha')
  f.advance(1600)
  const update = f.transport.update
  f.transport.update = async () => { throw new Error('simulated network failure') }
  await f.bridge.drain()
  const failed = f.domain.table('outbox').get(card.id)
  assert.equal(failed.attempts, 1)
  await f.bridge.progress(progressEvent(f, 'tool/call', 2, { callId: 'call_2', toolName: 'read' }))
  const next = f.domain.table('outbox').get(card.id)
  assert.equal(next.attempts, 1)
  assert.ok(next.nextAt >= failed.nextAt)
  await f.bridge.close()
  const resumed = f.makeBridge()
  f.transport.update = update
  f.advance(5000); await resumed.drain()
  assert.equal(f.updates.at(-1).messageId, card.messageId)
  assert.equal(f.updates.at(-1).live.phase, 'tool')
})

test('off stops new automatic cards while own task receipts still reach a terminal state', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1'); await f.send('/dsh notify off'); await f.send('do task')
  const count = f.sent.length
  const receipt = f.sent.at(-1)
  await f.bridge.progress(progressEvent(f, 'turn/start', 1))
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 2), reason: 'completed', text: '完成' })
  await f.bridge.drain()
  assert.equal(f.sent.length, count)
  assert.equal(f.updates.at(-1).messageId, receipt.messageId)
  assert.equal(f.updates.at(-1).live.phase, 'completed')
  await f.bridge.progress(progressEvent(f, 'turn/start', 3, { sessionId: 'session-bravo', cwd: f.root }))
  await f.bridge.drain()
  assert.equal(f.sent.length, count)
})

test('started bridge sends a newly persisted command reply before the recovery poll', async t => {
  const f = await fixture(t)
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  f.bridge.start()
  await f.bridge.accept(f.event('/dsh status'))
  await f.bridge.processInbox()
  assert.equal(f.sent.length, 0)
  t.mock.timers.tick(0)
  await f.bridge.outFlight
  assert.equal(f.sent.length, 1, 'reply must not wait for the one-second poll')
})

test('commands admitted during an inbox batch run without waiting for the recovery poll', { timeout: 3000 }, async t => {
  const f = await fixture(t)
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const entered = Promise.withResolvers(), gate = Promise.withResolvers(), secondDone = Promise.withResolvers()
  const first = f.event('/dsh help'), second = f.event('/dsh status')
  const handle = f.bridge.handle.bind(f.bridge)
  f.bridge.handle = async item => {
    if (item.id === first.message.message_id) { entered.resolve(); await gate.promise }
    await handle(item)
    if (item.id === second.message.message_id) secondDone.resolve()
  }
  f.bridge.wake = FeishuBridge.prototype.wake.bind(f.bridge)
  f.bridge.start()
  await f.bridge.accept(first)
  await entered.promise
  try { await f.bridge.accept(second) } finally { gate.resolve() }
  await secondDone.promise
  await f.bridge.drain()
  assert.equal(f.domain.table('inbox').get(second.message.message_id).status, 'done')
  assert.equal(f.sent.length, 2, 'no mocked poll or timeout needed to pick up the new command')
})

test('coalesced inbox wakes preserve future retry deadlines without a zero-delay loop', async t => {
  const f = await fixture(t)
  const entered = Promise.withResolvers(), gate = Promise.withResolvers()
  let attempts = 0
  f.bridge.handle = async () => { attempts += 1; entered.resolve(); await gate.promise; throw new Error('temporary query failure') }
  await f.bridge.accept(f.event('/dsh sessions'))
  const processing = f.bridge.processInbox()
  await entered.promise
  f.bridge.wake = FeishuBridge.prototype.wake.bind(f.bridge)
  f.bridge.wake()
  gate.resolve()
  await processing
  await new Promise(resolve => setImmediate(resolve))
  await f.bridge.inFlight
  assert.equal(attempts, 1)
  assert.ok(tableValues(f.domain.table('inbox'))[0].nextAt > f.now())
  assert.equal(f.bridge.inFlight, undefined)
})

test('messages queued during a send get a new batch without waiting for the recovery poll', async t => {
  const f = await fixture(t)
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const target = { chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }
  const send = f.transport.send
  let release
  const gate = new Promise(resolve => { release = resolve })
  f.transport.send = async (record, uuid) => {
    if (record.id === 'first') await gate
    return send(record, uuid)
  }
  await f.bridge.enqueue('first', target, 'first')
  f.bridge.start()
  t.mock.timers.tick(0)
  const delivery = f.bridge.outFlight
  await f.bridge.enqueue('second', target, 'second')
  release()
  await delivery
  assert.deepEqual(f.sent.map(row => row.id), ['first'])
  t.mock.timers.tick(0)
  await f.bridge.outFlight
  assert.deepEqual(f.sent.map(row => row.id), ['first', 'second'])
})

test('outbox scheduling honors card throttle, immediate completion and retry deadlines', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1'); await f.send('run')
  const card = f.sent.at(-1)
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  f.bridge.start()
  await f.bridge.progress(progressEvent(f, 'turn/start', 1))
  f.advance(1499); t.mock.timers.tick(1499)
  assert.equal(f.updates.length, 0)
  f.advance(1); t.mock.timers.tick(1)
  await f.bridge.outFlight
  assert.equal(f.updates.at(-1).live.phase, 'thinking')
  const update = f.transport.update
  let attempts = 0
  f.transport.update = async () => { attempts += 1; throw new Error('synthetic network failure') }
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 2), reason: 'completed', text: 'done' })
  t.mock.timers.tick(0)
  await f.bridge.outFlight
  assert.equal(attempts, 1, 'completion bypasses the normal card throttle')
  f.advance(1999); t.mock.timers.tick(1999)
  assert.equal(attempts, 1, 'failure keeps its exponential retry deadline')
  f.transport.update = update
  f.advance(1); t.mock.timers.tick(1)
  await f.bridge.outFlight
  assert.equal(f.sent.findLast(record => record.notification).live.phase, 'completed')
  assert.notEqual(f.sent.findLast(record => record.notification).messageId, card.messageId)
  assert.equal(f.domain.table('outbox').get(card.id).status, 'recalled')
})

test('future retries do not block a ready message behind the fifty-record batch', async t => {
  const f = await fixture(t)
  const target = { chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }
  for (let i = 0; i < 50; i += 1) {
    await f.bridge.enqueue(`delayed-${i}`, target, 'retry later', { nextAt: f.now() + 60_000 })
  }
  f.advance(1)
  await f.bridge.enqueue('ready', target, 'send now')
  await f.bridge.processOutbox()
  assert.deepEqual(f.sent.map(row => row.id), ['ready'])
})

test('unexpected queue errors wait before rescheduling instead of spinning at zero delay', async t => {
  const f = await fixture(t)
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  await f.bridge.enqueue('pending', { chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }, 'pending', { sessionId: 'session-alpha' })
  let calls = 0
  f.bridge.requireSession = async () => { calls += 1; throw new Error('synthetic query failure') }
  f.bridge.start()
  t.mock.timers.tick(0)
  await assert.rejects(f.bridge.outFlight, /synthetic query failure/)
  t.mock.timers.tick(0)
  assert.equal(calls, 1)
  f.advance(999); t.mock.timers.tick(999)
  assert.equal(calls, 1)
  f.advance(1); t.mock.timers.tick(1)
  await assert.rejects(f.bridge.outFlight, /synthetic query failure/)
  assert.equal(calls, 2)
})

test('close cancels a pending outbox timer and prevents sending after an awaited lookup', async t => {
  const f = await fixture(t)
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  await f.bridge.enqueue('pending', { chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }, 'pending', { sessionId: 'session-alpha' })
  f.bridge.start()
  let release
  const lookup = new Promise(resolve => { release = resolve })
  f.bridge.requireSession = () => lookup
  t.mock.timers.tick(0)
  const closing = f.bridge.close()
  release()
  await closing
  t.mock.timers.tick(60_000)
  assert.equal(f.sent.length, 0)
  assert.equal(f.bridge.outTimer, undefined)
  const resumed = f.makeBridge()
  resumed.start()
  assert.ok(resumed.outTimer, 'a persisted pending reply schedules delivery after restart')
  await resumed.close()
  t.mock.timers.tick(60_000)
  assert.equal(f.sent.length, 0)
  assert.equal(resumed.outTimer, undefined)
})

async function activeProgressFixture(t) {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1'); await f.send('long task')
  f.sessions.get('session-alpha').running = true
  await f.bridge.progress(progressEvent(f, 'turn/start', 1))
  f.advance(1600); await f.bridge.drain()
  return { ...f, task: f.updates.at(-1) }
}

test('quiet running tasks periodically edit the same card without inventing execution events', async t => {
  const f = await activeProgressFixture(t)
  const originalCount = f.sent.length
  const originalUpdates = f.updates.length
  const eventAt = f.task.live.updatedAt
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  f.bridge.start()
  f.advance(14_999); t.mock.timers.tick(14_999)
  assert.equal(f.updates.length, originalUpdates)
  f.advance(1); t.mock.timers.tick(1)
  await f.bridge.progressFlight
  await f.bridge.drain()
  const refreshed = f.updates.at(-1)
  assert.equal(refreshed.messageId, f.task.messageId)
  assert.equal(f.sent.length, originalCount, 'refresh edits the existing message')
  assert.equal(refreshed.live.updatedAt, eventAt, 'heartbeat is not an execution event')
  assert.equal(refreshed.live.refreshedAt, f.now())
  assert.equal(refreshed.live.seq, f.task.live.seq)
  assert.equal(refreshed.live.tools, f.task.live.tools)
  assert.match(refreshed.card.body.elements[0].content, /16 秒/)
  assert.match(refreshed.card.body.elements[0].content, /最近执行事件/)
  f.advance(15_000); t.mock.timers.tick(15_000)
  await f.bridge.progressFlight
  await f.bridge.drain()
  assert.equal(f.updates.length, originalUpdates + 2)
  assert.equal(f.updates.at(-1).live.updatedAt, eventAt)
  assert.match(f.updates.at(-1).card.body.elements[0].content, /31 秒/)
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 2), reason: 'completed', text: 'finished result' })
  await f.bridge.drain()
  const completed = f.domain.table('outbox').get(f.task.id)
  f.advance(60_000); t.mock.timers.tick(60_000)
  await f.bridge.progressFlight
  await f.bridge.drain()
  assert.equal(f.domain.table('outbox').get(f.task.id).status, 'recalled', 'old progress card is recalled after final delivery')
  assert.equal(f.sent.findLast(record => record.notification).live.phase, 'completed')
})

test('heartbeat keeps sent task cards current with notifications off but does not refresh queued or old turns', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1'); await f.send('/dsh notify off'); await f.send('queued task')
  f.sessions.get('session-alpha').running = true
  const queued = f.sent.at(-1)
  f.advance(30_000); await f.bridge.refreshProgress(); await f.bridge.drain()
  assert.equal(f.updates.length, 0, 'an unstarted task has no observed execution turn')
  await f.bridge.progress(progressEvent(f, 'turn/start', 1))
  await f.bridge.drain()
  f.advance(15_000); await f.bridge.refreshProgress(); await f.bridge.drain()
  assert.equal(f.updates.at(-1).messageId, queued.messageId, 'already sent own task updates despite notifications off')
  const oldTurn = f.domain.table('outbox').get(queued.id)
  await f.send('/dsh notify watched')
  await f.bridge.progress(progressEvent(f, 'turn/start', 2, { turn: 2 }))
  await f.bridge.drain()
  const current = f.updates.at(-1)
  const sentCount = f.sent.length
  f.advance(15_000); await f.bridge.refreshProgress(); await f.bridge.drain()
  assert.equal(f.sent.length, sentCount)
  assert.equal(f.updates.at(-1).messageId, current.messageId)
  assert.equal(f.updates.at(-1).live.turn, 2)
  assert.equal(f.domain.table('outbox').get(oldTurn.id).live.turn, 2, 'the same card now represents the current turn')
  assert.equal(oldTurn.live.turn, 1, 'the earlier snapshot still records the prior turn')
})

test('heartbeat rechecks runtime, current access and restart evidence before reporting activity', async t => {
  const f = await activeProgressFixture(t)
  f.advance(15_000)
  const original = f.domain.table('outbox').get(f.task.id)
  const row = f.sessions.get('session-alpha')
  row.running = false
  await f.bridge.refreshProgress()
  row.running = true
  f.config.allowedOpenIds = []
  await f.bridge.refreshProgress()
  f.config.allowedOpenIds = ['ou_owner']
  f.config.workspaceRoots = []
  await f.bridge.refreshProgress()
  f.config.workspaceRoots = [f.root]
  row.formatStatus = 'migration-required'
  await f.bridge.refreshProgress()
  delete row.formatStatus
  const resumed = f.makeBridge()
  await resumed.refreshProgress()
  assert.deepEqual(f.domain.table('outbox').get(f.task.id), original, 'restart alone is not proof of an active turn')
  await f.bridge.refreshProgress()
  await f.bridge.drain()
  assert.equal(f.updates.at(-1).live.refreshedAt, f.now())
})

test('heartbeat never rewrites pending retry deadlines, failed cards or retry-window timestamps', async t => {
  const f = await activeProgressFixture(t)
  await f.bridge.progress(progressEvent(f, 'tool/call', 2, { callId: 'slow_call', toolName: 'bash' }))
  f.advance(1600)
  f.transport.update = async () => { throw new Error('synthetic send failure') }
  await f.bridge.drain()
  const pending = f.domain.table('outbox').get(f.task.id)
  assert.equal(pending.attempts, 1)
  f.advance(60_000)
  await f.bridge.refreshProgress()
  assert.deepEqual(f.domain.table('outbox').get(f.task.id), pending)
  const failed = { ...pending, status: 'failed' }
  await f.domain.table('outbox').put(failed.id, failed)
  await f.bridge.refreshProgress()
  assert.deepEqual(f.domain.table('outbox').get(failed.id), failed)
})

test('heartbeat lookup is single-flight and shutdown cancels a pending refresh before any edit', async t => {
  const f = await activeProgressFixture(t)
  f.advance(15_000)
  const original = f.domain.table('outbox').get(f.task.id)
  const list = f.ctx.sessionController.list
  let release, started
  const gate = new Promise(resolve => { release = resolve })
  const entered = new Promise(resolve => { started = resolve })
  f.ctx.sessionController.list = async (...args) => { started(); await gate; return list(...args) }
  const refreshing = f.bridge.refreshProgress()
  assert.equal(f.bridge.refreshProgress(), refreshing)
  await entered
  const closing = f.bridge.close()
  release()
  await Promise.all([refreshing, closing])
  assert.deepEqual(f.domain.table('outbox').get(f.task.id), original)
  await f.bridge.refreshProgress()
  assert.equal(f.bridge.progressTurns.size, 0)
})

test('task progress ignores execution streams and keeps tool state, elapsed time and the final answer', async t => {
  const f = await activeProgressFixture(t)
  const get = f.ctx.get
  const jobAccess = []
  f.ctx.get = name => {
    if (name === 'jobs') { jobAccess.push(name); throw new Error('progress must not sample job output') }
    return get(name)
  }
  const emit = (type, seq, more = {}) => f.bridge.progress(progressEvent(f, type, seq, more))
  const stored = () => f.domain.table('outbox').get(f.task.id)
  await emit('tool/call', 2, { callId: 'root', toolName: 'bash' })
  f.advance(1600); await f.bridge.drain()
  const before = stored()
  for (const [index, type] of ['job/registered', 'tool/ptc-dispatch', 'job/settled'].entries()) {
    await emit(type, index + 3, { job: { id: 'bash-1', callId: 'root' }, rootCallId: 'root', output: 'PRIVATE_EXECUTION_CODE' })
  }
  assert.deepEqual(stored(), before, 'execution streams do not change progress or trigger card edits')
  f.advance(15_000); await f.bridge.refreshProgress(); await f.bridge.drain()
  const refreshed = stored()
  assert.equal(refreshed.messageId, f.task.messageId)
  assert.equal(refreshed.live.tools, before.live.tools)
  assert.equal(refreshed.live.seq, before.live.seq)
  assert.equal(refreshed.live.updatedAt, before.live.updatedAt)
  assert.match(refreshed.card.body.elements[0].content, /正在执行工具|当前工具.*bash/)
  assert.match(refreshed.card.body.elements[0].content, /最近执行事件/)
  await emit('tool/result', 6, { callId: 'root', output: 'PRIVATE_EXECUTION_CODE' })
  assert.equal(stored().live.phase, 'thinking')
  assert.deepEqual(stored().live.activeTools, [])
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 7), reason: 'completed', text: 'Final answer' })
  await f.bridge.drain()
  const terminal = f.sent.findLast(record => record.notification)
  assert.match(terminal.card.body.elements[0].content, /Final answer/)
  assert.equal(stored().status, 'recalled')
  assert.doesNotMatch(JSON.stringify({ terminal, sent: f.sent, updates: f.updates }), /PRIVATE_EXECUTION_CODE|最近执行输出/)
  assert.equal(terminal.live.outputTail, undefined)
  assert.equal(terminal.live.outputJobs, undefined)
  assert.deepEqual(jobAccess, [])
  f.advance(60_000); await f.bridge.refreshProgress(); await f.bridge.drain()
  assert.equal(stored().status, 'recalled')
  assert.equal(f.sent.findLast(record => record.notification).live.result, 'Final answer')
})

const legacyOutput = {
  outputTail: [{ callId: 'root', text: 'PERSISTED_PRIVATE_OUTPUT' }],
  outputJobs: [{ id: 'bash-1', callId: 'root', rootCallId: 'root', offset: 0 }], outputGap: true,
}

test('new progress and completion clear legacy execution data while honoring answer settings', async t => {
  for (const includeResult of [true, false]) {
    const f = await activeProgressFixture(t)
    f.config.includeResult = includeResult
    const table = f.domain.table('outbox')
    await table.put(f.task.id, { ...table.get(f.task.id), live: { ...table.get(f.task.id).live, ...legacyOutput } })
    await f.bridge.progress(progressEvent(f, 'step/start', 2))
    const updated = table.get(f.task.id)
    assert.equal(updated.live.outputTail, undefined)
    assert.equal(updated.live.outputJobs, undefined)
    assert.equal(updated.live.outputGap, undefined)
    await f.bridge.completed({ ...progressEvent(f, 'turn/end', 3), reason: 'completed', text: 'NEW_FINAL_ANSWER' })
    await f.bridge.drain()
    const record = f.sent.findLast(row => row.notification)
    assert.equal(record.live.phase, 'completed')
    assert.doesNotMatch(JSON.stringify(record), /PERSISTED_PRIVATE_OUTPUT|最近执行输出/)
    assert.equal(JSON.stringify(record).includes('NEW_FINAL_ANSWER'), includeResult)
  }
})

test('restart rebuilds legacy pending cards for sends and updates without changing retry identities', async t => {
  for (const editing of [false, true]) for (const includeResult of [true, false]) {
    const f = await activeProgressFixture(t)
    const prior = f.domain.table('outbox').get(f.task.id)
    const card = structuredClone(prior.card)
    card.body.elements[0].content += '\n最近执行输出：PERSISTED_PRIVATE_OUTPUT'
    const pending = { ...prior, card, status: 'pending', messageId: editing ? prior.messageId : undefined,
      live: { ...prior.live, ...legacyOutput, result: 'SAVED_FINAL_ANSWER' },
      text: 'PERSISTED_PRIVATE_FALLBACK', attempts: 2, nextAt: f.now() + 1000 }
    await f.domain.table('outbox').put(pending.id, pending)
    await f.bridge.close()
    f.config.includeResult = includeResult
    const resumed = f.makeBridge()
    const deliveries = []
    f.transport.update = async (record, messageId) => { deliveries.push({ record, messageId }); return { messageId } }
    f.transport.send = async (record, uuid) => { deliveries.push({ record, uuid }); return 'om_safe_receipt' }
    f.advance(999); await resumed.processOutbox()
    assert.equal(deliveries.length, 0, 'restart preserves the existing backoff')
    f.advance(1); await resumed.processOutbox()
    assert.equal(deliveries.length, 1)
    const delivery = deliveries[0]
    assert.equal(delivery.record.id, pending.id)
    assert.equal(delivery.record.revision, pending.revision)
    assert.equal(delivery.record.attempts, pending.attempts)
    assert.equal(delivery.record.nextAt, pending.nextAt)
    if (editing) assert.equal(delivery.messageId, pending.messageId)
    else assert.equal(delivery.uuid, stableUuid(`${f.config.appId}:send:${pending.id}`))
    const stored = f.domain.table('outbox').get(pending.id)
    assert.equal(stored.status, 'sent')
    for (const record of [delivery.record, stored]) {
      assert.doesNotMatch(JSON.stringify(record), /PERSISTED_PRIVATE_|最近执行输出/)
      assert.equal(JSON.stringify(record).includes('SAVED_FINAL_ANSWER'), includeResult)
      assert.equal(record.live.outputTail, undefined)
      assert.equal(record.live.outputJobs, undefined)
      assert.equal(record.live.outputGap, undefined)
    }
  }
})

function typingTransport(f) {
  const added = [], removed = []
  f.transport.addTyping = async messageId => {
    added.push(messageId)
    return { reactionId: `reaction_${messageId}` }
  }
  f.transport.removeTyping = async (messageId, reactionId) => { removed.push({ messageId, reactionId }) }
  const claim = (turn = 1, index = -1) => {
    const request = f.prompts.at(index)
    assert.ok(request)
    f.bridge.claimed({ sessionId: request.sessionId, requestId: request.requestId, turn })
  }
  return { added, removed, claim }
}

test('typing starts on the original message without waiting for reaction HTTP or model work', async t => {
  const f = await fixture(t)
  const reactions = typingTransport(f)
  let release
  f.transport.addTyping = messageId => {
    reactions.added.push(messageId)
    return new Promise(resolve => { release = resolve })
  }
  const input = f.event('/dsh help')
  await f.bridge.accept(input)
  assert.deepEqual(reactions.added, [input.message.message_id])
  assert.equal(f.sent.length, 0)
  await f.bridge.processInbox()
  assert.equal(f.domain.table('inbox').get(input.message.message_id).status, 'done')
  release({ reactionId: 'late_typing' })
  await f.bridge.drain()
  assert.deepEqual(reactions.removed, [{ messageId: input.message.message_id, reactionId: 'late_typing' }])
})

test('typing is deduplicated and never added to ignored or unauthorized identity requests', async t => {
  const f = await fixture(t)
  const reactions = typingTransport(f)
  const input = f.event('/dsh status')
  await Promise.all([f.bridge.accept(input), f.bridge.accept(input)])
  const stranger = f.event('/dsh whoami')
  stranger.sender.sender_id.open_id = 'ou_abcd1234'
  await f.bridge.accept(stranger)
  await f.bridge.accept(f.event('stale', { create_time: String(f.now() - 31 * 60_000) }))
  await f.bridge.accept({ ...f.event('bot'), sender: { sender_type: 'app' } })
  await f.bridge.accept(f.event('unknown quote', { chat_type: 'group', chat_id: 'oc_group', parent_id: 'om_unknown' }))
  await f.bridge.drain()
  assert.deepEqual(reactions.added, [input.message.message_id])
  assert.equal(reactions.removed.length, 1)
})

test('a task keeps its original-message typing until its own turn ends even with notifications off', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1'); await f.send('/dsh notify off')
  const reactions = typingTransport(f)
  await f.send('run with original-message feedback')
  assert.equal(f.prompts.length, 1)
  assert.equal(reactions.added.length, 1)
  assert.equal(reactions.removed.length, 0)
  await f.bridge.progress(progressEvent(f, 'turn/start', 1))
  reactions.claim(1)
  await f.bridge.progress(progressEvent(f, 'tool/call', 2, { callId: 'call_test', toolName: 'read' }))
  await f.bridge.drain()
  assert.equal(reactions.removed.length, 0)
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 3), reason: 'completed', text: 'done' })
  await f.bridge.drain()
  assert.deepEqual(reactions.removed, [{ messageId: reactions.added[0], reactionId: `reaction_${reactions.added[0]}` }])
})

test('a queued message retains typing when the preceding turn completes', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1'); await f.send('first task')
  await f.bridge.progress(progressEvent(f, 'turn/start', 1))
  f.sessions.get('session-alpha').running = true
  const reactions = typingTransport(f)
  await f.send('second queued task')
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 2), reason: 'completed', text: 'first done' })
  await f.bridge.drain()
  assert.equal(reactions.removed.length, 0)
  await f.bridge.progress(progressEvent(f, 'turn/start', 3, { turn: 2 }))
  reactions.claim(2)
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 4, { turn: 2 }), reason: 'aborted', text: '' })
  await f.bridge.drain()
  assert.equal(reactions.removed.length, 1)
})

test('typing permission failures do not delay commands or leak SDK errors', async t => {
  const f = await fixture(t)
  const warnings = []
  f.ctx.logger.warn = message => warnings.push(message)
  const reactions = typingTransport(f)
  f.transport.addTyping = async () => { throw new Error('SDK_SECRET_DETAIL') }
  await f.send('/dsh help')
  await f.send('/dsh status')
  assert.equal(f.sent.length, 2)
  assert.equal(reactions.removed.length, 0)
  assert.equal(f.bridge.typing.size, 0)
  assert.equal(warnings.filter(message => message.includes('im:message.reactions:write_only')).length, 1)
  assert.doesNotMatch(warnings.join('\n'), /SDK_SECRET_DETAIL/)
})

test('failed typing cleanup retries with backoff without repeating the command', async t => {
  const f = await fixture(t)
  const reactions = typingTransport(f)
  let attempts = 0
  f.transport.removeTyping = async (messageId, reactionId) => {
    attempts += 1
    if (attempts === 1) throw new Error('transient deletion failure')
    reactions.removed.push({ messageId, reactionId })
  }
  await f.send('/dsh help')
  assert.equal(attempts, 1)
  assert.equal(f.bridge.typing.size, 1)
  f.advance(2500)
  await f.bridge.drain()
  assert.equal(attempts, 2)
  assert.equal(f.bridge.typing.size, 0)
  assert.equal(f.sent.length, 1)
})

test('typing expires after a bounded lifetime if turn events are lost', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1')
  const reactions = typingTransport(f)
  await f.send('a task without subsequent runtime events')
  assert.equal(reactions.removed.length, 0)
  f.advance(30 * 60_000)
  await f.bridge.drain()
  assert.equal(reactions.removed.length, 1)
})

test('multiple queued messages and intervening Web turns use exact claimed request ids', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1')
  const reactions = typingTransport(f)
  await f.send('queued B'); await f.send('queued C')
  await f.bridge.progress(progressEvent(f, 'turn/start', 1))
  f.bridge.claimed({ sessionId: 'session-alpha', requestId: 'unrelated_web_prompt', turn: 1 })
  f.bridge.claimed({ sessionId: 'session-bravo', requestId: f.prompts[0].requestId, turn: 1 })
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 2), reason: 'completed', text: 'Web done' })
  await f.bridge.drain()
  assert.equal(reactions.removed.length, 0)
  await f.bridge.progress(progressEvent(f, 'turn/start', 3, { turn: 2 }))
  reactions.claim(2, 0)
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 4, { turn: 2 }), reason: 'completed', text: 'B done' })
  await f.bridge.drain()
  assert.deepEqual(reactions.removed.map(item => item.messageId), [reactions.added[0]])
  await f.bridge.progress(progressEvent(f, 'turn/start', 5, { turn: 3 }))
  reactions.claim(3, 1)
  await f.bridge.completed({ ...progressEvent(f, 'turn/end', 6, { turn: 3 }), reason: 'error', text: '' })
  await f.bridge.drain()
  assert.deepEqual(reactions.removed.map(item => item.messageId), reactions.added)
})

test('a synchronous claimed and rejected turn clears typing before prompt returns', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1')
  const reactions = typingTransport(f)
  f.ctx.sessionController.prompt = async request => {
    f.bridge.claimed({ sessionId: request.sessionId, requestId: request.requestId, turn: 7 })
    await f.bridge.completed({ ...progressEvent(f, 'turn/end', 1, { turn: 7 }), reason: 'blocked', text: '' })
    return { accepted: true }
  }
  await f.send('a blocked task')
  assert.equal(reactions.added.length, 1)
  assert.equal(reactions.removed.length, 1)
})

test('discarding one queued request clears only its original message feedback', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1')
  const reactions = typingTransport(f)
  await f.send('B'); await f.send('C')
  f.bridge.discarded({ sessionId: 'session-alpha', requestId: f.prompts[1].requestId })
  await f.bridge.drain()
  assert.deepEqual(reactions.removed.map(item => item.messageId), [reactions.added[1]])
  assert.equal(f.bridge.typing.size, 1)
})

test('prompt validation errors clear feedback after an existing task card was prepared', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions'); await f.send('/dsh use 1')
  const reactions = typingTransport(f)
  f.ctx.sessionController.prompt = async () => { throw new InputError('prompt rejected') }
  await f.send('a rejected prompt')
  assert.equal(reactions.added.length, 1)
  assert.equal(reactions.removed.length, 1)
})

test('close clears an in-flight typing receipt once its creation completes', async t => {
  const f = await fixture(t)
  const reactions = typingTransport(f)
  let release
  f.transport.addTyping = () => new Promise(resolve => { release = resolve })
  const input = f.event('/dsh help')
  await f.bridge.accept(input)
  const closing = f.bridge.close()
  release({ reactionId: 'during_close' })
  await closing
  assert.deepEqual(reactions.removed, [{ messageId: input.message.message_id, reactionId: 'during_close' }])
  assert.equal(f.bridge.typing.size, 0)
})

function snapshotTransport(f) {
  const uploads = [], files = new Map()
  let sequence = 0
  f.bridge.media.snapshotBytes = async (bytes, name) => {
    const ref = { attachmentId: `snapshot-${++sequence}` }
    files.set(ref.attachmentId, Buffer.from(bytes))
    return { kind: 'file', name, ref }
  }
  f.bridge.media.readSnapshot = async media => Buffer.from(files.get(media.ref.attachmentId))
  f.transport.uploadMedia = async ({ kind, name, bytes }) => {
    const value = { kind, name, bytes: Buffer.from(bytes), key: `uploaded-${uploads.length}` }
    uploads.push(value)
    return { kind, name, key: value.key }
  }
  return { uploads, files }
}

test('full answers survive restart, paginate from the fixed result and download exact Markdown bytes', async t => {
  const f = await fixture(t)
  await f.send('/dsh use session-alpha')
  const text = '# 完整答案\n\n```js\n' + '😀 const value = "真实内容";\n'.repeat(700) + '```\n尾部完整保留'
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 9, turn: 1, reason: 'completed', text })
  await f.bridge.drain()
  const completion = tableValues(f.domain.table('completions'))[0]
  assert.equal(completion.text, text)
  assert.equal(completion.fullText, true)
  const done = f.sent.at(-1)
  assert.ok(Object.values(done.actions).some(action => action.name === 'result' && action.argument === completion.id))
  assert.equal(done.live.result, text)
  assert.ok(Array.from(done.card.body.elements[0].content).length <= f.config.maxReplyChars)
  const resumed = f.makeBridge()
  const first = f.event('/dsh result')
  await resumed.accept(first); await resumed.drain()
  const page1 = f.sent.at(-1)
  assert.match(page1.text, /完整回答.*第 1\//)
  assert.match(page1.text, /完整答案/)
  assert.equal(page1.resultContent, true)
  await f.send('/dsh use session-bravo')
  const sentBeforeResultPage = f.sent.length
  await resumed.acceptCard(cardEvent(f, page1, action => action.name === 'result' && action.page === 1, 'result_next'))
  await resumed.drain()
  assert.equal(f.sent.length, sentBeforeResultPage, 'result paging updates the existing answer card')
  const page2 = f.updates.at(-1)
  assert.equal(page2.messageId, page1.messageId)
  assert.equal(page2.sessionId, 'session-alpha', 'old result pages keep their exact session after selection changes')
  assert.match(page2.text, /第 2\//)
  const { uploads } = snapshotTransport({ ...f, bridge: resumed })
  await resumed.acceptCard(cardEvent(f, page2, action => action.name === 'result-download', 'result_download'))
  await resumed.drain()
  assert.equal(uploads.length, 1)
  assert.deepEqual(uploads[0].bytes, Buffer.from(text, 'utf8'))
  assert.match(uploads[0].name, /\.md$/)
  assert.ok(f.sent.at(-1).media.key)
  assert.equal(f.prompts.length, 0, 'paging and download never enter the model')
})

test('full result read and pending download recheck authorization, retention and includeResult', async t => {
  const f = await fixture(t)
  await f.send('/dsh use session-alpha')
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 7, turn: 1, reason: 'completed', text: 'retained answer' })
  const record = tableValues(f.domain.table('completions'))[0]
  const item = { id: 'control-result', userId: 'ou_owner', chatId: 'oc_personal', chatType: 'p2p', text: '' }
  const binding = f.bridge.binding(item)
  await assert.rejects(f.bridge.results.resolve({ ...item, chatId: 'oc_other' }, binding, record.id), /不属于/)
  await assert.rejects(f.bridge.results.resolve({ ...item, userId: 'ou_other' }, binding, record.id), /不属于/)
  snapshotTransport(f)
  await f.bridge.results.show(item, binding, record.id)
  await f.bridge.results.download(item, binding, record.id)
  f.config.includeResult = false
  await assert.rejects(f.bridge.results.resolve(item, binding, record.id), /结果同步已关闭/)
  await f.bridge.drain()
  assert.equal(f.sent.filter(value => value.resultContent).length, 0)
  f.config.includeResult = true
  f.config.workspaceRoots = []
  await assert.rejects(f.bridge.results.resolve(item, binding, record.id), /允许范围/)
  f.config.workspaceRoots = [f.root]
  f.advance((f.config.retentionDays + 1) * 86_400_000)
  await assert.rejects(f.bridge.results.resolve(item, binding, record.id), /保留期/)
})

test('upgrading old result rows never labels their clipped text as a complete answer', async t => {
  const f = await fixture(t)
  await f.send('/dsh use session-alpha')
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 7, turn: 1, reason: 'completed', text: 'old partial answer' })
  const [key, record] = [...f.domain.table('completions').entries()][0]
  delete record.fullText
  await f.domain.table('completions').put(key, record)
  await f.send('/dsh result')
  assert.match(f.sent.at(-1).text, /升级前.*未保留完整回答/)
})

test('native artifact delivery persists an upload receipt and retries with the same UUID and snapshot', async t => {
  const f = await fixture(t)
  f.config.includeArtifacts = true
  await f.send('/dsh use session-alpha')
  const { uploads } = snapshotTransport(f)
  let source = 'original file bytes', snapshots = 0
  f.bridge.media.snapshotFile = async file => {
    snapshots++
    return f.bridge.media.snapshotBytes(Buffer.from(source), path.basename(file.path))
  }
  const normalSend = f.transport.send, uuids = []
  let unknown = true
  f.transport.send = async (record, uuid) => {
    if (record.media) {
      uuids.push(uuid)
      if (unknown) { unknown = false; throw new Error('send receipt lost') }
    }
    return normalSend(record, uuid)
  }
  await f.bridge.presented({ sessionId: 'session-alpha', cwd: f.project, seq: 4, turn: 1, files: [{ path: 'report.pdf' }] })
  source = 'changed after declaration'
  await f.bridge.processOutbox()
  assert.equal(uploads.length, 1)
  assert.equal(uploads[0].bytes.toString(), 'original file bytes')
  const pending = tableValues(f.domain.table('outbox')).find(record => record.media)
  assert.equal(pending.status, 'pending')
  assert.equal(pending.media.key, uploads[0].key)
  f.advance(2500)
  await f.bridge.processOutbox()
  assert.equal(uploads.length, 1, 'a durable key prevents reupload on delivery retries')
  assert.equal(snapshots, 1)
  assert.equal(uuids.length, 2)
  assert.equal(uuids[0], uuids[1])
  assert.ok(f.sent.at(-1).media)
  assert.equal(f.sent.at(-1).card, undefined)
  assert.equal(f.prompts.length, 0)
})

test('only explicit presented artifacts are returned and pending files respect revoked roots and artifact consent', async t => {
  const f = await fixture(t)
  f.config.includeArtifacts = true
  await f.send('/dsh use session-alpha')
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 3, turn: 1, reason: 'completed', text: `[local](<${f.project}/secret.txt>)` })
  await f.bridge.drain()
  assert.equal(f.sent.filter(record => record.media).length, 0, 'Markdown paths alone never send files')
  const { uploads } = snapshotTransport(f)
  f.bridge.media.snapshotFile = async file => ({ ...await f.bridge.media.snapshotBytes(Buffer.from('bytes'), path.basename(file.path)), sourcePath: file.path })
  await f.bridge.presented({ sessionId: 'session-alpha', cwd: f.project, seq: 4, turn: 1, files: [{ path: 'declared.txt' }] })
  f.config.includeArtifacts = false
  await f.bridge.processOutbox()
  assert.equal(uploads.length, 0)
  f.config.includeArtifacts = true
  await f.bridge.presented({ sessionId: 'session-alpha', cwd: f.project, seq: 5, turn: 1, files: [{ path: 'second.txt' }] })
  f.config.workspaceRoots = []
  await f.bridge.processOutbox()
  assert.equal(uploads.length, 0)
})

for (const includeResult of [false, true]) {
  for (const includeArtifacts of [false, true]) {
    test(`answer sync (${includeResult}) and automatic artifacts (${includeArtifacts}) stay independent`, async t => {
      const f = await fixture(t)
      Object.assign(f.config, { includeResult, includeArtifacts })
      await f.send('/dsh use session-alpha')
      const { uploads } = snapshotTransport(f)
      f.bridge.media.snapshotFile = async file => ({
        ...await f.bridge.media.snapshotBytes(Buffer.from(file.path), path.basename(file.path)),
        kind: file.path.endsWith('.png') ? 'image' : 'file', sourcePath: file.path,
      })
      await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 10, turn: 1,
        reason: 'completed', text: 'unique final assistant answer' })
      await f.bridge.presented({ sessionId: 'session-alpha', cwd: f.project, seq: 11, turn: 1,
        files: [{ path: 'report.pdf' }, { path: 'preview.png' }] })
      await f.bridge.drain()
      assert.equal(f.sent.some(record => record.text.includes('unique final assistant answer')), includeResult)
      assert.equal(uploads.length, includeArtifacts ? 2 : 0)
      const artifacts = f.sent.filter(record => record.artifactContent)
      assert.equal(artifacts.length, includeArtifacts ? 2 : 0)
      assert.ok(artifacts.every(record => !record.resultContent))
      if (includeArtifacts) assert.deepEqual(artifacts.map(record => record.media.kind), ['file', 'image'])
      const result = tableValues(f.domain.table('completions')).find(record => record.kind !== 'artifacts')
      assert.equal(result.text, includeResult ? 'unique final assistant answer' : '')
    })
  }
}

test('missing artifact consent ignores declarations before any snapshot or queue admission', async t => {
  const f = await fixture(t)
  delete f.config.includeArtifacts
  await f.send('/dsh use session-alpha')
  let snapshots = 0
  f.bridge.media.snapshotFile = async () => { snapshots++; throw new Error('must not read files') }
  await f.bridge.presented({ sessionId: 'session-alpha', cwd: f.project, seq: 12, turn: 1, files: [{ path: 'private.pdf' }] })
  assert.equal(snapshots, 0)
  assert.equal(tableValues(f.domain.table('completions')).filter(record => record.kind === 'artifacts').length, 0)
  assert.equal(tableValues(f.domain.table('outbox')).filter(record => record.artifactContent || record.media).length, 0)
})

test('restored artifact jobs stop before snapshots when consent has been disabled', async t => {
  const f = await fixture(t)
  f.config.includeArtifacts = true
  await f.send('/dsh use session-alpha')
  f.bridge.notifyArtifacts = async () => { throw new Error('interrupted before artifact snapshot') }
  await f.bridge.presented({ sessionId: 'session-alpha', cwd: f.project, seq: 13, turn: 1, files: [{ path: 'private.pdf' }] })
  const job = tableValues(f.domain.table('completions')).find(record => record.kind === 'artifacts')
  assert.equal(job.status, 'pending')
  await f.bridge.close()
  delete f.config.includeArtifacts
  f.advance(3000)
  const resumed = f.makeBridge()
  let snapshots = 0
  resumed.media.snapshotFile = async () => { snapshots++; throw new Error('must not read files') }
  await resumed.processCompletions()
  assert.equal(snapshots, 0)
  assert.equal(f.domain.table('completions').get(job.id).status, 'done')
  assert.equal(tableValues(f.domain.table('outbox')).filter(record => record.artifactContent || record.media).length, 0)
})

test('tagged and legacy artifact queues respect consent after restart, independently of results', async t => {
  for (const legacy of [false, true]) {
    for (const notice of [false, true]) {
      for (const includeArtifacts of [false, true]) {
        const f = await fixture(t)
        f.config.includeArtifacts = true
        await f.send('/dsh use session-alpha')
        const { uploads } = snapshotTransport(f)
        f.bridge.media.snapshotFile = async file => {
          if (notice) throw new InputError('artifact unavailable')
          // Old snapshot receipts can omit sourcePath; their fan-out ID still
          // distinguishes them from explicit full-answer Markdown downloads.
          return f.bridge.media.snapshotBytes(Buffer.from('artifact bytes'), path.basename(file.path))
        }
        await f.bridge.presented({ sessionId: 'session-alpha', cwd: f.project, seq: 14, turn: 1, files: [{ path: 'report.pdf' }] })
        const row = tableValues(f.domain.table('outbox')).find(record => record.artifactContent)
        assert.ok(row)
        assert.equal(row.resultContent, undefined)
        if (legacy) {
          delete row.artifactContent
          Object.assign(row, { resultContent: true, notification: false })
          await f.domain.table('outbox').put(row.id, row)
        }
        await f.bridge.close()
        f.config.includeResult = false
        if (includeArtifacts) f.config.includeArtifacts = true
        else delete f.config.includeArtifacts
        const resumed = f.makeBridge()
        let reads = 0
        resumed.media.readSnapshot = async media => { reads++; return f.bridge.media.readSnapshot(media) }
        await resumed.processOutbox()
        assert.equal(reads, includeArtifacts && !notice ? 1 : 0)
        assert.equal(uploads.length, includeArtifacts && !notice ? 1 : 0)
        assert.equal(f.sent.some(record => record.id === row.id), includeArtifacts)
        assert.equal(f.domain.table('outbox').get(row.id).status, includeArtifacts ? 'sent' : 'failed')
      }
    }
  }
})

test('disabling artifact consent while reading a snapshot prevents its upload', async t => {
  const f = await fixture(t)
  f.config.includeArtifacts = true
  await f.send('/dsh use session-alpha')
  const { uploads } = snapshotTransport(f)
  f.bridge.media.snapshotFile = file => f.bridge.media.snapshotBytes(Buffer.from('bytes'), path.basename(file.path))
  const read = f.bridge.media.readSnapshot
  f.bridge.media.readSnapshot = async media => {
    const bytes = await read(media)
    f.config.includeArtifacts = false
    return bytes
  }
  await f.bridge.presented({ sessionId: 'session-alpha', cwd: f.project, seq: 15, turn: 1, files: [{ path: 'report.pdf' }] })
  await f.bridge.processOutbox()
  assert.equal(uploads.length, 0)
  assert.equal(f.sent.filter(record => record.artifactContent).length, 0)
})

function inputMediaServices(f) {
  const downloads = [], stages = [], receipts = new Map()
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6bc8AAAAASUVORK5CYII=', 'base64')
  f.ctx.attachments = {}
  const stage = kind => async request => {
    const chunks = []
    for await (const chunk of request.data) chunks.push(Buffer.from(chunk))
    const receiptId = `receipt-${stages.length + 1}`
    const record = { kind, sessionId: request.sessionId, name: request.name, bytes: Buffer.concat(chunks), receiptId }
    stages.push(record); receipts.set(receiptId, record)
    return { receiptId }
  }
  f.ctx.fileUploads = { uploadImageStream: stage('image'), uploadStream: stage('file') }
  f.transport.downloadResource = async (messageId, attachment) => {
    downloads.push({ messageId, attachment })
    return attachment.kind === 'image' ? png : Buffer.from('original input file bytes')
  }
  const prompt = f.ctx.sessionController.prompt
  f.ctx.sessionController.prompt = async request => {
    for (const part of request.content.filter(part => part.type === 'file')) {
      assert.equal(receipts.get(part.receiptId)?.sessionId, request.sessionId, 'receipt must belong to the exact destination session')
    }
    return prompt(request)
  }
  return { downloads, stages, receipts, png }
}

function inputImage(f, options = {}) {
  return f.event('', { message_type: 'image', content: JSON.stringify({ image_key: 'img_screenshot' }), ...options })
}

test('pure images, files and rich posts reach the selected session through exact-session staged receipts', async t => {
  const f = await fixture(t), media = inputMediaServices(f)
  await f.send('/dsh use session-alpha')
  const image = inputImage(f)
  await f.bridge.accept(image); await f.bridge.drain()
  assert.deepEqual(f.domain.table('inbox').get(image.message.message_id).attachments, [{ kind: 'image', key: 'img_screenshot' }])
  assert.deepEqual(f.prompts[0].content, [{ type: 'text', text: '' }, { type: 'file', receiptId: 'receipt-1' }])
  assert.equal(f.prompts[0].sessionId, 'session-alpha')
  assert.deepEqual(media.stages[0].bytes, media.png)
  const file = f.event('', { message_type: 'file', content: JSON.stringify({ file_key: 'file_report', file_name: '分析数据.csv' }) })
  await f.bridge.accept(file); await f.bridge.drain()
  assert.equal(media.stages[1].kind, 'file')
  assert.equal(media.stages[1].name, '分析数据.csv')
  const post = f.event('', { message_type: 'post', content: JSON.stringify({ content: [[
    { tag: 'text', text: '/dsh ask 分析图片和数据' }, { tag: 'img', image_key: 'img_second' },
    { tag: 'file', file_key: 'file_second', file_name: '数据.txt' },
  ]] }) })
  await f.bridge.accept(post); await f.bridge.drain()
  assert.equal(f.prompts.at(-1).content[0].text, '分析图片和数据')
  assert.equal(f.prompts.at(-1).content.length, 3)
  assert.ok(media.stages.every(stage => stage.sessionId === 'session-alpha'))
  assert.equal(media.downloads.length, 4)
  assert.equal(f.prompts.length, 3)
})

test('group media requires an owned quote in the same user and chat before any resource download', async t => {
  const f = await fixture(t), media = inputMediaServices(f)
  f.config.allowedChatIds = ['oc_personal', 'oc_group']
  f.config.allowedOpenIds.push('ou_other')
  await f.send('/dsh use session-alpha', { chat_id: 'oc_group', chat_type: 'group' })
  const groupReply = f.sent.at(-1)
  const plain = inputImage(f, { chat_id: 'oc_group', chat_type: 'group' })
  await f.bridge.accept(plain)
  await f.bridge.accept(inputImage(f, { chat_id: 'oc_group', chat_type: 'group', parent_id: 'om_unknown' }))
  const otherUser = inputImage(f, { chat_id: 'oc_group', chat_type: 'group', parent_id: groupReply.messageId })
  otherUser.sender.sender_id.open_id = 'ou_other'
  await f.bridge.accept(otherUser)
  await f.bridge.accept(inputImage(f, { parent_id: groupReply.messageId }))
  await f.bridge.drain()
  assert.equal(media.downloads.length, 0)
  await f.bridge.accept(inputImage(f, { chat_id: 'oc_group', chat_type: 'group', parent_id: groupReply.messageId }))
  await f.bridge.drain()
  assert.equal(media.downloads.length, 1)
  assert.equal(f.prompts.length, 1)
  assert.equal(f.prompts[0].sessionId, 'session-alpha')
})

test('ambiguous media prompt acknowledgement restages receipts after restart with one stable request and destination', async t => {
  const f = await fixture(t), media = inputMediaServices(f)
  await f.send('/dsh use session-alpha')
  const prompt = f.ctx.sessionController.prompt, requests = []
  let unknown = true
  f.ctx.sessionController.prompt = async request => {
    requests.push(request)
    const result = await prompt(request)
    if (unknown) { unknown = false; throw new Error('lost native prompt acknowledgement') }
    return result
  }
  const image = inputImage(f)
  await f.bridge.accept(image); await f.bridge.drain()
  assert.equal(f.domain.table('inbox').get(image.message.message_id).status, 'pending')
  const binding = f.bridge.binding({ userId: 'ou_owner', chatId: 'oc_personal', chatType: 'p2p' })
  await f.bridge.saveBinding({ ...binding, sessionId: 'session-bravo' })
  const resumed = f.makeBridge()
  f.advance(2500)
  await resumed.accept(image); await resumed.drain()
  assert.equal(requests.length, 2)
  assert.equal(requests[0].requestId, requests[1].requestId)
  assert.equal(requests[0].sessionId, requests[1].sessionId)
  assert.equal(requests[1].sessionId, 'session-alpha')
  assert.notEqual(requests[0].content[1].receiptId, requests[1].content[1].receiptId)
  assert.equal(media.stages.length, 2)
  assert.equal(f.prompts.length, 1)
  assert.equal(f.domain.table('inbox').get(image.message.message_id).status, 'done')
})

test('media validation failures are friendly and never become prompt text or expose native errors', async t => {
  const f = await fixture(t), media = inputMediaServices(f)
  await f.send('/dsh use session-alpha')
  f.ctx.sessionController.prompt = async () => {
    throw Object.assign(new Error('private provider details'), { code: 'session/attachment-invalid', details: { reason: 'MODEL_DOES_NOT_SUPPORT_IMAGES' } })
  }
  const image = inputImage(f)
  await f.bridge.accept(image); await f.bridge.drain()
  assert.equal(media.downloads.length, 1)
  assert.equal(f.prompts.length, 0)
  assert.equal(f.domain.table('inbox').get(image.message.message_id).status, 'done')
  assert.match(f.sent.at(-1).text, /不支持图片输入/)
  assert.doesNotMatch(f.sent.at(-1).text, /private provider details/)
})

test('revoking input access during a resource download prevents both staging and prompt admission', async t => {
  const f = await fixture(t), media = inputMediaServices(f)
  await f.send('/dsh use session-alpha')
  const download = f.transport.downloadResource
  f.transport.downloadResource = async (...args) => {
    const bytes = await download(...args)
    f.config.allowedOpenIds = []
    return bytes
  }
  await f.bridge.accept(inputImage(f)); await f.bridge.drain()
  assert.equal(media.downloads.length, 1)
  assert.equal(media.stages.length, 0)
  assert.equal(f.prompts.length, 0)
})

test('artifact upload rechecks workspace permission, subscriptions and artifact consent before native send', async t => {
  for (const revoke of ['roots', 'subscription', 'artifacts']) {
    const f = await fixture(t)
    f.config.includeArtifacts = true
    await f.send('/dsh use session-alpha')
    const { uploads } = snapshotTransport(f)
    f.bridge.media.snapshotFile = async file => ({ ...await f.bridge.media.snapshotBytes(Buffer.from('bytes'), path.basename(file.path)), sourcePath: file.path })
    const upload = f.transport.uploadMedia
    f.transport.uploadMedia = async value => {
      const result = await upload(value)
      if (revoke === 'roots') f.config.workspaceRoots = []
      else if (revoke === 'artifacts') f.config.includeArtifacts = false
      else await f.bridge.saveBinding({ ...f.bridge.binding({ userId: 'ou_owner', chatId: 'oc_personal', chatType: 'p2p' }), notify: 'off' })
      return result
    }
    await f.bridge.presented({ sessionId: 'session-alpha', cwd: f.project, seq: 5, turn: 1, files: [{ path: 'declared.txt' }] })
    await f.bridge.processOutbox()
    assert.equal(uploads.length, 1)
    assert.equal(f.sent.filter(record => record.media).length, 0)
    const record = tableValues(f.domain.table('outbox')).find(record => record.media)
    assert.equal(record.status, 'failed')
    assert.equal(record.media.key, uploads[0].key, 'upload receipt remains durable even when later delivery is revoked')
  }
})

test('input access revoked during the final session lookup prevents prompt admission', async t => {
  const f = await fixture(t), media = inputMediaServices(f)
  await f.send('/dsh use session-alpha')
  let staged = false
  const upload = f.ctx.fileUploads.uploadImageStream
  f.ctx.fileUploads.uploadImageStream = async request => {
    const result = await upload(request)
    staged = true
    return result
  }
  const list = f.ctx.sessionController.list
  f.ctx.sessionController.list = async () => {
    const result = await list()
    if (staged) f.config.allowedOpenIds = []
    return result
  }
  await f.bridge.accept(inputImage(f)); await f.bridge.drain()
  assert.equal(media.stages.length, 1)
  assert.equal(f.prompts.length, 0)
})

test('task and queue card callbacks invoke native controls once and retain their exact session and turn', async t => {
  const f = await fixture(t), cancellations = [], removals = []
  const queue = [
    { id: 'queue-one', placement: 'queued', content: [{ type: 'text', text: '下一项任务' }] },
    { id: 'queue-two', placement: 'steering', content: [{ type: 'text', text: '当前轮补充' }] },
  ]
  const boundary = { lastTurn: 1, openTurnStartSeq: 10 }
  f.ctx.agents = { get: sessionId => sessionId === 'session-alpha' ? { status: 'running', session: {} } : undefined, turnBoundaryOf: () => boundary }
  f.ctx.sessionController.state = async () => ({ running: true, queue: [...queue] })
  f.ctx.sessionController.cancel = request => { cancellations.push(request); return { accepted: true } }
  f.ctx.sessionController.updateQueue = async request => {
    removals.push(request)
    const index = queue.findIndex(value => value.id === request.itemId)
    assert.ok(index >= 0)
    queue.splice(index, 1)
  }
  await f.send('/dsh use session-alpha')
  await f.send('/dsh queue')
  const queueCard = f.sent.at(-1)
  const remove = cardEvent(f, queueCard, action => action.name === 'queue-remove' && action.argument === 'queue-one', 'remove-native')
  await f.send('/dsh use session-bravo')
  await f.bridge.acceptCard(remove); await f.bridge.drain()
  await f.bridge.acceptCard({ ...remove, header: { ...remove.header, event_id: 'repeat-remove-native' } }); await f.bridge.drain()
  assert.deepEqual(removals, [{ sessionId: 'session-alpha', itemId: 'queue-one', action: { kind: 'remove' } }])
  assert.equal(queue[0].id, 'queue-two')
  await f.send('/dsh use session-alpha')
  await f.bridge.progress(progressEvent(f, 'turn/start', 10))
  await f.bridge.drain()
  const task = f.sent.findLast(record => record.live?.turn === 1)
  assert.ok(task)
  const stop = cardEvent(f, task, action => action.name === 'stop' && action.turn === 1, 'stop-native')
  const before = f.prompts.length
  await f.send('/dsh use session-bravo')
  await f.bridge.acceptCard(stop); await f.bridge.drain()
  boundary.lastTurn = 2; boundary.openTurnStartSeq = 20
  await f.bridge.acceptCard({ ...stop, header: { ...stop.header, event_id: 'repeat-stop-native' } }); await f.bridge.drain()
  assert.deepEqual(cancellations, [{ sessionId: 'session-alpha' }])
  assert.equal(queue.length, 1)
  assert.equal(f.prompts.length, before, 'controls never submit model work')
  assert.ok(tableValues(f.domain.table('inbox')).filter(item => item.control).every(item => item.control.done))
})


test('quiet hours delay only completion pushes and resume at the window end', async t => {
  const f = await fixture(t)
  const personal = { chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }
  await f.send('/dsh use 1')
  await f.send('/dsh notify quiet 22:00-08:00')
  assert.deepEqual(f.bridge.binding(personal).quiet, { start: 1320, end: 480 })
  assert.match(f.sent.at(-1).text, /22:00–08:00/, 'the confirmation reply itself is never held back')
  // Move the injected clock to 23:30 local, inside the window.
  f.advance(new Date(2026, 0, 5, 23, 30).getTime() - f.now())
  const before = f.sent.length
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 400, turn: 1, reason: 'completed', text: '夜间完成' })
  await f.bridge.drain()
  assert.equal(f.sent.length, before, 'the completion push waits for the window to end')
  const held = tableValues(f.domain.table('outbox')).find(record => record.notification && record.status === 'pending')
  assert.ok(held, 'the notification stays durable while it waits')
  assert.equal(held.nextAt, new Date(2026, 0, 6, 8, 0).getTime())
  // A plain reply is still delivered during the window.
  await f.send('/dsh status')
  assert.ok(f.sent.length > before, 'replies and status keep flowing inside quiet hours')
  f.advance(held.nextAt - f.now())
  await f.bridge.drain()
  assert.ok(f.sent.some(record => record.notification && /夜间完成/.test(record.text)), 'the held push is delivered at the window end')
  await f.send('/dsh notify quiet off')
  assert.equal(f.bridge.binding(personal).quiet, undefined)
})

test('/dsh notify quiet rejects malformed windows with a friendly hint', async t => {
  const f = await fixture(t)
  for (const argument of ['25:00-08:00', '22:00', '22:00--08:00']) {
    await f.send(`/dsh notify quiet ${argument}`)
    assert.match(f.sent.at(-1).text, /静默时段格式应为/)
  }
})

test('/dsh results lists recent completions and opens the exact record', async t => {
  const f = await fixture(t)
  await f.send('/dsh sessions')
  await f.send('/dsh use 1')
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 500, turn: 1, reason: 'completed', text: '第一条完整回答' })
  await f.bridge.drain()
  f.advance(1000)
  await f.bridge.completed({ sessionId: 'session-alpha', cwd: f.project, seq: 501, turn: 2, reason: 'error', text: '第二次失败' })
  await f.bridge.drain()
  await f.send('/dsh results')
  const panel = f.sent.at(-1)
  assert.match(panel.text, /最近完成结果/)
  assert.match(panel.text, /第 2 轮 · 任务出错/)
  const olderId = tableValues(f.domain.table('completions')).find(row => row.text === '第一条完整回答').id
  const older = cardEvent(f, panel, action => action.name === 'result' && action.argument === olderId, 'open-older')
  await f.bridge.acceptCard(older)
  await f.bridge.drain()
  assert.match(f.sent.at(-1).text, /第一条完整回答/)
  assert.equal(f.prompts.length, 0, 'viewing a result never submits model work')
})

test('/dsh diagnostics reports masked, copyable state and the last connection failure', async t => {
  const f = await fixture(t)
  f.transport.failure = () => ({ stage: 'websocket', code: 'start-failed', at: Date.UTC(2026, 0, 5, 1, 2, 3) })
  await f.send('/dsh sessions')
  await f.send('/dsh use 1')
  await f.send('/dsh diagnostics')
  const text = f.sent.at(-1).text
  assert.match(text, /DSH 飞书助手诊断/)
  assert.match(text, /websocket\/start-failed/)
  assert.match(text, /2026-01-05T01:02:03\.000Z/)
  assert.match(text, /本信息不含密钥或令牌/)
  assert.match(text, /oc_per…onal/, 'chat ids are masked for safe pasting')
  assert.ok(!/secret/i.test(text))
  f.transport.failure = () => undefined
  await f.send('/dsh diagnostics')
  assert.match(f.sent.at(-1).text, /近期无失败/)
})

test('session control commands route through the bridge with scoped buttons and no model work', async t => {
  const f = await fixture(t)
  const selections = []
  const agent = { model: { current: () => ({ provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'low' }) } }
  f.ctx.agents = { get: sessionId => sessionId === 'session-alpha' ? agent : undefined }
  f.ctx.sessionController.modelCatalog = async () => ({
    default: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'low' },
    routableProviders: ['deepseek'],
    groups: [{ id: 'deepseek', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat', reasoning: { efforts: [{ id: 'low', name: '低' }, { id: 'high', name: '高' }], defaultEffort: 'low' } }] }],
    failures: [{ id: 'broken', name: 'Broken', message: 'ECONNREFUSED sk-secret-value' }],
  })
  f.ctx.sessionController.resolveAgent = async sessionId => ({ agent: { session: { sessionId } } })
  f.ctx.sessionController.selectModel = async request => {
    selections.push(request)
    return { selected: { provider: request.provider, model: request.model, ...(request.reasoningEffort ? { reasoningEffort: request.reasoningEffort } : {}) } }
  }
  f.ctx.agentPresets = { list: async () => [{ id: 'fast', name: '快速' }, { id: 'broken', name: '坏的', broken: '预设缺少模型' }] }
  f.ctx.planMode = { get: () => ({ active: false }), set: () => 'committed' }
  f.ctx.commands = { find: () => ({ name: 'compact' }), execute: async () => ({ commandId: 'compact-1', result: { kind: 'success', text: '上下文已压缩' } }) }
  await f.send('/dsh sessions')
  await f.send('/dsh use 1')

  await f.bridge.acceptMenu(menuEvent(f, 'dsh_model', 'model-settings-menu'))
  await f.bridge.drain()
  assert.equal(f.sent.at(-1).replyToMessageId, undefined, 'a menu callback id is not a Feishu message id')
  assert.match(f.sent.at(-1).text, /session-alpha[\s\S]*DeepSeek Chat/)
  await f.send('菜单')
  const home = f.sent.at(-1)
  await f.bridge.acceptCard(cardEvent(f, home, action => action.name === 'model', 'model-settings-navigation'))
  await f.bridge.drain()
  assert.equal(f.sent.at(-1).replyToMessageId, undefined, 'card callback ids are never quote targets')
  await f.send('模型设置')
  const panel = f.sent.at(-1)
  assert.match(panel.text, /DeepSeek Chat/)
  assert.doesNotMatch(panel.text, /ECONNREFUSED|sk-secret-value/, 'catalog failures are summarised, never echoed with credentials')
  const modelButton = cardEvent(f, panel, action => action.name === 'model' && action.sessionId === 'session-alpha', 'pick-model')
  const modelEntry = Object.entries(panel.actions).find(([, action]) => action.name === 'model')
  assert.ok(modelEntry, 'the model panel exposes a model button')
  assert.equal(modelEntry[1].sessionId, 'session-alpha')
  assert.equal(modelEntry[1].page, undefined)
  assert.ok(modelButton)

  await f.send('/dsh model deepseek deepseek-chat')
  assert.deepEqual(selections.at(-1), { sessionId: 'session-alpha', provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'low' })
  await f.send('/dsh effort high')
  assert.deepEqual(selections.at(-1), { sessionId: 'session-alpha', provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' })
  await f.send('/dsh effort auto')
  assert.deepEqual(selections.at(-1), { sessionId: 'session-alpha', provider: 'deepseek', model: 'deepseek-chat' })

  await f.send('/dsh preset fast')
  assert.equal(f.bridge.binding({ chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }).newPreset, 'fast')
  await f.send('/dsh dirs')
  await f.send('/dsh new 1')
  assert.equal(f.ctx.sessionController && f.sent.at(-1).text.includes('预设：fast'), true)
  const created = f.sent.at(-1)
  assert.match(created.text, /预设：fast/)

  await f.send('/dsh plan on')
  assert.match(f.sent.at(-1).text, /计划模式已开启/)
  await f.send('/dsh compact')
  assert.match(f.sent.at(-1).text, /上下文已压缩/)
  assert.match(f.sent.at(-1).text, /不会产生模型回复/)
  assert.equal(f.prompts.length, 0, 'control commands never submit model work')
})

test('the selected preset reaches session creation and survives an empty selection', async t => {
  const f = await fixture(t)
  f.ctx.agentPresets = { list: async () => [{ id: 'fast', name: '快速' }] }
  await f.send('/dsh sessions')
  await f.send('/dsh use 1')
  await f.send('/dsh preset fast')
  await f.send('/dsh dirs')
  await f.send('/dsh new 1')
  const requests = f.domain.table('inbox') && f.sent.length
  assert.ok(requests > 0)
  assert.match(f.sent.at(-1).text, /预设：fast/)
  await f.send('/dsh preset default')
  assert.equal(f.bridge.binding({ chatId: 'oc_personal', userId: 'ou_owner', chatType: 'p2p' }).newPreset, '')
  await f.send('/dsh dirs')
  await f.send('/dsh new 2')
  assert.doesNotMatch(f.sent.at(-1).text, /预设：/)
})
