import { expect, test } from 'claude-code/testing'

import { DISCOVER_EVERY_MS, POLL_MS, RETRY_FAILED_MS } from './config'
import { NOTHING, dir, failed, fakeRepo, file, mountPane, ran, runCommand, startSession } from './fake-repo.test.helpers'
import type { On, TestEngine } from './fake-repo.test.helpers'

// What a refresh reads again, and how much at once. A repository of several modules,
// each with one change; every openspec run is counted, by folder, and any other program
// is refused and kept

/** The modules `names` under /repo/packages; a test may take one away from `names`. */
const fakeModules = (on: On, names: string[]) => {
  const modules = () => names.map(n => `/repo/packages/${n}`)
  // The time of each module's openspec/changes/, moved by `touch`
  const mtime: Record<string, number> = {}
  const broken = new Set<string>()
  // The modules with an openspec run under way, at most how many at once
  const reading = new Map<string, number>()
  let maxModules = 0
  const repo = fakeRepo(on, {
    // Open but out of view: polled as when in view, while the countdown, which moves only in
    // view, writes nothing at each second of the minutes some of these tests wait. Each
    // second the fake clock goes through costs the test engine a few milliseconds
    isPaneShown: false,
    tree: () => ({
      '/repo': ['.git', 'packages'],
      '/repo/packages': [...names],
      ...Object.fromEntries(modules().map(module => [module, ['openspec']])),
      ...Object.fromEntries(modules().map(module => [`${module}/openspec`, [dir('changes')]])),
      // Each module's change, its tasks.md moved by `touch`: a file's time, the one the
      // engine gives
      ...Object.fromEntries(modules().map(module => [`${module}/openspec/changes`, [dir(`${module.split('/').pop()}-change`)]])),
      ...Object.fromEntries(modules().map(module => [`${module}/openspec/changes/${module.split('/').pop()}-change`, [file('tasks.md', { mtimeMs: mtime[module] ?? 0 })]])),
    }),
    openspec: async ({ command, cwd }) => {
      reading.set(cwd, (reading.get(cwd) ?? 0) + 1)
      maxModules = Math.max(maxModules, reading.size)
      // Each run takes a few turns, so the ones started together overlap
      for (let i = 0; i < 5; i++) await Promise.resolve()
      const left = (reading.get(cwd) ?? 1) - 1
      if (left === 0) reading.delete(cwd)
      else reading.set(cwd, left)
      if (broken.has(cwd)) return failed('bad schema')
      if (command !== 'list') return ran(NOTHING)
      return ran({ changes: [{ name: `${cwd.split('/').pop()}-change`, completedTasks: 0, totalTasks: 0 }] })
    },
  })
  return {
    clock: repo.clock,
    // The pane runs openspec alone. It may take a refusal as a failed read and go on, so
    // the tests check what was refused itself
    refused: repo.unexpected,
    openspecIn: (module: string) => repo.runs.filter(r => r.cwd === `/repo/packages/${module}`).length,
    // How many times a module's openspec/ was fingerprinted: once per poll that looked at it
    walksOf: (module: string) => repo.lists.filter(path => path === `/repo/packages/${module}/openspec`).length,
    touch: (module: string) => (mtime[`/repo/packages/${module}`] = (mtime[`/repo/packages/${module}`] ?? 0) + 1),
    breakModule: (module: string) => broken.add(`/repo/packages/${module}`),
    maxModules: () => maxModules,
  }
}
const poll = async (clock: ReturnType<typeof fakeRepo>['clock']) => {
  await clock.advance(POLL_MS)
  await clock.settle()
}

test('a file moved in one module reads that module again, not the others', async ($, on) => {
  const repo = fakeModules(on, ['paiement', 'catalogue', 'auth'])
  await startSession($)
  // Nothing is read before /spec-manager: the command starts the pane and its polling
  await runCommand($)
  await repo.clock.settle()
  const before = { paiement: repo.openspecIn('paiement'), catalogue: repo.openspecIn('catalogue'), auth: repo.openspecIn('auth') }

  // Nothing moved: nothing read
  await poll(repo.clock)
  expect(repo.openspecIn('paiement')).toBe(before.paiement)
  expect(repo.openspecIn('catalogue')).toBe(before.catalogue)
  expect(repo.openspecIn('auth')).toBe(before.auth)

  repo.touch('catalogue')
  await poll(repo.clock)
  expect(repo.openspecIn('catalogue')).toBeGreaterThan(before.catalogue)
  expect(repo.openspecIn('paiement')).toBe(before.paiement)
  expect(repo.openspecIn('auth')).toBe(before.auth)
  expect(repo.refused).toEqual([])
})

// A module where openspec fails is not run again at every poll: only once its files move,
// or once its wait is over
const failingModule = async ($: TestEngine, on: On) => {
  const repo = fakeModules(on, ['paiement', 'catalogue'])
  repo.breakModule('catalogue')
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  return { repo, paiement: repo.openspecIn('paiement'), failedOnce: repo.openspecIn('catalogue') }
}

test('a failing module is not read again at each poll, and is once its files move, alone', async ($, on) => {
  const { repo, paiement, failedOnce } = await failingModule($, on)
  // Polls with nothing moved: openspec does not run in it again
  for (let i = 0; i < 3; i++) await poll(repo.clock)
  expect(repo.openspecIn('catalogue')).toBe(failedOnce)
  // Its files move: read again at the next poll
  repo.touch('catalogue')
  await poll(repo.clock)
  expect(repo.openspecIn('catalogue')).toBeGreaterThan(failedOnce)
  expect(repo.openspecIn('paiement')).toBe(paiement)
  // Nothing but openspec was run
  expect(repo.refused).toEqual([])
})

