import { stableUuid } from './security.js'

export const MENU_EVENT_TYPE = 'application.bot.menu_v6'

// These keys are mirrored into the static bot menu. Never turn arbitrary event_key
// text into a command or arguments; only this closed map can reach bridge.handle().
export const MENU_COMMANDS = Object.freeze({
  dsh_sessions: '/dsh sessions',
  dsh_dirs: '/dsh dirs',
  dsh_status: '/dsh status',
  dsh_mode: '/dsh mode',
  dsh_help: '/dsh help',
  dsh_notify_watched: '/dsh notify watched',
  dsh_notify_all: '/dsh notify all',
  dsh_notify_off: '/dsh notify off',
})

export const MENU_NODES = Object.freeze([
  { menu_id: 'dsh_sessions_group', sort: 1, default_name: '会话', i18n_name: { zh_cn: '会话', en_us: 'Sessions' }, menu_content_type: 3 },
  { menu_id: 'dsh_sessions', parent_menu_id: 'dsh_sessions_group', sort: 1, default_name: '列出会话', i18n_name: { zh_cn: '列出会话', en_us: 'List sessions' }, event_key: 'dsh_sessions', menu_content_type: 2 },
  { menu_id: 'dsh_status', parent_menu_id: 'dsh_sessions_group', sort: 2, default_name: '当前状态', i18n_name: { zh_cn: '当前状态', en_us: 'Status' }, event_key: 'dsh_status', menu_content_type: 2 },
  { menu_id: 'dsh_mode', parent_menu_id: 'dsh_sessions_group', sort: 3, default_name: '权限模式', i18n_name: { zh_cn: '权限模式', en_us: 'Permissions' }, event_key: 'dsh_mode', menu_content_type: 2 },
  { menu_id: 'dsh_workspace_group', sort: 2, default_name: '工作区', i18n_name: { zh_cn: '工作区', en_us: 'Workspace' }, menu_content_type: 3 },
  { menu_id: 'dsh_dirs', parent_menu_id: 'dsh_workspace_group', sort: 1, default_name: '授权目录', i18n_name: { zh_cn: '授权目录', en_us: 'Allowed folders' }, event_key: 'dsh_dirs', menu_content_type: 2 },
  { menu_id: 'dsh_help', parent_menu_id: 'dsh_workspace_group', sort: 2, default_name: '帮助', i18n_name: { zh_cn: '帮助', en_us: 'Help' }, event_key: 'dsh_help', menu_content_type: 2 },
  { menu_id: 'dsh_notify_group', sort: 3, default_name: '完成通知', i18n_name: { zh_cn: '完成通知', en_us: 'Notifications' }, menu_content_type: 3 },
  { menu_id: 'dsh_notify_watched', parent_menu_id: 'dsh_notify_group', sort: 1, default_name: '已选对话', i18n_name: { zh_cn: '已选对话', en_us: 'Watched sessions' }, event_key: 'dsh_notify_watched', menu_content_type: 2 },
  { menu_id: 'dsh_notify_all', parent_menu_id: 'dsh_notify_group', sort: 2, default_name: '全部对话', i18n_name: { zh_cn: '全部对话', en_us: 'All sessions' }, event_key: 'dsh_notify_all', menu_content_type: 2 },
  { menu_id: 'dsh_notify_off', parent_menu_id: 'dsh_notify_group', sort: 3, default_name: '关闭通知', i18n_name: { zh_cn: '关闭通知', en_us: 'Turn off' }, event_key: 'dsh_notify_off', menu_content_type: 2 },
])

export function botMenuConfiguration() {
  return {
    bot_menu_enable: true,
    bot_menu_display_strategy: 1,
    bot_menus: MENU_NODES.map(node => ({ ...node, i18n_name: { ...node.i18n_name } })),
  }
}

/** Normalize Feishu's second, millisecond and microsecond Unix timestamps. */
export function timestampMs(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) return undefined
  const timestamp = Number(value)
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) return undefined
  if (timestamp < 100_000_000_000) return timestamp * 1000
  // v2 callbacks can carry microsecond headers even when the click time is seconds.
  return timestamp < 100_000_000_000_000 ? timestamp : Math.floor(timestamp / 1000)
}

/** Accept both the raw v2 event and the SDK's flattened callback object. */
export function parseMenuEvent(data, config, now = Date.now()) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const header = data.header && typeof data.header === 'object' ? data.header : data
  const event = data.event && typeof data.event === 'object' ? data.event : data
  const eventType = header.event_type ?? data.event_type
  if (eventType !== MENU_EVENT_TYPE) return null
  const appId = header.app_id ?? data.app_id
  if (typeof config?.appId === 'string' && config.appId && appId !== config.appId) return null
  const eventId = header.event_id ?? data.event_id
  const operatorId = event.operator?.operator_id?.open_id
  const eventKey = event.event_key ?? data.event_key
  if (typeof eventKey !== 'string' || !Object.hasOwn(MENU_COMMANDS, eventKey)) return null
  const text = MENU_COMMANDS[eventKey]
  if (typeof eventId !== 'string' || !eventId || eventId.length > 256 ||
      typeof operatorId !== 'string' || !operatorId || operatorId.length > 256 || !text) return null
  const timestamps = [timestampMs(event.timestamp ?? data.timestamp), timestampMs(header.create_time ?? data.create_time)]
    .filter(value => value !== undefined)
  if (!timestamps.length) return null
  const maxAge = Number.isFinite(config?.maxMessageAgeMinutes) && config.maxMessageAgeMinutes > 0
    ? config.maxMessageAgeMinutes * 60_000 : 30 * 60_000
  if (timestamps.some(timestamp => timestamp < now - maxAge || timestamp > now + 300_000)) return null
  return {
    id: stableUuid(`feishu-menu:${eventId}`), eventId, userId: operatorId, eventKey,
    text, createdAt: Math.min(...timestamps),
  }
}
