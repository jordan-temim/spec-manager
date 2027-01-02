import { read } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { arm, refresh, readIfNewest, select, view } from './refresh'
import { AT_ONCE, HANDOVER_MS } from './config'
import { forgetModule, handOver, handedOver, sessionOf, sessions, stopReading } from './session'
import type { Session } from './session'

// The refresh, the pick of a module and the sessions on their own, against a plain
// stand-in for the engine: a tree of folders (a folder's sub-folders by path), openspec
// answering no change, the state and the store in memory. `holdList` and `holdRun` may
// hold a listing or an openspec run until the test lets it go
type Hold = (key: string) => Promise<void> | undefined
const standIn = (tree: () => Record<string, string[]>, options: { cwd?: () => string; id?: () => string; holdList?: Hold; holdRun?: Hold; failStore?: boolean } = {}) => {
  const state = new Map<string, unknown>()
  const store = new Map<string, unknown>()
  const isIn = (path: string) => {
    const parent = path.slice(0, path.lastIndexOf('/'))
    return path in tree() || (tree()[parent] ?? []).includes(path.slice(parent.length + 1))
  }
  const $ = {
    state: {
      get: async (key: { key: string }) => ({ value: state.get(key.key) }),
      // As the engine answers a write: done
      set: async (key: { key: string }, value: unknown) => {
        state.set(key.key, value)
        return { isSet: true }
      },
    },
    store: {
      get: async (key: string) => store.get(key),
      set: async (key: string, value: unknown) => {
        if (options.failStore) throw new Error('the store is full')
        store.set(key, value)
      },
    },
    clock: { now: async () => 0 },
    session: { id: async () => options.id?.() ?? 'one', cwd: async () => options.cwd?.() ?? '/repo' },
    fs: {
      exists: async (path: string) => isIn(path),
      list: async (path: string) => {
        await options.holdList?.(path)
        return (tree()[path] ?? (path.endsWith('/openspec') ? ['changes'] : [])).map(name => ({ name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false }))
      },
    },
    process: {
      run: async (argv: string[], init: { cwd: string }) => {
        await options.holdRun?.(init.cwd)
        const body = argv.includes('--specs') ? { specs: [] } : { changes: [] }
        return { exitCode: 0, stdout: JSON.stringify(body), stderr: '' }
      },
    },
  }
  return $ as any
}
// `$.clock.after` as the test drives it: `pass(n)` runs the first `n` timers due (all by
// default), as when their time has come; a timer cancelled before never runs
const timers = () => {
  const due: { ms: number; fn: () => void; isCancelled: boolean; cancel: () => void }[] = []
  const after = (ms: number, fn: () => void) => {
    const timer = { ms, fn, isCancelled: false, cancel: () => void (timer.isCancelled = true) }
    due.push(timer)
    return timer
  }
  const pass = (n = due.length) => {
    for (const timer of due.splice(0, n)) if (!timer.isCancelled) timer.fn()
  }
  return { after, pass, due }
}
const noTimer = () => ({ cancel: () => {} })
// A promise the test settles. `hold()` hands it to the code it holds; `reached` settles
// once the code got there, so a test acts only once the race it sets up is really on
const gate = () => {
  let open = () => {}
  let arrive = () => {}
  const opened = new Promise<void>(resolve => (open = resolve))
  const reached = new Promise<void>(resolve => (arrive = resolve))
  const hold = () => {
    arrive()
    return opened
  }
  return { hold, reached, open }
}
const TWO = { '/repo': ['.git', 'pay', 'shop'], '/repo/pay': ['openspec'], '/repo/shop': ['openspec'], '/repo/pay/openspec': ['changes'], '/repo/shop/openspec': ['changes'] }
// The sessions of the process are shared by every test of this file: each test that
// makes some leaves none behind, whatever it found
const forgetSessions = () => {
  sessions.clear()
  handedOver.length = 0
}
// `place`: /spec-manager was typed at the repository top
const fresh = (): Session => ({ cwd: '/repo', place: { cwd: '/repo', base: '/repo' }, reads: { signatures: new Map(), cache: new Map(), started: 0, newest: new Map(), retryAt: new Map() }, isReset: false, hasOpened: true, closes: 0, nextPollAt: 0, timers: [] })

