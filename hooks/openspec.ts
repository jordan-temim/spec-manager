// The openspec commands the pane runs, and their JSON answers checked into typed values.
//
// Each command is written out in full: .github/commands-check.py reads them from the
// source and fails if one is missing from its list, runs without a timeout or with
// telemetry on.

import type { EngineInterface } from 'claude-code'

import { slashed } from './files'
import { oneLine } from './format'
import { isClearName, isUnderSpecs } from './model'

/** Turns off openspec's telemetry and its update check, and on Windows the search for a
 *  program in the folder openspec runs in before the PATH: the repository could hold one
 *  named openspec. Added to the environment the engine gives, which keeps the PATH. */
const QUIET_ENV = { OPENSPEC_TELEMETRY: '0', DO_NOT_TRACK: '1', NoDefaultCurrentDirectoryInExePath: '1' } as const

/** The environment of every run but one. openspec downloads, with git, the presets that
 *  openspec/config.yaml links and this machine does not have yet, and a branch checked out
 *  may change that file. Two settings git cannot read have it refuse any command, before it
 *  reaches the network: nothing is downloaded because the pane looked by itself. openspec
 *  needs git for nothing else here. Two, as git before 2.31 knows only the second. */
export const OPENSPEC_ENV = { ...QUIET_ENV, GIT_CONFIG_COUNT: 'no-download', GIT_CONFIG_PARAMETERS: 'no-download' } as const
/** For /spec-manager alone, where presets are missing: git runs as the user set it up. */
export const OPENSPEC_ENV_DOWNLOADS = QUIET_ENV
/** What git names when it refuses for that reason. */
const REFUSED_DOWNLOAD = /GIT_CONFIG_(?:COUNT|PARAMETERS)/

/** What a module shows while its presets wait for /spec-manager. */
export const NEEDS_PRESETS = 'run /spec-manager to download the presets that openspec/config.yaml links. Check that file first'
/** A command that hangs is stopped: it would otherwise hold every refresh behind it. */
export const OPENSPEC_TIMEOUT_MS = 15000
/** As long as openspec itself gives git: stopped earlier, a download starts from nothing
 *  the next time, and a large one would never end. */
const DOWNLOAD_TIMEOUT_MS = 120000

/** A change as `openspec list` gives it. `isInStore`: read from the store the module
 *  declares, even if openspec/changes/ holds a folder of the same name. */
export type ListedChange = { name: string; completedTasks: number; totalTasks: number; lastModified?: string; isInStore?: boolean }

/** A change as `openspec status` gives it: its verdict per document, and the files found
 *  for each. */
export type ChangeStatus = {
  changeName: string
  artifacts: { id: string; status: string }[]
  /** Where each document is written, as the schema says (under `specs/` for the specs),
   *  and the files of it that exist. */
  artifactPaths: Record<string, { outputPath?: string; existingOutputPaths: string[] }>
  /** The documents `/openspec-apply` needs, as the schema names them; absent from an
   *  openspec that does not say. */
  applyRequires?: string[]
  /** The files openspec takes for the change's specs, each by its path in the change's
   *  folder. Compared with the specs the pane lists and counted, never read nor drawn.
   *  Absent from an openspec that does not say. */
  specFiles?: string[]
  /** The documents in neither `artifacts` nor `artifactPaths`, when any is: how many, and
   *  whether one of them is still awaited. `written`: those the apply step needs, written. */
  unshownDocuments?: { count: number; isPending: boolean; written: string[] }
}

/** A main spec as `openspec list --specs` gives it. */
export type ListedSpec = { id: string; requirementCount: number }

export type Run = { exitCode: number; stdout: string; stderr: string }

/** The JSON a command printed. Throws with openspec's own message when it fails.
 *  `isFailureAnswered`: a failure that still prints a whole answer, as `openspec status`
 *  does when one change of many cannot be read, keeps that answer. */
export async function runJson(run: Promise<Run>, command: string, isFailureAnswered = false): Promise<unknown> {
  const { exitCode, stdout, stderr } = await run
  // openspec may colour its message: drawn as words, never as escape sequences. Its
  // beginning only, on one line: openspec repeats values of the repository in it, which
  // can be long or hold line breaks, and the message is drawn and tested at each drawing
  const failure = () => {
    if (REFUSED_DOWNLOAD.test(stdout) || REFUSED_DOWNLOAD.test(stderr)) return new Error(NEEDS_PRESETS)
    return new Error(oneLine(clipError(stderr)) || oneLine(clipError(messageIn(stdout))) || `${command} failed`)
  }
  if (exitCode !== 0 && !isFailureAnswered) throw failure()
  if (exitCode !== 0) {
    const answer = (() => {
      try {
        return JSON.parse(stdout) as unknown
      } catch {
        return undefined
      }
    })()
    if (!isRecord(answer) || !Array.isArray(answer.changes)) throw failure()
    return answer
  }
  try {
    return JSON.parse(stdout)
  } catch {
    // A warning or an update notice printed instead of JSON. Cleaned again once cut: the
    // cut may leave half an emoji
    throw new Error(`${command} gave no JSON: ${oneLine(oneLine(stdout).slice(0, 80)) || '(nothing)'}`)
  }
}

