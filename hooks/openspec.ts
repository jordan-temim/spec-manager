// The openspec commands the pane runs, and their JSON answers checked into typed values.
//
// Each command is written out in full: .github/commands-check.py reads them from the
// source and fails if one is missing from its list, runs without a timeout or with
// telemetry on.

import type { EngineInterface } from 'claude-code'

import { printable } from './format'
import { isPlainName } from './model'

/** Turns off openspec's telemetry and its update check, and on Windows the search for a
 *  program in the folder openspec runs in before the PATH: the repository could hold one
 *  named openspec. Added to the environment the engine gives, which keeps the PATH. */
export const OPENSPEC_ENV = { OPENSPEC_TELEMETRY: '0', DO_NOT_TRACK: '1', NoDefaultCurrentDirectoryInExePath: '1' } as const
/** A command that hangs is stopped: it would otherwise hold every refresh behind it. */
export const OPENSPEC_TIMEOUT_MS = 15000

/** A change as `openspec list` gives it. */
export type ListedChange = { name: string; completedTasks: number; totalTasks: number; lastModified?: string }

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
  // beginning only: openspec repeats values of the repository in it, which can be long,
  // and the message is drawn and tested at each drawing
  const failure = () => new Error(printable(clipError(stderr)).trim() || `${command} failed`)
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
    // A warning or an update notice printed instead of JSON
    throw new Error(`${command} gave no JSON: ${printable(stdout).trim().slice(0, 80) || '(nothing)'}`)
  }
}

/** What the pane draws of a schema: its first documents, each named in a few words. */
const MAX_DOCUMENTS = 24
const isDocumentName = (name: string) => name.length <= 64 && isPlainName(name)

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

export const toListedChanges = (json: unknown): ListedChange[] =>
  arrayAt(json, 'changes')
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
    }))

export const toChangeStatuses = (json: unknown): ChangeStatus[] =>
  arrayAt(json, 'changes')
    .filter(isRecord)
    .filter(one => typeof one.changeName === 'string')
    .map(one => ({
      changeName: one.changeName as string,
      // A document's name comes from the schema, which the repository may define: one
      // holding a control character or a path, or longer than a name, is no document the
      // pane draws; and a schema of more documents than a stepper holds is drawn up to them
      artifacts: arrayAt(one, 'artifacts')
        .filter(isRecord)
        .filter(a => typeof a.id === 'string' && isDocumentName(a.id))
        .slice(0, MAX_DOCUMENTS)
        .map(a => ({ id: a.id as string, status: typeof a.status === 'string' ? a.status : '' })),
      artifactPaths: Object.fromEntries(
        Object.entries(isRecord(one.artifactPaths) ? one.artifactPaths : {})
          .filter(([name]) => isDocumentName(name))
          .slice(0, MAX_DOCUMENTS)
          .map(([name, paths]) => [
          name,
          {
            ...(isRecord(paths) && typeof paths.outputPath === 'string' ? { outputPath: paths.outputPath } : {}),
            existingOutputPaths: strings(isRecord(paths) ? paths.existingOutputPaths : undefined),
          },
        ]),
      ),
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
