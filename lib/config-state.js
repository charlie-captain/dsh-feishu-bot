import { createHash } from 'node:crypto'

/** Public effective settings; also the exact fields checked after a config reload. */
export function publicConfig(config) {
  return {
    enabled: Boolean(config.enabled),
    appId: config.appId ?? '',
    domain: config.domain ?? 'feishu',
    appSecretRef: config.appSecretRef ?? '',
    allowedOpenIds: config.allowedOpenIds ?? [],
    allowedChatIds: config.allowedChatIds ?? [],
    workspaceRoots: config.workspaceRoots ?? [],
    defaultPermissionMode: config.defaultPermissionMode ?? '',
    defaultNotify: ['watched', 'all', 'off'].includes(config.defaultNotify) ? config.defaultNotify : 'all',
    includeResult: config.includeResult !== false,
    notifyFailures: config.notifyFailures !== false,
  }
}

export function configRevision(config) {
  return createHash('sha256').update(JSON.stringify({ ...publicConfig(config), credentialRevision: config.credentialRevision ?? '' })).digest('hex')
}
