// Finding the modules of the repository, and fingerprinting their files so openspec only
// runs where something changed.

import type { EngineInterface } from 'claude-code'

import { AT_ONCE, SCAN_DEPTH, SCAN_MAX_DIRS, SIGNATURE_DEPTH, SKIPPED_DIRS } from './config'
import { hasOwnOpenspec, isBroadFolder, isModuleDir, isOpenspecRoot, isPlainDir, isSharedFolder, listDir, moduleAround, repoTopOf, sessionFolder } from './files'
import { isPlainName } from './model'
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
 *
 * A home folder or a whole disk is never searched whole, even as the repository top (a
 * home folder kept in git): the search starts at the session's folder, and stays in it
 * when that is such a folder too. A repository nested below the start (a folder holding
 * its own `.git`) is not searched: its modules are its own repository's.
 */
export async function discover($: EngineInterface): Promise<Omit<Discovery, 'at'>> {
  const cwd = await sessionFolder($)
  const base = await repoTopOf($, cwd)
  const inside = await moduleAround($, cwd, base)

  // `place`: the folder's index at each level from the top, to sort in walk order
  type Folder = { dir: string; place: number[] }
  const modules: Folder[] = []
  const from = isBroadFolder(base) ? cwd : base
  // A folder every user may write in is never listed, at the start or on the way down
  let level: Folder[] = isSharedFolder(from) ? [] : [{ dir: from, place: [] }]
  let visited = 0
  let isCut = false
  for (let depth = isBroadFolder(from) ? 0 : SCAN_DEPTH; level.length > 0; depth--) {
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
      // A folder below the start holding a `.git` of its own (a git submodule, a repository
      // cloned inside this one) is another repository: neither a module of this one nor
      // searched. A session opened in it takes it as its own repository top
      if (folder.place.length > 0 && entries.some(entry => entry.name === '.git')) return
      if (entries.some(e => e.name === 'openspec' && isPlainDir(e))) modules.push(folder)
      entries
        .filter(entry => isPlainDir(entry) && isPlainName(entry.name) && !entry.name.startsWith('.') && !SKIPPED_DIRS.has(entry.name))
        .forEach((entry, j) => {
          const dir = `${folder.dir}/${entry.name}`
          if (!isSharedFolder(dir)) next.push({ dir, place: [...folder.place, j] })
        })
    })
    level = depth > 0 ? next : []
  }
  const inWalkOrder = (a: Folder, b: Folder) => {
    for (let i = 0; i < Math.min(a.place.length, b.place.length); i++) if (a.place[i] !== b.place[i]) return a.place[i]! - b.place[i]!
    return a.place.length - b.place.length
  }
  // An openspec/ with no changes/, specs/ or config is no root: openspec would read the
  // module above it, which is listed on its own
  const roots = await pool(modules, AT_ONCE, folder => isOpenspecRoot($, folder.dir))
  const paths = modules
    .filter((_, i) => roots[i])
    .sort(inWalkOrder)
    .map(folder => folder.dir)
  if (inside && !paths.includes(inside)) paths.unshift(inside)
  return { base, inside, paths, isCut }
}

/**
 * A cheap fingerprint of a module's openspec/ tree: names, and the files' modification
 * times (the engine gives a folder or a link none: 0), down to a change's spec.md, a nested
 * capability's included (specs/<area>/<capability>/spec.md). The archive is not opened:
 * archiving or removing a change takes its name out of openspec/changes/, which is listed,
 * and nothing else moves the archive. At most `SCAN_MAX_DIRS`
 * folders are listed, as for the search of the tree: this runs at every check.
 */
export async function signature($: EngineInterface, moduleDir: string): Promise<string> {
  // An openspec/ that is a symbolic link is never walked: it would lead out of the repository
  if (!(await hasOwnOpenspec($, moduleDir))) return 'no openspec/ of its own'
  const parts: string[] = []
  let listed = 0
  // One level at a time, its folders listed together; the parts in the folders' order,
  // so the same tree always gives the same fingerprint
  let level = [`${moduleDir}/openspec`]
  for (let depth = SIGNATURE_DEPTH; level.length > 0; depth--) {
    // Cut before listing, in the folders' order: the same tree is always cut the same way.
    // A folder left out still counts by its own name, from its parent's listing;
    // only what lies inside it goes unseen, and the fingerprint says so
    const room = Math.max(0, SCAN_MAX_DIRS - listed)
    if (level.length > room) parts.push(`cut: ${level.length - room} folders not listed`)
    level = level.slice(0, room)
    listed += level.length
    const listings = await pool(level, AT_ONCE, dir => listDir($, dir))
    const below: string[] = []
    level.forEach((dir, i) => {
      for (const entry of listings[i] ?? []) {
        parts.push(`${dir}/${entry.name}:${entry.mtimeMs}`)
        const isArchive = entry.name === 'archive' && dir.endsWith('/openspec/changes')
        // A symbolic link counts by its name alone and is never walked into: what changes
        // behind it is not seen
        if (isPlainDir(entry) && depth > 0 && !isArchive) below.push(`${dir}/${entry.name}`)
      }
    })
    level = below
  }
  return parts.join('|')
}

/** Whether an openspec/ appeared where `openspec init` is run: the session's folder or
 *  the repository top. Checked often while no module exists, instead of walking the tree. */
export async function openspecAppeared($: EngineInterface, base: string): Promise<boolean> {
  const cwd = await sessionFolder($)
  for (const dir of new Set([cwd, base])) {
    if (await isModuleDir($, dir)) return true
  }
  return false
}
