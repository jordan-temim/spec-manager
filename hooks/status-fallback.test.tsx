import { expect, test } from 'claude-code/testing'

import { NOTHING, failed, fakeRepo, file, mountPane, ran, runCommand } from './fake-repo.test.helpers'
import type { FakeTree, On, TestEngine } from './fake-repo.test.helpers'

// `openspec status` fails: the change's documents are read from its folder instead,
// so a plan half written still reads as planning, not as a plan to review
const MODULE = '/repo/packages/paiement'
const CHANGE = `${MODULE}/openspec/changes/add-refunds`
const DIRS: FakeTree = {
  '/repo': ['.git', 'packages'],
  '/repo/packages': ['paiement'],
  [MODULE]: ['openspec'],
  [`${MODULE}/openspec`]: ['changes'],
  [`${MODULE}/openspec/changes`]: ['add-refunds'],
  [CHANGE]: [file('proposal.md'), 'specs'],
  [`${CHANGE}/specs`]: ['refunds'],
  [`${CHANGE}/specs/refunds`]: [file('spec.md')],
}
// What the listed files hold: fs.read agrees with fs.list and fs.exists
const FILES: Record<string, string> = {
  [`${CHANGE}/proposal.md`]: '# Proposal\n\n## Why\n\nRefunds are manual.\n',
  [`${CHANGE}/specs/refunds/spec.md`]: '### Requirement: Refund\n#### Scenario: Full\n',
}

// The repository above, its change folder holding `tree` and `files`. `status`: what
// openspec status answers, when a test wants it to answer; it fails otherwise
const fakeChange = (on: On, tree = DIRS, files = FILES, totalTasks = 0, status?: unknown) =>
  fakeRepo(on, {
    tree,
    files,
    openspec: ({ command }) => {
      if (command === 'status') return status === undefined ? failed('unknown command') : ran(status)
      if (command === 'specs' || command === 'archived') return ran(NOTHING)
      return ran({ changes: [{ name: 'add-refunds', completedTasks: 0, totalTasks }] })
    },
  })

// The change folder holding the whole plan: its design and its tasks beside the proposal
const PLAN_DIRS: FakeTree = { ...DIRS, [CHANGE]: [...DIRS[CHANGE]!, file('design.md'), file('tasks.md')] }
// ... and what those two hold: a decision, two tasks not started
const PLAN_FILES = {
  ...FILES,
  [`${CHANGE}/design.md`]: '## Decisions\n\n### D1. Provider API\n',
  [`${CHANGE}/tasks.md`]: '## 1. Data\n\n- [ ] 1.1 Refunds table\n- [ ] 1.2 Index\n',
}
// What openspec status says of a change whose every document is done, `specs` its specs' paths
// (left out of artifactPaths when undefined)
const allDone = (specs?: string[]) => ({
  changes: [
    {
      changeName: 'add-refunds',
      artifacts: ['proposal', 'specs', 'design', 'tasks'].map(id => ({ id, status: 'done' })),
      artifactPaths: {
        ...Object.fromEntries(['proposal', 'design', 'tasks'].map(n => [n, { existingOutputPaths: [`${CHANGE}/${n}.md`] }])),
        ...(specs ? { specs: { existingOutputPaths: specs } } : {}),
      },
    },
  ],
})
// `check` run on paiement's pane on a surface, unmounted whatever the check found
const withPane = async ($: TestEngine, surface: 'terminal' | 'desktop', check: (ui: any) => Promise<void>) => {
  const ui = await mountPane($, { surface })
  try {
    await check(ui)
  } finally {
    await ui.unmount()
  }
}
const open = ($: TestEngine) => runCommand($, 'paiement')

test('when openspec status fails, the steps come from the change folder', async ($, on) => {
  fakeChange(on)
  await open($)
  for (const surface of ['terminal', 'desktop'] as const) {
    await withPane($, surface, async ui => {
      expect(await ui.find({ type: 'Text', text: /write design/ })).toBeDefined()
      // specs/refunds/spec.md is there: the specs step is done (the terminal draws it as text)
      if (surface === 'terminal') {
        expect(await ui.find({ type: 'Text', text: /✓ specs/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /◐ design/ })).toBeDefined()
      }
      expect(await ui.find({ type: 'Text', text: /Review the plan/ })).toBe(undefined)
    })
  }
})

test('when openspec status fails, a folder holding the whole plan is a plan to review', async ($, on) => {
  fakeChange(on, PLAN_DIRS, PLAN_FILES, 2)
  await open($)
  for (const surface of ['terminal', 'desktop'] as const) {
    await withPane($, surface, async ui => {
      expect(await ui.find({ type: 'Text', text: /Review the plan/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /write design|write tasks/ })).toBe(undefined)
    })
  }
})

test('openspec status naming no spec paths: the plan digest reads them from the change folder', async ($, on) => {
  fakeChange(on, PLAN_DIRS, PLAN_FILES, 2, allDone())
  await open($)
  await withPane($, 'desktop', async ui => {
    // A plan to review, its digest naming the spec found in specs/refunds/spec.md
    expect(await ui.find({ type: 'Text', text: /Review the plan/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /refunds/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /1 req · 1 scen/ })).toBeDefined()
  })
})

test('openspec status giving an empty list of spec paths: the change folder is read all the same', async ($, on) => {
  fakeChange(on, PLAN_DIRS, PLAN_FILES, 2, allDone([]))
  await open($)
  await withPane($, 'desktop', async ui => {
    expect(await ui.find({ type: 'Text', text: /1 req · 1 scen/ })).toBeDefined()
  })
})
