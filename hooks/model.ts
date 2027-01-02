// The pane's rules, from what OpenSpec says: each change's phase and steps, who takes the
// next step, the module summaries, the module names, what may be read and how much of it is
// kept. Pure, no `$`.

import { LINES_DRAWN, LIST_KEPT, NUM_KEPT, SPEC_DEPTH, TEXT_KEPT } from './config'
import { cutText, hasBlankEdge, oneLine } from './format'
import type { Artifact, Change, ModuleData, ModuleSummary, Progress, Task, UnshownSpecs } from '../types'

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

/** The names of several modules, each of which opens its own: a top folder and a folder in
 *  it may share theirs (`app`, `app/app`), then told apart from the folder above. */
export const namesOf = (base: string, paths: string[]) => {
  const names = paths.map(path => moduleName(base, path))
  if (new Set(names).size === names.length) return names
  const above = base.split('/').slice(0, -2).join('/')
  return paths.map(path => path.slice(above.length + 1))
}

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

/** `others`: modules the same words could also name. The one found is shown, but the words
 *  are not taken as leave to download anything for it. */
export type ModuleMatch = { kind: 'found'; path: string; others: string[] } | { kind: 'several'; paths: string[] } | { kind: 'none' }

/** What `/spec-manager <arg>` finds: one module (or `ALL`, for an empty argument or "all"),
 *  several, or none. By its name, else by the end of its path, else by a fragment; the
 *  case as typed first. Two modules alike are both named, never the first one found: the
 *  repository chooses its folders, and the order they are found in. */
export function matchModule(arg: string, paths: string[], base: string): ModuleMatch {
  const wanted = normalizeArg(arg)
  if (wanted === '' || wanted === ALL) return { kind: 'found', path: ALL, others: [] }
  const typed = arg.trim().replace(/\/+$/, '')
  const named = paths.filter(p => moduleName(base, p).toLowerCase() === wanted)
  const ending = paths.filter(p => p.toLowerCase().endsWith(`/${wanted}`))
  const alike = [...new Set([...named, ...ending])]
  const ways = [named.filter(p => moduleName(base, p) === typed), named, ending.filter(p => p.endsWith(`/${typed}`)), ending, partialMatches(arg, paths, base)]
  const found = ways.find(way => way.length > 0)
  if (!found) return { kind: 'none' }
  const [path] = found
  return found.length === 1 ? { kind: 'found', path: path!, others: alike.filter(p => p !== path) } : { kind: 'several', paths: found }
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
  unshownDocuments?: { written: string[] }
}): Artifact[] {
  const specs = Object.entries(status.artifactPaths ?? {})
    .filter(([, paths]) => paths.outputPath?.startsWith('specs/'))
    .map(([name]) => name)
  return leftOut(artifactsByVerdict(status), status.applyRequires, specs, status.unshownDocuments?.written)
}

/** A document the apply step does not need (design.md in spec-driven: "create only if
 *  any apply"), still unwritten once every one it does need is: left out, not awaited.
 *  OpenSpec lets such a change be applied, so planning is over. Not the change's specs
 *  (`specs`): OpenSpec still asks for them, and a change without one fails to validate,
 *  unless it says `skip_specs`, which `status` reports itself. `written`: documents not in
 *  `artifacts` that are written. */
