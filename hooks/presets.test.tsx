import { expect, test } from 'claude-code/testing'

import { POLL_MS } from './config'
import { NOTHING, deferred, fakeRepo, mountPane, ran, runCommand, startSession } from './fake-repo.test.helpers'
import type { FakeRepoOptions, On, TestEngine } from './fake-repo.test.helpers'
import { NEEDS_PRESETS } from './openspec'

// openspec downloads the presets a repository's openspec/config.yaml links, with git. Only
// /spec-manager may start that: a poll, a reload or a button runs openspec with git made
// unable to start. Nothing is reached here: openspec is the fake repository's

const PAY = '/repo/pay'
const WEB = '/repo/web'

/** Two modules. `links` says which link presets not on this machine yet; openspec then
 *  answers as it does, whether git may run or not. */
const fixture = (on: On, { twin, isHostDown = () => false, beforeAnswer = async () => {}, ...options }: Pick<Partial<FakeRepoOptions>, 'cwd' | 'beforeList'> & { twin?: string; isHostDown?: () => boolean; beforeAnswer?: (mayDownload: boolean) => Promise<void> } = {}) => {
  const links = new Set<string>()
  const downloaded = new Set<string>()
  const mtimes: Record<string, number> = { [PAY]: 1, [WEB]: 1 }
  const entry = (path: string) => ({ name: 'config.yaml', kind: 'file' as const, mtimeMs: mtimes[path]! })
  const answerOf = (code: string) => ({ changes: [], status: [{ severity: 'error', code: 'preset_download_failed', message: `Couldn't download the preset collection https://192.0.2.1/team.git: ${code}.` }] })
  const repo = fakeRepo(on, {
    ...options,
    isPaneShown: true,
    sessionId: () => 'one',
    tree: () => ({
      '/other': ['.git'],
      '/repo': ['.git', 'pay', 'web'],
      [PAY]: ['openspec'],
      [WEB]: ['openspec'],
      [`${PAY}/openspec`]: ['changes', entry(PAY)],
      [`${WEB}/openspec`]: ['changes', entry(WEB)],
      ...(twin ? { '/repo': ['.git', 'aaa', 'pay', 'web'], '/repo/aaa': [twin], [`/repo/aaa/${twin}`]: ['openspec'] } : {}),
    }),
    openspec: async ({ command, cwd }) => {
      const env = repo.started.at(-1)?.init?.env
      await beforeAnswer(!env?.GIT_CONFIG_COUNT)
      if (links.has(cwd)) {
        if (env?.GIT_CONFIG_COUNT) return ran(answerOf('bogus count in GIT_CONFIG_COUNT'), { exitCode: 1 })
        if (isHostDown()) return ran(answerOf('no route to host'), { exitCode: 1 })
        downloaded.add(cwd)
        links.delete(cwd)
      }
      return ran(command === 'list' ? { changes: [{ name: `change-of-${cwd.slice(6)}`, completedTasks: 0, totalTasks: 1 }] } : NOTHING)
    },
  })
  return {
    ...repo,
    downloaded,
    /** A branch checked out: the module's config links other presets. */
    checkout: (...paths: string[]) => {
      for (const path of paths) {
        links.add(path)
        mtimes[path]!++
      }
    },
    /** The runs that left git usable. */
    allowed: () => repo.started.filter(({ init }) => !init?.env?.GIT_CONFIG_COUNT || !init.env.GIT_CONFIG_PARAMETERS).length,
    command: async ($: TestEngine, args = '') => {
      await runCommand($, args)
      await repo.clock.settle()
    },
  }
}

const wordsOf = (node: any): string => (typeof node !== 'object' ? String(node) : (node.children ?? []).map(wordsOf).join(''))
const textOf = async ($: TestEngine) => {
  const ui = await mountPane($, { surface: 'terminal', bodyColumns: 200 })
  const text = wordsOf(await ui.find({ type: 'Box' }))
  await ui.unmount()
  return text
}

test('with no preset missing, openspec never gets a git that works', async ($, on) => {
  const { clock, allowed, command, started } = fixture(on)
  for (const args of ['', 'pay', 'all']) await command($, args)
  await clock.advance(POLL_MS)
  await clock.settle()
  expect(started.length).toBeGreaterThan(0)
  expect(allowed()).toBe(0)
})

test('presets a checkout brings are downloaded by no poll, reload or button, and by /spec-manager', async ($, on) => {
  const { clock, allowed, command, downloaded, checkout } = fixture(on)
  await command($, 'all')
  checkout(PAY)
  // Far enough for the retries of a module that failed
  await clock.advance(20 * POLL_MS)
  await clock.settle()
  expect(await textOf($)).toContain(NEEDS_PRESETS)
  const ui = await mountPane($)
  await ui.press({ key: `open:${PAY}` })
  await ui.unmount()
  await startSession($)
  await clock.settle()
  expect(await textOf($)).toContain(NEEDS_PRESETS)
  expect(allowed()).toBe(0)

  await command($)
  expect([...downloaded]).toEqual([PAY])
  // One run for it, the others with git blocked as ever
  expect(allowed()).toBe(1)
  await command($, 'all')
  const text = await textOf($)
  expect(text).toContain('change-of-pay')
  expect(text).not.toContain(NEEDS_PRESETS)
  expect(allowed()).toBe(1)
})

