import { expect, test } from 'claude-code/testing'

import { NOTHING, deferred, fakeRepo, mountPane, ran, runCommand, startSession } from './fake-repo.test.helpers'
import type { On, OpenspecCall } from './fake-repo.test.helpers'

// /spec-manager typed again, elsewhere, before the first one is done: what each asked for,
// downloads above all, holds in the repository it was typed in

const LONG = { timeoutMs: 20000 }
const TREE: Record<string, string[]> = {
  '/one': ['.git', 'pay', 'web'],
  '/one/pay': ['openspec'],
  '/one/web': ['openspec'],
  '/two': ['.git', 'pay', 'shop'],
  '/two/pay': ['openspec'],
  '/two/shop': ['openspec'],
}
const BLOCKED = { changes: [], status: [{ severity: 'error', code: 'preset_download_failed', message: "Couldn't download the preset collection https://192.0.2.1/team.git: bogus count in GIT_CONFIG_COUNT." }] }

/** The two repositories, no module's presets downloaded yet. */
const fixture = (on: On, options: Partial<Parameters<typeof fakeRepo>[1]> = {}) => {
  const at = { cwd: '/one', id: 'first', isReadable: true }
  const downloaded: string[] = []
  const repo = fakeRepo(on, {
    cwd: () => (at.isReadable ? at.cwd : { deny: 'no folder' }) as any,
    sessionId: () => at.id,
    tree: TREE,
    isPaneShown: false,
    openspec: ({ command, cwd }: OpenspecCall) => {
      if (!downloaded.includes(cwd)) {
        if (repo.started.at(-1)?.init?.env?.GIT_CONFIG_COUNT) return ran(BLOCKED, { exitCode: 1 })
        downloaded.push(cwd)
      }
      return ran(command === 'list' ? { changes: [] } : NOTHING)
    },
    ...options,
  })
  ;(on as any)('session.end', (_: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  return { ...repo, at, downloaded }
}
const MOVED = '/spec-manager was typed in another repository since: the pane shows that one.'

test('a module named in one repository is not looked for in the next', LONG, async ($, on) => {
  const reached = deferred()
  const released = deferred()
  let isHeld = true
  const { at, clock, downloaded } = fixture(on, {
    beforeList: async path => {
      if (!isHeld || path !== '/one/pay') return
      isHeld = false
      reached.resolve()
      await released.promise
    },
  })
  await startSession($, '/one')
  const first = runCommand($, 'pay')
  await reached.promise
  at.cwd = '/two'
  const second = runCommand($, 'shop')
  await clock.settle()
  released.resolve()
  expect((await first).text).toBe(MOVED)
  expect((await second).text).toBe('Showing shop.')
  await clock.settle()
  expect(downloaded).toEqual(['/two/shop'])
})

test('the modules asked for in a folder are still, once it is typed in another of that repository', LONG, async ($, on) => {
  const reached = deferred()
  const released = deferred()
  let isHeld = false
  const { at, clock, downloaded } = fixture(on, {
    beforeList: async path => {
      if (!isHeld || path !== '/one/pay') return
      isHeld = false
      reached.resolve()
      await released.promise
    },
  })
  await startSession($, '/one')
  await runCommand($, 'nothing')
  await clock.settle()
  expect(downloaded).toEqual([])
  // Typed while a check runs: all it asks for waits
  isHeld = true
  const polled = clock.advance(30000)
  await reached.promise
  await runCommand($, '')
  at.cwd = '/one/web'
  const second = runCommand($, 'web')
  await clock.settle()
  released.resolve()
  await second
  await polled
  await clock.settle()
  expect([...downloaded].sort()).toEqual(['/one/pay', '/one/web'])
})

test('the folder unreadable, a state taken back from another repository goes where the pane is', LONG, async ($, on) => {
  const { at, clock, downloaded } = fixture(on)
  const clearIn = async (cwd: string, id: string) => {
    at.cwd = cwd
    await $.session.end({ reason: 'clear', sessionId: at.id, resume: { id: at.id } })
    at.id = id
  }
  await startSession($, '/one')
  await runCommand($, 'nothing')
  await clock.settle()
  await clearIn('/two', 'second')
  await runCommand($, 'nothing')
  await clock.settle()
  await clearIn('/one', 'third')
  // A drawing is enough for the third session to take the first one's state
  const ui = await mountPane($, { surface: 'terminal' })
  await ui.unmount()
  await clock.settle()
  at.isReadable = false
  const { text } = await runCommand($, 'pay')
  await clock.settle()
  expect(text).toContain('The pane stays where the command was last typed: /two.')
  expect(downloaded.filter(path => path.startsWith('/one'))).toEqual([])
})

test('one of two modules of a name gone, the name opens the other at once', LONG, async ($, on) => {
  const tree: Record<string, string[]> = { '/one': ['.git', 'a', 'b'], '/one/a': ['cart'], '/one/b': ['cart'], '/one/a/cart': ['openspec'], '/one/b/cart': ['openspec'] }
  const { clock } = fixture(on, { tree: () => tree })
  await startSession($, '/one')
  await runCommand($)
  await clock.settle()
  expect((await runCommand($, 'cart')).text).toBe('Several modules match "cart": a/cart, b/cart')
  tree['/one/a'] = []
  delete tree['/one/a/cart']
  expect((await runCommand($, 'cart')).text).toBe('Showing b/cart.')
})
