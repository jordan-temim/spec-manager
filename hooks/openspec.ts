// The openspec commands the pane runs, and their JSON answers checked into typed values.
//
// Each command is written out in full: .github/commands-check.py reads them from the
// source and fails if one is missing from its list, runs without a timeout or with
// telemetry on.

import type { EngineInterface } from 'claude-code'

/** Turns off openspec's telemetry and its update check. Added to the environment the
 *  engine gives, which keeps the PATH. */
export const OPENSPEC_ENV = { OPENSPEC_TELEMETRY: '0', DO_NOT_TRACK: '1' } as const
/** A command that hangs is stopped: it would otherwise hold every refresh behind it. */
export const OPENSPEC_TIMEOUT_MS = 15000

/** A change as `openspec list` gives it. */
export type ListedChange = { name: string; completedTasks: number; totalTasks: number; lastModified?: string }

/** A change as `openspec status` gives it: its verdict per document, and the files found
 *  for each. */
export type ChangeStatus = {
  changeName: string
  artifacts: { id: string; status: string }[]
  artifactPaths: Record<string, { existingOutputPaths: string[] }>
}

/** A main spec as `openspec list --specs` gives it. */
export type ListedSpec = { id: string; requirementCount: number }

export type Run = { exitCode: number; stdout: string; stderr: string }

/** The JSON a command printed. Throws with openspec's own message when it fails. */
export async function runJson(run: Promise<Run>, command: string): Promise<unknown> {
  const { exitCode, stdout, stderr } = await run
  if (exitCode !== 0) throw new Error(stderr.trim() || `${command} failed`)
  try {
    return JSON.parse(stdout)
  } catch {
    // A warning or an update notice printed instead of JSON
    throw new Error(`${command} gave no JSON: ${stdout.trim().slice(0, 80) || '(nothing)'}`)
  }
}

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
      artifacts: arrayAt(one, 'artifacts')
        .filter(isRecord)
        .filter(a => typeof a.id === 'string')
        .map(a => ({ id: a.id as string, status: typeof a.status === 'string' ? a.status : '' })),
      artifactPaths: Object.fromEntries(
        Object.entries(isRecord(one.artifactPaths) ? one.artifactPaths : {}).map(([name, paths]) => [
          name,
          { existingOutputPaths: strings(isRecord(paths) ? paths.existingOutputPaths : undefined) },
        ]),
      ),
    }))

export const toListedSpecs = (json: unknown): ListedSpec[] =>
  arrayAt(json, 'specs')
    .filter(isRecord)
    .filter(one => typeof one.id === 'string')
    .map(one => ({ id: one.id as string, requirementCount: count(one.requirementCount) }))

export const toArchivedNames = (json: unknown): string[] =>
  arrayAt(json, 'changes')
    .filter(isRecord)
    .map(one => one.name)
    .filter((name): name is string => typeof name === 'string')

export async function openspecList($: EngineInterface, cwd: string): Promise<ListedChange[]> {
  const json = await runJson($.process.run(['openspec', 'list', '--json'], { cwd, env: OPENSPEC_ENV, timeoutMs: OPENSPEC_TIMEOUT_MS }), 'openspec list')
  return toListedChanges(json)
}

export async function openspecStatus($: EngineInterface, cwd: string): Promise<ChangeStatus[]> {
  const json = await runJson($.process.run(['openspec', 'status', '--all', '--json'], { cwd, env: OPENSPEC_ENV, timeoutMs: OPENSPEC_TIMEOUT_MS }), 'openspec status')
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