test('/spec-manager <module> downloads for that module alone, /spec-manager all for every one', async ($, on) => {
  const { clock, command, downloaded, checkout } = fixture(on)
  await command($, 'all')
  checkout(PAY, WEB)
  await clock.advance(POLL_MS)
  await clock.settle()
  // Every module waits: said in place of the pane
  expect(await textOf($)).toContain(NEEDS_PRESETS)
  await command($, 'pay')
  expect([...downloaded]).toEqual([PAY])
  expect(await textOf($)).toContain('change-of-pay')
  await command($, 'all')
  expect([...downloaded]).toEqual([PAY, WEB])
  const text = await textOf($)
  for (const shown of ['change-of-pay', 'change-of-web']) expect(text).toContain(shown)
  expect(text).not.toContain(NEEDS_PRESETS)
})

test('a name that two modules answer to shows one and downloads for none', async ($, on) => {
  const { downloaded, checkout, clock } = fixture(on, { twin: 'pay' })
  checkout(PAY, '/repo/aaa/pay')
  const { text } = await runCommand($, 'pay')
  await clock.settle()
  expect(text).toBe('Showing pay. "pay" also names: aaa/pay.')
  expect([...downloaded]).toEqual([])
  expect((await runCommand($, 'aaa/pay')).text).toBe('Showing aaa/pay.')
  await clock.settle()
  expect([...downloaded]).toEqual(['/repo/aaa/pay'])
})

test('typed with the pane closed, for a module new to the session', async ($, on) => {
  const { command, downloaded, checkout } = fixture(on)
  checkout(PAY, WEB)
  await command($, 'pay')
  expect([...downloaded]).toEqual([PAY])
  expect(await textOf($)).toContain('change-of-pay')
})

test("a download that fails is said in openspec's own words", async ($, on) => {
  const { command, checkout } = fixture(on, { isHostDown: () => true })
  checkout(PAY)
  await command($, 'pay')
  const text = await textOf($)
  expect(text).toContain("Couldn't download the preset collection")
  expect(text).toContain('no route to host')
})

test('typed while a check is under way, the command still downloads once that check is over', async ($, on) => {
  let held = Promise.resolve()
  const { clock, command, downloaded, checkout } = fixture(on, { beforeAnswer: () => held })
  await command($, 'all')
  checkout(PAY)
  const gate = deferred()
  held = gate.promise
  await clock.advance(POLL_MS)
  await runCommand($)
  gate.resolve()
  await clock.settle()
  expect([...downloaded]).toEqual([PAY])
  await command($, 'all')
  expect(await textOf($)).not.toContain(NEEDS_PRESETS)
})

test('typed in another repository while the search still runs, the command asks for its own module alone', async ($, on) => {
  let cwd = '/other'
  let isHeld = true
  const gate = deferred()
  const { clock, downloaded, checkout } = fixture(on, { cwd: () => cwd, beforeList: path => (isHeld && path === '/other' ? gate.promise : undefined) })
  checkout(PAY, WEB)
  await runCommand($)
  await clock.settle()
  cwd = '/repo'
  const typed = runCommand($, 'pay')
  await clock.settle()
  isHeld = false
  gate.resolve()
  await typed
  await clock.settle()
  expect([...downloaded]).toEqual([PAY])
})

test('a download that failed, then one that works: the module is shown at once, and stays', async ($, on) => {
  let isDown = true
  const { clock, command, checkout } = fixture(on, { isHostDown: () => isDown })
  checkout(PAY, WEB)
  await command($)
  expect(await textOf($)).toContain('no route to host')
  isDown = false
  await command($, 'pay')
  expect(await textOf($)).toContain('change-of-pay')
  await clock.advance(2 * POLL_MS)
  await clock.settle()
  expect(await textOf($)).toContain('change-of-pay')
})

test('a module opened by its button during the download is shown once it ends', async ($, on) => {
  const gate = deferred()
  const { clock, command, checkout } = fixture(on, { beforeAnswer: async mayDownload => void (mayDownload && (await gate.promise)) })
  await command($, 'all')
  checkout(PAY)
  await clock.advance(POLL_MS)
  await clock.settle()
  await command($)
  const ui = await mountPane($)
  await ui.press({ key: `open:${PAY}` })
  await ui.unmount()
  await clock.settle()
  gate.resolve()
  await clock.settle()
  const text = await textOf($)
  expect(text).toContain('change-of-pay')
  expect(text).not.toContain(NEEDS_PRESETS)
})

for (const args of ['', 'pay']) {
  test(`"/spec-manager ${args}", then the pane stopped before the download: nothing is downloaded`, async ($, on) => {
    const gate = deferred()
    let held = Promise.resolve()
    const { clock, command, checkout, allowed, started } = fixture(on, { beforeAnswer: () => held })
    on('session.end', (_: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
    await command($, 'all')
    checkout(PAY)
    const before = started.length
    held = gate.promise
    await runCommand($, args)
    await clock.settle()
    expect(started.length).toBeGreaterThan(before)
    await $.session.end({ reason: 'other', sessionId: 'one', resume: { id: 'one' } })
    gate.resolve()
    await clock.settle()
    expect(allowed()).toBe(0)
  })
}
