import { expect, test } from 'claude-code/testing'

import { AT_ONCE, HANDOVER_MS, POLL_MS } from './config'
import { NOTHING, deferred, dir, fakeRepo, file, mountPane, ran, runCommand, startSession } from './fake-repo.test.helpers'
import type { FakeRepoOptions, On } from './fake-repo.test.helpers'

// The polling lives as long as the pane: gone, it stops; drawn again with nothing
// polling for it (a reload, a /clear taken too late), it starts again; drawn nowhere yet,
// it reads nothing.

/** One module at the repository top, whose change's tasks.md time `touch` moves. */
const oneModule = (on: On, extra: Partial<FakeRepoOptions> = {}) => {
  let mtime = 0
  const repo = fakeRepo(on, {
    tree: () => ({ '/repo': ['.git', 'openspec'], '/repo/openspec': [dir('changes')], '/repo/openspec/changes': [dir('add-x')], '/repo/openspec/changes/add-x': [file('tasks.md', { mtimeMs: mtime })] }),
    openspec: ({ command }) => ran(command === 'list' ? { changes: [{ name: 'add-x', completedTasks: 0, totalTasks: 0 }] } : NOTHING),
    ...extra,
  })
  return { ...repo, touch: () => mtime++ }
}

/** What one poll runs once the module's files moved: the module, the only one, read in
 *  full (list, status, specs, archive). Twice that would be two pollings side by side. */
const ONE_POLL = 4

/** A poll's worth of time with the files moved first: a pane still polling runs openspec. */
const pollAfterTouch = async (repo: ReturnType<typeof oneModule>) => {
  const before = repo.runs.length
  repo.touch()
  await repo.clock.advance(POLL_MS)
  await repo.clock.settle()
  return repo.runs.length - before
}

// A closed pane is no longer in the engine's list: its polling stops at the next poll,
// whether or not its close was seen (tests cannot raise the close itself)
test('a pane the engine no longer lists stops its polling', async ($, on) => {
  let isListed = true
  const repo = oneModule(on)
  on('ui.panes', () => ({ value: isListed ? [{ id: 'spec-manager', title: 'Spec Manager', isShown: true, isFocused: false, isPlaced: true }] : [] }))
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  expect(await pollAfterTouch(repo)).toBe(ONE_POLL)
  isListed = false
  expect(await pollAfterTouch(repo)).toBe(0)
  expect(await pollAfterTouch(repo)).toBe(0)
})

// The same while openspec still runs in the first modules: those not read yet are not
test('a pane the engine no longer lists stops the refresh under way', async ($, on) => {
  let isListed = true
  const { promise: released, resolve: release } = deferred()
  const names = Array.from({ length: 3 * AT_ONCE }, (_, i) => `m${i}`)
  const repo = fakeRepo(on, {
    tree: { '/repo': ['.git', ...names], ...Object.fromEntries(names.map(name => [`/repo/${name}`, ['openspec']])) },
    openspec: async () => {
      await released
      return ran(NOTHING)
    },
  })
  on('ui.panes', () => ({ value: isListed ? [{ id: 'spec-manager', title: 'Spec Manager', isShown: true, isFocused: false, isPlaced: true }] : [] }))
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  const ranIn = () => new Set(repo.runs.map(run => run.cwd)).size
  expect(ranIn()).toBe(AT_ONCE)
  isListed = false
  await repo.clock.advance(POLL_MS)
  await repo.clock.settle()
  release()
  await repo.clock.settle()
  expect(ranIn()).toBe(AT_ONCE)
})

// A drawing that starts while the pane is listed and ends once it is gone from the list
// (closed while it was being drawn) starts no polling and reads nothing again. The close
// lands on the drawing's first call to the engine, the session's folder, asked before
// anything else it does: from then on the engine lists the pane no more
test('a drawing of a pane closed while it is drawn starts nothing', async ($, on) => {
  let isListed = true
  let closeOnNextAsk = false
  let listedWhenClosed: boolean | undefined
  let asksAfterClose = 0
  const repo = oneModule(on, {
    cwd: () => {
      if (closeOnNextAsk) {
        closeOnNextAsk = false
        listedWhenClosed = isListed
        isListed = false
      }
      return '/repo'
    },
  })
  on('ui.panes', () => {
    if (listedWhenClosed !== undefined) asksAfterClose++
    return { value: isListed ? [{ id: 'spec-manager', title: 'Spec Manager', isShown: true, isFocused: false, isPlaced: true }] : [] }
  })
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  // Off the list, the next poll stops the polling: nothing polls when the drawing starts
  isListed = false
  expect(await pollAfterTouch(repo)).toBe(0)

  isListed = true
  const before = repo.runs.length
  closeOnNextAsk = true
  const ui = await mountPane($)
  await repo.clock.settle()
  await ui.unmount()
  // Listed when the drawing began, gone before it looked whether to poll again
  expect(listedWhenClosed).toBe(true)
  expect(asksAfterClose > 0).toBe(true)
  expect(repo.runs.length).toBe(before)
  // Listed again: a polling the drawing had started would now run openspec at its poll
  isListed = true
  expect(await pollAfterTouch(repo)).toBe(0)
})

