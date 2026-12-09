import { createHash } from 'node:crypto'
import { DEFAULT_MENU_COMMANDS } from './menu.js'

/** Public effective settings; also the exact fields checked after a config reload. */
export function publicConfig(config) {
  return {
    enabled: Boolean(config.enabled),
    appId: config.appId ?? '',
    domain: config.domain ?? 'feishu',
    appSecretRef: config.appSecretRef ?? '',
    allowedOpenIds: config.allowedOpenIds ?? [],
    bootstrapBound: config.bootstrapBound === true,
    lastUserBinding: { scanId: config.lastUserBinding?.scanId ?? '', openId: config.lastUserBinding?.openId ?? '' },
    allowedChatIds: config.allowedChatIds ?? [],
    workspaceRoots: config.workspaceRoots ?? [],
    defaultPermissionMode: config.defaultPermissionMode ?? '',
    menuCommands: Array.isArray(config.menuCommands) ? [...config.menuCommands] : [...DEFAULT_MENU_COMMANDS],
    defaultNotify: ['watched', 'all', 'off'].includes(config.defaultNotify) ? config.defaultNotify : 'all',
    includeResult: config.includeResult !== false,
    includeArtifacts: config.includeArtifacts === true,
    notifyFailures: config.notifyFailures !== false,
    maxPromptChars: config.maxPromptChars ?? 12000,
    maxReplyChars: config.maxReplyChars ?? 4000,
    maxMessageAgeMinutes: config.maxMessageAgeMinutes ?? 30,
    retentionDays: config.retentionDays ?? 7,
  }
}

export function configRevision(config) {
  return createHash('sha256').update(JSON.stringify({ ...publicConfig(config), credentialRevision: config.credentialRevision ?? '' })).digest('hex')
}