/** openspec's message in a JSON answer that failed: asked for JSON, it writes it there. */
const messageIn = (stdout: string): string => {
  try {
    const first = arrayAt(JSON.parse(stdout), 'status').find(isRecord)
    return typeof first?.message === 'string' ? first.message : ''
  } catch {
    return ''
  }
}

/** What the pane draws of a schema: its first documents, each named in a few words. */
const MAX_DOCUMENTS = 24
const isDocumentName = (name: string) => name.length <= 64 && isClearName(name)

/** At most `ERROR_MAX` characters of a failure's message, marked as cut. */
const ERROR_MAX = 2000
const clipError = (text: string) => (text.length > ERROR_MAX ? `${text.slice(0, ERROR_MAX)}…` : text)

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const arrayAt = (value: unknown, key: string): unknown[] => {
  const field = isRecord(value) ? value[key] : undefined
  return Array.isArray(field) ? field : []
}
const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((s): s is string => typeof s === 'string') : [])

// The answers are read defensively: a field missing or of another type in some openspec
// version reads as empty rather than breaking the whole module.

export const toListedChanges = (json: unknown): ListedChange[] => {
  // openspec names the store its answer comes from, if any
  const isInStore = isRecord(json) && isRecord(json.root) && typeof json.root.store_id === 'string'
  return arrayAt(json, 'changes')
    .filter(isRecord)
    .filter(one => typeof one.name === 'string')
    // A folder that only wraps other change folders: openspec lists it with its `nested`
    // ones and warns that it is not a change. It is left out, as no change of its own
    .filter(one => strings(one.nested).length === 0)
    .map(one => ({
      name: one.name as string,
      completedTasks: count(one.completedTasks),
      totalTasks: count(one.totalTasks),
      ...(typeof one.lastModified === 'string' ? { lastModified: one.lastModified } : {}),
      ...(isInStore ? { isInStore } : {}),
    }))
}

/** The files a change's status lists for its specs: those of the document named `specs`
 *  (the one archiving merges) or written under specs/, and any other document's found
 *  there. Of every document, the ones the pane does not draw included: the AI is given
 *  the files of them all. */
const specFilesOf = ({ changeRoot, artifactPaths }: Record<string, unknown>): string[] | undefined => {
  if (typeof changeRoot !== 'string' || !isRecord(artifactPaths)) return undefined
  // openspec resolves links in both: they compare with each other, not with the pane's paths
  const root = `${slashed(changeRoot)}/`
  const files = Object.entries(artifactPaths).flatMap(([name, paths]) => {
    if (!isRecord(paths)) return []
    const isSpecs = name === 'specs' || (typeof paths.outputPath === 'string' && isUnderSpecs(paths.outputPath))
    return strings(paths.existingOutputPaths)
      .map(slashed)
      .map(file => (file.startsWith(root) ? file.slice(root.length) : file))
      .filter(file => isSpecs || isUnderSpecs(file))
  })
  return [...new Set(files)]
}

/** A change's documents, each with its verdict and its files, in the order of the verdicts,
 *  which follow the schema. The pane draws the first ones of a name it can draw: the same
 *  ones are kept of both lists, and the others counted. One of those still unwritten is
 *  awaited as one drawn would be: no more once every document the apply step needs is
 *  written, unless it holds the change's specs. */
