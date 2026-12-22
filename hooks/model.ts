// The pane's rules, from what OpenSpec says: each change's phase and steps, who takes the
// next step, the module summaries, the module names and what may be read. Pure, no `$`.

import type { Artifact, Change, ModuleData, ModuleSummary, Progress, Task } from '../types'

/** The `selected` value of the overview, and the `/spec-manager all` argument. */
export const ALL = 'all'

/** Whether an error means openspec itself could not be started (not on the PATH), as
 *  opposed to an error openspec answered. */
export const isNotInstalled = (error: string) =>
  // Node's spawn failing on a program whose name holds openspec, bash's and dash's "not
  // found", and Windows' "not recognized". The program's name is taken whole, then looked
  // into: a pattern around "openspec" inside it would backtrack over a long word
  [...error.matchAll(/\bspawn (\S+) ENOENT\b/gi)].some(spawn => /openspec/i.test(spawn[1]!)) ||
  /command not found|\bopenspec: not found|not recognized as an internal/i.test(error)

// ---------------------------------------------------------------------------------------
// Modules

/** A module's name: its path from the repository top, or the top folder's own name. */
export const moduleName = (base: string, path: string) =>
  path === base ? (base.split('/').pop() ?? base) : path.slice(base.length + 1)

/** The module actually shown: a lone module always, even one that appeared while the
 *  overview was selected; the overview when the selected module is gone. */
export const effectiveSelection = (selected: string | undefined, paths: string[]) =>
  paths.length === 1 ? paths[0] : selected !== ALL && !paths.includes(selected ?? '') ? ALL : selected

const normalizeArg = (arg: string) => arg.trim().replace(/\/+$/, '').toLowerCase()

/** Modules whose name contains the argument, whatever the case. */
export const partialMatches = (arg: string, paths: string[], base: string) => {
  const wanted = normalizeArg(arg)
  return paths.filter(p => moduleName(base, p).toLowerCase().includes(wanted))
}

/** The module `/spec-manager <arg>` asks for: by its name, by the end of its path, or by
 *  a fragment found in a single name. `ALL` for an empty argument or "all". */
export function resolveModule(arg: string, paths: string[], base: string): string | undefined {
  const wanted = normalizeArg(arg)
  if (wanted === '' || wanted === ALL) return ALL
  const partial = partialMatches(wanted, paths, base)
  return (
    paths.find(p => moduleName(base, p).toLowerCase() === wanted) ??
    paths.find(p => p.toLowerCase().endsWith(`/${wanted}`)) ??
    (partial.length === 1 ? partial[0] : undefined)
  )
}

export type ModuleMatch = { kind: 'found'; path: string } | { kind: 'several'; paths: string[] } | { kind: 'none' }

/** What `/spec-manager <arg>` finds: one module (or `ALL`), several, or none. */
export function matchModule(arg: string, paths: string[], base: string): ModuleMatch {
  const path = resolveModule(arg, paths, base)
  if (path !== undefined) return { kind: 'found', path }
  const several = partialMatches(arg, paths, base)
  return several.length > 1 ? { kind: 'several', paths: several } : { kind: 'none' }
}

// ---------------------------------------------------------------------------------------
// A change's planning documents, phase and steps

/**
 * A change's planning documents from `openspec status`: its own verdict per document when
 * it gives one (a skipped document counts as done), else whether the document's files
 * exist. Listed in the order of the verdicts, which follow the schema.
 */
export function artifactsFrom(status: {
  changeName?: string
  artifacts?: { id: string; status: string }[]
  artifactPaths?: Record<string, { outputPath?: string; existingOutputPaths?: string[] }>
  applyRequires?: string[]
}): Artifact[] {
  const specs = Object.entries(status.artifactPaths ?? {})
    .filter(([, paths]) => paths.outputPath?.startsWith('specs/'))
    .map(([name]) => name)
  return leftOut(artifactsByVerdict(status), status.applyRequires, specs)
}

/** A document the apply step does not need (design.md in spec-driven: "create only if
 *  any apply"), still unwritten once every one it does need is: left out, not awaited.
 *  OpenSpec lets such a change be applied, so planning is over. Not the change's specs
 *  (`specs`): OpenSpec still asks for them, and a change without one fails to validate,
 *  unless it says `skip_specs`, which `status` reports itself. */
function leftOut(artifacts: Artifact[], applyRequires: string[] | undefined, specs: string[]): Artifact[] {
  if (!applyRequires || applyRequires.length === 0) return artifacts
  const isDone = (name: string) => artifacts.some(a => a.name === name && a.isDone)
  if (!applyRequires.every(isDone)) return artifacts
  return artifacts.map(a => (a.isDone || specs.includes(a.name) ? a : { name: a.name, isDone: true, isSkipped: true }))
}

