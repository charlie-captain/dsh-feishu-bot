import { z } from 'zod'

const action = z.object({
  name: z.enum(['home', 'help', 'sessions', 'use', 'dirs', 'new', 'menu', 'history', 'settings', 'settings-notify', 'settings-result', 'settings-artifacts', 'settings-failures', 'settings-permission', 'notify', 'notifications', 'status', 'respond', 'mode', 'stop', 'queue', 'queue-remove', 'result', 'result-download', 'model', 'effort', 'preset', 'plan', 'compact', 'results', 'diagnostics']),
  argument: z.string().default(''), page: z.number().int().min(0).optional(), sessionId: z.string().optional(),
  turn: z.number().int().min(0).optional(),
})
const attachment = z.object({ kind: z.enum(['image', 'file']), key: z.string(), name: z.string().optional() })
const media = z.object({
  kind: z.enum(['image', 'file']), name: z.string(), ref: z.record(z.string(), z.unknown()),
  key: z.string().optional(), sourcePath: z.string().optional(),
})
const live = z.object({
  phase: z.string(), title: z.string(), sessionTitle: z.string().optional(), cwd: z.string(),
  turn: z.number().optional(), claimedTurn: z.number().int().min(0).optional(), seq: z.number().default(-1), tools: z.number().default(0),
  toolName: z.string().optional(), activeTools: z.array(z.object({ id: z.string(), name: z.string() })).default([]),
  approvals: z.array(z.string()).default([]),
  startedAt: z.number(), updatedAt: z.number(), refreshedAt: z.number().optional(), lastRequest: z.string().optional(),
  detail: z.string().optional(), result: z.string().optional(), resultId: z.string().optional(),
  outputTail: z.array(z.object({ callId: z.string(), text: z.string() })).max(20).optional(),
  outputJobs: z.array(z.object({ id: z.string(), callId: z.string(), rootCallId: z.string(), offset: z.number().default(0) })).max(20).optional(),
  outputGap: z.boolean().optional(),
})
const binding = z.object({
  chatId: z.string(), userId: z.string(), chatType: z.enum(['p2p', 'group']),
  sessionId: z.string().nullable().default(null),
  workspaceLinkedSessionId: z.string().optional(),
  watched: z.array(z.string()).default([]),
  notify: z.enum(['watched', 'all', 'off']).default('watched'),
  sessions: z.array(z.string()).default([]),
  directories: z.array(z.string()).default([]),
  newPreset: z.string().optional(),
  quiet: z.object({ start: z.number().int().min(0).max(1439), end: z.number().int().min(0).max(1439) }).optional(),
  receiveId: z.string().optional(),
  receiveIdType: z.enum(['chat_id', 'open_id']).optional(),
  canonicalChatId: z.string().optional(),
  updatedAt: z.number(),
})
const plan = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('prompt'), sessionId: z.string(), text: z.string() }),
  z.object({ kind: z.literal('new'), sessionId: z.string().optional(), cwd: z.string(), createAttempted: z.boolean().default(false), workspaceLinked: z.boolean().default(false), permissionMode: z.string().optional(), permissionApplied: z.boolean().default(false), agentPreset: z.string().optional() }),
])
const inbox = z.object({
  id: z.string(), chatId: z.string(), userId: z.string(),
  chatType: z.enum(['p2p', 'group']), text: z.string(),
  parentId: z.string().optional(),
  rootId: z.string().optional(),
  attachments: z.array(attachment).max(10).optional(),
  menuEventId: z.string().optional(),
  eventKey: z.string().optional(),
  cardAction: action.optional(),
  updateMessageId: z.string().optional(),
  identityOnly: z.boolean().default(false),
  receiveId: z.string().optional(),
  receiveIdType: z.enum(['chat_id', 'open_id']).optional(),
  status: z.enum(['pending', 'done']), createdAt: z.number(),
  attempts: z.number().default(0), nextAt: z.number().default(0),
  plan: plan.optional(),
  control: z.object({
    kind: z.enum(['stop', 'queue-remove']), sessionId: z.string(), turn: z.number().int().min(0).optional(),
    turnStartSeq: z.number().int().min(0).optional(), itemId: z.string().optional(),
    attempted: z.boolean().default(false), done: z.boolean().default(false), note: z.string().optional(),
  }).optional(),
})
const outbox = z.object({
  id: z.string(), chatId: z.string(), userId: z.string(),
  chatType: z.enum(['p2p', 'group']), text: z.string(),
  receiveId: z.string().optional(),
  receiveIdType: z.enum(['chat_id', 'open_id']).optional(),
  sessionId: z.string().optional(),
  identity: z.boolean().default(false),
  notification: z.boolean().default(false),
  status: z.enum(['pending', 'sent', 'failed', 'recalled']), createdAt: z.number(),
  attempts: z.number().default(0), nextAt: z.number().default(0),
  delayedAt: z.number().optional(),
  messageId: z.string().optional(),
  replyToMessageId: z.string().optional(),
  card: z.record(z.string(), z.unknown()).optional(),
  actions: z.record(z.string(), action).optional(),
  revision: z.number().default(0), sentRevision: z.number().default(0),
  deliveredAt: z.number().optional(), updatedAt: z.number().optional(),
  live: live.optional(),
  media: media.optional(), resultContent: z.boolean().optional(), artifactContent: z.boolean().optional(),
  commandPending: z.boolean().optional(), commandSendStarted: z.boolean().optional(),
  deferredRecall: z.boolean().optional(), recallAfterId: z.string().optional(), recallAtCompletion: z.boolean().optional(), recallBlocked: z.boolean().optional(),
  interaction: z.object({
    id: z.string(), kind: z.enum(['approval', 'questions']), state: z.enum(['pending', 'answered', 'expired']),
    autoRecall: z.boolean().optional(), sendStarted: z.boolean().optional(), recallBlocked: z.boolean().optional(),
  }).optional(),
})

const completion = z.object({
  id: z.string(), sessionId: z.string(), cwd: z.string(), seq: z.number(), turn: z.number(),
  reason: z.string(), text: z.string(), userText: z.string().optional(),
  fullText: z.boolean().optional(),
  kind: z.literal('artifacts').optional(),
  files: z.array(z.object({ path: z.string(), description: z.string().optional(), media: media.optional(), error: z.string().optional() })).max(4).optional(),
  targets: z.array(z.object({
    chatId: z.string(), userId: z.string(), chatType: z.enum(['p2p', 'group']),
    receiveId: z.string().optional(), receiveIdType: z.enum(['chat_id', 'open_id']).optional(),
  })),
  status: z.enum(['pending', 'done']), createdAt: z.number(),
  attempts: z.number().default(0), nextAt: z.number().default(0),
})

export const bridgeDomain = {
  // Storage unit names must match /^[a-z][a-z0-9_]*$/ (they become file names and SQL
  // identifier segments), so the plugin's hyphenated name cannot be used here.
  name: 'feishu_bot', version: 3, compatibleVersions: [2], layout: 'per-record',
  tables: {
    bindings: { valueSchema: binding },
    inbox: { valueSchema: inbox },
    outbox: { valueSchema: outbox },
    completions: { valueSchema: completion },
  },
}
