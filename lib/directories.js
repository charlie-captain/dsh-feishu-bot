import path from 'node:path'
import { homedir } from 'node:os'
import { realpath, stat } from 'node:fs/promises'

/** Directory metadata only: no files, hidden entries or recursive traversal. */
export async function canonicalDirectory(value) {
  if (typeof value !== 'string' || value.length > 1024 || value.includes('\0')) throw new Error('invalid directory')
  const expanded = value === '~' ? homedir() : value.startsWith('~/') ? path.join(homedir(), value.slice(2)) : value
  if (!path.isAbsolute(expanded)) throw new Error('directory must be absolute')
  const current = await realpath(expanded)
  if (!(await stat(current)).isDirectory()) throw new Error('not a directory')
  return current
}

/** Known workspace paths are suggestions, not implicit directory grants. */
export async function directoryChoices(candidates) {
  const home = await realpath(homedir()).catch(() => homedir())
  const seen = new Set()
  const choices = []
  for (const candidate of candidates.slice(0, 100)) {
    try {
      const canonical = await canonicalDirectory(candidate)
      if (seen.has(canonical) || canonical === path.parse(canonical).root || canonical === home) continue
      seen.add(canonical)
      choices.push({ path: canonical, name: path.basename(canonical) || canonical })
    } catch { /* Missing/unavailable workspace suggestions do not break settings. */ }
  }
  return choices
}
