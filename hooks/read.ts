// Reading one module: openspec's answers, then each change's documents found in its own
// folder.

import type { EngineInterface } from 'claude-code'

import { ARCHIVED_SHOWN, AT_ONCE, CHANGES_KEPT, KEPT_CHARS, SCAN_MAX_DIRS, SPECS_KEPT, SPEC_DEPTH, SPEC_MAX_DIRS, TEXT_KEPT } from './config'
import { parseDesign, parseTasks, specCounts, whyLine } from './documents'
import { isPlainDir, isPlainFile, listDir, openspecProblem } from './files'
import type { Entry } from './files'
import { cutText } from './format'
import { artifactsFrom, artifactsFromFiles, countTurns, cutChange, cutChanges, isDocOf, isPlainName, nextStep, specName, unshownSpecs } from './model'
import type { PassedOver } from './model'
import { NEEDS_PRESETS, openspecArchived, openspecDownload, openspecList, openspecSpecs, openspecStatus } from './openspec'
import type { ListedChange } from './openspec'
import { pool } from './pool'
import type { Artifact, Change, Digest, ModuleData, UnshownSpecs } from '../types'

/** `full`: everything the module page shows. `light`: just enough for the overview's
 *  cards (each change's step and turn), with no digest, specs or archive. */
export type ReadDepth = 'full' | 'light'

/** The documents of a change the pane reads, by name in its folder. */
const DOCS = ['proposal.md', 'design.md', 'tasks.md']

type ChangeFiles = { artifacts: Artifact[]; specPaths: string[]; passedOver: PassedOver[]; readable: Set<string> }
const NO_FILES: ChangeFiles = { artifacts: [], specPaths: [], passedOver: [], readable: new Set() }

/** How many spec folders a read of a module may still list. Its changes spend it one after
 *  the other: two at once would share it by which listing answers first. */
type SpecBudget = { left: number }

/** A folder the pane goes into: a plain one, of a plain name. */
const isOpened = (entry: Entry) => isPlainDir(entry) && isPlainName(entry.name)
const isSpecFile = (entry: Entry) => entry.name === 'spec.md' && isPlainFile(entry)
const passOver = (dir: string, entries: Entry[]): PassedOver[] => entries.map(entry => ({ path: `${dir}/${entry.name}`, isFile: isPlainFile(entry) }))

/**
 * The spec.md of a change's capability folders (`dirs`) and of the capabilities nested in
 * them, as OpenSpec names them by a path (specs/identity/user-auth/spec.md), `SPEC_DEPTH`
 * levels down at most; and every other entry met on the way, passed over. Each path, given
 * or given back, is the one in the change's folder.
 *
 * Walked level by level, a few folders listed at a time. Each level is cut, before any of it
 * is listed, to what is left of the change's `SPEC_MAX_DIRS` and of the module's budget: the
 * same tree is always cut the same way. The folders cut are passed over like any other.
 */
async function specFilesIn($: EngineInterface, changeRoot: string, dirs: string[], budget: SpecBudget): Promise<{ specs: string[]; passedOver: PassedOver[] }> {
  type Folder = { dir: string; hasSpec: boolean; nested: Folder[]; passedOver: PassedOver[] }
  const unlisted = (dir: string): Folder => ({ dir, hasSpec: false, nested: [], passedOver: [] })
  const top = dirs.map(unlisted)
  const cut: PassedOver[] = []
  let room = Math.min(SPEC_MAX_DIRS, budget.left)
  let level = top
  for (let depth = SPEC_DEPTH; depth > 0 && level.length > 0; depth--) {
    cut.push(...level.slice(room).map(({ dir }) => ({ path: dir, isFile: false })))
    level = level.slice(0, room)
    room -= level.length
    budget.left -= level.length
    const isEntered = (entry: Entry) => depth > 1 && isOpened(entry)
    await pool(level, AT_ONCE, async folder => {
      const entries = await listDir($, `${changeRoot}/${folder.dir}`)
      folder.hasSpec = entries.some(isSpecFile)
      folder.nested = entries.filter(isEntered).map(entry => unlisted(`${folder.dir}/${entry.name}`))
      folder.passedOver = passOver(folder.dir, entries.filter(entry => !isSpecFile(entry) && !isEntered(entry)))
    })
    level = level.flatMap(folder => folder.nested)
  }
  // In the order of the folders' listing, nested ones under their area
  const inOrder = (folders: Folder[]): Folder[] => folders.flatMap(folder => [folder, ...inOrder(folder.nested)])
  const found = inOrder(top)
  return {
    specs: found.filter(folder => folder.hasSpec).map(folder => `${folder.dir}/spec.md`),
    passedOver: [...found.flatMap(folder => folder.passedOver), ...cut],
  }
}

/** Whether OpenSpec, which opens specs/ by its path, may find one the pane does not go
 *  into: a symbolic link, or, with no entry of that exact name, one the file system takes
 *  for it (`Specs` where case is ignored). The file system itself is asked, as for
 *  changes/ in `openspecProblem`; a path that cannot be checked counts as one. */