const documentsOf = (one: Record<string, unknown>): Pick<ChangeStatus, 'artifacts' | 'artifactPaths' | 'unshownDocuments'> => {
  const verdicts = new Map(
    arrayAt(one, 'artifacts')
      .filter(isRecord)
      .flatMap(a => (typeof a.id === 'string' ? [[a.id, typeof a.status === 'string' ? a.status : ''] as const] : [])),
  )
  const paths = new Map(
    Object.entries(isRecord(one.artifactPaths) ? one.artifactPaths : {}).map(([name, of]) => [
      name,
      {
        ...(isRecord(of) && typeof of.outputPath === 'string' ? { outputPath: of.outputPath } : {}),
        existingOutputPaths: strings(isRecord(of) ? of.existingOutputPaths : undefined),
      } as ChangeStatus['artifactPaths'][string],
    ]),
  )
  const names = [...new Set([...verdicts.keys(), ...paths.keys()])]
  // A document's name comes from the schema, which the repository may define: one holding a
  // control character or a path, or longer than a name, is no document the pane draws; and
  // a schema of more documents than a stepper holds is drawn up to them
  const drawn = new Set(names.filter(isDocumentName).slice(0, MAX_DOCUMENTS))
  const unshown = names.filter(name => !drawn.has(name))
  const isWritten = (name: string) => ['done', 'skipped'].includes(verdicts.get(name) ?? '') || (paths.get(name)?.existingOutputPaths ?? []).length > 0
  const needed = strings(one.applyRequires)
  const isApplicable = needed.length > 0 && needed.every(isWritten)
  const isPending = unshown.some(name => !isWritten(name) && (!isApplicable || paths.get(name)?.outputPath?.startsWith('specs/')))
  return {
    artifacts: [...verdicts].filter(([id]) => drawn.has(id)).map(([id, status]) => ({ id, status })),
    artifactPaths: Object.fromEntries([...paths].filter(([name]) => drawn.has(name))),
    ...(unshown.length > 0 ? { unshownDocuments: { count: unshown.length, isPending, written: needed.filter(name => !drawn.has(name) && isWritten(name)) } } : {}),
  }
}

export const toChangeStatuses = (json: unknown): ChangeStatus[] =>
  arrayAt(json, 'changes')
    .filter(isRecord)
    .filter(one => typeof one.changeName === 'string')
    .map(one => ({
      changeName: one.changeName as string,
      specFiles: specFilesOf(one),
      ...documentsOf(one),
      ...(Array.isArray(one.applyRequires) ? { applyRequires: strings(one.applyRequires) } : {}),
    }))

export const toListedSpecs = (json: unknown): ListedSpec[] =>
  arrayAt(json, 'specs')
    .filter(isRecord)
    .filter(one => typeof one.id === 'string')
    .map(one => ({ id: one.id as string, requirementCount: count(one.requirementCount) }))

/** The archived changes, the latest archived first. openspec sorts them by their files'
 *  last edit, which archiving keeps (and a clone resets): the date `openspec archive`
 *  puts first in the folder's name says when each was archived. Same date: openspec's
 *  order, and a name without a date after the dated ones. */
export const toArchivedNames = (json: unknown): string[] => {
  const names = arrayAt(json, 'changes')
    .filter(isRecord)
    .map(one => one.name)
    .filter((name): name is string => typeof name === 'string')
  const dateOf = (name: string) => /^\d{4}-\d{2}-\d{2}(?=-)/.exec(name)?.[0] ?? ''
  return names
    .map((name, i) => ({ name, i, date: dateOf(name) }))
    .sort((a, b) => (a.date === b.date ? a.i - b.i : a.date < b.date ? 1 : -1))
    .map(one => one.name)
}

export async function openspecList($: EngineInterface, cwd: string): Promise<ListedChange[]> {
  const json = await runJson($.process.run(['openspec', 'list', '--json'], { cwd, env: OPENSPEC_ENV, timeoutMs: OPENSPEC_TIMEOUT_MS }), 'openspec list')
  return toListedChanges(json)
}

/** Downloads the presets the module's config links: the same list, git allowed. */
export async function openspecDownload($: EngineInterface, cwd: string): Promise<void> {
  await runJson($.process.run(['openspec', 'list', '--json'], { cwd, env: OPENSPEC_ENV_DOWNLOADS, timeoutMs: DOWNLOAD_TIMEOUT_MS }), 'openspec list')
}

export async function openspecStatus($: EngineInterface, cwd: string): Promise<ChangeStatus[]> {
  const json = await runJson($.process.run(['openspec', 'status', '--all', '--json'], { cwd, env: OPENSPEC_ENV, timeoutMs: OPENSPEC_TIMEOUT_MS }), 'openspec status', true)
  return toChangeStatuses(json)
}

export async function openspecSpecs($: EngineInterface, cwd: string): Promise<ListedSpec[]> {
  const json = await runJson(
    $.process.run(['openspec', 'list', '--specs', '--sort', 'name', '--json'], { cwd, env: OPENSPEC_ENV, timeoutMs: OPENSPEC_TIMEOUT_MS }),
    'openspec list --specs',
  )
  return toListedSpecs(json)
}

export async function openspecArchived($: EngineInterface, cwd: string): Promise<string[]> {
  const json = await runJson($.process.run(['openspec', 'list', '--archived', '--json'], { cwd, env: OPENSPEC_ENV, timeoutMs: OPENSPEC_TIMEOUT_MS }), 'openspec list --archived')
  return toArchivedNames(json)
}
