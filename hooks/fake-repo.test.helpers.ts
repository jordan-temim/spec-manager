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
  /** Which paths exist. By default: a folder of the tree, or an entry of one. */
  exists?: (path: string) => boolean
  /** Contents of the files the plugin may read; any other read fails. */
  files?: Record<string, string> | ((path: string) => string | undefined)
  /** openspec's answers. By default every command answers `NOTHING`. */
  openspec?: (call: OpenspecCall) => RunAnswer | Promise<RunAnswer>
  /** Runs before each listing answers, to hold or count it. */
  beforeList?: (path: string) => void | Promise<void>
  /** Runs each time the pane is opened, with the pane's id. Returning a refusal refuses
   *  the opening, as a host with no surface to place the pane on does. */
  onOpen?: (paneId: string) => void | Refusal
}

const commandOf = (argv: string[]): OpenspecCall['command'] =>
  argv.includes('--specs') ? 'specs' : argv.includes('--archived') ? 'archived' : argv[1] === 'status' ? 'status' : 'list'

/** Answers the engine calls the plugin makes, and records them. */
export function fakeRepo(on: On, options: FakeRepoOptions) {
  const lists: string[] = []
  const reads: string[] = []
  const runs: { argv: string[]; cwd: string }[] = []
  /** Programs other than openspec: refused, and kept for the test to check. */
  const unexpected: string[][] = []
  /** The panes placed, by id; a refused opening is not one. */
  const opened: string[] = []
  const treeNow = () => (typeof options.tree === 'function' ? options.tree() : options.tree)
  const entriesOf = (path: string) => (treeNow()[path] ?? []).map(entry => (typeof entry === 'string' ? dir(entry) : entry))
  const isInTree = (path: string) => {
    const parent = path.slice(0, path.lastIndexOf('/'))
    return path in treeNow() || entriesOf(parent).some(entry => entry.name === path.slice(parent.length + 1))
  }
  const contentOf = (path: string) => (typeof options.files === 'function' ? options.files(path) : options.files?.[path])
  const cwd = () => (typeof options.cwd === 'function' ? options.cwd() : (options.cwd ?? '/repo'))
  /** Every program the plugin started, in order, with its options. */
  const started: { argv: string[]; init?: RunInit }[] = []

  const clock = mock.clock(on)
  mock.store(on)
  if (options.sessionId) {
    const id = options.sessionId
    on('session.id', () => ({ value: id() }))
  }
  on('session.cwd', () => {
    const answer = cwd()
    return typeof answer === 'string' ? { value: answer } : answer
  })
  on('fs.exists', (_: unknown, e: { path: string }) => ({ value: (options.exists ?? isInTree)(e.path) }))
  const listing = (path: string) => ({ value: entriesOf(path).map(({ name, kind, isLink = false, mtimeMs = 0 }) => ({ name, kind, size: 0, mtimeMs, isLink })) })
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
    const call = { command: commandOf(argv), cwd: e.init?.cwd ?? '', argv }
    runs.push({ argv, cwd: call.cwd })
    return options.openspec ? options.openspec(call) : ran(NOTHING)
  })
  on('command.register', () => ({ value: { command: 'spec-manager' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('ui.open', (_: unknown, e: { id: string }) => {
    const refusal = options.onOpen?.(e.id)
    if (refusal) return refusal
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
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