async function hasSpecsElsewhere($: EngineInterface, changeRoot: string, entries: Entry[]): Promise<boolean> {
  const named = entries.find(entry => entry.name === 'specs')
  return named ? !isPlainDir(named) && !isPlainFile(named) : $.fs.exists(`${changeRoot}/specs`).catch(() => true)
}

/**
 * A change's documents, as found in its own folder: plain .md files, never a symbolic
 * link, so a read never leaves the repository. These are the only files ever read; the
 * paths `openspec status` answers only say whether a document is written.
 */
export async function changeFiles($: EngineInterface, changeRoot: string, depth: ReadDepth = 'full', budget: SpecBudget = { left: SCAN_MAX_DIRS }): Promise<ChangeFiles> {
  const entries = await listDir($, changeRoot)
  const fileNames = entries.filter(isPlainFile).map(entry => entry.name)
  const hasSpecs = entries.some(entry => entry.name === 'specs' && isPlainDir(entry))
  const specEntries = hasSpecs ? await listDir($, `${changeRoot}/specs`) : []
  const specDirs = specEntries.filter(isOpened).map(entry => entry.name)
  // A light read draws no spec: its specs/ folders alone tell whether the specs are written
  const isFull = depth === 'full'
  const { specs, passedOver } = isFull ? await specFilesIn($, changeRoot, specDirs.map(dir => `specs/${dir}`), budget) : { specs: [], passedOver: [] }
  const specPaths = specs.map(spec => `${changeRoot}/${spec}`)
  const isElsewhere = isFull && (await hasSpecsElsewhere($, changeRoot, entries))
  const docs = DOCS.filter(name => fileNames.includes(name)).map(name => `${changeRoot}/${name}`)
  return {
    artifacts: artifactsFromFiles(fileNames, specDirs),
    specPaths,
    passedOver: [
      ...(isElsewhere ? [{ path: 'specs', isFile: false }] : []),
      // A spec.md right in specs/ is of no capability: passed over as any other file
      ...passOver('specs', specEntries.filter(entry => !isOpened(entry))),
      ...passedOver,
    ],
    readable: new Set([...docs, ...specPaths].filter(file => isDocOf(file, changeRoot))),
  }
}

/** Reads a file only if `changeFiles` found it; anything else reads as empty. */
async function readIfFound($: EngineInterface, files: ChangeFiles, file: string): Promise<string> {
  return files.readable.has(file) ? $.fs.read(file).catch(() => '') : ''
}

/** The plan in a few lines, and where each line was read from so the pane can link it. */
export async function loadDigest($: EngineInterface, changeRoot: string, files: ChangeFiles): Promise<Digest> {
  // The specs a few at a time, each counted as soon as read: however many a change has,
  // only a few of their texts are held at once
  const [proposal, design, counts] = await Promise.all([
    readIfFound($, files, `${changeRoot}/proposal.md`),
    readIfFound($, files, `${changeRoot}/design.md`),
    pool(files.specPaths, AT_ONCE, async file => specCounts(await readIfFound($, files, file))),
  ])
  return {
    why: whyLine(proposal),
    specs: files.specPaths.map((file, i) => ({ name: specName(file), file, ...(counts[i] ?? specCounts('')) })),
    ...parseDesign(design),
    files: {
      ...(proposal.trim() ? { proposal: `${changeRoot}/proposal.md` } : {}),
      ...(design.trim() ? { design: `${changeRoot}/design.md` } : {}),
    },
  }
}

const EMPTY_DIGEST: Digest = { specs: [], decisions: [], openQuestions: [] }

type ChangeContext = {
  /** The documents `openspec status` reports, when it gave a usable answer. */
  statusArtifacts?: Artifact[]
  /** The files it lists for the change's specs, by their paths in the change's folder. */
  specFiles?: string[]
  /** What the change's own folder holds; absent for a change whose folder is not read. */
  files?: ChangeFiles
  depth: ReadDepth
}

async function loadChange($: EngineInterface, path: string, listed: ListedChange, { statusArtifacts, specFiles, files: own, depth }: ChangeContext): Promise<Change> {
  const files = own ?? NO_FILES
  const changeRoot = `${path}/openspec/changes/${listed.name}`
  // Without a usable status, the folder tells which documents are written: reading none
  // would put every change in review. A folder that is not read: with no status either,
  // its documents are unknown, and its step comes from openspec's task counts alone
  const artifacts = statusArtifacts ?? files.artifacts
  const tasksFile = `${changeRoot}/tasks.md`
  // What the specs listed leave out. Of a folder that is not read, all there is to tell is
  // that it was not, and how many files openspec lists
  const unshown: UnshownSpecs = own
    ? unshownSpecs(files.passedOver, files.specPaths.map(file => file.slice(changeRoot.length + 1)), specFiles)
    : { folders: 0, files: specFiles?.length ?? 0, isUnread: true }
  const [tasksMarkdown, digest] = await Promise.all([
    readIfFound($, files, tasksFile),
    depth === 'full' ? loadDigest($, changeRoot, files).then(read => ({ ...read, unshownSpecs: unshown })) : EMPTY_DIGEST,
  ])
  const { sections, open } = parseTasks(tasksMarkdown)
  const tasks = { done: listed.completedTasks, total: listed.totalTasks }
  const hasTasksFile = depth === 'full' && tasksMarkdown.trim() !== ''
  const change: Change = {
    name: listed.name,
    tasks,
    artifacts,
    sections,
    digest: hasTasksFile ? { ...digest, files: { ...digest.files, tasks: tasksFile } } : digest,
    lastModified: listed.lastModified,
    ...nextStep(artifacts, tasks, open),
  }
  // Cut as soon as read: the whole of each change's lists is never held for all at once
  return cutChange(change, KEPT_CHARS)
}

