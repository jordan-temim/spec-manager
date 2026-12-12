import { expect, mock, test } from 'claude-code/testing'

import { DISCOVER_EVERY_MS, POLL_MS } from './load'

// A session start opens the pane by itself where OpenSpec is: an openspec/ in the session's
// folder or one above it, up to the repo top (the nearest .git upward). A module deeper in
// the tree waits for /spec-manager. Every listing is recorded in `listed`, every run in `runs`
type Options = { gits?: string[]; isRefused?: boolean }
const session = (on: any, cwd: string, dirs: Record<string, string[]>, opened: string[], listed: string[] = [], runs: string[] = [], { gits = ['/repo/.git'], isRefused = false }: Options = {}) => {
  const clock = mock.clock(on)
  mock.store(on)
  on('session.cwd', () => ({ value: cwd }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({ value: gits.includes(e.path) }))
  on('fs.list', (_: unknown, e: { path: string }) => {
    listed.push(e.path)
    return { value: (dirs[e.path] ?? []).map(name => ({ name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false })) }
  })
  on('fs.read', () => ({ deny: 'ENOENT' }))
  on('process.run', (_: unknown, e: { argv: readonly string[] }) => {
    runs.push(e.argv.join(' '))
    return { value: { exitCode: 0, stdout: JSON.stringify({ changes: [], specs: [] }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  // The engine's own session start and command registry, beneath the plugin
  on('command.register', () => ({ value: { command: 'spec-manager' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.open', (_: unknown, e: { id: string }) => {
    if (isRefused) return { deny: 'no surface yet' }
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  return clock
}
const start = ($: any, cwd: string) => $.session.start({ cwd, surface: 'desktop', isInteractive: true })
const open = ($: any) => $.command.run({ command: 'spec-manager', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })

test('a session started at a repository top holding openspec/ opens the pane and reads it', async ($, on) => {
  const opened: string[] = []
  const runs: string[] = []
  const clock = session(on, '/repo', { '/repo': ['.git', 'openspec'] }, opened, [], runs)
  await start($, '/repo')
  await clock.settle()
  expect(opened).toEqual(['spec-manager'])
  expect(runs.some(run => run.startsWith('openspec list'))).toBe(true)
})

test('a session started inside a module, below its openspec/, opens the pane: its folder, then the one above', async ($, on) => {
  const opened: string[] = []
  const listed: string[] = []
  const dirs = { '/repo': ['.git', 'packages'], '/repo/packages': ['paiement'], '/repo/packages/paiement': ['openspec', 'src'] }
  const clock = session(on, '/repo/packages/paiement/src', dirs, opened, listed)
  await start($, '/repo/packages/paiement/src')
  await clock.settle()
  expect(opened).toEqual(['spec-manager'])
  // The way up stops at the first openspec/: the pane's own reads come after
  expect(listed.slice(0, 2)).toEqual(['/repo/packages/paiement/src', '/repo/packages/paiement'])
})

test('a module deeper than the session\'s folder: no pane, nothing but the folders up to the top listed, until /spec-manager',
  { timeoutMs: 20000 },
  async ($, on) => {
  const opened: string[] = []
  const listed: string[] = []
  const runs: string[] = []
  const dirs = { '/repo': ['.git', 'packages'], '/repo/packages': ['paiement'], '/repo/packages/paiement': ['openspec'] }
  const clock = session(on, '/repo', dirs, opened, listed, runs)
  await start($, '/repo')
  await clock.settle()
  // Past a search and a poll, still nothing more: no pane, no other folder, no run
  await clock.advance(DISCOVER_EVERY_MS + POLL_MS)
  await clock.settle()
  expect(opened).toEqual([])
  expect(listed).toEqual(['/repo'])
  expect(runs).toEqual([])
  // /spec-manager searches the tree and finds it
  await open($)
  await clock.settle()
  expect(opened).toEqual(['spec-manager'])
  expect(listed).toContain('/repo/packages/paiement')
})

test('an openspec/ above the repository top is not the repository\'s: no pane, the folders above it never listed', async ($, on) => {
  const opened: string[] = []
  const listed: string[] = []
  const clock = session(on, '/work/repo/app', { '/work': ['openspec', 'repo'], '/work/repo': ['.git', 'app'] }, opened, listed, [], { gits: ['/work/repo/.git'] })
  await start($, '/work/repo/app')
  await clock.settle()
  expect(opened).toEqual([])
  expect(listed).toEqual(['/work/repo/app', '/work/repo'])
})

test('outside any repository the session\'s folder alone is looked at, not its parents', async ($, on) => {
  const opened: string[] = []
  const listed: string[] = []
  const clock = session(on, '/work/notes', { '/work': ['openspec', 'notes'] }, opened, listed, [], { gits: [] })
  await start($, '/work/notes')
  await clock.settle()
  expect(opened).toEqual([])
  expect(listed).toEqual(['/work/notes'])
})

test('an opening refused at session start leaves nothing armed: no poll looks at the files again',
  { timeoutMs: 20000 },
  async ($, on) => {
  const opened: string[] = []
  const listed: string[] = []
  const clock = session(on, '/repo', { '/repo': ['.git', 'openspec'] }, opened, listed, [], { isRefused: true })
  await start($, '/repo')
  await clock.settle()
  // Each poll fingerprints the module's openspec/ by listing it: none after the start's
  const afterStart = listed.length
  await clock.advance(DISCOVER_EVERY_MS + POLL_MS)
  await clock.settle()
  expect(opened).toEqual([])
  expect(listed.length).toBe(afterStart)
})