test('a failing module is read again once its wait, counted from its last failure, is over, alone', async ($, on) => {
  // The wait outlasts the polls before it
  expect(RETRY_FAILED_MS).toBeGreaterThan(2 * POLL_MS)
  const { repo, paiement } = await failingModule($, on)
  // Read again on a touch, and failing again: its wait starts over from there
  repo.touch('catalogue')
  await poll(repo.clock)
  const afterTouch = repo.openspecIn('catalogue')
  // Nothing moves for its whole wait: not read up to the last poll before its end...
  await repo.clock.advance(RETRY_FAILED_MS - POLL_MS)
  await repo.clock.settle()
  expect(repo.openspecIn('catalogue')).toBe(afterTouch)
  // ...and read again at the poll that ends it
  await poll(repo.clock)
  expect(repo.openspecIn('catalogue')).toBeGreaterThan(afterTouch)
  expect(repo.openspecIn('paiement')).toBe(paiement)
  expect(repo.refused).toEqual([])
})

test('/spec-manager run again reads every module afresh, nothing having moved', async ($, on) => {
  const repo = fakeModules(on, ['paiement', 'catalogue'])
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  const before = { paiement: repo.openspecIn('paiement'), catalogue: repo.openspecIn('catalogue') }
  // A poll with nothing moved reads nothing; the command, forced, reads both again
  await poll(repo.clock)
  expect(repo.openspecIn('paiement')).toBe(before.paiement)
  await runCommand($)
  await repo.clock.settle()
  expect(repo.openspecIn('paiement')).toBeGreaterThan(before.paiement)
  expect(repo.openspecIn('catalogue')).toBeGreaterThan(before.catalogue)
  // Nothing but openspec was run
  expect(repo.refused).toEqual([])
})

test('a large repository reads a few modules at a time', async ($, on) => {
  const names = Array.from({ length: 12 }, (_, i) => `m${i}`)
  const repo = fakeModules(on, names)
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  // 12 modules: unbounded, all twelve read at once. Four at a time, and several of them
  expect(repo.openspecIn('m11')).toBeGreaterThan(0)
  expect(repo.maxModules()).toBeGreaterThan(1)
  expect(repo.maxModules()).toBeLessThanOrEqual(4)
  expect(repo.refused).toEqual([])
})

test('a session start that comes again replaces the poll, it does not add one', async ($, on) => {
  const repo = fakeModules(on, ['paiement'])
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  // One poll: the module's folder fingerprinted once, not once per start
  const walks = () => repo.walksOf('paiement')
  const before = walks()
  await poll(repo.clock)
  expect(walks() - before).toBe(1)
  // Nothing but openspec was run
  expect(repo.refused).toEqual([])
})

test('a module taken away leaves the pane at the next search, nothing else moving', async ($, on) => {
  const names = ['paiement', 'catalogue', 'auth']
  const repo = fakeModules(on, names)
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  const overview = async () => {
    const ui = await mountPane($)
    const text = (await ui.find({ type: 'Box', text: /MODULES/ }))?.text ?? ''
    await ui.unmount()
    return text
  }
  expect(await overview()).toContain('packages/auth')
  // auth's openspec/ removed; the other two untouched. The search past the minute sees it
  const read = { paiement: repo.openspecIn('paiement'), catalogue: repo.openspecIn('catalogue') }
  names.splice(names.indexOf('auth'), 1)
  await repo.clock.advance(DISCOVER_EVERY_MS + POLL_MS)
  await repo.clock.settle()
  const after = await overview()
  expect(after).toContain('MODULES 2')
  expect(after).not.toContain('packages/auth')
  // Nothing else moving, nothing else read
  expect(repo.openspecIn('paiement')).toBe(read.paiement)
  expect(repo.openspecIn('catalogue')).toBe(read.catalogue)
  // Nothing but openspec was run
  expect(repo.refused).toEqual([])
})

test('every module taken away: the pane says there is none left, not the last ones it saw', async ($, on) => {
  const names = ['paiement', 'catalogue']
  const repo = fakeModules(on, names)
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  names.splice(0, names.length)
  await repo.clock.advance(DISCOVER_EVERY_MS + POLL_MS)
  await repo.clock.settle()
  const ui = await mountPane($)
  expect(await ui.find({ type: 'Text', text: /No openspec\/ folder/ })).toBeDefined()
  await ui.unmount()
  expect(repo.refused).toEqual([])
})

test('a session that exits stops its poll', async ($, on) => {
  const repo = fakeModules(on, ['paiement'])
  on('session.end', (_: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  const polls = () => repo.walksOf('paiement')
  await poll(repo.clock)
  const before = polls()
  expect(before).toBeGreaterThan(0)
  // The person leaves: nothing hands the state over, nothing polls on
  await $.session.end({ reason: 'prompt_input_exit', sessionId: '', resume: { id: '' } })
  await poll(repo.clock)
  await poll(repo.clock)
  expect(polls()).toBe(before)
  // Nothing but openspec was run
  expect(repo.refused).toEqual([])
})
