import { expect, mock, test } from 'claude-code/testing'

// A session start opens the pane by itself where OpenSpec is: an openspec/ in the session's
// folder or one above it, up to the repo top. A module deeper in the tree waits for
// /spec-manager. Every listing is recorded in `listed`, every run in `runs`
const session = (on: any, cwd: string, dirs: Record<string, string[]>, opened: string[], listed: string[] = [], runs: string[] = []) => {
  const clock = mock.clock(on)
  mock.store(on)
  on('session.cwd', () => ({ value: cwd }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({ value: e.path === '/repo/.git' }))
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

test("a session started inside a module, below its openspec/, opens the pane", async ($, on) => {
  const opened: string[] = []
  const dirs = { '/repo': ['.git', 'packages'], '/repo/packages': ['paiement'], '/repo/packages/paiement': ['openspec', 'src'] }
  const clock = session(on, '/repo/packages/paiement/src', dirs, opened)
  await start($, '/repo/packages/paiement/src')
  await clock.settle()
  expect(opened).toEqual(['spec-manager'])
})

test('a module deeper than the session\'s folder: no pane, nothing but the folders up to the top listed, until /spec-manager', async ($, on) => {
  const opened: string[] = []
  const listed: string[] = []
  const runs: string[] = []
  const dirs = { '/repo': ['.git', 'packages'], '/repo/packages': ['paiement'], '/repo/packages/paiement': ['openspec'] }
  const clock = session(on, '/repo', dirs, opened, listed, runs)
  await start($, '/repo')
  await clock.settle()
  // Long after the start, still nothing more: no pane, no other folder, no run, no poll
  await clock.advance(10 * 60000)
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
