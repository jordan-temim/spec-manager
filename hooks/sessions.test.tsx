import { expect, test } from 'claude-code/testing'

import { POLL_MS } from './config'
import { NOTHING, fakeRepo, mountPane, ran, runCommand, startSession } from './fake-repo.test.helpers'
import { arm } from './refresh'
import { endedKey, isKept, sessionOf, sessions } from './session'
import type { FakeRepoOptions, On, TestEngine } from './fake-repo.test.helpers'

// Sessions in one process: each in its own repository keeps its own modules and pane, and
// one that goes on after /clear keeps its state
const REPOS = { a: '/repo-a', b: '/repo-b' }
const MODULES: Record<string, string> = { '/repo-a': 'paiement', '/repo-b': 'catalogue' }
// Each module has one change of its own, named after it: what a pane shows tells whose it is.
// Only from the module's own folder: openspec run anywhere else lists nothing
const CHANGES: Record<string, string> = {
  '/repo-a/packages/paiement': 'paiement-change',
  '/repo-b/packages/catalogue': 'catalogue-change',
}

// Each repository's folders: its top, its packages/, its one module
const TREE = Object.fromEntries(
  Object.values(REPOS).flatMap(repo => [
    [repo, ['.git', 'packages']],
    [`${repo}/packages`, [MODULES[repo]!]],
    [`${repo}/packages/${MODULES[repo]}`, ['openspec']],
  ]),
)
// `openspec list --json` lists the module's change; specs, archive, status nothing
const OPENSPEC: FakeRepoOptions['openspec'] = ({ command, cwd }) => {
  const change = CHANGES[cwd]
  return ran(change && command === 'list' ? { changes: [{ name: change, completedTasks: 0, totalTasks: 0 }] } : NOTHING)
}

