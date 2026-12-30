import { expect, test } from 'claude-code/testing'

import { DISCOVER_EVERY_MS, POLL_MS } from './config'
import { fakeRepo, mountPane, runCommand, startSession } from './fake-repo.test.helpers'
import type { FakeRepoOptions, FakeTree, On } from './fake-repo.test.helpers'

// Without openspec/, a session start opens no pane and arms nothing: /spec-manager does,
// and from then on the polls find an openspec/ made later.
// `dirs` is read at each call, so a test can add an openspec/ mid-session
const session = (on: On, dirs: FakeTree, cwd: FakeRepoOptions['cwd'] = '/repo') => {
  // The pane, once open, not shown: the clock's one-second ticks redraw nothing, and five
  // minutes of them stay quick
  return fakeRepo(on, { tree: dirs, cwd, isPaneShown: false })
}

test('no pane at session start in a repository without openspec/: nothing listed, nothing armed',
  // Past a search and a poll of the clock: quick while nothing is armed, given room if it were
  { timeoutMs: 20000 },
  async ($, on) => {
  const { clock, lists: listed, opened } = session(on, { '/repo': ['.git', 'src'] })
  await startSession($)
  await clock.settle()
  // Nothing looked at, past the first search of the tree and a poll
  await clock.advance(DISCOVER_EVERY_MS + POLL_MS)
  await clock.settle()
  expect(listed).toEqual([])
  expect(opened).toEqual([])
  // /spec-manager opens it, to say there is nothing to show: it searches the tree itself,
  // the top and below it
  await runCommand($)
  await clock.settle()
  expect(listed).toContain('/repo')
  expect(listed).toContain('/repo/src')
  expect(opened).toEqual(['spec-manager'])
})

test('without openspec/, the tree is not walked at every poll, and an openspec init still shows up', async ($, on) => {
  const dirs: FakeTree = { '/repo': ['.git', 'src'], '/repo/src': ['a', 'b'] }
  const { clock, lists: listed, opened } = session(on, dirs)
  await startSession($)
  await runCommand($)
  await clock.settle()
  const walked = listed.filter(path => path === '/repo/src').length
  // The first look did walk the tree: the counts below compare with a walk that happened
  expect(walked).toBeGreaterThan(0)

  // Three polls, then the one that finds openspec/, all before the next search: no new
  // walk of the tree in between (the test leans on the search coming after four polls)
  expect(DISCOVER_EVERY_MS).toBeGreaterThan(4 * POLL_MS)
  for (let i = 0; i < 3; i++) await clock.advance(POLL_MS)
  await clock.settle()
  expect(listed.filter(path => path === '/repo/src').length).toBe(walked)
  expect(listed).not.toContain('/repo/openspec')

  // `openspec init` at the repository top: the next poll finds it and reads it
  dirs['/repo'] = [...dirs['/repo']!, 'openspec']
  await clock.advance(POLL_MS)
  await clock.settle()
  expect(listed).toContain('/repo/openspec')
  expect(opened).toEqual(['spec-manager'])
})

// The look where `openspec init` is run may fail (the folder gone, unreadable): the polls
// go on, and the search of the whole tree still comes every few minutes
test('a failing look for openspec/ does not stop the 5 minutes\' walk',
  { timeoutMs: 20000 },
  async ($, on) => {
  const dirs: FakeTree = { '/repo': ['.git', 'src'], '/repo/src': ['a'], '/repo/src/a': [] }
  // Each look at /repo/openspec, every one failing
  let failedLooks = 0
  const repo = fakeRepo(on, {
    tree: dirs,
    isPaneShown: false,
    exists: path => {
      if (path === '/repo/openspec') failedLooks++
      if (path.endsWith('/openspec')) throw new Error('EACCES')
      return path === '/repo/.git'
    },
  })
  await startSession($)
  await runCommand($)
  await repo.clock.settle()
  // A poll looks where `openspec init` is run, and the look fails; the next poll looks again
  await repo.clock.advance(POLL_MS)
  await repo.clock.settle()
  const looks = failedLooks
  expect(looks).toBeGreaterThan(0)
  await repo.clock.advance(POLL_MS)
  await repo.clock.settle()
  expect(failedLooks).toBeGreaterThan(looks)
  const walked = repo.lists.filter(path => path === '/repo/src').length
  dirs['/repo/src/a'] = ['openspec']
  await repo.clock.advance(DISCOVER_EVERY_MS + POLL_MS)
  await repo.clock.settle()
  expect(repo.lists.filter(path => path === '/repo/src').length).toBeGreaterThan(walked)
  expect(repo.lists).toContain('/repo/src/a/openspec')
})

test('an openspec/ made deeper in the tree shows up at the 5 minutes\' walk',
  // Five minutes of the clock's one-second ticks take real time: more than the default
  // 5 seconds on a busy machine
  { timeoutMs: 20000 },
  async ($, on) => {
  const dirs: FakeTree = { '/repo': ['.git', 'src'], '/repo/src': ['a'], '/repo/src/a': [] }
  const { clock, lists: listed } = session(on, dirs)
  await startSession($)
  await runCommand($)
  await clock.settle()
  // `openspec init` in /repo/src/a: not where each poll looks, the 5 minutes' walk finds it
  dirs['/repo/src/a'] = ['openspec']
  await clock.advance(POLL_MS)
  await clock.settle()
  expect(listed).not.toContain('/repo/src/a/openspec')
  const walked = listed.filter(path => path === '/repo/src').length
  await clock.advance(DISCOVER_EVERY_MS)
  await clock.settle()
  expect(listed.filter(path => path === '/repo/src').length).toBeGreaterThan(walked)
  expect(listed).toContain('/repo/src/a/openspec')
})

test('an error that has passed leaves the pane, even with no module to read', async ($, on) => {
  // The first look fails (the session's folder cannot be read), the next ones go through,
  // in a repository with no module: nothing is read, nothing moves
  let isReadable = false
  const { clock } = session(on, { '/repo': ['.git', 'src'] }, () => (isReadable ? '/repo' : { deny: 'folder not readable' }))
  const pane = async () => {
    const ui = await mountPane($)
    try {
      return (await ui.find({ type: 'Box' }))?.text ?? (await ui.find({ type: 'Text' }))?.text ?? ''
    } finally {
      await ui.unmount()
    }
  }
  await startSession($)
  await runCommand($)
  await clock.settle()
  expect(await pane()).toContain('folder not readable')
  // The folder readable again: the next poll, with nobody asking, finds no module and the
  // error goes
  isReadable = true
  await clock.advance(POLL_MS)
  await clock.settle()
  const after = await pane()
  expect(after).not.toContain('folder not readable')
  expect(after).toContain('No openspec/ folder')
})
