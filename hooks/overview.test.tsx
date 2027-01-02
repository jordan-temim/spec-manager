import { expect, test } from 'claude-code/testing'

import { PANE, fakeRepo, file, mountPane, paneProps, ran, runCommand } from './fake-repo.test.helpers'
import type { FakeTree, On } from './fake-repo.test.helpers'

// A repository with two OpenSpec modules, two levels down
const TREE: FakeTree = {
  '/repo': ['.git', 'packages', file('README.md')],
  '/repo/packages': ['paiement', 'catalogue'],
  '/repo/packages/paiement': ['openspec', 'src'],
  '/repo/packages/catalogue': ['openspec'],
}

const OPENSPEC: Record<string, Record<string, unknown>> = {
  '/repo/packages/paiement': {
    list: {
      changes: [
        { name: 'pay-v2', completedTasks: 1, totalTasks: 3, lastModified: '2026-10-10T10:00:00Z' },
        { name: 'pay-later', completedTasks: 0, totalTasks: 0, lastModified: '2026-10-09T10:00:00Z' },
      ],
    },
    status: {
      changes: [
        {
          changeName: 'pay-v2',
          artifactPaths: Object.fromEntries(
            ['proposal', 'specs', 'design', 'tasks'].map(name => [name, { existingOutputPaths: [`${name}.md`] }]),
          ),
        },
      ],
    },
  },
  '/repo/packages/catalogue': {
    list: { changes: [{ name: 'variants', completedTasks: 0, totalTasks: 0, lastModified: '2026-10-09T10:00:00Z' }] },
    status: { changes: [{ changeName: 'variants', artifactPaths: { proposal: { existingOutputPaths: ['p.md'] } } }] },
  },
}

// Every command but openspec is refused and kept in `unexpected`: the pane runs openspec
// alone, git included
const fakeModules = (on: On) =>
  fakeRepo(on, {
    tree: TREE,
    openspec: ({ command, cwd }) => {
      if (command === 'specs') return ran({ specs: [] })
      if (command === 'archived') return ran({ changes: [] })
      return ran(OPENSPEC[cwd]?.[command] ?? { changes: [] })
    },
  })

test('at the repo top, the overview lists both modules and a press opens one', async ($, on) => {
  const { unexpected } = fakeModules(on)
  for (const surface of ['terminal', 'desktop'] as const) {
    await runCommand($, 'all')
    const ui = await mountPane($, { surface })
    expect(await ui.find({ type: 'Text', text: /MODULES/ })).toBeDefined()
    expect(await ui.find({ key: 'open:/repo/packages/paiement' })).toBeDefined()
    expect(await ui.find({ key: 'open:/repo/packages/catalogue' })).toBeDefined()
    // Every change counts as the reader's: one list of modules in progress, no authors
    expect(await ui.find({ type: 'Text', text: /IN PROGRESS/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /MINE|OTHERS/ })).toBe(undefined)
    await ui.press({ key: 'open:/repo/packages/paiement' })
    expect(await ui.find({ type: 'Text', text: /1 other module/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /pay-v2/ })).toBeDefined()
    await ui.press({ key: 'modules:all' })
    expect(await ui.find({ type: 'Text', text: /MODULES/ })).toBeDefined()
    // The card's Open button opens it in one press too
    await ui.press({ key: 'open:/repo/packages/catalogue' })
    expect(await ui.find({ type: 'Text', text: /variants/ })).toBeDefined()
    expect(await ui.find({ key: 'modules:all' })).toBeDefined()
    await ui.press({ key: 'modules:all' })
    await ui.unmount()
  }
  expect(unexpected).toEqual([])
})

test('/spec-manager <module> opens that module, its change the reader\'s like any other', async ($, on) => {
  const { unexpected } = fakeModules(on)
  const answer = await runCommand($, 'catalogue')
  expect(answer.text).toBe('Showing packages/catalogue.')
  const ui = await mountPane($)
  expect(await ui.find({ type: 'Text', text: /variants/ })).toBeDefined()
  // A plan to review: it waits on the reader, with what to type, whoever wrote it
  expect(await ui.find({ type: 'Text', text: /^● Waiting on you$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Review the plan, then \/openspec-apply-change/ })).toBeDefined()
  // No author anywhere: nothing waits on anyone else
  expect(await ui.find({ type: 'Text', text: /Waiting on (?!you)/ })).toBe(undefined)
  await ui.unmount()
  expect(unexpected).toEqual([])
})

test('the terminal draws the stepper as text', async ($, on) => {
  fakeModules(on)
  await runCommand($, 'paiement')
  const ui = await mountPane($, { surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /✓ proposal/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /◐ apply/ })).toBeDefined()
  await ui.unmount()
})

test('on the terminal, the rule between changes fits the frame', async ($, on) => {
  fakeModules(on)
  await runCommand($, 'paiement')
  // A terminal far wider than the pane, as with a docked pane
  const viewport = { columns: 200, rows: 50, isFullscreen: true }
  const props = paneProps()
  const ui = await $.ui.mount({ plugin: 'spec-manager', surface: 'terminal', ...PANE, props, viewport } as any)
  const rule = await ui.find({ type: 'Text', text: /^─+$/ })
  expect(rule).toBeDefined()
  expect(JSON.stringify(rule).match(/─+/)![0].length).toBeLessThanOrEqual(props.bodyColumns - 4)
  await ui.unmount()
})

test('the pane says what the two tags mean, on both surfaces', async ($, on) => {
  fakeModules(on)
  for (const surface of ['terminal', 'desktop'] as const) {
    await runCommand($, 'paiement')
    const ui = await mountPane($, { surface })
    expect(await ui.find({ type: 'Text', text: /AI builds · YOU act/ })).toBeDefined()
    await ui.unmount()
  }
})

test('a change of another schema gets as many dots as it has steps', async ($, on) => {
  fakeModules(on)
  await runCommand($, 'all')
  const ui = await mountPane($, { surface: 'terminal' })
  // catalogue's change has one document (proposal), so three steps: proposal, apply,
  // archive; drawn ● ◎ ○ on the terminal (◎: waiting for you), not six as the spec-driven ones
  const dots = await ui.find({ type: 'Text', text: /^●◎○$/ })
  expect(dots).toBeDefined()
  // paiement's spec-driven change, beside it, keeps its six (applying: four done)
  expect(await ui.find({ type: 'Text', text: /^●●●●◉○$/ })).toBeDefined()
  await ui.unmount()
})