// The two repositories, the session's id and folder asked of `session` at each call
const fakeRepos = (on: On, session: () => { id: string; cwd: string }) => {
  // The pane's id is the same for both sessions: each opening is kept under its session
  const opened: string[] = []
  const { clock } = fakeRepo(on, {
    sessionId: () => session().id,
    cwd: () => session().cwd,
    tree: TREE,
    openspec: OPENSPEC,
    onOpen: () => {
      opened.push(session().id)
    },
  })
  on('session.end', (_: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  return { clock, opened }
}
const run = async ($: TestEngine, args: string) => (await runCommand($, args)).text
// The first text of the pane matching `text`, drawn as the session now asking sees it
const drawn = async ($: TestEngine, text: RegExp) => {
  const ui = await mountPane($)
  try {
    return (await ui.find({ type: 'Text', text }))?.text
  } finally {
    await ui.unmount()
  }
}

test('two sessions in one process keep their own modules', async ($, on) => {
  // The session the next call comes from
  let current: keyof typeof REPOS = 'a'
  const { clock, opened } = fakeRepos(on, () => ({ id: current, cwd: REPOS[current] }))

  await startSession($, REPOS.a)
  await run($, '')
  await clock.settle()
  current = 'b'
  await startSession($, REPOS.b)
  await run($, '')
  await clock.settle()

  // Each pane opened by its own session's /spec-manager. ui.open carries only the pane's id
  // and title, the same for both: what each shows is checked on the drawing below
  expect(opened).toEqual(['a', 'b'])
  // b's pane shows b's module, none of a's
  expect(await drawn($, /catalogue-change/)).toBeDefined()
  expect(await drawn($, /paiement-change/)).toBe(undefined)
  // Each command finds its own repository's module, not the other's
  expect(await run($, 'catalogue')).toBe('Showing packages/catalogue.')
  expect(await run($, 'paiement')).toContain('No OpenSpec module matches')
  current = 'a'
  expect(await run($, 'paiement')).toBe('Showing packages/paiement.')
  // ... and a's does not know b's module either
  expect(await run($, 'catalogue')).toContain('No OpenSpec module matches')
  expect(await drawn($, /paiement-change/)).toBeDefined()
  expect(await drawn($, /catalogue-change/)).toBe(undefined)
})

// Each polls its own repository for as long as it lasts: the command typed in the other one,
// another session's, stops nothing here
test('with session ids, the command typed by one session leaves the other one polling', async ($, on) => {
  let current: keyof typeof REPOS = 'a'
  const grown: string[] = []
  const grow = (repo: string) => `${repo}/packages/${MODULES[repo]}/openspec`
  const { clock, runs } = fakeRepo(on, {
    sessionId: () => current,
    cwd: () => REPOS[current],
    tree: () => ({ ...TREE, [grow(REPOS.a)]: ['changes', ...grown], [grow(REPOS.b)]: ['changes', ...grown] }),
    openspec: OPENSPEC,
  })
  for (const session of ['a', 'b'] as const) {
    current = session
    await startSession($, REPOS[session])
    await run($, '')
    await clock.settle()
  }
  for (const folder of ['specs', 'archive']) {
    const before = runs.length
    grown.push(folder)
    await clock.advance(POLL_MS)
    await clock.settle()
    const polled = new Set(runs.slice(before).map(({ cwd }) => cwd))
    expect(polled).toEqual(new Set(Object.keys(CHANGES)))
  }
})

// /clear ends the session and the process goes on under a new id, with no new
// session.start: the pane keeps its state and its timers across it
test('after /clear, the pane goes on with its state and its countdown', async ($, on) => {
  let id = 'before-clear'
  const { clock, opened } = fakeRepos(on, () => ({ id, cwd: REPOS.a }))
  const countdown = async () => (await drawn($, /refresh in/))?.match(/refresh in \d+s/)?.[0]

  await startSession($, REPOS.a)
  await run($, '')
  await clock.settle()
  await clock.advance(3000)
  await clock.settle()
  expect(await countdown()).toBe(`refresh in ${POLL_MS / 1000 - 3}s`)

  // /clear: the session ends, the process goes on under another id
  await $.session.end({ reason: 'clear', sessionId: 'before-clear', resume: { id: 'before-clear' } })
  id = 'after-clear'
  await clock.advance(2000)
  await clock.settle()
  expect(await countdown()).toBe(`refresh in ${POLL_MS / 1000 - 5}s`)
  // The pane opened once, by /spec-manager: /clear does not open it again
  expect(opened).toEqual(['before-clear'])
  // Past the poll, which now runs under the new id: the countdown starts over, and the
  // pane still shows the module's change, read again by that poll
  await clock.advance(POLL_MS - 4000)
  await clock.settle()
  expect(await countdown()).toBe(`refresh in ${POLL_MS / 1000 - 1}s`)
  expect(await drawn($, /paiement-change/)).toBeDefined()
  // The command still knows the modules found before
  expect(await run($, 'paiement')).toBe('Showing packages/paiement.')
})

// One session ends while another goes on in the same process: what goes with the first
// leaves the second's modules, pane and poll as they were
test('a session that ends leaves the other one as it was', async ($, on) => {
  let current: keyof typeof REPOS = 'a'
  const { clock } = fakeRepos(on, () => ({ id: current, cwd: REPOS[current] }))
  const countdown = async () => (await drawn($, /refresh in/))?.match(/refresh in \d+s/)?.[0]

  await startSession($, REPOS.a)
  await run($, '')
  await clock.settle()
  current = 'b'
  await startSession($, REPOS.b)
  await run($, '')
  await clock.settle()
  // a exits
  await $.session.end({ reason: 'prompt_input_exit', sessionId: 'a', resume: { id: 'a' } })
  await clock.advance(3000)
  await clock.settle()
  // b goes on: its module, its countdown, its command
  expect(await drawn($, /catalogue-change/)).toBeDefined()
  expect(await countdown()).toBe(`refresh in ${POLL_MS / 1000 - 3}s`)
  expect(await run($, 'catalogue')).toBe('Showing packages/catalogue.')
})

// A host that gives no session id and no pane list: each session's state is kept by its
// folder. A session started in another repository has opened nothing there, so nothing is
// run, there or in the first one, until its own /spec-manager; the first one's polling
// goes on as it was
test('with no session id, a session in another folder reads nothing before its own /spec-manager', async ($, on) => {
  let cwd = REPOS.a
  // a's module gains a folder when the test says: its next poll then runs openspec there
  const grown: string[] = []
  const A_OPENSPEC = `${REPOS.a}/packages/${MODULES[REPOS.a]}/openspec`
  const { clock, runs } = fakeRepo(on, { cwd: () => cwd, tree: () => ({ ...TREE, [A_OPENSPEC]: ['changes', ...grown] }), openspec: OPENSPEC })
  const ranIn = (repo: string, since = 0) => runs.slice(since).some(run => run.cwd.startsWith(`${repo}/`))

  await startSession($, REPOS.a)
  await run($, '')
  await clock.settle()
  expect(ranIn(REPOS.a)).toBe(true)

  cwd = REPOS.b
  const before = runs.length
  await startSession($, REPOS.b)
  await clock.settle()
  expect(runs.length).toBe(before)
  // A poll's worth of time: a's polling goes on, finds its files unchanged and runs
  // nothing; b, never opened, has none
  await clock.advance(POLL_MS)
  await clock.settle()
  expect(runs.length).toBe(before)

  // a's polling is still there, still a's, while b is the session asking: a's files move,
  // its next poll reads them, and nothing of b
  grown.push('specs')
  await clock.advance(POLL_MS)
  await clock.settle()
  expect(ranIn(REPOS.a, before)).toBe(true)
  expect(ranIn(REPOS.b)).toBe(false)

  await run($, '')
  await clock.settle()
  expect(ranIn(REPOS.b)).toBe(true)
})

// A host that gives no id, when the state is made or at the end: the state, kept by
// folder, is found at the end, and its polling stops. It was polling before
test('a session kept by its folder is let go at its end', async ($, on) => {
  const grown: string[] = []
  const A_OPENSPEC = `${REPOS.a}/packages/${MODULES[REPOS.a]}/openspec`
  const { clock, runs } = fakeRepo(on, { cwd: REPOS.a, tree: () => ({ ...TREE, [A_OPENSPEC]: ['changes', ...grown] }), openspec: OPENSPEC })
  on('session.end', (_: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  // a's files move, and a poll's worth of time passes: the openspec runs it made
  const pollAfterGrowth = async (folder: string) => {
    const before = runs.length
    grown.push(folder)
    await clock.advance(POLL_MS)
    await clock.settle()
    return runs.length - before
  }
  await startSession($, REPOS.a)
  await run($, '')
  await clock.settle()
  expect(await pollAfterGrowth('specs')).toBeGreaterThan(0)

  await $.session.end({ reason: 'other', sessionId: '', resume: { id: '' } })
  expect(await pollAfterGrowth('archive')).toBe(0)
})

// The key an end looks under is the one the state was kept under, never another that
// happens to hold one: another session's state must not be let go
test("an end finds the state under the key it was kept under, never another session's", async () => {
  let engineId = ''
  let folder = '/repo-x'
  const $ = { session: { id: async () => (engineId === '' ? Promise.reject(new Error('no id')) : engineId), cwd: async () => folder } } as any
  const keptBefore = [...sessions.entries()]
  try {
    // Kept by folder: an end that names no id finds it there
    const byFolder = await sessionOf($)
    expect(sessions.get(await endedKey($, ''))).toBe(byFolder)
    // An end that names an id looks under that id alone, not under the folder's state
    expect(sessions.get(await endedKey($, 'ended-elsewhere'))).toBe(undefined)
    // After /clear the engine already gives the next session's id: the end of the one
    // before, named by its own id, does not take the next one's state
    engineId = 'after-clear'
    folder = '/repo-y'
    const next = await sessionOf($)
    expect(sessions.get('after-clear')).toBe(next)
    expect(await endedKey($, 'before-clear')).toBe('before-clear')
    expect(sessions.get(await endedKey($, 'before-clear'))).toBe(undefined)
  } finally {
    sessions.clear()
    for (const [key, s] of keptBefore) sessions.set(key, s)
  }
})

// A host that gives neither the session's id nor its folder: nothing tells one session
// from another, so none takes over another's state, and the end of one drops no other's
test('with neither a session id nor a folder, a session shares no state and keeps none', async () => {
  const refuse = async (): Promise<string> => {
    throw new Error('refused')
  }
  const $ = { session: { id: refuse, cwd: refuse } } as any
  const keptBefore = [...sessions.entries()]
  const first = await sessionOf($)
  const second = await sessionOf($)
  expect(second).not.toBe(first)
  // Nothing kept, under whatever key: the states kept are those kept before, as they were
  expect([...sessions.entries()]).toEqual(keptBefore)
  expect(isKept(first)).toBe(false)
  expect(isKept(second)).toBe(false)
  expect(await endedKey($, '')).toBe('')
  // Never polled, even with a repository to poll: no close could find its timers to stop them
  first.hasOpened = true
  first.place = { cwd: REPOS.a, base: REPOS.a }
  await arm($, first)
  expect(first.timers).toEqual([])
})
