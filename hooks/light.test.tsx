import { expect, test } from 'claude-code/testing'

import { deferred, fakeRepo, mountPane, ran, runCommand } from './fake-repo.test.helpers'

// A module opened from the overview is drawn at once from the overview's light read:
// until its full read lands, SPECS and ARCHIVED say "…", never "(none)"
test('a module opened from the overview shows its specs and archives as loading until they are read', async ($, on) => {
  // The full read's specs and archives hold until the test lets them go
  const held = deferred()
  const { clock } = fakeRepo(on, {
    tree: {
      '/repo': ['.git', 'packages'],
      '/repo/packages': ['paiement', 'catalogue'],
      '/repo/packages/paiement': ['openspec'],
      '/repo/packages/catalogue': ['openspec'],
    },
    openspec: async ({ command }) => {
      if (command === 'specs') {
        await held.promise
        return ran({ specs: [{ id: 'refunds', requirementCount: 3 }] })
      }
      if (command === 'archived') {
        await held.promise
        return ran({ changes: [{ name: 'add-invoices' }, { name: 'add-payouts' }] })
      }
      if (command === 'status') return ran({ changes: [] })
      return ran({ changes: [{ name: 'pay-v2', completedTasks: 0, totalTasks: 0 }] })
    },
  })

  await runCommand($, 'all')
  await clock.settle()
  await runCommand($, 'paiement')
  let ui = await mountPane($)
  // The held reads are let go whatever happens here, so a failure reads as itself
  try {
    expect(await ui.find({ type: 'Text', text: /pay-v2/ })).toBeDefined()
    expect(await ui.find({ type: 'Box', text: /SPECS …/ })).toBeDefined()
    expect(await ui.find({ type: 'Box', text: /ARCHIVED …/ })).toBeDefined()
    // Anywhere in the pane, whatever element would draw it
    expect(await ui.find({ type: 'Box', text: /\(none\)/ })).toBe(undefined)
    await ui.unmount()
  } finally {
    held.resolve()
  }
  await clock.settle()
  ui = await mountPane($)
  expect(await ui.find({ type: 'Box', text: /SPECS 1/ })).toBeDefined()
  expect(await ui.find({ type: 'Box', text: /ARCHIVED 2/ })).toBeDefined()
  expect(await ui.find({ type: 'Box', text: /…/ })).toBe(undefined)
  // The list itself, once opened (SPECS starts closed)
  await ui.press({ key: 'block:specs' })
  expect(await ui.find({ type: 'Text', text: /refunds/ })).toBeDefined()
  await ui.unmount()
})
