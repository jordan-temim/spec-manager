// A fake repository for the tests: the engine calls the plugin makes (files, openspec,
// session, pane) answered from a plain description, and recorded so a test can check
// what was listed, read and run.
//
// The name holds `.test.` so .github/commands-check.py reads it as a test file, and does
// not end in `.test.ts` so the test runner does not run it on its own.

import { mock, test } from 'claude-code/testing'

/** The engine a test drives, and the `on` that registers the answers to its calls. */
type TestBody = Extract<Parameters<typeof test>[1], (...args: any) => any>
export type TestEngine = Parameters<TestBody>[0]
export type On = Parameters<TestBody>[1]

export type FakeEntry = { name: string; kind: 'dir' | 'file'; isLink?: boolean; mtimeMs?: number }

/** Each folder's entries, by path. A bare name is a plain folder. */
export type FakeTree = Record<string, (string | FakeEntry)[]>

export const dir = (name: string, extra: Partial<FakeEntry> = {}): FakeEntry => ({ name, kind: 'dir', ...extra })
export const file = (name: string, extra: Partial<FakeEntry> = {}): FakeEntry => ({ name, kind: 'file', ...extra })

/** An openspec run, as the fake sees it. */
export type OpenspecCall = {
  /** `list`, `status`, `specs` (list --specs) or `archived` (list --archived). */
  command: 'list' | 'status' | 'specs' | 'archived'
  cwd: string
  argv: string[]
}

/** The options a run was started with. */
export type RunInit = { cwd?: string; env?: Record<string, string>; timeoutMs?: number }

type RunResult = { exitCode: number; stdout: string; stderr: string; isStdoutTruncated: boolean; isStderrTruncated: boolean }
/** What a fake openspec run answers: a result, or a refusal (the program not started). */
export type RunAnswer = { value: RunResult } | { deny: string }

/** A run that printed `stdout` (a string as is, anything else as JSON). */
export const ran = (stdout: unknown, { exitCode = 0, stderr = '' }: { exitCode?: number; stderr?: string } = {}): RunAnswer => ({
  value: { exitCode, stdout: typeof stdout === 'string' ? stdout : JSON.stringify(stdout), stderr, isStdoutTruncated: false, isStderrTruncated: false },
})
/** A run that failed with openspec's message. */
export const failed = (stderr: string): RunAnswer => ran('', { exitCode: 1, stderr })
/** An engine call the host refuses. */
export type Refusal = { deny: string }

/** A program that could not be started. */
export const refused = (message: string): RunAnswer => ({ deny: message })
/** A run that never ends, for a test that holds openspec. */
export const never = (): Promise<RunAnswer> => new Promise(() => {})

/** What every openspec command answers unless the test says otherwise: nothing. */
export const NOTHING = { changes: [], specs: [] }

export type FakeRepoOptions = {
  /** The session's folder; a function to change it during the test, or to refuse it. */
  cwd?: string | (() => string | Refusal)
  /** The session's id, when the test runs several sessions. */
  sessionId?: () => string
  /** The folders; a function when the test changes them. */
  tree: FakeTree | (() => FakeTree)
  /** Which paths exist, or a refusal to look. By default: a folder of the tree, or an entry
   *  of one. */
  exists?: (path: string) => boolean | Refusal
  /** Contents of the files the plugin may read; any other read fails. */
  files?: Record<string, string> | ((path: string) => string | undefined)
  /** openspec's answers. By default every command answers `NOTHING`. */
  openspec?: (call: OpenspecCall) => RunAnswer | Promise<RunAnswer>
  /** Runs before each listing answers, to hold or count it. */
  beforeList?: (path: string) => void | Promise<void>
  /** Runs each time the pane is opened, with the pane's id. Returning a refusal refuses
   *  the opening; returning `{ isPlaced: false, reason }` opens it undrawn, as a host with
   *  no surface attached does. */
  onOpen?: (paneId: string) => void | Refusal | { isPlaced: false; reason: string }
  /** Whether the pane, once opened, is the one shown or a tab behind another. Given, the
   *  pane list answers it from the openings, as the engine's record does. */
  isPaneShown?: boolean
  /** While it answers true, the engine refuses every new timer. The refusal is counted,
   *  and the plugin still gets a handle back, a timer that never ticks. */
  refuseTimers?: () => boolean
}

