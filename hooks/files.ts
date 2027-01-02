// Listing folders without leaving the repository: a symbolic link is never followed, so
// every rule about links lives here.

import type { EngineInterface } from 'claude-code'

import type { Place, TypedPlace } from '../types'

export type Entry = Awaited<ReturnType<EngineInterface['fs']['list']>>[number]

export const isPlainDir = (entry: Pick<Entry, 'kind' | 'isLink'>) => entry.kind === 'dir' && !entry.isLink
export const isPlainFile = (entry: Pick<Entry, 'kind' | 'isLink'>) => entry.kind === 'file' && !entry.isLink

/** A folder's entries; none when it cannot be listed (gone, unreadable). */
export async function listDir($: EngineInterface, dir: string): Promise<Entry[]> {
  return $.fs.list(dir).catch(() => [])
}

/** An absolute path with `/` between its folders on Windows too: every path the pane
 *  builds, compares and walks up is written that way. Only a Windows path (a drive,
 *  `C:\`, or a share, `\\server`) is rewritten: elsewhere `\` may be part of a name. */
export const slashed = (path: string) => (/^(?:[A-Za-z]:\\|\\\\)/.test(path) ? path.replace(/\\/g, '/') : path)

/** The session's folder, written as every path of the pane. */
export async function sessionFolder($: EngineInterface): Promise<string> {
  return slashed(await $.session.cwd())
}

/** Whether the folder is a whole disk or a home folder (/, /home/<you>, /Users/<you>,
 *  C:/Users/<you>, /mnt/c/Users/<you> under WSL, /root, /var/root...): one holding far
 *  more than a project, never searched whole. Case is ignored: on Windows and macOS
 *  `c:/users/me` names the same folder as `C:/Users/me`. */
export const isBroadFolder = (dir: string) =>
  /^(?:[a-z]:|\/mnt\/[a-z])?(?:\/(?:(?:var\/)?home|Users)(?:\/[^/]+)?|\/(?:var\/)?root)?\/?$/i.test(dir)

/** Whether every user of the machine may write in the folder: /tmp, /var/tmp, /dev/shm,
 *  a Windows drive or share root (`C:`, `/mnt/c` under WSL, `//server/share`),
 *  C:/ProgramData, C:/Users/Public, C:/Windows/Temp (and the same under /mnt/c)...
 *  Another user could put a `.git` or an openspec/ there, so such a folder is never
 *  walked up into, searched or taken as a module. Known by its name only: the engine
 *  tells no folder's owner. */
export const isSharedFolder = (dir: string) =>
  /^(?:\/(?:private\/)?(?:var\/)?tmp|\/dev\/shm|\/run\/(?:shm|lock)|\/var\/lock|\/Users\/Shared|(?:[a-z]:|\/mnt\/[a-z])(?:\/(?:Users\/Public|ProgramData|Windows\/Temp))?|\/\/[^/]+(?:\/[^/]+)?)\/?$/i.test(dir)

/** The folder above, '' above the top. Always shorter than `dir`, so a walk up ends. */
export const parentOf = (dir: string) => {
  const cut = dir.lastIndexOf('/')
  return cut < 0 ? '' : dir.slice(0, cut)
}

/** Whether the folder holds an openspec/ folder of its own, not a symbolic link. The
 *  listing names a link without following it. */
export async function hasOwnOpenspec($: EngineInterface, dir: string): Promise<boolean> {
  return (await listDir($, dir)).some(entry => entry.name === 'openspec' && isPlainDir(entry))
}

/** Whether openspec/ is a root OpenSpec reads: it holds changes/, specs/ or its config.
 *  Without them, openspec walks up and reads the nearest one above, another module's. */
export async function isOpenspecRoot($: EngineInterface, dir: string): Promise<boolean> {
  return (await listDir($, `${dir}/openspec`)).some(entry => ROOT_MARKS.includes(entry.name))
}
const ROOT_MARKS = ['changes', 'specs', 'config.yaml', 'config.yml']

/** Why the module's OpenSpec folders cannot be used, if they cannot: openspec/ and the
 *  changes/ and specs/ in it must be its own folders. A symbolic link could lead anywhere,
 *  and on a file system that ignores case `OpenSpec` or `Changes` names the same folder,
 *  so every spelling is checked. Some file systems fold names further than lower case
 *  does (APFS reads `ſ` as `s`, HFS+ skips some invisible characters): where no entry has
 *  the exact name, the file system itself is asked whether the path leads anywhere. */
