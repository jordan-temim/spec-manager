import { expect, test } from 'claude-code/testing'

import { POLL_MS } from './config'
import { NOTHING, fakeRepo, file, mountPane, ran, runCommand, startSession } from './fake-repo.test.helpers'

// A change's spec edited in place moves no folder's time: the pane sees it anyway
const MODULE = '/repo/packages/paiement'
const CHANGE = `${MODULE}/openspec/changes/add-refunds`
const SPEC = `${CHANGE}/specs/refunds/spec.md`
const ARCHIVED = `${MODULE}/openspec/changes/archive/2026-01-10-add-invoices`

test('a spec edited in place shows its new counts at the next poll', async ($, on) => {
  // spec.md's modification time, moved below; every other entry's stays at 0
  let specTime = 1
  const files: Record<string, string> = { [SPEC]: '### Requirement: Full refund\n#### Scenario: Paid order\n' }
  const { clock, lists } = fakeRepo(on, {
    tree: () => ({
      '/repo': ['.git', 'packages'],
      '/repo/packages': ['paiement'],
      [MODULE]: ['openspec'],
      [`${MODULE}/openspec`]: ['changes'],
      [`${MODULE}/openspec/changes`]: ['add-refunds', 'archive'],
      [CHANGE]: [file('tasks.md'), 'specs'],
      [`${CHANGE}/specs`]: ['refunds'],
      [`${CHANGE}/specs/refunds`]: [file('spec.md', { mtimeMs: specTime })],
      // An archived change with its documents, a walk into the archive would list them
      [`${MODULE}/openspec/changes/archive`]: ['2026-01-10-add-invoices'],
      [ARCHIVED]: [file('tasks.md'), 'specs'],
      [`${ARCHIVED}/specs`]: ['invoices'],
    }),
    files,
    openspec: ({ command }) => {
      if (command === 'specs' || command === 'archived') return ran(NOTHING)
      if (command === 'status') {
        const paths = Object.fromEntries(['proposal', 'design', 'tasks'].map(n => [n, { existingOutputPaths: [`${n}.md`] }]))
        return ran({ changes: [{ changeName: 'add-refunds', artifactPaths: { ...paths, specs: { existingOutputPaths: [SPEC] } } }] })
      }
      // A plan to review: its digest lists the spec with its counts
      return ran({ changes: [{ name: 'add-refunds', completedTasks: 0, totalTasks: 3 }] })
    },
  })
  const counts = async () => {
    const ui = await mountPane($)
    const text = (await ui.find({ type: 'Text', text: /req ·/ }))?.text
    await ui.unmount()
    return text
  }

  await startSession($)
  // Nothing is read before /spec-manager: the command starts the pane and its polling
  await runCommand($)
  await clock.settle()
  expect(await counts()).toContain('1 req · 1 scen')

  // Edited in place: a requirement more, the folders' times unchanged
  files[SPEC] += '### Requirement: Partial refund\n#### Scenario: Two items\n#### Scenario: One item\n'
  specTime = 2
  await clock.advance(POLL_MS)
  await clock.settle()
  expect(await counts()).toContain('2 req · 3 scen')

  // The archive folder is never opened, nor anything in it: a change archived or taken
  // out moves the archive folder's own time, listed with openspec/changes/
  expect(lists.some(path => path.startsWith(`${MODULE}/openspec/changes/archive`))).toBe(false)
  expect(lists.includes(`${MODULE}/openspec/changes`)).toBe(true)
})