// Closed, then opened again on the overview: the other modules' cards are read afresh at
// once, not at the next poll
test('a pane opened again on the overview reads every module afresh at once', async ($, on) => {
  let isListed = true
  const repo = fakeRepo(on, {
    tree: { '/repo': ['.git', 'a', 'b'], '/repo/a': ['openspec'], '/repo/b': ['openspec'] },
    openspec: ({ command }) => ran(command === 'list' ? { changes: [{ name: 'add-x', completedTasks: 0, totalTasks: 0 }] } : NOTHING),
  })
  on('ui.panes', () => ({ value: isListed ? [{ id: 'spec-manager', title: 'Spec Manager', isShown: true, isFocused: false, isPlaced: true }] : [] }))
  await startSession($)
  await runCommand($, 'all')
  await repo.clock.settle()
  // Closed: the next poll stops the polling
  isListed = false
  await repo.clock.advance(POLL_MS)
  await repo.clock.settle()
  isListed = true
  const before = repo.runs.length
  await runCommand($, 'all')
  await repo.clock.settle()
  expect(new Set(repo.runs.slice(before).map(run => run.cwd))).toEqual(new Set(['/repo/a', '/repo/b']))
})

test('a pane drawn nowhere yet reads nothing at each poll, and starts once drawn', async ($, on) => {
  let isPlaced = false
  // No surface attached: the opening answers that it waits undrawn, and the list says so
  const repo = oneModule(on, { onOpen: () => (isPlaced ? undefined : { isPlaced: false, reason: 'no-surface' }) })
  on('ui.panes', () => ({ value: [{ id: 'spec-manager', title: 'Spec Manager', isShown: false, isFocused: false, isPlaced }] }))
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  expect(await pollAfterTouch(repo)).toBe(0)
  expect(await pollAfterTouch(repo)).toBe(0)

  // A surface attaches and draws it, on two surfaces at once: the drawing starts one polling only
  isPlaced = true
  const drawings = await Promise.all([mountPane($), mountPane($, { surface: 'terminal' })])
  await repo.clock.settle()
  for (const ui of drawings) await ui.unmount()
  expect(await pollAfterTouch(repo)).toBe(ONE_POLL)
})

// A session that starts while the pane, open from before (a reload), waits for a surface:
// nothing is read for it until one draws it
test('a session start with the pane open but drawn nowhere reads nothing until it is drawn', async ($, on) => {
  let isPlaced = false
  let id = 'first'
  const repo = oneModule(on, { sessionId: () => id, onOpen: () => ({ isPlaced: false, reason: 'no-surface' }) })
  on('ui.panes', () => ({ value: [{ id: 'spec-manager', title: 'Spec Manager', isShown: false, isFocused: false, isPlaced }] }))
  on('session.end', (_: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  // What the plugin keeps of the session goes, as a reload loses it
  await $.session.end({ reason: 'other', sessionId: 'first', resume: { id: 'first' } })
  id = 'second'
  repo.runs.length = 0
  await startSession($)
  await repo.clock.settle()
  expect(repo.runs).toEqual([])
  expect(await pollAfterTouch(repo)).toBe(0)
  // A surface draws it: it reads, and polls from then on
  isPlaced = true
  const ui = await mountPane($)
  await repo.clock.settle()
  await ui.unmount()
  expect(repo.runs.length).toBeGreaterThan(0)
  expect(await pollAfterTouch(repo)).toBe(ONE_POLL)
})

// arm() takes what $.clock.every gives back, even for a timer the engine refuses: once
// armed, a pane has its timers, so its drawings try nothing more, however many there are
test('a timer the engine refuses is not asked for again at each drawing', async ($, on) => {
  let refusals = 0
  const repo = oneModule(on, { isPaneShown: true, refuseTimers: () => (refusals++, true) })
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  const asked = refusals
  expect(asked).toBeGreaterThan(0)
  for (let i = 0; i < 5; i++) {
    const ui = await mountPane($)
    await repo.clock.settle()
    await ui.unmount()
  }
  expect(refusals).toBe(asked)
})

test('a session start that finds the pane still up, after a reload, polls again', async ($, on) => {
  let id = 'first'
  const repo = oneModule(on, { sessionId: () => id, isPaneShown: true })
  on('session.end', (_: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  expect(await pollAfterTouch(repo)).toBe(ONE_POLL)
  // The timers stop, as a reload stops them; the pane stays up in the engine's record
  await $.session.end({ reason: 'other', sessionId: 'first', resume: { id: 'first' } })
  expect(await pollAfterTouch(repo)).toBe(0)

  // The start resumes the polling, and the pane drawn right after adds none beside it
  id = 'second'
  await startSession($)
  const ui = await mountPane($)
  await repo.clock.settle()
  await ui.unmount()
  expect(await pollAfterTouch(repo)).toBe(ONE_POLL)
})

test('after /clear with the pane hidden past the handover, its next drawing polls again', async ($, on) => {
  let id = 'before-clear'
  const repo = oneModule(on, { sessionId: () => id, isPaneShown: false })
  on('session.end', (_: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  expect(await pollAfterTouch(repo)).toBe(ONE_POLL)

  await $.session.end({ reason: 'clear', sessionId: 'before-clear', resume: { id: 'before-clear' } })
  id = 'after-clear'
  // Nothing draws the pane while it is hidden: the state handed over is let go
  await repo.clock.advance(HANDOVER_MS + 1000)
  await repo.clock.settle()
  expect(await pollAfterTouch(repo)).toBe(0)

  // Shown again: its drawing finds nothing polling and starts it, once, however often it
  // is drawn
  const drawings = await Promise.all([mountPane($), mountPane($, { surface: 'terminal' })])
  await repo.clock.settle()
  for (const ui of drawings) await ui.unmount()
  expect(await pollAfterTouch(repo)).toBe(ONE_POLL)
})
