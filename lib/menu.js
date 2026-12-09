import { stableUuid } from './security.js'

export const MENU_EVENT_TYPE = 'application.bot.menu_v6'

// The installed menu and previously published menus use this closed map. Never
// turn arbitrary event_key text into a command or arguments.
export const MENU_COMMANDS = Object.freeze({
  dsh_sessions: '/dsh sessions',
  dsh_full_menu: '/dsh menu',
  dsh_settings: '/dsh settings',
  dsh_new: '/dsh new',
  dsh_dirs: '/dsh dirs',
  dsh_status: '/dsh status',
  dsh_mode: '/dsh mode',
  dsh_model: '/dsh model',
  dsh_help: '/dsh help',
  dsh_notify: '/dsh notifications',
  // Stable direct shortcuts, also used by previously published menus.
  dsh_notify_watched: '/dsh notify watched',
  dsh_notify_all: '/dsh notify all',
  dsh_notify_off: '/dsh notify off',
})

export const MENU_NODE_LIMIT = 10
export const DEFAULT_MENU_COMMANDS = Object.freeze([
  'dsh_sessions', 'dsh_full_menu', 'dsh_settings', 'dsh_new', 'dsh_status', 'dsh_mode', 'dsh_model', 'dsh_dirs',
])

const names = (zh, en) => Object.freeze({ zh_cn: zh, en_us: en })
export const MENU_GROUPS = Object.freeze([
  Object.freeze({ id: 'dsh_sessions_group', default_name: '会话', i18n_name: names('会话', 'Sessions') }),
  Object.freeze({ id: 'dsh_workspace_group', default_name: '工作区', i18n_name: names('工作区', 'Workspace') }),
  Object.freeze({ id: 'dsh_notify_group', default_name: '完成通知', i18n_name: names('完成通知', 'Notifications') }),
])
const option = (key, group, zh, en) => Object.freeze({
  key, group, default_name: zh, i18n_name: names(zh, en), command: MENU_COMMANDS[key],
})
export const MENU_OPTIONS = Object.freeze([
  option('dsh_sessions', 'dsh_sessions_group', '列出会话', 'List sessions'),
  option('dsh_full_menu', 'dsh_workspace_group', '完整菜单', 'Full menu'),
  option('dsh_settings', 'dsh_workspace_group', '设置', 'Settings'),
  option('dsh_new', 'dsh_sessions_group', '新建对话', 'New conversation'),
  option('dsh_status', 'dsh_sessions_group', '当前状态', 'Status'),
  option('dsh_mode', 'dsh_sessions_group', '权限模式', 'Permissions'),
  option('dsh_model', 'dsh_sessions_group', '模型设置', 'Model settings'),
  option('dsh_dirs', 'dsh_workspace_group', '授权目录', 'Allowed folders'),
  option('dsh_help', 'dsh_workspace_group', '帮助', 'Help'),
  option('dsh_notify', 'dsh_notify_group', '完成通知', 'Notifications'),
  option('dsh_notify_watched', 'dsh_notify_group', '通知已选会话', 'Notify watched sessions'),
  option('dsh_notify_all', 'dsh_notify_group', '通知全部会话', 'Notify all sessions'),
  option('dsh_notify_off', 'dsh_notify_group', '关闭通知', 'Turn notifications off'),
])

export class MenuConfigurationError extends Error {}

function menuNodes(keys) {
  const selected = new Set(keys)
  const nodes = []
  let rootSort = 0
  for (const group of MENU_GROUPS) {
    const children = MENU_OPTIONS.filter(item => item.group === group.id && selected.has(item.key))
    if (!children.length) continue
    rootSort++
    if (children.length > 1) nodes.push({
      menu_id: group.id, sort: rootSort, default_name: group.default_name,
      i18n_name: { ...group.i18n_name }, menu_content_type: 3,
    })
    children.forEach((item, index) => nodes.push({
      menu_id: item.key, ...(children.length > 1 ? { parent_menu_id: group.id } : {}),
      sort: children.length > 1 ? index + 1 : rootSort, default_name: item.default_name,
      i18n_name: { ...item.i18n_name }, event_key: item.key, menu_content_type: 2,
    }))
  }
  return nodes
}

/** Menu visibility is a preference; event admission remains a separate closed map. */
export function validateMenuCommands(value = DEFAULT_MENU_COMMANDS) {
  if (!Array.isArray(value) || Array.from(value).some(key => typeof key !== 'string' || !Object.hasOwn(MENU_COMMANDS, key))) {
    throw new MenuConfigurationError('菜单命令必须是可选命令列表，不能包含未知命令')
  }
  if (new Set(value).size !== value.length) throw new MenuConfigurationError('菜单命令不能重复')
  const selected = MENU_OPTIONS.filter(item => value.includes(item.key)).map(item => item.key)
  const count = menuNodes(selected).length
  if (count > MENU_NODE_LIMIT) throw new MenuConfigurationError(`菜单共有 ${count} 个节点，含分组最多 ${MENU_NODE_LIMIT} 个，请减少勾选的命令`)
  return selected
}

export function botMenuConfiguration(value = DEFAULT_MENU_COMMANDS) {
  const nodes = menuNodes(validateMenuCommands(value))
  return { bot_menu_enable: nodes.length > 0, bot_menu_display_strategy: 1, bot_menus: nodes }
}

// Preserve the default payload export for callers and older published menus.
export const MENU_NODES = Object.freeze(botMenuConfiguration().bot_menus.map(node =>
  Object.freeze({ ...node, i18n_name: Object.freeze(node.i18n_name) })))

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
