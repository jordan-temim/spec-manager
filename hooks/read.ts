// Reading one module: openspec's answers, then each change's documents found in its own
// folder.

import type { EngineInterface } from 'claude-code'

import { ARCHIVED_SHOWN, AT_ONCE, SPEC_DEPTH } from './config'
import { parseDesign, parseTasks, specCounts, whyLine } from './documents'
import { isPlainDir, isPlainFile, listDir, openspecProblem } from './files'
import { artifactsFrom, artifactsFromFiles, isDocOf, isPlainName, nextStep, specName } from './model'
import { openspecArchived, openspecList, openspecSpecs, openspecStatus } from './openspec'
import type { ListedChange } from './openspec'
import { pool } from './pool'
import type { Artifact, Change, Digest, ModuleData } from '../types'

/** `full`: everything the module page shows. `light`: just enough for the overview's
 *  cards (each change's step and turn), with no digest, specs or archive. */
export type ReadDepth = 'full' | 'light'

/** The documents of a change the pane reads, by name in its folder. */
const DOCS = ['proposal.md', 'design.md', 'tasks.md']

type ChangeFiles = { artifacts: Artifact[]; specPaths: string[]; readable: Set<string> }
const NO_FILES: ChangeFiles = { artifacts: [], specPaths: [], readable: new Set() }

/** The plain folders of a listing whose names are plain too. */
const plainDirs = (entries: Awaited<ReturnType<typeof listDir>>) => entries.filter(entry => isPlainDir(entry) && isPlainName(entry.name)).map(entry => entry.name)

/**
 * The spec.md of a capability's folder and of the capabilities nested in it, as OpenSpec
 * names them by a path (specs/identity/user-auth/spec.md), `depth` levels down at most.
 */
async function specFilesIn($: EngineInterface, dir: string, depth: number): Promise<string[]> {
  const entries = await listDir($, dir)
  const own = entries.some(entry => entry.name === 'spec.md' && isPlainFile(entry)) ? [`${dir}/spec.md`] : []
  const nested = depth > 1 ? await pool(plainDirs(entries), AT_ONCE, name => specFilesIn($, `${dir}/${name}`, depth - 1)) : []
  return [...own, ...nested.flat()]
}

/**
 * A change's documents, as found in its own folder: plain .md files, never a symbolic
 * link, so a read never leaves the repository. These are the only files ever read; the
 * paths `openspec status` answers only say whether a document is written.
 */
export async function changeFiles($: EngineInterface, changeRoot: string, depth: ReadDepth = 'full'): Promise<ChangeFiles> {
  const entries = await listDir($, changeRoot)
  const fileNames = entries.filter(isPlainFile).map(entry => entry.name)
  const hasSpecs = entries.some(entry => entry.name === 'specs' && isPlainDir(entry))
  const specDirs = hasSpecs ? plainDirs(await listDir($, `${changeRoot}/specs`)) : []
  // In the order of the folders' listing, nested ones under their area. A light read draws
  // no spec: its specs/ folders alone tell whether the specs are written
  const specPaths = depth === 'full' ? (await pool(specDirs, AT_ONCE, dir => specFilesIn($, `${changeRoot}/specs/${dir}`, SPEC_DEPTH))).flat() : []
  const docs = DOCS.filter(name => fileNames.includes(name)).map(name => `${changeRoot}/${name}`)
  return {
    artifacts: artifactsFromFiles(fileNames, specDirs),
    specPaths,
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
  /** openspec/changes/ lists the change's folder as a plain folder of that exact name. */
  isOwnFolder: boolean
  depth: ReadDepth
}

async function loadChange($: EngineInterface, path: string, listed: ListedChange, { statusArtifacts, isOwnFolder, depth }: ChangeContext): Promise<Change> {
  const changeRoot = `${path}/openspec/changes/${listed.name}`
  // Any other change (a symbolic link, a folder kept elsewhere by a `store:`, a name the
  // file system folds onto a link) is shown from openspec's answer alone
  const files = isOwnFolder ? await changeFiles($, changeRoot, depth) : NO_FILES
  // Without a usable status, the folder tells which documents are written: reading none
  // would put every change in review. A folder that is not read: with no status either,
  // its documents are unknown, and its step comes from openspec's task counts alone
  const artifacts = statusArtifacts ?? files.artifacts
  const tasksFile = `${changeRoot}/tasks.md`
  const [tasksMarkdown, digest] = await Promise.all([
    readIfFound($, files, tasksFile),
    depth === 'full' ? loadDigest($, changeRoot, files) : EMPTY_DIGEST,
  ])
  const { sections, open } = parseTasks(tasksMarkdown)
  const tasks = { done: listed.completedTasks, total: listed.totalTasks }
  const hasTasksFile = depth === 'full' && tasksMarkdown.trim() !== ''
  return {
    name: listed.name,
    tasks,
    artifacts,
    sections,
    digest: hasTasksFile ? { ...digest, files: { ...digest.files, tasks: tasksFile } } : digest,
    lastModified: listed.lastModified,
    ...nextStep(artifacts, tasks, open),
  }
}

/** Reads a module. Throws when its openspec/ cannot be trusted or `openspec list` fails. */
export async function loadModule($: EngineInterface, path: string, depth: ReadDepth): Promise<ModuleData> {
  // openspec/ and the folders in it must be the module's own, and a root OpenSpec reads:
  // otherwise nothing of the module is run or read
  const problem = await openspecProblem($, path)
  if (problem) throw new Error(problem)
  const ownChanges = new Set((await listDir($, `${path}/openspec/changes`)).filter(isPlainDir).map(entry => entry.name))

  const isFull = depth === 'full'
  const [listed, statuses, specs, archived] = await Promise.all([
    openspecList($, path),
    openspecStatus($, path).catch(() => []),
    isFull ? openspecSpecs($, path).catch(() => []) : [],
    isFull ? openspecArchived($, path).catch(() => []) : [],
  ])
  const artifactsByChange = new Map<string, Artifact[]>()
  for (const status of statuses) {
    const artifacts = artifactsFrom(status)
    if (artifacts.length > 0) artifactsByChange.set(status.changeName, artifacts)
  }
  // A name that is a path (a `/`, a `..`) is no folder of openspec/changes/: left out
  const plainChanges = listed.filter(change => isPlainName(change.name))
  const changes = await pool(plainChanges, AT_ONCE, change =>
    loadChange($, path, change, { statusArtifacts: artifactsByChange.get(change.name), isOwnFolder: ownChanges.has(change.name), depth }),
  )
  return {
    path,
    changes,
    specs: specs.map(spec => ({ id: spec.id, requirements: spec.requirementCount })),
    archived: archived.slice(0, ARCHIVED_SHOWN),
    archivedTotal: archived.length,
    ...(isFull ? {} : { isLight: true }),
  }
}

/** Reads a module; a failure becomes the module's own error, shown on its card and page
 *  while the other modules still read. */
export async function readModule($: EngineInterface, path: string, depth: ReadDepth): Promise<ModuleData> {
  try {
    return await loadModule($, path, depth)
  } catch (err) {
    return { path, changes: [], specs: [], archived: [], archivedTotal: 0, error: err instanceof Error ? err.message : String(err) }
  }
}