function leftOut(artifacts: Artifact[], applyRequires: string[] | undefined, specs: string[], written: string[] = []): Artifact[] {
  if (!applyRequires || applyRequires.length === 0) return artifacts
  const isDone = (name: string) => written.includes(name) || artifacts.some(a => a.name === name && a.isDone)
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
    // Every document drawn is written, and the change still in planning: one not drawn is awaited
    ...(change.phase === 'planning' && change.artifacts.every(a => a.isDone) ? [{ name: '…', isDone: false, isSkipped: undefined }] : []),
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

/** The same over a whole module, the changes left out of its list included. */
export const moduleTurns = ({ changes, changesLeftOut }: ModuleData) => {
  const { youCount, aiCount } = countTurns(changes)
  return { youCount: youCount + (changesLeftOut?.youCount ?? 0), aiCount: aiCount + (changesLeftOut?.aiCount ?? 0) }
}

/** The modules as the overview shows them, with at most `LINES_DRAWN` change lines in all. */
export function summarizeModules(base: string, all: ModuleData[]): ModuleSummary[] {
  const lines = shares(all.map(data => data.changes.length), LINES_DRAWN)
  return all.map((data, i) => summarizeModule(base, data, lines[i]))
}

/** A module as the overview shows it, with at most `lines` change lines. */
function summarizeModule(base: string, data: ModuleData, lines?: number): ModuleSummary {
  const turns = moduleTurns(data)
  return {
    name: oneLine(moduleName(base, data.path)),
    path: data.path,
    changeCount: turns.youCount + turns.aiCount,
    ...turns,
    changeLines: data.changes.slice(0, lines).map(change => {
      const stepper = steps(change)
      return { name: change.name, step: stepper.findIndex(s => s.state === 'current'), steps: stepper.length, turn: change.turn }
    }),
    lastModified: data.changes.map(c => c.lastModified ?? '').sort().pop() || undefined,
    ...(data.unshownChanges ? { unshownChanges: data.unshownChanges } : {}),
    ...(data.error ? { error: data.error } : {}),
  }
}

// ---------------------------------------------------------------------------------------
// Limits: how much of a module is kept and drawn (config.ts)

/** What each size gets of `room`: all of it while they fit together. Past that, the
 *  smaller ones are still served whole and the largest share what is left evenly, so one
 *  oversized change never empties the others. */
export function shares(sizes: number[], room: number): number[] {
  const given = sizes.map(() => 0)
  const smallestFirst = sizes.map((_, i) => i).sort((a, b) => sizes[a]! - sizes[b]!)
  let left = Math.max(0, room)
  smallestFirst.forEach((i, served) => {
    given[i] = Math.min(sizes[i]!, Math.floor(left / (sizes.length - served)))
    left -= given[i]!
  })
  return given
}

/** The characters a value takes in the state, with the comma after it. */
const jsonSize = (value: unknown) => JSON.stringify(value).length + 1

const cut = (text: string) => cutText(text, TEXT_KEPT)
const cutTask = <T extends Task>(task: T): T => ({ ...task, id: cut(task.id), text: cut(task.text) })

/** The first items that fit together in `room` characters. */
function firstItems<T>(items: T[], room: number): { kept: T[]; size: number } {
  const kept: T[] = []
  let size = 0
  for (const item of items) {
    const itemSize = jsonSize(item)
    if (size + itemSize > room) break
    size += itemSize
    kept.push(item)
  }
  return { kept, size }
}

/**
 * A change cut to the limits: each text, each list, then `chars` characters in all. The
 * tasks, by far the most numerous, are served last: the digest and the sections' headings
 * are only cut once no task is left.
 */
export function cutChange(change: Change, chars: number): Change {
  const { digest, sections } = change
  const bare: Change = {
    ...change,
    sections: [],
    digest: { ...digest, ...(digest.why ? { why: cut(digest.why) } : {}), specs: [], decisions: [], openQuestions: [] },
    ...(change.aiNext ? { aiNext: cutTask(change.aiNext) } : {}),
  }
  let left = chars - jsonSize(bare)
  const leftOut = { sections: 0, specs: 0, decisions: 0, openQuestions: 0, ...change.leftOut }
  const keep = <T>(name: keyof typeof leftOut, items: T[], cutItem: (item: T) => T): T[] => {
    const { kept, size } = firstItems(items.slice(0, LIST_KEPT).map(cutItem), left)
    left -= size
    leftOut[name] += items.length - kept.length
    return kept
  }
  const specs = keep('specs', digest.specs, spec => spec)
  const decisions = keep('decisions', digest.decisions, cut)
  const openQuestions = keep('openQuestions', digest.openQuestions, cut)
  const headings = keep('sections', sections, section => ({ ...section, num: cutText(section.num, NUM_KEPT), title: cut(section.title), tasks: [] }))
  const tasks = headings.map((_, i) => sections[i]!.tasks.slice(0, LIST_KEPT).map(cutTask))
  const rooms = shares(tasks.map(list => list.reduce((size, task) => size + jsonSize(task), 0)), left)
  return {
    ...bare,
    sections: headings.map((heading, i) => ({ ...heading, tasks: firstItems(tasks[i]!, rooms[i]!).kept })),
    digest: { ...bare.digest, specs, decisions, openQuestions },
    ...(Object.values(leftOut).some(n => n > 0) ? { leftOut } : {}),
  }
}

/** A module's changes cut to take `chars` characters together: the longest ones are cut,
 *  the others stay whole. */
export function cutChanges(changes: Change[], chars: number): Change[] {
  const sizes = changes.map(jsonSize)
  const rooms = shares(sizes, chars)
  return changes.map((change, i) => (sizes[i]! > rooms[i]! ? cutChange(change, rooms[i]!) : change))
}

// ---------------------------------------------------------------------------------------
// Paths: what may be read, and how a spec is named

/** A name usable as one folder, of a change or a module: never empty, `.`, `..`, nor
 *  holding a separator that would make it a path, nor a control character, a line break,
 *  a bidirectional override or half an emoji: drawn, those would break or disguise the
 *  pane. */
export const isPlainName = (name: unknown): name is string =>
  typeof name === 'string' && name !== '' && name !== '.' && name !== '..' && !/[/\\\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069\ud800-\udfff]/u.test(name)

/** Characters with no shape of their own, or that of a plain space, which make two names
 *  look the same. */
const SHAPELESS = /[\p{DI}\p{Cf}\u2800]|[^\S \u3000]/u
/** Those a name does need: what shapes an emoji (never one already drawn as such)
 *  or a keycap, and the joiners between letters of a script written with them (Persian,
 *  Hindi): between any others they show nothing. */
const SHAPING = (() => {
  const joining = ['Arabic', 'Syriac', 'Mongolian', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Khmer', 'Myanmar']
  const letter = `[${joining.map(script => String.raw`\p{Script=${script}}`).join('')}]`
  const picture = String.raw`[\p{Extended_Pictographic}\p{Emoji_Modifier}]`
  return new RegExp(String.raw`(?<=(?!\p{Emoji_Presentation})\p{Extended_Pictographic})\ufe0f|(?<=[0-9#*])\ufe0f(?=\u20e3)|(?<=${picture}\ufe0f?)\u200d(?=\p{Extended_Pictographic})|(?<=${letter})[\u200c\u200d](?=${letter})`, 'gu')
})()

/** A plain name that reads as what it is: no character that cannot be seen, and no blank
 *  around it. A change, one of its specs or a document of any other name is counted, never
 *  named: it could pass for another one. */
export const isClearName = (name: unknown): name is string => isPlainName(name) && !SHAPELESS.test(name.replace(SHAPING, '')) && !hasBlankEdge(name)

/** A document the pane may read: a .md file inside the change's own folder, with no
 *  empty, `.` or `..` part in its path that could lead out of it. */
export const isDocOf = (file: string, changeRoot: string) =>
  file.startsWith(`${changeRoot}/`) &&
  file.endsWith('.md') &&
  !file
    .slice(changeRoot.length + 1)
    .split('/')
    .some(part => part === '' || part === '.' || part === '..')

/** A spec's capability name: the folders between the change's specs/ and `/spec.md`, a
 *  folder itself named `specs` included. */
export const specName = (file: string, changeRoot: string) => file.slice(`${changeRoot}/specs/`.length).replace(/\/spec\.md$/, '')

/** Whether a path in a change's folder, or the pattern a schema writes a document to, is
 *  under the change's specs/. `./specs/` too, as OpenSpec reads it, and in any case: where
 *  the file system ignores it, `Specs/` is the same folder. */
export const isUnderSpecs = (path: string) => /^(?:\.?\/)*specs\//i.test(path.replace(/\\/g, '/'))

/** An entry under a change's specs/ that is no spec the pane lists, by its path in the
 *  change's folder: a file, or a folder or a link not gone into. */
export type PassedOver = { path: string; isFile: boolean }

/** What the specs listed (`shown`, by their paths in the change's folder) leave out: the
 *  folders and links passed over, and the files. Of the files passed over, the .md ones,
 *  and every one openspec lists (`listed`), wherever the schema has it written; without
 *  openspec's word, every one of them. A file in a folder counted is not counted again. */
export function unshownSpecs(passed: PassedOver[], shown: string[], listed?: string[]): UnshownSpecs {
  const folders = new Set(passed.filter(one => !one.isFile).map(one => one.path))
  const shownFiles = new Set(shown)
  // No folder passed over is deeper than one level below the last one read
  const isCounted = (file: string) => {
    const parts = file.split('/', SPEC_DEPTH + 2)
    return parts.some((_, i) => folders.has(parts.slice(0, i + 1).join('/')))
  }
  const files = new Set([
    ...passed.filter(one => one.isFile && (!listed || /\.md$/i.test(one.path))).map(one => one.path),
    ...(listed ?? []).filter(file => !shownFiles.has(file) && !isCounted(file)),
  ])
  return { folders: folders.size, files: files.size }
}
