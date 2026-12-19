// Finding the modules of the repository, and fingerprinting their files so openspec only
// runs where something changed.

import type { EngineInterface } from 'claude-code'

import { AT_ONCE, SCAN_DEPTH, SCAN_MAX_DIRS, SKIPPED_DIRS } from './config'
import { hasOwnOpenspec, isModuleDir, isPlainDir, listDir, moduleAround, repoTopOf } from './files'
import { pool } from './pool'
import type { Discovery } from './session'

/**
 * Every folder holding an openspec/ of its own, a few levels below the repository top,
 * plus the module the session's folder sits in.
 *
 * The tree is walked level by level, a few folders listed at a time. Each level is cut to
 * what is left of the folder budget before any of it is listed, so where a large
 * repository is cut never depends on which listing answers first. Modules come out in
 * the order of a one-by-one walk.
 */
export async function discover($: EngineInterface): Promise<Omit<Discovery, 'at'>> {
  const cwd = await $.session.cwd()
  const base = await repoTopOf($, cwd)
  const inside = await moduleAround($, cwd, base)

  // `place`: the folder's index at each level from the top, to sort in walk order
  type Folder = { dir: string; place: number[] }
  const modules: Folder[] = []
  let level: Folder[] = [{ dir: base, place: [] }]
  let visited = 0
  let isCut = false
  for (let depth = SCAN_DEPTH; level.length > 0; depth--) {
    const room = SCAN_MAX_DIRS - visited
    if (level.length > room) {
      isCut = true
      level = level.slice(0, room)
    }
    visited += level.length
    const listings = await pool(level, AT_ONCE, folder => listDir($, folder.dir))
    const next: Folder[] = []
    level.forEach((folder, i) => {
      const entries = listings[i] ?? []
      if (entries.some(e => e.name === 'openspec' && isPlainDir(e))) modules.push(folder)
      entries
        .filter(entry => isPlainDir(entry) && !entry.name.startsWith('.') && !SKIPPED_DIRS.has(entry.name))
        .forEach((entry, j) => next.push({ dir: `${folder.dir}/${entry.name}`, place: [...folder.place, j] }))
    })
    level = depth > 0 ? next : []
  }
  const inWalkOrder = (a: Folder, b: Folder) => {
    for (let i = 0; i < Math.min(a.place.length, b.place.length); i++) if (a.place[i] !== b.place[i]) return a.place[i]! - b.place[i]!
    return a.place.length - b.place.length
  }
  const paths = modules.sort(inWalkOrder).map(folder => folder.dir)
  if (inside && !paths.includes(inside)) paths.unshift(inside)
  return { base, inside, paths, isCut }
}

/**
 * A cheap fingerprint of a module's openspec/ tree: names and modification times, four
 * levels down to a change's specs/<capability>/spec.md (editing a file in place moves no
 * folder's time). The archive is not opened: archiving or removing a change already
 * moves the archive folder's own time.
 */
export async function signature($: EngineInterface, moduleDir: string): Promise<string> {
  // An openspec/ that is a symbolic link is never walked: it would lead out of the repository
  if (!(await hasOwnOpenspec($, moduleDir))) return 'no openspec/ of its own'
  const parts: string[] = []
  const walk = async (dir: string, depth: number) => {
    for (const entry of await listDir($, dir)) {
      parts.push(`${dir}/${entry.name}:${entry.mtimeMs}`)
      const isArchive = entry.name === 'archive' && dir.endsWith('/openspec/changes')
      // A symbolic link counts by its own time and is never walked into
      if (isPlainDir(entry) && depth > 0 && !isArchive) await walk(`${dir}/${entry.name}`, depth - 1)
    }
  }
  await walk(`${moduleDir}/openspec`, 4)
  return parts.join('|')
}

/** Whether an openspec/ appeared where `openspec init` is run: the session's folder or
 *  the repository top. Checked often while no module exists, instead of walking the tree. */
export async function openspecAppeared($: EngineInterface, base: string): Promise<boolean> {
  const cwd = await $.session.cwd()
  for (const dir of new Set([cwd, base])) {
    if (await isModuleDir($, dir)) return true
  }
  return false
}
