import { expect, test } from 'claude-code/testing'

import { DISCOVER_EVERY_MS, POLL_MS, SCAN_DEPTH } from './config'
import { NOTHING, deferred, fakeRepo, mountPane, ran, runCommand, startSession } from './fake-repo.test.helpers'
import type { FakeRepoOptions, FakeTree, On, TestEngine } from './fake-repo.test.helpers'

// The session's folder moves while the pane is open (a `cd`, a switch of worktree):
// /spec-manager was typed in one repository, and the pane searches, reads and runs in that
// one alone until it is typed somewhere else. A move within it is followed

// Past a search of the tree: five minutes of the clock's one-second ticks take real time
const LONG = { timeoutMs: 30000 }

const ONE: FakeTree = { '/one': ['.git', 'pay'], '/one/pay': ['openspec'] }
const ONE_AND_TWO: FakeTree = { ...ONE, '/two': ['.git', 'shop'], '/two/shop': ['openspec'] }
const EVIL = '/one/evil'
const WITH_CLONE: FakeTree = { '/one': ['.git', 'pay', 'evil'], '/one/pay': ['openspec'], [EVIL]: ['.git', 'openspec', 'sub'], [`${EVIL}/sub`]: ['openspec'] }
// A folder of /one the search from its top never reaches
const DEEP = `/one${'/d'.repeat(SCAN_DEPTH + 1)}/deep`

/** A change named after the module's folder: what the pane shows tells whose it is. */
const openspec: FakeRepoOptions['openspec'] = ({ command, cwd }) =>
  ran(command === 'list' ? { changes: [{ name: `${cwd.split('/').pop()}-change`, completedTasks: 0, totalTasks: 0 }] } : NOTHING)

/** A session whose folder the test moves; the pane open but not shown, so ticks redraw
 *  nothing. `isReadable`: the engine gives the folder; `canLook`: a path can be looked at,
 *  a `.git` as any other. */