// The pane starts its polling without waiting for it: arm() never rejects. A clock that
// cannot say the time leaves the timers in place and the countdown as it was
test('arm() keeps its timers and does not reject when the clock cannot say the time', async () => {
  const s = fresh()
  s.nextPollAt = 42
  // Kept, as sessionOf keeps a session's state: arm() polls only such a state
  sessions.set('clockless', s)
  try {
    const $ = {
      clock: {
        every: () => ({ cancel: () => undefined }),
        now: () => Promise.reject(new Error('no clock')),
      },
    } as any
    await expect(arm($, s, false)).resolves.toBe(undefined)
    expect(s.timers.length).toBe(2)
    expect(s.nextPollAt).toBe(42)
  } finally {
    forgetSessions()
  }
})

// A state kept nowhere (a session with neither id nor folder): no close could find its
// timers, so none is asked for; the first read it asks for still runs
test('arm() starts no polling for a state kept nowhere, and still reads it once', async () => {
  let timersAsked = 0
  const $ = standIn(() => TWO)
  $.clock = { every: () => (timersAsked++, { cancel: () => undefined }), now: async () => 0 }
  const quiet = fresh()
  await arm($, quiet, false)
  expect(timersAsked).toBe(0)
  expect(quiet.timers).toEqual([])
  expect(quiet.discovery).toBe(undefined)

  const asked = fresh()
  await arm($, asked)
  // The read arm() started, replays included
  while (asked.running) await asked.running
  expect(timersAsked).toBe(0)
  expect(asked.timers).toEqual([])
  expect(asked.discovery?.paths).toEqual(['/repo/pay', '/repo/shop'])
  expect([...sessions.values()]).toEqual([])
})

// The command may be typed in another repository before the refresh it asked for has read
// anything: the modules it asked for stay those of the folder it was typed in
test('a download asked for in one repository is allowed in no other', async () => {
  const downloads: string[] = []
  const $ = standIn(() => TWO)
  $.process.run = async (_: string[], init: { cwd: string; env: Record<string, string> }) => {
    if (init.env.GIT_CONFIG_COUNT) return { exitCode: 1, stdout: '', stderr: 'bogus count in GIT_CONFIG_COUNT' }
    downloads.push(init.cwd)
    return { exitCode: 0, stdout: '{"changes":[]}', stderr: '' }
  }
  const s = fresh()
  sessions.set('asked', s)
  const here = { cwd: '/repo', base: '/repo' }
  try {
    s.place = { cwd: '/other', base: '/other' }
    const asked = refresh($, s, { force: true, asked: 'all' })
    s.place = here
    await asked
    expect(downloads).toEqual([])

    // The same, waiting behind a refresh under way, then joined by a request made here
    s.place = { cwd: '/other', base: '/other' }
    const running = refresh($, s, { force: true })
    void refresh($, s, { asked: 'all' })
    s.place = here
    void refresh($, s, { asked: ['/repo/pay'] })
    await running
    expect(downloads).toEqual(['/repo/pay'])
  } finally {
    forgetSessions()
  }
})

// Nothing says where /spec-manager was typed (a pane left open by a version that kept no
// place): the session's folder by now may be in another repository, and is not taken for it
test('with no place known, arm() polls nothing and a refresh searches nothing', async () => {
  let timersAsked = 0
  const listed: string[] = []
  const $ = standIn(() => TWO, { holdList: path => void listed.push(path) })
  $.clock = { every: () => (timersAsked++, { cancel: () => undefined }), now: async () => 0 }
  const s = fresh()
  s.place = undefined
  sessions.set('placeless', s)
  try {
    await arm($, s)
    expect(s.running).toBe(undefined)
    expect(timersAsked).toBe(0)
    await refresh($, s, { force: true, rediscover: true })
    expect(listed).toEqual([])
    expect(s.discovery).toBe(undefined)
    expect((await read($, view)).error).toContain('/spec-manager')
  } finally {
    forgetSessions()
  }
})

