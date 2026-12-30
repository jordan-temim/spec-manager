import { expect, test } from 'claude-code/testing'

import { POLL_MS, RETRY_FAILED_MS } from './config'

import { NOTHING, failed, fakeRepo, mountPane, ran, refused, runCommand } from './fake-repo.test.helpers'
import type { On, TestEngine } from './fake-repo.test.helpers'

// openspec failing in one module shows on that module only; the others still read.
// Only when it fails everywhere does its error take the whole pane

// What goes wrong, by folder: `isBroken`, openspec fails there; `isMissing`, openspec is
// not installed at all; `notJson`, openspec list there prints a notice in place of JSON
type Trouble = { isBroken?: (cwd: string) => boolean; isMissing?: boolean; notJson?: (cwd: string) => boolean }
const fakeModules = (on: On, { isBroken = () => false, isMissing = false, notJson = () => false }: Trouble) =>
  fakeRepo(on, {
    tree: {
      '/repo': ['.git', 'packages'],
      '/repo/packages': ['paiement', 'catalogue'],
      '/repo/packages/paiement': ['openspec'],
      '/repo/packages/catalogue': ['openspec'],
    },
    openspec: ({ command, cwd }) => {
      if (isMissing) return refused('spawn openspec ENOENT')
      if (command === 'list' && notJson(cwd)) return ran('A new version of openspec is available\n')
      if (isBroken(cwd)) return failed('config.yaml: bad schema')
      return command === 'list' ? ran({ changes: [{ name: 'pay-v2', completedTasks: 0, totalTasks: 0 }] }) : ran(NOTHING)
    },
  })

// The pane on a surface, `check` run on it, unmounted whatever the check found
const withPane = async ($: TestEngine, surface: 'terminal' | 'desktop', check: (ui: any) => Promise<void>) => {
  const ui = await mountPane($, { surface })
  try {
    await check(ui)
  } finally {
    await ui.unmount()
  }
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`on the ${surface}, a module whose openspec fails shows it on its own, the others still read`, async ($, on) => {
    fakeModules(on, { isBroken: cwd => cwd.endsWith('catalogue') })
    await runCommand($, 'all')
    await withPane($, surface, async ui => {
      // The healthy module's card, and the failing one under its own caption
      expect(await ui.find({ type: 'Text', text: /pay-v2/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /OPENSPEC FAILED/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /bad schema/ })).toBeDefined()
      expect(await ui.find({ key: 'open:/repo/packages/catalogue' })).toBeDefined()
      // Not the whole-pane error: the healthy module is still the pane's
      expect(await ui.find({ type: 'Text', text: /on the PATH|failed in every module/ })).toBe(undefined)
      // Opened, the failing module says why in place of its changes
      await ui.press({ key: 'open:/repo/packages/catalogue' })
      // The module's own view now: no overview card left, its error in place of its changes
      expect(await ui.find({ key: 'open:/repo/packages/catalogue' })).toBe(undefined)
      expect(await ui.find({ type: 'Text', text: /pay-v2/ })).toBe(undefined)
      expect(await ui.find({ type: 'Text', text: /openspec: .*bad schema/ })).toBeDefined()
      expect(await ui.find({ key: 'modules:all' })).toBeDefined()
      // Its specs and archive could not be read: no count, and no "(none)" claiming there are none
      expect(await ui.find({ type: 'Box', text: /SPECS \?/ })).toBeDefined()
      expect(await ui.find({ type: 'Box', text: /ARCHIVED \?/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /\(none\)/ })).toBe(undefined)
    })
  })

  test(`on the ${surface}, when openspec fails in every module, its own error takes the pane`, async ($, on) => {
    fakeModules(on, { isBroken: () => true })
    await runCommand($, 'all')
    await withPane($, surface, async ui => {
      expect(await ui.find({ type: 'Text', text: /openspec: .*bad schema/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /failed in every module/ })).toBeDefined()
      // It ran: nothing to do with the PATH
      expect(await ui.find({ type: 'Text', text: /on the PATH/ })).toBe(undefined)
    })
  })

  test(`on the ${surface}, when openspec is not installed, the pane says to check the PATH`, async ($, on) => {
    fakeModules(on, { isMissing: true })
    await runCommand($, 'all')
    await withPane($, surface, async ui => {
      expect(await ui.find({ type: 'Text', text: /on the PATH/ })).toBeDefined()
      // Not found is not "ran and failed"
      expect(await ui.find({ type: 'Text', text: /failed in every module/ })).toBe(undefined)
    })
  })

  test(`on the ${surface}, openspec answering no JSON in every module takes the pane, without the PATH hint`, async ($, on) => {
    fakeModules(on, { notJson: () => true })
    await runCommand($, 'all')
    await withPane($, surface, async ui => {
      expect(await ui.find({ type: 'Text', text: /openspec: openspec list gave no JSON/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /failed in every module/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /on the PATH/ })).toBe(undefined)
    })
  })

  test(`on the ${surface}, openspec answering something other than JSON says which command, and what it said`, async ($, on) => {
    fakeModules(on, { notJson: cwd => cwd.endsWith('catalogue') })
    await runCommand($, 'all')
    await withPane($, surface, async ui => {
      // The text holds the whole message, whatever of it the surface has room to draw
      expect(await ui.find({ type: 'Text', text: /openspec list gave no JSON: A new version of openspec is available/ })).toBeDefined()
      // catalogue's alone: paiement still reads, and the pane is not taken by a whole error
      expect(await ui.find({ type: 'Text', text: /pay-v2/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /failed in every module|on the PATH/ })).toBe(undefined)
      // ... it stands under catalogue's own caption, and catalogue's view says it
      expect(await ui.find({ type: 'Text', text: /OPENSPEC FAILED/ })).toBeDefined()
      await ui.press({ key: 'open:/repo/packages/catalogue' })
      expect(await ui.find({ type: 'Text', text: /openspec: openspec list gave no JSON/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /pay-v2/ })).toBe(undefined)
    })
  })
}

// Modules that all failed are not read again at each poll, only once their wait is over:
// the polls in between leave their error on the pane, and a retry that works takes it off
test('the error of modules that all failed stays shown until a retry reads them', async ($, on) => {
  let isBroken = true
  const { clock } = fakeModules(on, { isBroken: () => isBroken })
  await runCommand($, 'all')
  await clock.settle()
  const shows = async (text: RegExp) => {
    const ui = await mountPane($)
    try {
      return (await ui.find({ type: 'Text', text })) !== undefined
    } finally {
      await ui.unmount()
    }
  }
  expect(await shows(/failed in every module/)).toBe(true)
  // Polls with nothing moved: still the error, not a blank or stale pane
  for (let i = 0; i < 3; i++) {
    await clock.advance(POLL_MS)
    await clock.settle()
    expect(await shows(/failed in every module/)).toBe(true)
  }
  // openspec works again: the retry at the end of the wait reads the modules
  isBroken = false
  await clock.advance(RETRY_FAILED_MS)
  await clock.settle()
  expect(await shows(/failed in every module/)).toBe(false)
  expect(await shows(/pay-v2/)).toBe(true)
})