/** The four runs of the plugin, written out whole: any other argv, a flag missing (no
 *  `--json`), one too many, another verb, is no run the plugin makes. Keyed by the argv
 *  as JSON, so each argument must match on its own: one that holds two, `'list --json'`,
 *  is refused, as openspec would refuse it. */
const RUNS = new Map<string, OpenspecCall['command']>([
  [JSON.stringify(['openspec', 'list', '--json']), 'list'],
  [JSON.stringify(['openspec', 'list', '--specs', '--sort', 'name', '--json']), 'specs'],
  [JSON.stringify(['openspec', 'list', '--archived', '--json']), 'archived'],
  [JSON.stringify(['openspec', 'status', '--all', '--json']), 'status'],
])
export const commandOf = (argv: string[]): OpenspecCall['command'] | undefined => RUNS.get(JSON.stringify(argv))

/** Answers the engine calls the plugin makes, and records them. */
export function fakeRepo(on: On, options: FakeRepoOptions) {
  const lists: string[] = []
  const reads: string[] = []
  const runs: { argv: string[]; cwd: string }[] = []
  /** Programs other than openspec, and openspec runs the plugin never makes: refused,
   *  and kept for the test to check. */
  const unexpected: string[][] = []
  /** The panes placed, by id; a refused opening is not one. */
  const opened: string[] = []
  /** Every pane open, placed or waiting undrawn, by id: whether it is placed, as its last
   *  opening answered. What the pane list answers from */
  const open = new Map<string, boolean>()
  const treeNow = () => (typeof options.tree === 'function' ? options.tree() : options.tree)
  // An openspec/ folder the tree does not describe is one `openspec init` made: a
  // changes/ folder in it. A changes/ folder it does not describe holds the change folders
  // it does. A test that needs either otherwise describes it
  const changesIn = (path: string) => Object.keys(treeNow()).filter(key => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/')).map(key => key.slice(path.length + 1))
  const listedAs = (path: string) => treeNow()[path] ?? (path.endsWith('/openspec') ? ['changes'] : path.endsWith('/openspec/changes') ? changesIn(path) : [])
  const entriesOf = (path: string) => listedAs(path).map(entry => (typeof entry === 'string' ? dir(entry) : entry))
  const isInTree = (path: string) => {
    const parent = path.slice(0, path.lastIndexOf('/'))
    return path in treeNow() || entriesOf(parent).some(entry => entry.name === path.slice(parent.length + 1))
  }
  const contentOf = (path: string) => (typeof options.files === 'function' ? options.files(path) : options.files?.[path])
  const cwd = () => (typeof options.cwd === 'function' ? options.cwd() : (options.cwd ?? '/repo'))
  /** Every program the plugin started, in order, with its options. */
  const started: { argv: string[]; init?: RunInit }[] = []

  // The clock, its new timers refused while the test says so
  const refuse = options.refuseTimers
  const clockOn: On = refuse
    ? (((event: string, ...rest: any[]) => {
        if (event !== 'clock.every') return (on as any)(event, ...rest)
        const handler = rest.pop()
        return (on as any)(event, ...rest, (...args: any[]) => (refuse() ? { deny: 'no timer left' } : handler(...args)))
      }) as On)
    : on
  const clock = mock.clock(clockOn)
  mock.store(on)
  if (options.sessionId) {
    const id = options.sessionId
    on('session.id', () => ({ value: id() }))
  }
  on('session.cwd', () => {
    const answer = cwd()
    return typeof answer === 'string' ? { value: answer } : answer
  })
  on('fs.exists', (_: unknown, e: { path: string }) => {
    const answer = (options.exists ?? isInTree)(e.path)
    return typeof answer === 'boolean' ? { value: answer } : answer
  })
  // As the engine lists: a link is of kind `other`, and only a file has a modification
  // time, 0 for a folder or a link
  const listing = (path: string) => ({
    value: entriesOf(path).map(({ name, kind, isLink = false, mtimeMs = 0 }) => ({ name, kind: isLink ? ('other' as const) : kind, size: 0, mtimeMs: kind === 'file' && !isLink ? mtimeMs : 0, isLink })),
  })
  on('fs.list', (_: unknown, e: { path: string }) => {
    lists.push(e.path)
    // Answered in the same turn unless the test holds listings: timing-sensitive tests
    // depend on it
    const { beforeList } = options
    if (!beforeList) return listing(e.path)
    return Promise.resolve(beforeList(e.path)).then(() => listing(e.path))
  })
  on('fs.read', (_: unknown, e: { path: string }) => {
    reads.push(e.path)
    const content = contentOf(e.path)
    return content === undefined ? { deny: 'ENOENT' } : { value: content }
  })
  on('process.run', (_: unknown, e: { argv: readonly string[]; init?: RunInit }) => {
    const argv = [...e.argv]
    started.push({ argv, init: e.init })
    if (argv[0] !== 'openspec') {
      unexpected.push(argv)
      return refused(`not openspec: ${argv.join(' ')}`)
    }
    const command = commandOf(argv)
    if (!command) {
      unexpected.push(argv)
      return refused(`not a run of the plugin: ${argv.join(' ')}`)
    }
    const call = { command, cwd: e.init?.cwd ?? '', argv }
    runs.push({ argv, cwd: call.cwd })
    return options.openspec ? options.openspec(call) : ran(NOTHING)
  })
  on('command.register', () => ({ value: { command: 'spec-manager' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('ui.open', (_: unknown, e: { id: string }) => {
    const answer = options.onOpen?.(e.id)
    if (answer && 'deny' in answer) return answer
    const isPlaced = answer?.isPlaced !== false
    open.set(e.id, isPlaced)
    // Only a pane placed is one `opened` counts: one waiting undrawn was opened, not placed
    if (isPlaced) opened.push(e.id)
    return { value: answer ?? { isPlaced: true } }
  })
  if (options.isPaneShown !== undefined) {
    const isShown = options.isPaneShown
    on('ui.panes', () => ({ value: [...open].map(([id, isPlaced]) => ({ id, title: 'Spec Manager', isShown: isShown && isPlaced, isFocused: false, isPlaced })) }))
  }
  return { clock, lists, reads, runs, unexpected, started, opened }
}

type Surface = 'terminal' | 'desktop'

/** Starts a session, as the host does when a conversation opens. */
export const startSession = ($: TestEngine, cwd = '/repo', surface: Surface = 'desktop') => $.session.start({ cwd, surface, isInteractive: true })

/** Runs `/spec-manager <args>` from the prompt. */
export const runCommand = ($: TestEngine, args = '') =>
  $.command.run({ command: 'spec-manager', args, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })

export const PANE = { component: 'Pane', requestId: 'spec-manager' } as const
export const paneProps = (bodyColumns = 60) =>
  ({ title: 'Spec Manager', isFocused: false, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} }) as const

/** Draws the pane on a surface; unmount it once done. */
export const mountPane = ($: TestEngine, { surface = 'desktop', bodyColumns = 60 }: { surface?: Surface; bodyColumns?: number } = {}) =>
  $.ui.mount({ plugin: 'spec-manager', surface, ...PANE, props: paneProps(bodyColumns) })

/** A promise, and the function that settles it. */
export const deferred = () => {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>(settle => (resolve = settle))
  return { promise, resolve }
}