test('a new search asked while a refresh runs is made after it, not dropped', async () => {
  let files: Record<string, string[]> = { ...TWO }
  const hold = gate()
  let isHolding = false
  const $ = standIn(() => files, { holdList: path => (isHolding && path === '/repo/pay/openspec' ? hold.hold() : undefined) })
  const s = fresh()
  await refresh($, s, { force: true, rediscover: true })
  expect(s.discovery!.paths).toEqual(['/repo/pay', '/repo/shop'])
  // A refresh past its search, held on a module's fingerprint
  isHolding = true
  const running = refresh($, s, { force: true })
  await hold.reached
  // A module appears, and a new search is asked, unforced, while it runs
  files = { ...TWO, '/repo': ['.git', 'pay', 'shop', 'stock'], '/repo/stock': ['openspec'], '/repo/stock/openspec': ['changes'] }
  const asked = refresh($, s, { rediscover: true })
  hold.open()
  await Promise.all([running, asked])
  expect(s.discovery!.paths).toEqual(['/repo/pay', '/repo/shop', '/repo/stock'])
})

test('a module picked while the first search runs stays picked', async () => {
  const hold = gate()
  const $ = standIn(() => TWO, { cwd: () => '/repo/pay', holdList: path => (path === '/repo/shop' ? hold.hold() : undefined) })
  const s = fresh()
  // The first search, held on its way: the session sits in pay, which it would show
  const searching = refresh($, s, { force: true, rediscover: true })
  await hold.reached
  expect(await select($, s, '/repo/shop')).toBe('/repo/shop')
  hold.open()
  await searching
  expect((await read($, view)).selected).toBe('/repo/shop')
})

test('with no pick while it runs, the first search shows the module the session sits in', async () => {
  const $ = standIn(() => TWO, { cwd: () => '/repo/pay' })
  const s = fresh()
  await refresh($, s, { force: true, rediscover: true })
  expect((await read($, view)).selected).toBe('/repo/pay')
})

test('a store that fails to remember the pick does not stop the module from showing', async () => {
  const $ = standIn(() => TWO, { failStore: true })
  const s = fresh()
  await refresh($, s, { force: true, rediscover: true })
  expect(await select($, s, '/repo/shop')).toBe('/repo/shop')
  expect((await read($, view)).selected).toBe('/repo/shop')
})

test('a read of a module started before it was forgotten does not bring it back', async () => {
  const hold = gate()
  const $ = standIn(() => TWO, { holdRun: cwd => (cwd === '/repo/shop' ? hold.hold() : undefined) })
  const s = fresh()
  const late = readIfNewest($, s, '/repo/shop', 'light')
  await hold.reached
  // The module goes while its read is under way
  forgetModule(s, '/repo/shop')
  hold.open()
  expect(await late).toBe(undefined)
  expect(s.reads.cache.has('/repo/shop')).toBe(false)
  // Back again later, its next read is kept
  expect(await readIfNewest($, s, '/repo/shop', 'light')).toBeTruthy()
  expect(s.reads.cache.has('/repo/shop')).toBe(true)
})

// Each failure would otherwise start one module more while the runs of the failed one go
// on, up to as many openspec processes as the repository has modules
test('a module whose list fails keeps its place until its other openspec runs have ended', async () => {
  const names = Array.from({ length: AT_ONCE * 3 }, (_, i) => `m${i}`)
  const paths = names.map(name => `/repo/${name}`)
  const tree = {
    '/repo': ['.git', ...names],
    ...Object.fromEntries(paths.map(path => [path, ['openspec']])),
    ...Object.fromEntries(paths.map(path => [`${path}/openspec`, ['changes']])),
  }
  const $ = standIn(() => tree)
  // `openspec list` fails at once; every other run is held until the test lets it go. The
  // folder of each run under way is kept, and the most modules that had one at a time
  const held: (() => void)[] = []
  const live: string[] = []
  let mostModules = 0
  $.process.run = async (argv: string[], init: { cwd: string }) => {
    live.push(init.cwd)
    mostModules = Math.max(mostModules, new Set(live).size)
    const isList = argv.join(' ') === 'openspec list --json'
    if (!isList) await new Promise<void>(resolve => held.push(resolve))
    live.splice(live.indexOf(init.cwd), 1)
    return isList ? { exitCode: 1, stdout: '', stderr: 'bad schema' } : { exitCode: 0, stdout: JSON.stringify({ changes: [], specs: [] }), stderr: '' }
  }
  const s = fresh()
  let isDone = false
  const running = refresh($, s, { force: true, rediscover: true }).finally(() => (isDone = true))
  while (!isDone) {
    // All that can go on without the held runs does, then they are let go
    // (the test runner's own timer: the plugin's types declare none)
    await new Promise(resolve => (globalThis as any).setTimeout(resolve, 0))
    for (const release of held.splice(0)) release()
  }
  await running
  expect(mostModules).toBe(AT_ONCE)
  expect(live).toEqual([])
  // Every module was read in the end, each with the error of its `openspec list`
  expect(paths.map(path => s.reads.cache.get(path)?.error)).toEqual(paths.map(() => 'bad schema'))
})