/** Reads a module. Throws when its openspec/ cannot be trusted or `openspec list` fails. */
export async function loadModule($: EngineInterface, path: string, depth: ReadDepth): Promise<ModuleData> {
  // openspec/ and the folders in it must be the module's own, and a root OpenSpec reads:
  // otherwise nothing of the module is run or read
  const problem = await openspecProblem($, path)
  if (problem) throw new Error(problem)
  const ownChanges = new Set((await listDir($, `${path}/openspec/changes`)).filter(isPlainDir).map(entry => entry.name))

  const isFull = depth === 'full'
  // `openspec list` alone fails the read, and only once the other runs have ended too: the
  // pool then starts the next module with nothing of this one left running behind it
  const listing = openspecList($, path)
  const [, statuses, specs, archived] = await Promise.all([
    listing.catch(() => undefined),
    openspecStatus($, path).catch(() => []),
    isFull ? openspecSpecs($, path).catch(() => []) : [],
    isFull ? openspecArchived($, path).catch(() => []) : [],
  ])
  const listed = await listing
  const artifactsByChange = new Map<string, Artifact[]>()
  for (const status of statuses) {
    const artifacts = artifactsFrom(status)
    if (artifacts.length > 0) artifactsByChange.set(status.changeName, artifacts)
  }
  const specFilesByChange = new Map(statuses.map(status => [status.changeName, status.specFiles]))
  // A name that is a path (a `/`, a `..`) is no folder of openspec/changes/: left out
  const plainChanges = listed.filter(change => isPlainName(change.name))
  const kept = plainChanges.slice(0, CHANGES_KEPT)
  // A change's folder is read when openspec/changes/ lists a plain folder of that exact name.
  // Any other change (a symbolic link, a folder kept elsewhere by a `store:`, a name the
  // file system folds onto a link) is shown from openspec's answer alone.
  // In a full read one change at a time, for the budget of spec folders they share
  const budget: SpecBudget = { left: SCAN_MAX_DIRS }
  const files = await pool(kept, isFull ? 1 : AT_ONCE, async change =>
    ownChanges.has(change.name) && !change.isInStore ? changeFiles($, `${path}/openspec/changes/${change.name}`, depth, budget) : undefined,
  )
  const changes = await pool([...kept.entries()], AT_ONCE, ([i, change]) =>
    loadChange($, path, change, { statusArtifacts: artifactsByChange.get(change.name), specFiles: specFilesByChange.get(change.name), files: files[i], depth }),
  )
  // The changes past the limit: whose turn it is, from openspec's answers alone
  const others = plainChanges.slice(CHANGES_KEPT).map(({ name, completedTasks, totalTasks }) =>
    nextStep(artifactsByChange.get(name) ?? [], { done: completedTasks, total: totalTasks }, []),
  )
  return {
    path,
    changes: cutChanges(changes, KEPT_CHARS),
    ...(others.length > 0 ? { changesLeftOut: countTurns(others) } : {}),
    specs: specs.slice(0, SPECS_KEPT).map(spec => ({ id: cutText(spec.id, TEXT_KEPT), requirements: spec.requirementCount })),
    ...(specs.length > SPECS_KEPT ? { specsLeftOut: specs.length - SPECS_KEPT } : {}),
    archived: archived.slice(0, ARCHIVED_SHOWN),
    archivedTotal: archived.length,
    ...(isFull ? {} : { isLight: true }),
  }
}

/** Reads a module; a failure becomes the module's own error, shown on its card and page
 *  while the other modules still read. `mayDownload`: /spec-manager asks for this read, so
 *  openspec may download the presets it lacks; any other read leaves them. Asked right
 *  before the download: the pane may have been closed since. */
export async function readModule($: EngineInterface, path: string, depth: ReadDepth, mayDownload = () => false): Promise<ModuleData> {
  try {
    return await loadModule($, path, depth).catch(async err => {
      if (!mayDownload() || !(err instanceof Error) || err.message !== NEEDS_PRESETS) throw err
      await openspecDownload($, path)
      return loadModule($, path, depth)
    })
  } catch (err) {
    return { path, changes: [], specs: [], archived: [], archivedTotal: 0, error: err instanceof Error ? err.message : String(err) }
  }
}
