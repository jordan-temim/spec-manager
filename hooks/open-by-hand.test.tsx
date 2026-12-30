import { expect, test } from 'claude-code/testing'

import { DISCOVER_EVERY_MS, POLL_MS } from './config'
import { fakeRepo, runCommand, startSession } from './fake-repo.test.helpers'
import type { FakeTree, On } from './fake-repo.test.helpers'

// The pane never opens by itself: a session start lists, reads and runs nothing, wherever
// it starts, an openspec/ in its own folder included. /spec-manager opens it and reads.
// Only /repo/.git answers that it exists: no openspec/ does, so each one the plugin finds,
// it found by listing its parent
const session = (on: On, cwd: string, dirs: FakeTree) => {
  return fakeRepo(on, { cwd, tree: dirs, exists: path => path === '/repo/.git', isPaneShown: false })
}

const DEEPER: FakeTree = { '/repo': ['.git', 'packages'], '/repo/packages': ['paiement'], '/repo/packages/paiement': ['openspec', 'src'] }
// Where the session starts, the tree, and the module /spec-manager then finds and runs in
const STARTS: [where: string, cwd: string, dirs: FakeTree, module: string][] = [
  ['at a repository top holding openspec/', '/repo', { '/repo': ['.git', 'openspec'] }, '/repo'],
  ['inside a module, below its openspec/', '/repo/packages/paiement/src', DEEPER, '/repo/packages/paiement'],
  ['in its module\'s own folder', '/repo/packages/paiement', DEEPER, '/repo/packages/paiement'],
  ['above a module deeper in the tree', '/repo', DEEPER, '/repo/packages/paiement'],
]
for (const [where, cwd, dirs, module] of STARTS) {
  test(`a session started ${where}: no pane, nothing listed, read or run, until /spec-manager`,
    // Past a search and a poll of the clock: quick while nothing is armed, given room if it were
    { timeoutMs: 20000 },
    async ($, on) => {
    const { clock, lists, reads, runs, opened, unexpected } = session(on, cwd, dirs)
    await startSession($, cwd)
    await clock.settle()
    await clock.advance(DISCOVER_EVERY_MS + POLL_MS)
    await clock.settle()
    expect(opened).toEqual([])
    expect(lists).toEqual([])
    expect(reads).toEqual([])
    expect(runs).toEqual([])
    expect(unexpected).toEqual([])
    // /spec-manager opens the pane, searches the tree and runs openspec in the module, and
    // nowhere else: not in the session's folder when it is not the module's
    await runCommand($)
    await clock.settle()
    expect(opened).toEqual(['spec-manager'])
    expect(runs.some(({ argv: [cmd, verb], cwd: at }) => cmd === 'openspec' && verb === 'list' && at === module)).toBe(true)
    expect(runs.filter(run => run.cwd !== module)).toEqual([])
    expect(unexpected).toEqual([])
  })
}