// More modules than are read at once, each with its openspec/
const names = (count: number) => Array.from({ length: count }, (_, i) => `m${i}`)
const many = (count: number): Record<string, string[]> => ({
  '/repo': ['.git', ...names(count)],
  ...Object.fromEntries(names(count).flatMap(name => [[`/repo/${name}`, ['openspec']], [`/repo/${name}/openspec`, ['changes']]])),
})
const shownModules = async ($: any) => (await read($, view)).modules.map(module => module.path)
// The pane opened again as a bare /spec-manager does
const reopen = ($: any, s: Session) => {
  s.hasOpened = true
  s.discovery = undefined
  s.isReset = true
  return refresh($, s, { force: true })
}

test('closing the pane stops the refresh under way before its next module, and drops the one waiting', async () => {
  const hold = gate()
  const ranIn = new Set<string>()
  const $ = standIn(() => many(3 * AT_ONCE), { holdRun: cwd => (ranIn.add(cwd), hold.hold()) })
  const s = fresh()
  const running = refresh($, s, { force: true })
  await hold.reached
  // Another one asked meanwhile, to be replayed after it
  const asked = refresh($, s, { force: true, rediscover: true })
  stopReading(s)
  hold.open()
  await Promise.all([running, asked])
  // Only the modules being read when it closed
  expect(ranIn.size).toBeLessThanOrEqual(AT_ONCE)
  expect(await shownModules($)).toEqual([])
  expect(s.running).toBe(undefined)
  // Closed, it reads nothing more, even when asked
  const before = ranIn.size
  await refresh($, s, { force: true, rediscover: true })
  expect(ranIn.size).toBe(before)
  // Opened again, it reads them all
  await reopen($, s)
  expect(ranIn.size).toBe(3 * AT_ONCE)
  expect(await shownModules($)).toEqual(names(3 * AT_ONCE).map(name => `/repo/${name}`))
})

test('a pane closed and opened again during a refresh: that one stops, the one asked by the opening reads every module', async () => {
  const hold = gate()
  let runs = 0
  const $ = standIn(() => many(3 * AT_ONCE), { holdRun: () => (runs++, hold.hold()) })
  const s = fresh()
  const running = refresh($, s, { force: true })
  await hold.reached
  stopReading(s)
  const reopened = reopen($, s)
  hold.open()
  await Promise.all([running, reopened])
  // `list` and `status` in each module, once for the opening, and in those the stopped
  // refresh was reading
  expect(runs).toBeLessThanOrEqual(2 * (AT_ONCE + 3 * AT_ONCE))
  expect((await shownModules($)).length).toBe(3 * AT_ONCE)
})

test('closing the pane stops the fingerprints before the next module', async () => {
  const hold = gate()
  let isHolding = false
  const looked = new Set<string>()
  const $ = standIn(() => many(3 * AT_ONCE), {
    holdList: path => {
      if (!isHolding || !path.endsWith('/openspec')) return
      looked.add(path)
      return hold.hold()
    },
  })
  const s = fresh()
  await refresh($, s)
  // The modules already known: the next refresh goes straight to their fingerprints
  isHolding = true
  const running = refresh($, s)
  await hold.reached
  stopReading(s)
  hold.open()
  await running
  expect(looked.size).toBeLessThanOrEqual(AT_ONCE)
})