const moving = (on: On, tree: FakeTree, start: string, extra: Partial<FakeRepoOptions> = {}) => {
  const at = { cwd: start, isReadable: true, canLook: true, id: 'first', tree }
  const repo = fakeRepo(on, {
    cwd: () => (at.isReadable ? at.cwd : { deny: 'no working directory' }),
    sessionId: () => at.id,
    tree,
    exists: path => {
      if (!at.canLook) throw new Error('EACCES')
      const cut = path.lastIndexOf('/')
      return path in tree || (tree[path.slice(0, cut)] ?? []).includes(path.slice(cut + 1))
    },
    openspec,
    isPaneShown: false,
    ...extra,
  })
  on('session.end', (_: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  /** What was listed in the folder, and the openspec runs in it. */
  const touched = (folder: string) => {
    const isIn = (path: string) => path === folder || path.startsWith(`${folder}/`)
    return [...repo.lists.filter(isIn), ...repo.runs.map(run => run.cwd).filter(isIn)]
  }
  const timesSearched = (folder: string) => repo.lists.filter(path => path === folder).length
  const pass = async (ms: number) => {
    await repo.clock.advance(ms)
    await repo.clock.settle()
  }
  /** Past the next search of the tree, and a poll more. */
  const pastSearch = () => pass(DISCOVER_EVERY_MS + 2 * POLL_MS)
  return { ...repo, at, touched, timesSearched, pass, pastSearch }
}

const onPane = async ($: TestEngine, what: { type: 'Text'; text: RegExp } | { key: string }) => {
  const ui = await mountPane($)
  try {
    return await ui.find(what)
  } finally {
    await ui.unmount()
  }
}
const drawn = async ($: TestEngine, text: RegExp) => (await onPane($, { type: 'Text', text }))?.text
/** The way back to the overview: drawn with several modules only. */
const hasSeveral = async ($: TestEngine) => (await onPane($, { key: 'modules:all' })) !== undefined

/** A reload: what the plugin keeps of the session is lost, the pane stays open. */
const reload = async ($: TestEngine, at: { id: string; cwd: string }) => {
  await $.session.end({ reason: 'other', sessionId: at.id, resume: { id: at.id } })
  at.id = 'after-reload'
  await startSession($, at.cwd)
}

// In another repository, nothing until the command is typed there

test('a clone the session moves into is never searched, and the first repository still is', LONG, async ($, on) => {
  const { clock, at, runs, touched, timesSearched, pastSearch } = moving(on, WITH_CLONE, '/one')
  await startSession($, '/one')
  await runCommand($)
  await clock.settle()
  const searches = timesSearched('/one')
  // Listed once by the search, which sees its `.git` and leaves it
  expect(touched(EVIL)).toEqual([EVIL])

  at.cwd = EVIL
  await pastSearch()
  expect(touched(EVIL).filter(path => path !== EVIL)).toEqual([])
  expect(runs.filter(run => run.cwd !== '/one/pay')).toEqual([])
  expect(timesSearched('/one')).toBeGreaterThan(searches)
  expect(await drawn($, /pay-change/)).toBeDefined()

  // Typed there, it is the repository to show
  await runCommand($)
  await clock.settle()
  expect(touched(`${EVIL}/sub`).length).toBeGreaterThan(0)
  expect(await drawn($, /evil-change/)).toBeDefined()
})

test('with no module yet, no poll looks for one in another repository the session moved to', async ($, on) => {
  const { clock, at, runs, touched, pass } = moving(on, { '/one': ['.git'], '/two': ['.git', 'openspec'] }, '/one')
  await startSession($, '/one')
  await runCommand($)
  await clock.settle()
  at.cwd = '/two'
  await pass(2 * POLL_MS)
  expect(touched('/two')).toEqual([])
  expect(runs).toEqual([])
})

// A home folder kept in git is the top of every folder in it with no `.git` of its own:
// the top alone does not tell one project from another
test('in a home folder kept in git, a folder the session moves to is never searched', LONG, async ($, on) => {
  const downloaded = '/home/u/Downloads/evil'
  const tree: FakeTree = {
    '/home/u': ['.git', 'projA', 'Downloads'],
    '/home/u/projA': ['openspec'],
    '/home/u/Downloads': ['evil'],
    [downloaded]: ['openspec', 'sub'],
    [`${downloaded}/sub`]: ['openspec'],
  }
  const { clock, at, touched, timesSearched, pastSearch } = moving(on, tree, '/home/u/projA')
  await startSession($, '/home/u/projA')
  await runCommand($)
  await clock.settle()
  const searches = timesSearched('/home/u/projA')

  at.cwd = downloaded
  await pastSearch()
  expect(touched('/home/u/Downloads')).toEqual([])
  expect(timesSearched('/home/u/projA')).toBeGreaterThan(searches)

  // Typed there with a module's name, it searches there: none of projA's answers
  expect((await runCommand($, 'projA')).text).toBe('No OpenSpec module matches "projA". Modules: Downloads/evil, Downloads/evil/sub')
  expect(touched(downloaded).length).toBeGreaterThan(0)
})

test('after a reload, the pane goes on in its repository, wherever the session is by then', LONG, async ($, on) => {
  const { clock, at, runs, touched, pastSearch } = moving(on, ONE_AND_TWO, '/one')
  await startSession($, '/one')
  await runCommand($)
  await clock.settle()
  at.cwd = '/two'
  const before = runs.length
  await reload($, at)
  await clock.settle()
  expect(new Set(runs.slice(before).map(run => run.cwd))).toEqual(new Set(['/one/pay']))
  await pastSearch()
  expect(touched('/two')).toEqual([])
  expect(await drawn($, /pay-change/)).toBeDefined()
})

// The session /clear starts is in another folder than the one it goes on from: it takes no
// state over, and the pane's next drawing starts its polling
test('after a /clear in another repository, the drawn pane goes on in its own', LONG, async ($, on) => {
  const { clock, at, runs, touched, pastSearch } = moving(on, ONE_AND_TWO, '/one')
  await startSession($, '/one')
  await runCommand($)
  await clock.settle()
  at.cwd = '/two'
  await $.session.end({ reason: 'clear', sessionId: at.id, resume: { id: at.id } })
  at.id = 'after-clear'
  const before = runs.length
  await drawn($, /pay-change/)
  await clock.settle()
  expect(new Set(runs.slice(before).map(run => run.cwd))).toEqual(new Set(['/one/pay']))
  await pastSearch()
  expect(touched('/two')).toEqual([])
})

// The pane left open by a version that kept no place, then a reload: nothing says which
// repository it was opened in
test('a pane open with no place known reads nothing, and says to type the command', LONG, async ($, on) => {
  // The engine lists the pane with no opening seen, as after a reload
  const { clock, lists, reads, runs, pastSearch } = moving(on, WITH_CLONE, EVIL, { isPaneShown: undefined })
  on('ui.panes', () => ({ value: [{ id: 'spec-manager', title: 'Spec Manager', isShown: false, isFocused: false, isPlaced: true }] }))
  await startSession($, EVIL)
  await clock.settle()
  // Neither the start nor a drawing starts the polling
  const hint = await drawn($, /Type \/spec-manager/)
  await pastSearch()
  expect(runs).toEqual([])
  expect([...lists, ...reads]).toEqual([])
  expect(hint).toBeDefined()
  // Typed, it shows the repository it was typed in
  await runCommand($)
  await clock.settle()
  expect(await drawn($, /Type \/spec-manager/)).toBe(undefined)
  expect(runs.length).toBeGreaterThan(0)
})

// Within the repository, the move is followed

test('a module below the search depth appears at the next search once the session moved in it', LONG, async ($, on) => {
  const { clock, at, runs, touched, pastSearch } = moving(on, { ...ONE, '/one': ['.git', 'pay', 'd'], [DEEP]: ['openspec', 'src'], [`${DEEP}/src`]: [] }, '/one')
  await startSession($, '/one')
  await runCommand($)
  await clock.settle()
  expect(await hasSeveral($)).toBe(false)
  expect(touched(DEEP)).toEqual([])

  at.cwd = `${DEEP}/src`
  await pastSearch()
  expect(new Set(runs.map(run => run.cwd))).toEqual(new Set(['/one/pay', DEEP]))
  expect(await hasSeveral($)).toBe(true)
})

test('with no module yet, an openspec init where the session moved to shows up at the next poll', async ($, on) => {
  const tree: FakeTree = { '/one': ['.git', 'd'], [DEEP]: [] }
  const { clock, at, runs, pass } = moving(on, tree, '/one')
  await startSession($, '/one')
  await runCommand($)
  await clock.settle()
  at.cwd = DEEP
  await pass(POLL_MS)
  expect(runs).toEqual([])
  tree[DEEP] = ['openspec']
  await pass(POLL_MS)
  expect(new Set(runs.map(run => run.cwd))).toEqual(new Set([DEEP]))
  expect(await drawn($, /deep-change/)).toBeDefined()
})

// The command typed where the engine does not give the session's folder, or where the look
// for the repository's `.git` fails

// Which repository it was for is not known, and the one the session sits in later is not
// taken for it: the pane opens to say so, and waits for the command
for (const args of ['', 'pay']) {
  test(`"${`/spec-manager ${args}`.trim()}" typed where the folder cannot be read: the pane opens on the error, and nothing is read until it is typed again`, LONG, async ($, on) => {
    const { clock, at, lists, reads, runs, opened, pastSearch } = moving(on, WITH_CLONE, '/one')
    await startSession($, '/one')
    at.isReadable = false
    const { text, isTextDisplayOnly } = await runCommand($, args)
    await clock.settle()
    // Shown, never sent to the model
    expect(isTextDisplayOnly).toBe(true)
    expect(text).toMatch(/^The session's folder cannot be read: .*no working directory/)
    expect(text).toContain('Type /spec-manager again')
    expect(opened).toEqual(['spec-manager'])
    const isErrorDrawn = async () => {
      // Cut into rows, as any message the pane quotes
      expect(await drawn($, /^The session's folder cannot/)).toBeDefined()
      expect(await drawn($, /directory/)).toBeDefined()
      expect(await drawn($, /^Type \/spec-manager again\.$/)).toBeDefined()
      // openspec has no part in it
      expect(await drawn($, /openspec: |failed in every module/)).toBe(undefined)
    }
    await isErrorDrawn()

    // Another folder by then, readable: neither the polls, nor a drawing, nor a reload take it
    at.isReadable = true
    at.cwd = EVIL
    await pastSearch()
    await isErrorDrawn()
    await reload($, at)
    await pastSearch()
    await isErrorDrawn()
    expect([...lists, ...reads]).toEqual([])
    expect(runs).toEqual([])

    await runCommand($)
    await clock.settle()
    expect(await drawn($, /evil-change/)).toBeDefined()
    expect(await drawn($, /cannot be read/)).toBe(undefined)
  })
}

test('typed again once the folder can be read, the error leaves the pane before the search ends', async ($, on) => {
  const released = deferred()
  const { clock, at } = moving(on, ONE, '/one', { beforeList: () => released.promise })
  await startSession($, '/one')
  at.isReadable = false
  await runCommand($)
  at.isReadable = true
  await runCommand($)
  const duringSearch = await drawn($, /cannot be read/)
  released.resolve()
  await clock.settle()
  expect(duringSearch).toBe(undefined)
  expect(await drawn($, /pay-change/)).toBeDefined()
})

// The engine naming no folder would have the search start at an empty path: the process's
test('typed where the session has no folder, the pane opens on that error and reads nothing', async ($, on) => {
  const { lists, runs, opened, pass } = moving(on, ONE, '')
  await startSession($, '')
  expect((await runCommand($)).text).toContain('the session has no folder')
  await pass(POLL_MS)
  expect(lists).toEqual([])
  expect(runs).toEqual([])
  expect(opened).toEqual(['spec-manager'])
  expect(await drawn($, /^The session's folder cannot/)).toBeDefined()
  expect(await drawn($, /folder$/)).toBeDefined()
})

test('typed again where the folder cannot be read, an open pane stays on its repository', LONG, async ($, on) => {
  let held: ReturnType<typeof deferred> | undefined
  const { clock, at, touched, timesSearched, pastSearch } = moving(on, ONE_AND_TWO, '/one', { beforeList: () => held?.promise })
  await startSession($, '/one')
  await runCommand($)
  await clock.settle()
  const searches = timesSearched('/one')
  at.isReadable = false
  held = deferred()
  const { text } = await runCommand($)
  // What it shows stays while it is read again: the error is the answer's alone
  const duringSearch = { error: await drawn($, /cannot be read/), change: await drawn($, /pay-change/) }
  held.resolve()
  held = undefined
  at.isReadable = true
  at.cwd = '/two'
  await pastSearch()
  expect(duringSearch.error).toBe(undefined)
  expect(duringSearch.change).toBeDefined()
  expect(touched('/two')).toEqual([])
  expect(timesSearched('/one')).toBeGreaterThan(searches)
  expect(text).toContain('no working directory')
})

for (const [args, answer] of [
  ['', 'Spec Manager pane opened.'],
  ['pay', 'Showing pay.'],
] as const) {
  for (const isReloaded of [false, true]) {
    test(`"${`/spec-manager ${args}`.trim()}" typed where the folder cannot be read, the pane closed${isReloaded ? ' before a reload' : ''}: it opens again on its repository`, async ($, on) => {
      let isListed = false
      const repo = moving(on, ONE_AND_TWO, '/one', {
        isPaneShown: undefined,
        onOpen: () => {
          isListed = true
        },
      })
      const { clock, at, lists, runs, opened, touched, pass } = repo
      on('ui.panes', () => ({ value: isListed ? [{ id: 'spec-manager', title: 'Spec Manager', isShown: false, isFocused: false, isPlaced: true }] : [] }))
      await startSession($, '/one')
      await runCommand($)
      await clock.settle()
      // Closed: the next poll stops the polling
      isListed = false
      await pass(POLL_MS)
      const whileClosed = lists.length
      await pass(POLL_MS)
      expect(lists.length).toBe(whileClosed)
      if (isReloaded) await reload($, at)

      at.cwd = '/two'
      at.isReadable = false
      const before = runs.length
      const { text, isTextDisplayOnly } = await runCommand($, args)
      await clock.settle()
      expect(opened).toEqual(['spec-manager', 'spec-manager'])
      expect(isTextDisplayOnly).toBe(true)
      // What it did, then why it did it there
      const [done, why, where] = (text ?? '').split('\n')
      expect(done).toBe(answer)
      expect(why).toContain('no working directory')
      expect(where).toBe('The pane stays where the command was last typed: /one. Type /spec-manager again.')
      expect(new Set(runs.slice(before).map(run => run.cwd))).toEqual(new Set(['/one/pay']))
      expect(await drawn($, /pay-change/)).toBeDefined()
      // Polled again, there alone
      const onceOpen = lists.length
      at.isReadable = true
      await pass(POLL_MS)
      expect(lists.length).toBeGreaterThan(onceOpen)
      expect(touched('/two')).toEqual([])
    })
  }
}

for (const [args, answer] of [
  ['', /^Spec Manager pane opened\.$/],
  ['pay', /^openspec: /],
] as const) {
  for (const isReloaded of [false, true]) {
    test(`"${`/spec-manager ${args}`.trim()}" typed while the look for .git fails${isReloaded ? ', then a reload' : ''}: the next poll that can look shows that folder's repository, not the session's by then`, async ($, on) => {
      const { clock, at, opened, runs, touched, timesSearched, pass } = moving(on, ONE_AND_TWO, '/one/pay')
      await startSession($, '/one/pay')
      at.canLook = false
      const { text } = await runCommand($, args)
      await clock.settle()
      // It opens, and says what failed: the folder itself was read
      expect(text).toMatch(answer)
      expect(text).not.toContain('folder cannot be read')
      expect(opened).toEqual(['spec-manager'])
      expect(await drawn($, /^openspec: /)).toBeDefined()
      expect(runs).toEqual([])

      at.cwd = '/two'
      if (isReloaded) await reload($, at)
      await pass(POLL_MS)
      expect(touched('/two')).toEqual([])
      at.canLook = true
      await pass(POLL_MS)
      expect(touched('/two')).toEqual([])
      // The top found from the folder typed in, and searched
      expect(timesSearched('/one')).toBeGreaterThan(0)
      expect(await drawn($, /pay-change/)).toBeDefined()
    })
  }
}

test('typed while the look for .git fails in a repository with no module, the error leaves the pane at the next poll that can look', async ($, on) => {
  const { clock, at, pass } = moving(on, { '/one': ['.git', 'src'] }, '/one')
  await startSession($, '/one')
  at.canLook = false
  await runCommand($)
  await clock.settle()
  expect(await drawn($, /^openspec: /)).toBeDefined()
  // With nobody asking: nothing to read, nothing moved
  at.canLook = true
  await pass(POLL_MS)
  expect(await drawn($, /^openspec: /)).toBe(undefined)
  expect(await drawn($, /No openspec\/ folder/)).toBeDefined()
})

// The top found late is kept as one found at once: a reload goes on with it, even where the
// folder typed in became another repository (a clone made over it)
test('a repository top found late is still the one searched after a reload', async ($, on) => {
  const tree: FakeTree = { '/one': ['.git', 'pay', 'lib'], '/one/pay': ['openspec'], '/one/lib': [] }
  const { clock, at, runs, pass } = moving(on, tree, '/one/lib')
  await startSession($, '/one/lib')
  at.canLook = false
  await runCommand($)
  await clock.settle()
  at.canLook = true
  await pass(POLL_MS)
  expect(new Set(runs.map(run => run.cwd))).toEqual(new Set(['/one/pay']))
  tree['/one/lib'] = ['.git', 'openspec']
  const before = runs.length
  await reload($, at)
  await clock.settle()
  expect(new Set(runs.slice(before).map(run => run.cwd))).toEqual(new Set(['/one/pay']))
})

test('typed again in the same folder while the look for .git fails, the modules known still answer', async ($, on) => {
  const { clock, at } = moving(on, ONE, '/one')
  await startSession($, '/one')
  await runCommand($)
  await clock.settle()
  at.canLook = false
  expect((await runCommand($, 'pay')).text).toBe('Showing pay.')
})

test('typed in another repository while the look for .git fails, the first one no longer answers', async ($, on) => {
  const { clock, at, pass } = moving(on, ONE_AND_TWO, '/one')
  await startSession($, '/one')
  await runCommand($)
  await clock.settle()
  at.cwd = '/two'
  at.canLook = false
  expect((await runCommand($, 'pay')).text).toMatch(/^openspec: /)
  at.canLook = true
  await pass(POLL_MS)
  expect(await drawn($, /shop-change/)).toBeDefined()
  expect(await drawn($, /pay-change/)).toBe(undefined)
})

test('typed again in the same folder while the first search runs, that search answers: no second walk', async ($, on) => {
  const reached = deferred()
  const released = deferred()
  const { clock, timesSearched } = moving(on, ONE, '/one', {
    beforeList: async path => {
      if (path !== '/one/pay') return
      reached.resolve()
      await released.promise
    },
    onOpen: () => {
      if (timesSearched('/one') > 0) released.resolve()
    },
  })
  await startSession($, '/one')
  await runCommand($)
  await reached.promise
  expect((await runCommand($, 'pay')).text).toBe('Showing pay.')
  await clock.settle()
  expect(timesSearched('/one')).toBe(1)
})

// The command typed in a second repository

test('a module named in another repository is looked for there, not among those known', async ($, on) => {
  // A module of the same name in both: the answer alone does not tell them apart
  const { clock, at, runs } = moving(on, { ...ONE, '/two': ['.git', 'pay', 'shop'], '/two/pay': ['openspec'], '/two/shop': ['openspec'] }, '/one')
  await startSession($, '/one')
  expect((await runCommand($, 'pay')).text).toBe('Showing pay.')
  await clock.settle()
  at.cwd = '/two'
  const before = runs.length
  expect((await runCommand($, 'pay')).text).toBe('Showing pay.')
  await clock.settle()
  expect(new Set(runs.slice(before).map(run => run.cwd))).toEqual(new Set(['/two/pay', '/two/shop']))
  expect((await runCommand($, 'shop')).text).toBe('Showing shop.')
  await clock.settle()
  expect(await drawn($, /shop-change/)).toBeDefined()
})

// Typed there while the first one's refresh runs, caught in its search or past it: what it
// found is not taken for the second one's. The search lists the module's folder once, then
// its fingerprint does
for (const [when, nth, args, answer] of [
  ['searches the tree', 1, '', 'Spec Manager pane opened.'],
  ['searches the tree', 1, 'shop', 'Showing shop.'],
  ['reads the modules', 2, '', 'Spec Manager pane opened.'],
  ['reads the modules', 2, 'shop', 'Showing shop.'],
] as const) {
  test(`"${`/spec-manager ${args}`.trim()}" typed in another repository while the first refresh ${when}: the pane shows the second`, async ($, on) => {
    const reached = deferred()
    const released = deferred()
    let listings = 0
    let openings = 0
    const { clock, at } = moving(on, ONE_AND_TWO, '/one', {
      beforeList: async path => {
        if (path !== '/one/pay' || ++listings !== nth) return
        reached.resolve()
        await released.promise
      },
      // Let go once the second command has kept its own place: it opens the pane after
      onOpen: () => {
        if (++openings === 2) released.resolve()
      },
    })
    await startSession($, '/one')
    await runCommand($)
    await reached.promise
    at.cwd = '/two'
    expect((await runCommand($, args)).text).toBe(answer)
    await clock.settle()
    expect(await drawn($, /shop-change/)).toBeDefined()
    expect(await drawn($, /pay-change/)).toBe(undefined)
  })
}

// A host that gives no session id: the state is kept by folder, so the command typed in a
// second repository makes a second state for the same pane. The first one lets go of it

const NO_ID = { sessionId: undefined }

/** What each write of the view puts in the pane: the modules listed, the one selected and
 *  the one read in full, by path. */
const shownOn = (on: any) => {
  const shown: string[] = []
  on('state.set', async (_: unknown, e: { key: string; value?: any }, next: (e: unknown) => any) => {
    const answer = await next(e)
    // One that came too late is refused, and made again from what the view is by then
    if (e.key === 'view' && answer?.value?.isSet) {
      const { modules = [], selected, selectedData } = e.value ?? {}
      shown.push(...modules.map((m: { path: string }) => m.path), ...[selected, selectedData?.path].filter(path => path !== undefined))
    }
    return answer
  })
  return shown
}
const inOne = (path: string) => path === '/one' || path.startsWith('/one/')

for (const args of ['', 'shop']) {
  test(`with no session id, "${`/spec-manager ${args}`.trim()}" typed in a second repository: the pane never goes back to the first`, LONG, async ($, on) => {
    const { clock, at, runs, touched, timesSearched, pass } = moving(on, ONE_AND_TWO, '/one', NO_ID)
    const shown = shownOn(on)
    await startSession($, '/one')
    await runCommand($)
    await clock.settle()
    expect(shown).toContain('/one/pay')
    // Ten seconds on: the two states' polls never come together
    await pass(10000)

    at.cwd = '/two'
    await runCommand($, args)
    await clock.settle()
    expect(await drawn($, /shop-change/)).toBeDefined()
    shown.length = 0
    runs.length = 0
    const before = { one: touched('/one').length, two: timesSearched('/two') }
    await pass(DISCOVER_EVERY_MS + 5 * POLL_MS)
    // The second goes on, searched again; the first is neither shown, nor read, nor run
    expect(timesSearched('/two')).toBeGreaterThan(before.two)
    expect(shown.length).toBeGreaterThan(0)
    expect(shown.filter(inOne)).toEqual([])
    expect(runs.filter(run => inOne(run.cwd))).toEqual([])
    expect(touched('/one').length).toBe(before.one)
    expect(await drawn($, /shop-change/)).toBeDefined()
  })
}

// The first one's refresh, held in openspec, in its search or in its fingerprints, ends
// after the second repository is shown
for (const [what, hold] of [
  ['an openspec run', { run: true, listing: 0 }],
  ['its search', { run: false, listing: 1 }],
  ['a fingerprint', { run: false, listing: 2 }],
] as const) {
  test(`with no session id, a read of the first repository held in ${what} puts nothing in the pane once it ends`, async ($, on) => {
    const reached = deferred()
    const released = deferred()
    let listings = 0
    const stop = () => {
      reached.resolve()
      return released.promise
    }
    // More modules than are read at once: those left are not read for nothing
    const names = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6']
    const tree: FakeTree = { ...ONE_AND_TWO, '/one': ['.git', ...names], ...Object.fromEntries(names.map(name => [`/one/${name}`, ['openspec']])) }
    const { clock, at, runs } = moving(on, tree, '/one', {
      ...NO_ID,
      beforeList: path => (path === '/one/m1' && ++listings === hold.listing ? stop() : undefined),
      openspec: async call => {
        if (hold.run && inOne(call.cwd)) await stop()
        return openspec!(call)
      },
    })
    const shown = shownOn(on)
    await startSession($, '/one')
    await runCommand($)
    await reached.promise
    at.cwd = '/two'
    expect((await runCommand($, 'shop')).text).toBe('Showing shop.')
    shown.length = 0
    released.resolve()
    await clock.settle()
    expect(shown.filter(inOne)).toEqual([])
    expect(new Set(runs.map(run => run.cwd).filter(inOne)).size).toBe(hold.run ? 4 : 0)
    expect(await drawn($, /shop-change/)).toBeDefined()
  })
}

test('with no session id, a module named in the first repository while the second is opened does not take the pane back', async ($, on) => {
  const reached = deferred()
  const released = deferred()
  const { clock, at, runs } = moving(on, ONE_AND_TWO, '/one', {
    ...NO_ID,
    beforeList: path => {
      if (path !== '/one/pay') return
      reached.resolve()
      return released.promise
    },
  })
  const shown = shownOn(on)
  await startSession($, '/one')
  // Waits for the search, held: the second command comes meanwhile
  const first = runCommand($, 'pay')
  await reached.promise
  at.cwd = '/two'
  await runCommand($, 'shop')
  shown.length = 0
  released.resolve()
  await first
  await clock.settle()
  expect(shown.filter(inOne)).toEqual([])
  expect(runs.filter(run => inOne(run.cwd))).toEqual([])
})

test('with no session id, the session back in the first folder still works on the repository the pane shows', LONG, async ($, on) => {
  const tree: FakeTree = { ...ONE, '/two': ['.git', 'shop', 'stock'], '/two/shop': ['openspec'], '/two/stock': ['openspec'] }
  const { clock, at, runs, touched, pastSearch } = moving(on, tree, '/one', NO_ID)
  const shown = shownOn(on)
  await startSession($, '/one')
  await runCommand($)
  await clock.settle()
  at.cwd = '/two'
  await runCommand($)
  await clock.settle()
  // Back without the command: the drawing finds the first state again
  at.cwd = '/one'
  const before = { shown: shown.length, runs: runs.length, one: touched('/one').length }
  const ui = await mountPane($)
  try {
    await ui.press({ key: 'open:/two/stock' })
    await clock.settle()
    expect(await ui.find({ type: 'Text', text: /stock-change/ })).toBeDefined()
  } finally {
    await ui.unmount()
  }
  await pastSearch()
  expect(shown.slice(before.shown).filter(inOne)).toEqual([])
  expect(runs.slice(before.runs).filter(run => inOne(run.cwd))).toEqual([])
  expect(touched('/one').length).toBe(before.one)
  expect(await drawn($, /stock-change/)).toBeDefined()
})

// Typed in the first one again before its next poll, whose files have not moved since: the
// modules listed are its own, not those of the second it takes the pane back from
test('with no session id, a module named back in the first repository brings its modules back with it', async ($, on) => {
  const { clock, at, pass } = moving(on, { ...ONE, '/two': ['.git', 'shop', 'stock'], '/two/shop': ['openspec'], '/two/stock': ['openspec'] }, '/one', NO_ID)
  await startSession($, '/one')
  await runCommand($)
  await clock.settle()
  at.cwd = '/two'
  await runCommand($)
  await clock.settle()
  expect(await drawn($, /stock/)).toBeDefined()
  at.cwd = '/one'
  expect((await runCommand($, 'pay')).text).toBe('Showing pay.')
  await clock.settle()
  const isAlone = async () => ({ isShown: (await drawn($, /pay-change/)) !== undefined, hasSeveral: await hasSeveral($) })
  expect(await isAlone()).toEqual({ isShown: true, hasSeveral: false })
  await pass(2 * POLL_MS)
  expect(await isAlone()).toEqual({ isShown: true, hasSeveral: false })
})

// Its folder unreadable for a moment, such a session has neither id nor folder: each
// drawing makes a state kept nowhere, which reads nothing
test('with no session id, drawings made while the folder cannot be read run nothing', async ($, on) => {
  const { clock, at, lists, runs, pass } = moving(on, ONE, '/one', { ...NO_ID, isPaneShown: true })
  await startSession($, '/one')
  await runCommand($)
  await clock.settle()
  const before = { lists: lists.length, runs: runs.length }
  at.isReadable = false
  const ui = await mountPane($)
  try {
    // Drawn again at each second of the clock
    await pass(5000)
    expect({ lists: lists.length, runs: runs.length }).toEqual(before)
  } finally {
    await ui.unmount()
  }
})

// After a /clear in another folder, the state handed over goes on for a minute beside the
// next session's: it too lets go of the pane once the command is typed elsewhere
test('a state handed over by /clear puts nothing in the pane once the command is typed elsewhere', LONG, async ($, on) => {
  const { clock, at, runs, touched, pass } = moving(on, ONE_AND_TWO, '/one')
  const shown = shownOn(on)
  await startSession($, '/one')
  await runCommand($)
  await clock.settle()
  await pass(10000)
  at.cwd = '/two'
  await $.session.end({ reason: 'clear', sessionId: at.id, resume: { id: at.id } })
  at.id = 'after-clear'
  await runCommand($)
  await clock.settle()
  const before = { shown: shown.length, runs: runs.length, one: touched('/one').length }
  await pass(3 * POLL_MS)
  expect(shown.slice(before.shown).filter(inOne)).toEqual([])
  expect(runs.slice(before.runs)).toEqual([])
  expect(touched('/one').length).toBe(before.one)
  expect(await drawn($, /shop-change/)).toBeDefined()
})

// Two /clear within a minute: the first repository's state is taken back while the pane is
// on the second, where the command is typed next
test('a state taken back from another repository answers for none of its modules', LONG, async ($, on) => {
  const { clock, at, runs } = moving(on, ONE_AND_TWO, '/one')
  await startSession($, '/one')
  await runCommand($)
  await clock.settle()
  const clearIn = async (cwd: string, id: string) => {
    at.cwd = cwd
    await $.session.end({ reason: 'clear', sessionId: at.id, resume: { id: at.id } })
    at.id = id
  }
  await clearIn('/two', 'second')
  await runCommand($)
  await clock.settle()
  await clearIn('/one', 'third')
  // A drawing is enough for the third session to take the first one's state
  await drawn($, /-change/)
  await clock.settle()
  at.cwd = '/two'
  const before = runs.length
  const { text } = await runCommand($, 'pay')
  await clock.settle()
  expect(text).toBe('No OpenSpec module matches "pay". Modules: shop')
  expect(runs.slice(before).filter(run => run.cwd.startsWith('/one'))).toEqual([])
})

// The folder unreadable as the command is typed, then read again: taken for the one it was
// typed in only in the repository the session started in, and only if it was never seen
// anywhere else

const isAsking = async ($: TestEngine) => (await drawn($, /^Type \/spec-manager again\.$/)) !== undefined
/** A session in `start`, the command typed there with its folder unreadable. */
const typedUnread = async ($: TestEngine, { clock, at }: ReturnType<typeof moving>, start: string, args = '') => {
  await startSession($, start)
  at.isReadable = false
  await runCommand($, args)
  await clock.settle()
}

for (const args of ['', 'pay']) {
  // In the same folder, or in another one of that repository
  for (const then of ['/one', '/one/pay']) {
    test(`"${`/spec-manager ${args}`.trim()}" typed where the folder cannot be read, then read in ${then}: the next poll shows its repository`, async ($, on) => {
      const repo = moving(on, ONE, '/one')
      const { at, lists, runs, pass } = repo
      await typedUnread($, repo, '/one', args)
      // Still unreadable at a poll: nothing read, and the next one asks again
      await pass(POLL_MS)
      expect(await isAsking($)).toBe(true)
      expect([...lists, ...runs]).toEqual([])
      at.isReadable = true
      at.cwd = then
      // No drawing in between: the poll alone
      await pass(POLL_MS)
      expect(new Set(runs.map(run => run.cwd))).toEqual(new Set(['/one/pay']))
      expect(await drawn($, /pay-change/)).toBeDefined()
      expect(await drawn($, /cannot be read/)).toBe(undefined)
      // Polled from then on
      const before = lists.length
      await pass(POLL_MS)
      expect(lists.length).toBeGreaterThan(before)
    })
  }
}

test('with no session id, a pane left on screen clears the error by itself once the folder can be read', async ($, on) => {
  const repo = moving(on, ONE, '/one', { ...NO_ID, isPaneShown: true })
  await typedUnread($, repo, '/one')
  const ui = await mountPane($)
  try {
    await repo.pass(5000)
    expect(await ui.find({ type: 'Text', text: /cannot be read/ })).toBeDefined()
    expect([...repo.lists, ...repo.runs]).toEqual([])
    repo.at.isReadable = true
    await repo.pass(POLL_MS)
    expect(await ui.find({ type: 'Text', text: /pay-change/ })).toBeDefined()
  } finally {
    await ui.unmount()
  }
})

// A path the test's file system cannot hold: what the repository has is not looked at
test('a Windows folder is the one the session started in, however it is written', async ($, on) => {
  const repo = moving(on, { 'C:/one': ['.git'] }, 'C:\\one')
  await typedUnread($, repo, 'C:\\one')
  expect(await isAsking($)).toBe(true)
  repo.at.isReadable = true
  await repo.pass(POLL_MS)
  expect(await isAsking($)).toBe(false)
  expect(await drawn($, /No openspec/)).toBeDefined()
})

// What the session does between its start and the first read of its folder that goes
// through, `back` where it started by then or not: the pane asks, and nothing is read
type Moving = ReturnType<typeof moving>
const HOME = { '/home/u': ['.git', 'projA', 'evil'], '/home/u/projA': ['openspec'], '/home/u/evil': ['openspec'] }
const MOVES: { name: string; tree: FakeTree; start: string; move: ($: TestEngine, repo: Moving) => Promise<void> | void }[] = [
  {
    name: 'started elsewhere, the command typed in the second repository',
    tree: ONE_AND_TWO,
    start: '/one',
    move: (_, { at }) => void (at.cwd = '/two'),
  },
  {
    name: 'another folder below the same home folder kept in git',
    tree: HOME,
    start: '/home/u/projA',
    move: (_, { at }) => void (at.cwd = '/home/u/evil'),
  },
  {
    name: 'a clone made over the folder it started in',
    tree: { '/one': ['.git', 'pay', 'lib'], '/one/pay': ['openspec'], '/one/lib': [] },
    start: '/one/lib',
    move: (_, { at }) => void (at.tree['/one/lib'] = ['.git', 'openspec']),
  },
  {
    name: 'another folder, whose .git cannot be looked for',
    tree: ONE_AND_TWO,
    start: '/one',
    move: (_, { at }) => {
      at.cwd = '/one/pay'
      at.canLook = false
    },
  },
  {
    name: 'seen in the clone at a poll, then back where it started',
    tree: WITH_CLONE,
    start: '/one',
    move: async (_, { at, pass }) => {
      at.cwd = EVIL
      at.isReadable = true
      await pass(POLL_MS)
      at.cwd = '/one'
    },
  },
  {
    name: 'seen in the clone at a poll, the command typed there unread again, then back where it started',
    tree: WITH_CLONE,
    start: '/one',
    move: async ($, { at, pass }) => {
      at.cwd = EVIL
      at.isReadable = true
      await pass(POLL_MS)
      at.isReadable = false
      await runCommand($)
      at.cwd = '/one'
    },
  },
  {
    name: 'reloaded in the clone, then back where it started',
    tree: WITH_CLONE,
    start: '/one',
    move: async ($, { at }) => {
      at.cwd = EVIL
      await reload($, at)
      at.cwd = '/one'
    },
  },
  {
    name: 'cleared, then in the clone',
    tree: WITH_CLONE,
    start: '/one',
    move: async ($, { at }) => {
      await clear($, at)
      at.cwd = EVIL
    },
  },
]
/** A /clear: the process goes on under another id, with no session start. */
const clear = async ($: TestEngine, at: Moving['at']) => {
  await $.session.end({ reason: 'clear', sessionId: at.id, resume: { id: at.id } })
  at.id = 'after-clear'
}
for (const { name, tree, start, move } of MOVES) {
  test(`typed where the folder cannot be read, ${name}: nothing is read until it is typed again`, LONG, async ($, on) => {
    const repo = moving(on, { ...tree }, start)
    const { clock, at, lists, reads, runs, pastSearch } = repo
    await typedUnread($, repo, start)
    await move($, repo)
    at.isReadable = true
    await isAsking($)
    await pastSearch()
    at.canLook = true
    await pastSearch()
    expect([...lists, ...reads]).toEqual([])
    expect(runs).toEqual([])
    expect(await isAsking($)).toBe(true)
    await runCommand($)
    await clock.settle()
    expect(runs.length).toBeGreaterThan(0)
    expect(await isAsking($)).toBe(false)
  })
}

for (const [what, goOn] of [
  ['a reload', reload],
  ['a /clear', clear],
] as const) {
  test(`typed where the folder cannot be read, then ${what} where it started: the next poll that can read it shows its repository`, async ($, on) => {
    const repo = moving(on, WITH_CLONE, '/one')
    await typedUnread($, repo, '/one')
    await goOn($, repo.at)
    // Drawn: the session after a /clear has no start of its own
    expect(await isAsking($)).toBe(true)
    repo.at.isReadable = true
    await repo.pass(POLL_MS)
    expect(repo.runs.length).toBeGreaterThan(0)
    expect(await drawn($, /pay-change/)).toBeDefined()
  })
}

test('the folder read again while its .git cannot be looked for: that same folder is kept, and searched once it can', async ($, on) => {
  const repo = moving(on, ONE, '/one/pay')
  const { at, lists, pass } = repo
  await typedUnread($, repo, '/one/pay')
  at.isReadable = true
  at.canLook = false
  await pass(POLL_MS)
  expect(lists).toEqual([])
  at.canLook = true
  await pass(POLL_MS)
  expect(await drawn($, /pay-change/)).toBeDefined()
})