function artifactsByVerdict(status: Parameters<typeof artifactsFrom>[0]): Artifact[] {
  const verdicts = new Map((Array.isArray(status.artifacts) ? status.artifacts : []).map(a => [a.id, a.status]))
  const paths = new Map(Object.entries(status.artifactPaths ?? {}))
  const names = [...new Set([...verdicts.keys(), ...paths.keys()])]
  return names.map(name => {
    const verdict = verdicts.get(name)
    if (verdict === 'skipped') return { name, isDone: true, isSkipped: true }
    if (verdict === 'done') return { name, isDone: true }
    return { name, isDone: (paths.get(name)?.existingOutputPaths ?? []).length > 0 }
  })
}

/** Without an answer from `openspec status`: the spec-driven documents, each done when
 *  its file is in the change's folder. As in that schema, applying needs tasks.md alone. */
export function artifactsFromFiles(fileNames: string[], specDirs: string[]): Artifact[] {
  return leftOut(
    [
      { name: 'proposal', isDone: fileNames.includes('proposal.md') },
      { name: 'specs', isDone: specDirs.length > 0 },
      { name: 'design', isDone: fileNames.includes('design.md') },
      { name: 'tasks', isDone: fileNames.includes('tasks.md') },
    ],
    ['tasks'],
    ['specs'],
  )
}

/**
 * The phase of a change and who takes the next step, from its files alone.
 * OpenSpec records neither reviews nor who does a task: once tasks are being checked,
 * the AI is building.
 */
export function nextStep(artifacts: Artifact[], tasks: Progress, open: Task[]): Pick<Change, 'phase' | 'turn' | 'aiNext'> {
  const missing = artifacts.find(a => !a.isDone)
  if (missing) return { phase: 'planning', turn: 'ai', aiNext: { id: '', text: `write ${missing.name}` } }
  if (tasks.total > 0 && tasks.done === tasks.total) return { phase: 'ready', turn: 'you' }
  // /openspec-propose writes every document in one go, then stops for a review
  if (tasks.done === 0) return { phase: 'review', turn: 'you' }
  return { phase: 'implementing', turn: 'ai', aiNext: open[0] }
}

export type StepState = 'done' | 'current' | 'todo'
export type Step = { name: string; state: StepState; isSkipped?: boolean }

/** The whole cycle in OpenSpec's words: the planning documents, then apply and archive. */
export function steps(change: Change): Step[] {
  const all = [
    ...change.artifacts.map(a => ({ name: a.name, isDone: a.isDone, isSkipped: a.isSkipped })),
    { name: 'apply', isDone: change.phase === 'ready', isSkipped: undefined },
    { name: 'archive', isDone: false, isSkipped: undefined },
  ]
  const current = all.findIndex(s => !s.isDone)
  return all.map((s, i) => ({
    name: s.name,
    state: s.isDone ? 'done' : i === current ? 'current' : 'todo',
    ...(s.isSkipped ? { isSkipped: true } : {}),
  }))
}

/** Share of tasks checked, rounded down: 100% only once every task is checked. */
export const percentDone = ({ done, total }: Progress) => (total > 0 ? Math.floor((done / total) * 100) : 0)

/** Counts of changes waiting on you and on the AI. */
export const countTurns = (changes: Pick<Change, 'turn'>[]) => {
  const youCount = changes.filter(c => c.turn === 'you').length
  return { youCount, aiCount: changes.length - youCount }
}

/** A module as the overview shows it. */
export function summarizeModule(base: string, data: ModuleData): ModuleSummary {
  return {
    name: moduleName(base, data.path),
    path: data.path,
    changeCount: data.changes.length,
    ...countTurns(data.changes),
    changeLines: data.changes.map(change => {
      const stepper = steps(change)
      return { name: change.name, step: stepper.findIndex(s => s.state === 'current'), steps: stepper.length, turn: change.turn }
    }),
    lastModified: data.changes.map(c => c.lastModified ?? '').sort().pop() || undefined,
    ...(data.error ? { error: data.error } : {}),
  }
}

// ---------------------------------------------------------------------------------------
// Paths: what may be read, and how a spec is named

/** A name usable as one folder, of a change or a module: never empty, `.`, `..`, nor
 *  holding a separator that would make it a path, nor a control character or a
 *  bidirectional override: drawn, those would break or disguise the pane. */
export const isPlainName = (name: unknown): name is string =>
  typeof name === 'string' && name !== '' && name !== '.' && name !== '..' && !/[/\\\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(name)

/** A document the pane may read: a .md file inside the change's own folder, with no
 *  empty, `.` or `..` part in its path that could lead out of it. */
export const isDocOf = (file: string, changeRoot: string) =>
  file.startsWith(`${changeRoot}/`) &&
  file.endsWith('.md') &&
  !file
    .slice(changeRoot.length + 1)
    .split('/')
    .some(part => part === '' || part === '.' || part === '..')

/** A spec's capability name: the folders between the last `/specs/` and `/spec.md`.
 *  Read from the end, so a path resolved through a symlink or written relative works. */
export const specName = (file: string) => {
  const path = `/${file.replace(/\\/g, '/')}`
  const at = path.lastIndexOf('/specs/')
  if (at < 0) return path.replace(/\/spec\.md$/, '').split('/').pop() ?? ''
  return path.slice(at + '/specs/'.length).replace(/\/spec\.md$/, '')
}