// The modules gone are still on the view of a refresh stopped by a close: the next one
// must find them gone again, wherever the close landed
test('modules gone during a refresh stopped in its search leave the view once the pane is opened again', async () => {
  let files: Record<string, string[]> = TWO
  const hold = gate()
  let isHolding = false
  const $ = standIn(() => files, { holdList: path => (isHolding && path === '/repo' ? hold.hold() : undefined) })
  const s = fresh()
  await refresh($, s, { force: true })
  expect(await shownModules($)).toEqual(['/repo/pay', '/repo/shop'])
  // Another branch, with no module; the pane is closed while the tree is searched
  files = { '/repo': ['.git'] }
  isHolding = true
  const running = refresh($, s, { rediscover: true })
  await hold.reached
  stopReading(s)
  isHolding = false
  hold.open()
  await running
  await reopen($, s)
  expect(await shownModules($)).toEqual([])
  await refresh($, s)
  expect(await shownModules($)).toEqual([])
})

test('modules gone during a refresh stopped in its reads leave the view once the pane is opened again', async () => {
  let files: Record<string, string[]> = TWO
  const hold = gate()
  let isHolding = false
  const $ = standIn(() => files, { holdRun: () => (isHolding ? hold.hold() : undefined) })
  const s = fresh()
  await refresh($, s, { force: true })
  expect(await shownModules($)).toEqual(['/repo/pay', '/repo/shop'])
  // Another branch, with other modules, more than are read at once; the pane is closed
  // while the first of them are read
  files = many(2 * AT_ONCE)
  isHolding = true
  const running = refresh($, s, { rediscover: true })
  await hold.reached
  stopReading(s)
  isHolding = false
  hold.open()
  await running
  // None of it shown yet, and the modules it found gone are still known
  expect(await shownModules($)).toEqual(['/repo/pay', '/repo/shop'])
  expect([...s.reads.cache.keys()]).toContain('/repo/pay')
  // Then a branch with no module: every module shown before is off the view
  files = { '/repo': ['.git'] }
  await reopen($, s)
  expect(await shownModules($)).toEqual([])
  expect([...s.reads.cache.keys()]).toEqual([])
})

test('a session handed over that none takes stops the refresh under way too', async () => {
  try {
    const clock = timers()
    const hold = gate()
    const ranIn = new Set<string>()
    const $ = standIn(() => many(3 * AT_ONCE), { holdRun: cwd => (ranIn.add(cwd), hold.hold()) })
    const left = fresh()
    const running = refresh($, left, { force: true })
    await hold.reached
    handOver(left, clock.after)
    clock.pass()
    hold.open()
    await running
    expect(ranIn.size).toBeLessThanOrEqual(AT_ONCE)
  } finally {
    forgetSessions()
  }
})

test('a session handed over by /clear goes on only in its own folder; a new one elsewhere starts afresh', async () => {
  let id = 'a1'
  let cwd = '/repo-a'
  const $ = standIn(() => ({}), { id: () => id, cwd: () => cwd })
  try {
    const a = await sessionOf($)
    expect(a.cwd).toBe('/repo-a')
    // /clear ends a1: its state waits for the session that goes on
    sessions.delete('a1')
    handOver(a, noTimer)
    // Another session of the process, in another repository, comes first
    id = 'b1'
    cwd = '/repo-b'
    const b = await sessionOf($)
    expect(b).not.toBe(a)
    expect(b.cwd).toBe('/repo-b')
    expect(handedOver).toEqual([a])
    // The session that goes on in a's folder takes a's state
    id = 'a2'
    cwd = '/repo-a'
    expect(await sessionOf($)).toBe(a)
    expect(handedOver).toEqual([])
  } finally {
    forgetSessions()
  }
})

test('a folder keeps one session handed over, the latest: an older one there stops its timers', async () => {
  try {
    const older = fresh()
    const latest = fresh()
    const elsewhere = fresh()
    elsewhere.cwd = '/other'
    let isStopped = false
    older.timers = [{ cancel: () => void (isStopped = true) }]
    handOver(older, noTimer)
    handOver(elsewhere, noTimer)
    handOver(latest, noTimer)
    expect(isStopped).toBe(true)
    expect(older.timers).toEqual([])
    expect(handedOver).toEqual([elsewhere, latest])
  } finally {
    forgetSessions()
  }
})

