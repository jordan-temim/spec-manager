import { expect, test } from 'claude-code/testing'

import { DISCOVER_EVERY_MS, POLL_MS } from './config'
import { fakeRepo, runCommand, startSession } from './fake-repo.test.helpers'
import type { FakeTree, On } from './fake-repo.test.helpers'

// A session start opens the pane by itself where OpenSpec is: an openspec/ in the session's
// folder or one above it, up to the repo top (the nearest .git upward). A module deeper in
// the tree waits for /spec-manager.
// Only the `gits` answer that they exist: no openspec/ does, so each one the plugin finds,
// it found by listing its parent
type Options = { gits?: string[]; isRefused?: boolean }
const session = (on: On, cwd: string, dirs: FakeTree, { gits = ['/repo/.git'], isRefused = false }: Options = {}) => {
  const repo = fakeRepo(on, {
    cwd,
    tree: dirs,
    exists: path => gits.includes(path),
    // A host with no surface yet refuses to place the pane
    onOpen: () => (isRefused ? { deny: 'no surface yet' } : undefined),
  })
  on('ui.panes', () => ({ value: [] }))
  return repo
}

test('a session started at a repository top holding openspec/ opens the pane and reads it', async ($, on) => {
  const { clock, opened, runs } = session(on, '/repo', { '/repo': ['.git', 'openspec'] })
  await startSession($, '/repo')
  await clock.settle()
  expect(opened).toEqual(['spec-manager'])
  expect(runs.some(run => run.argv.join(' ').startsWith('openspec list'))).toBe(true)
})

test('a session started inside a module, below its openspec/, opens the pane: its folder, then the one above', async ($, on) => {
  const dirs = { '/repo': ['.git', 'packages'], '/repo/packages': ['paiement'], '/repo/packages/paiement': ['openspec', 'src'] }
  const { clock, lists: listed, opened } = session(on, '/repo/packages/paiement/src', dirs)
  await startSession($, '/repo/packages/paiement/src')
  await clock.settle()
  expect(opened).toEqual(['spec-manager'])
  // The way up stops at the first openspec/: the pane's own reads come after
  expect(listed.slice(0, 2)).toEqual(['/repo/packages/paiement/src', '/repo/packages/paiement'])
})

test('a module deeper than the session\'s folder: no pane, nothing but the folders up to the top listed, until /spec-manager',
  { timeoutMs: 20000 },
  async ($, on) => {
  const dirs = { '/repo': ['.git', 'packages'], '/repo/packages': ['paiement'], '/repo/packages/paiement': ['openspec'] }
  const { clock, lists: listed, opened, runs, unexpected } = session(on, '/repo', dirs)
  await startSession($, '/repo')
  await clock.settle()
  // Past a search and a poll, still nothing more: no pane, no other folder, no run
  await clock.advance(DISCOVER_EVERY_MS + POLL_MS)
  await clock.settle()
  expect(opened).toEqual([])
  expect(listed).toEqual(['/repo'])
  expect(runs).toEqual([])
  expect(unexpected).toEqual([])
  // /spec-manager searches the tree and finds it
  await runCommand($)
  await clock.settle()
  expect(opened).toEqual(['spec-manager'])
  expect(listed).toContain('/repo/packages/paiement')
})

test('an openspec/ above the repository top is not the repository\'s: no pane, the folders above it never listed', async ($, on) => {
  const { clock, lists: listed, opened } = session(on, '/work/repo/app', { '/work': ['openspec', 'repo'], '/work/repo': ['.git', 'app'] }, { gits: ['/work/repo/.git'] })
  await startSession($, '/work/repo/app')
  await clock.settle()
  expect(opened).toEqual([])
  expect(listed).toEqual(['/work/repo/app', '/work/repo'])
})

test('outside any repository the session\'s folder alone is looked at, not its parents', async ($, on) => {
  const { clock, lists: listed, opened } = session(on, '/work/notes', { '/work': ['openspec', 'notes'] }, { gits: [] })
  await startSession($, '/work/notes')
  await clock.settle()
  expect(opened).toEqual([])
  expect(listed).toEqual(['/work/notes'])
})

test('an opening refused at session start leaves nothing armed: no poll looks at the files again',
  { timeoutMs: 20000 },
  async ($, on) => {
  const { clock, lists: listed, opened } = session(on, '/repo', { '/repo': ['.git', 'openspec'] }, { isRefused: true })
  await startSession($, '/repo')
  await clock.settle()
  // Each poll fingerprints the module's openspec/ by listing it: none after the start's
  const afterStart = listed.length
  await clock.advance(DISCOVER_EVERY_MS + POLL_MS)
  await clock.settle()
  expect(opened).toEqual([])
  expect(listed.length).toBe(afterStart)
})
