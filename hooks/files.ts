// Listing folders without leaving the repository: a symbolic link is never followed, so
// every rule about links lives here.

import type { EngineInterface } from 'claude-code'

export type Entry = Awaited<ReturnType<EngineInterface['fs']['list']>>[number]

export const isPlainDir = (entry: Pick<Entry, 'kind' | 'isLink'>) => entry.kind === 'dir' && !entry.isLink
export const isPlainFile = (entry: Pick<Entry, 'kind' | 'isLink'>) => entry.kind === 'file' && !entry.isLink

/** A folder's entries; none when it cannot be listed (gone, unreadable). */
export async function listDir($: EngineInterface, dir: string): Promise<Entry[]> {
  return $.fs.list(dir).catch(() => [])
}

export const parentOf = (dir: string) => dir.slice(0, dir.lastIndexOf('/'))

/** Whether the folder holds an openspec/ folder of its own, not a symbolic link. The
 *  listing names a link without following it. */
export async function hasOwnOpenspec($: EngineInterface, dir: string): Promise<boolean> {
  return (await listDir($, dir)).some(entry => entry.name === 'openspec' && isPlainDir(entry))
}

/** Same as `hasOwnOpenspec`, but lists the folder only when an openspec/ is there at all. */
export async function isModuleDir($: EngineInterface, dir: string): Promise<boolean> {
  return (await $.fs.exists(`${dir}/openspec`)) && (await hasOwnOpenspec($, dir))
}

/** The repository top (the nearest `.git` upward), else the folder itself. */
export async function repoTopOf($: EngineInterface, cwd: string): Promise<string> {
  for (let dir = cwd; dir !== ''; dir = parentOf(dir)) {
    if (await $.fs.exists(`${dir}/.git`)) return dir
  }
  return cwd
}

/** The module the folder sits in: the nearest folder upward, up to `top`, holding an
 *  openspec/ of its own. */
export async function moduleAround($: EngineInterface, cwd: string, top: string): Promise<string | undefined> {
  for (let dir = cwd; dir.length >= top.length && dir !== ''; dir = parentOf(dir)) {
    if (await isModuleDir($, dir)) return dir
  }
  return undefined
}