test('a session handed over that none takes in its time is let go: its timers stop', async () => {
  try {
    const clock = timers()
    const left = fresh()
    let isStopped = false
    left.timers = [{ cancel: () => void (isStopped = true) }]
    handOver(left, clock.after)
    expect(clock.due.map(t => t.ms)).toEqual([HANDOVER_MS])
    // The time passes: no session went on in its folder
    clock.pass()
    expect(isStopped).toBe(true)
    expect(left.timers).toEqual([])
    expect(handedOver).toEqual([])
  } finally {
    forgetSessions()
  }
})

test('a session handed over and taken in its time goes on: its timers run, its wait is cancelled', async () => {
  const $ = standIn(() => ({}), { id: () => 'next', cwd: () => '/repo' })
  try {
    const clock = timers()
    const handed = fresh()
    let isStopped = false
    handed.timers = [{ cancel: () => void (isStopped = true) }]
    handOver(handed, clock.after)
    expect(await sessionOf($)).toBe(handed)
    clock.pass()
    expect(isStopped).toBe(false)
    expect(handed.timers.length).toBe(1)
    expect(sessions.get('next')).toBe(handed)
  } finally {
    forgetSessions()
  }
})

test('a session taken, then handed over again, waits its whole time again', async () => {
  let id = 'second'
  const $ = standIn(() => ({}), { id: () => id, cwd: () => '/repo' })
  try {
    const clock = timers()
    const handed = fresh()
    handOver(handed, clock.after)
    const first = clock.due[0]!
    expect(await sessionOf($)).toBe(handed)
    // /clear again: handed over a second time, before the first wait would have ended
    sessions.delete(id)
    handOver(handed, clock.after)
    expect(first.isCancelled).toBe(true)
    // The first wait's time comes: the session is still there for the next one
    clock.pass(1)
    expect(handedOver).toEqual([handed])
    id = 'third'
    expect(await sessionOf($)).toBe(handed)
  } finally {
    forgetSessions()
  }
})

test('a folder unknown neither hands a session over nor takes one', async () => {
  const $ = standIn(() => ({}), { id: () => 'unknown' })
  $.session.cwd = async () => {
    throw new Error('no folder')
  }
  try {
    // Ended where the folder was unknown: let go at once, its timers stopped
    const lost = fresh()
    lost.cwd = ''
    let isStopped = false
    lost.timers = [{ cancel: () => void (isStopped = true) }]
    handOver(lost, noTimer)
    expect(isStopped).toBe(true)
    expect(handedOver).toEqual([])
    // Even one with no folder in the list: a session whose folder is unknown does not
    // take it, nor any other
    const other = fresh()
    other.cwd = ''
    handedOver.push(other)
    const s = await sessionOf($)
    expect(s).not.toBe(other)
    expect(s.cwd).toBe('')
    expect(handedOver).toEqual([other])
  } finally {
    forgetSessions()
  }
})

test('two hooks of a new session asking for its state at once share one', async () => {
  const $ = standIn(() => ({}), { id: () => 'together', cwd: () => '/repo-c' })
  try {
    const [first, second] = await Promise.all([sessionOf($), sessionOf($)])
    expect(first).toBe(second)
    expect(sessions.get('together')).toBe(first)
  } finally {
    forgetSessions()
  }
})

test('two hooks of the session going on after /clear take the state handed over, the same one', async () => {
  const $ = standIn(() => ({}), { id: () => 'after', cwd: () => '/repo-d' })
  try {
    const handed = fresh()
    handed.cwd = '/repo-d'
    const elsewhere = fresh()
    elsewhere.cwd = '/repo-e'
    handOver(handed, noTimer)
    handOver(elsewhere, noTimer)
    const [first, second] = await Promise.all([sessionOf($), sessionOf($)])
    expect(first).toBe(handed)
    expect(second).toBe(handed)
    // The state handed over in another folder is still there for its own session
    expect(handedOver).toEqual([elsewhere])
  } finally {
    forgetSessions()
  }
})