export async function openspecProblem($: EngineInterface, dir: string): Promise<string | undefined> {
  const spelledAs = (entries: Entry[], name: string) => entries.filter(entry => entry.name.toLowerCase() === name)
  const isOwn = (entries: Entry[], name: string) => spelledAs(entries, name).every(entry => entry.name === name && isPlainDir(entry))
  const top = await listDir($, dir)
  if (spelledAs(top, 'openspec').length === 0) return 'no openspec/ folder'
  if (!isOwn(top, 'openspec')) return 'openspec/ is a symbolic link: Spec Manager does not follow it'
  // openspec runs in this folder: on Windows a program named openspec or node here could
  // start in its place, so none is run beside one
  const program = top.find(entry => entry.kind !== 'dir' && /^(?:openspec|node)(?:\.(?:exe|com|cmd|bat|ps1))?$/i.test(entry.name))
  if (program) return `${program.name} sits in the module's folder: Spec Manager does not run openspec beside a program of that name`
  const inside = await listDir($, `${dir}/openspec`)
  if (!isOwn(inside, 'changes')) return 'openspec/changes/ is a symbolic link: Spec Manager does not follow it'
  if (!isOwn(inside, 'specs')) return 'openspec/specs/ is a symbolic link: Spec Manager does not follow it'
  if (!inside.some(entry => ROOT_MARKS.includes(entry.name))) return 'openspec/ holds no changes/, specs/ or config.yaml: openspec would read the one above it'
  for (const name of ['changes', 'specs']) {
    if (inside.some(entry => entry.name === name)) continue
    // A path that cannot be checked counts as leading somewhere
    if (await $.fs.exists(`${dir}/openspec/${name}`).catch(() => true)) return `openspec/${name}/ leads to an entry of another name, maybe a symbolic link: Spec Manager does not follow it`
  }
  return undefined
}

/** Same as `hasOwnOpenspec`, but lists the folder only when an openspec/ is there at all.
 *  A path that cannot be checked (unreadable, gone) holds no module, as a folder that
 *  cannot be listed holds nothing. */
export async function isModuleDir($: EngineInterface, dir: string): Promise<boolean> {
  return !isSharedFolder(dir) && (await $.fs.exists(`${dir}/openspec`).catch(() => false)) && (await hasOwnOpenspec($, dir)) && (await isOpenspecRoot($, dir))
}

/** The repository top (the nearest `.git` upward, below any shared folder), else the
 *  folder itself. */
export async function repoTopOf($: EngineInterface, cwd: string): Promise<string> {
  for (let dir = cwd; dir !== '' && !isSharedFolder(dir); dir = parentOf(dir)) {
    if (await $.fs.exists(`${dir}/.git`)) return dir
  }
  return cwd
}

/** The folder the search for modules starts at: the repository top, or the folder itself
 *  below a home folder or a whole disk kept in git. */
export const searchStart = ({ cwd, base }: Place) => (isBroadFolder(base) ? cwd : base)

export const isSamePlace = (a?: TypedPlace, b?: TypedPlace) => a?.cwd === b?.cwd && a?.base === b?.base

/** Whether two places are in one repository, searched from one folder. The top alone does
 *  not tell: a home folder kept in git is the top of every project in it with no `.git`. */
export const isSameSearch = (a: TypedPlace, b: TypedPlace) => {
  if (a.base === undefined || b.base === undefined) return false
  return a.base === b.base && searchStart({ cwd: a.cwd, base: a.base }) === searchStart({ cwd: b.cwd, base: b.base })
}

/** Whether what was typed in one of two places holds in the other: in the same folder, its
 *  top known or not, or in the same repository. */
export const isSameTyping = (a?: TypedPlace, b?: TypedPlace) =>
  a !== undefined && b !== undefined && (a.cwd === b.cwd || isSameSearch(a, b))

/** Where the session sits now, which may be another repository than the one
 *  `/spec-manager` was typed in. */
export async function placeNow($: EngineInterface): Promise<Place> {
  const cwd = await sessionFolder($)
  return { cwd, base: await repoTopOf($, cwd) }
}

/**
 * The folder whose module is the one the session sits in: the session's folder by now
 * while it is still in the repository `/spec-manager` was typed in, searched from the same
 * start. Gone elsewhere, or unreadable, it is never looked around: the folder the command
 * was typed in stands for it, unless that one became another repository's (a clone made
 * over it).
 */
export async function folderWithin($: EngineInterface, place: Place): Promise<string | undefined> {
  const now = await placeNow($).catch(() => undefined)
  if (now && isSameSearch(now, place)) return now.cwd
  return (await repoTopOf($, place.cwd)) === place.base ? place.cwd : undefined
}

/** The module the folder sits in: the nearest folder upward, up to `top`, holding an
 *  openspec/ of its own. */
export async function moduleAround($: EngineInterface, cwd: string, top: string): Promise<string | undefined> {
  for (let dir = cwd; dir.length >= top.length && dir !== ''; dir = parentOf(dir)) {
    if (await isModuleDir($, dir)) return dir
  }
  return undefined
}
