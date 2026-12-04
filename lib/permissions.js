import { InputError } from './security.js'

/** Read the live deployment catalog; never invent preset names from sandbox modes. */
export function permissionCatalog(ctx) {
  const service = ctx.get('permissionPresets')
  if (!service?.catalog) return { available: false, options: [], defaultOptions: [], defaultPreset: '' }
  return { available: true, ...service.catalog() }
}

export function validatePermission(ctx, mode, defaults = false) {
  const catalog = permissionCatalog(ctx)
  if (!catalog.available) throw new InputError('DSH 权限模式服务暂未就绪，请稍后重试。')
  if (!(defaults ? catalog.defaultOptions : catalog.options).some(option => option.value === mode)) {
    throw new InputError('该权限模式当前不可选，请重新打开权限设置。')
  }
}

/** Query without activating a cold Agent or changing its permissions. */
export async function currentPermission(ctx, sessionId, signal) {
  if (!ctx.sessionController.projections) return undefined
  const projection = await ctx.sessionController.projections({ sessionId }, signal)
  return projection?.kind === 'sequenced' ? projection.values.permissions?.currentValue : undefined
}

/** Explicit user operation only; preserve the controller's cold-session isolation. */
export async function setPermission(ctx, sessionId, mode) {
  validatePermission(ctx, mode)
  if (!ctx.sessionController.resolveAgent || !ctx.get('sessions')?.flush) {
    throw new InputError('DSH 会话权限写入服务暂未就绪，请稍后重试。')
  }
  const result = await ctx.sessionController.resolveAgent(sessionId)
  if (result.error || !result.agent) throw new InputError('此对话暂未恢复，请在 DSH 检查后重新打开权限设置。')
  const service = ctx.get('permissionPresets')
  // The live catalog or service may have changed during Agent restoration.
  validatePermission(ctx, mode)
  service.set(result.agent.session, mode)
  const persisted = await ctx.get('sessions').flush(result.agent.session)
  const current = service.current(result.agent.session)
  if (current !== mode) throw new InputError('权限模式回读与所选值不同，请刷新后重试。')
  return { current, persisted: persisted === true }
}
