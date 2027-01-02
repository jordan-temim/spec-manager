import { expect, test } from 'claude-code/testing'

import { CHANGES_KEPT } from './config'
import { NOTHING, failed, fakeRepo, file, mountPane, ran, runCommand } from './fake-repo.test.helpers'
import type { On, RunAnswer, TestEngine } from './fake-repo.test.helpers'

// A plan is approved from what the pane draws: whatever of it is left out is said there,
// and a plan drawn whole says nothing of the kind

const PAY = '/repo/pay'
const CHANGE = `${PAY}/openspec/changes/add-x`
const MAX_DOCUMENT = 256 * 1024
const TASKS = '## 1. Data\n\n- [ ] 1.1 Table\n'
const DESIGN = '## Decisions\n\n### D1. Provider API\n'

type Options = {
  /** add-x's documents, by file name; one undefined is listed but refused when read. */
  docs?: Record<string, string | undefined>
  /** The text of its spec; null for a capability's folder without one. */
  spec?: string | null
  tasks?: { done: number; total: number }
  /** What openspec status answers; the default schema all done otherwise. */
  status?: RunAnswer
  /** The changes openspec lists beside add-x, or in its place. */
  names?: string[]
}
const IDS = ['proposal', 'specs', 'design', 'tasks']
const statusOf = (ids: string[], extra: Record<string, unknown> = {}) =>
  ran({ changes: [{ changeName: 'add-x', artifacts: ids.map(id => ({ id, status: 'done' })), ...extra }] })

const fakePay = (on: On, { docs = {}, spec = '### Requirement: One\n', tasks = { done: 0, total: 1 }, status = statusOf(IDS), names = ['add-x'] }: Options) => {
  const texts: Record<string, string | undefined> = { 'tasks.md': TASKS, 'design.md': DESIGN, ...docs }
  return fakeRepo(on, {
    tree: {
      '/repo': ['.git', 'pay', 'web'],
      [PAY]: ['openspec'],
      '/repo/web': ['openspec'],
      [`${PAY}/openspec/changes`]: names,
      [CHANGE]: ['specs', ...Object.keys(texts).map(name => file(name))],
      [`${CHANGE}/specs`]: ['auth'],
      [`${CHANGE}/specs/auth`]: spec === null ? [] : [file('spec.md')],
    },
    files: path => (path.endsWith('/spec.md') ? (spec ?? undefined) : texts[path.slice(CHANGE.length + 1)]),
    openspec: ({ command, cwd }) => {
      if (cwd !== PAY || command === 'specs' || command === 'archived') return ran(NOTHING)
      return command === 'status' ? status : ran({ changes: names.map(name => ({ name, completedTasks: tasks.done, totalTasks: tasks.total })) })
    },
  })
}

const drawn = async ($: TestEngine, args = 'pay') => {
  await runCommand($, args)
  const ui = await mountPane($, { surface: 'terminal' })
  try {
    return (await ui.find({ type: 'Box' }))?.text ?? ''
  } finally {
    await ui.unmount()
  }
}

test('a plan drawn whole says nothing is left out', async ($, on) => {
  fakePay(on, {})
  const text = await drawn($)
  expect(text).toContain('D1 Provider API')
  expect(text).not.toContain('⚠')
})

for (const [phase, done] of [['to review', 0], ['being built', 1]] as const) {
  test(`tasks in no numbered section are counted on a plan ${phase}`, async ($, on) => {
    fakePay(on, { docs: { 'tasks.md': `- [ ] Before\n\n${TASKS}\n## Verification\n\n- [ ] Run the script\n` }, tasks: { done, total: 3 } })
    expect(await drawn($)).toContain('⚠ 2 tasks not listed here: in no numbered section read. Review tasks.md')
  })
}

test('a tasks.md longer than what is read says so, and counts the tasks past it', async ($, on) => {
  fakePay(on, { docs: { 'tasks.md': `${TASKS}${'\n'.repeat(MAX_DOCUMENT)}- [ ] 1.2 Unseen\n` }, tasks: { done: 0, total: 2 } })
  const text = await drawn($)
  expect(text).toContain('⚠ 1 task not listed here')
  expect(text).toContain("⚠ Read in part: tasks.md. Review the change's folder")
})

const PADDED = ' '.repeat(3000)
const PARTIAL: [string, Options, string][] = [
  ['a design longer than what is read', { docs: { 'design.md': `${DESIGN}${'\n'.repeat(MAX_DOCUMENT)}### D2. Unseen\n` } }, 'design.md'],
  ['a decision on a line too long to be read', { docs: { 'design.md': `${DESIGN}### ${PADDED}D2. Unseen\n` } }, 'design.md'],
  ['a question on a line too long to be read', { docs: { 'design.md': `${DESIGN}\n## Open Questions\n\n- ${PADDED}Unseen?\n` } }, 'design.md'],
  ['a spec longer than what is read', { spec: `### Requirement: One\n${'\n'.repeat(MAX_DOCUMENT)}### Requirement: Unseen\n` }, '1 spec'],
  ['a proposal that cannot be read', { docs: { 'proposal.md': undefined } }, 'proposal.md'],
  ['a design that cannot be read', { docs: { 'design.md': undefined } }, 'design.md'],
]
for (const [what, options, named] of PARTIAL) {
  test(`${what} is said to be read in part`, async ($, on) => {
    fakePay(on, options)
    expect(await drawn($)).toContain(`⚠ Read in part: ${named}. Review the change's folder`)
  })
}

test('a long paragraph of a design leaves nothing out', async ($, on) => {
  fakePay(on, { docs: { 'design.md': `## Context\n\n${'word '.repeat(1000)}\n\n${DESIGN}` } })
  expect(await drawn($)).not.toContain('⚠')
})

// Without openspec's answer, the schema may keep the specs elsewhere: only specs/ was looked at
for (const [what, status, words] of [
  ['answering', undefined, 'none'],
  ['failing', failed('boom'), 'none in specs/'],
] as const) {
  test(`no spec found, openspec status ${what}: said to be "${words}"`, async ($, on) => {
    const notice = "⚠ openspec status failed: documents may be missing here. Review the change's folder"
    fakePay(on, { spec: null, ...(status ? { status } : {}) })
    await runCommand($, 'pay')
    const ui = await mountPane($, { surface: 'terminal' })
    try {
      const box = (await ui.find({ type: 'Box' }))?.text ?? ''
      expect(box.includes(notice)).toBe(status !== undefined)
      expect((await ui.find({ type: 'Text', text: /^none/ }))?.text).toBe(words)
    } finally {
      await ui.unmount()
    }
  })
}

// openspec may list a change's documents in another order than their verdicts. A plan is
// told what it leaves out once it is to review: here, once what applying needs is written
for (const [phase, applyRequires, words] of [
  ['in planning', undefined, 'write a document not shown here'],
  ['to review', ['doc0'], "⚠ Not shown here: 6 documents of the schema. Review the change's folder"],
] as const) {
  test(`on a plan ${phase}, the documents counted are those of neither list drawn`, async ($, on) => {
    const ids = Array.from({ length: 30 }, (_, i) => `doc${i}`)
    const artifacts = ids.map((id, i) => ({ id, status: i < 24 ? 'done' : 'ready' }))
    const artifactPaths = Object.fromEntries([...ids].reverse().map(id => [id, { existingOutputPaths: [] }]))
    fakePay(on, { status: ran({ changes: [{ changeName: 'add-x', artifacts, artifactPaths, ...(applyRequires ? { applyRequires } : {}) }] }) })
    const text = await drawn($)
    expect(text).toContain(words)
    expect(text).toContain('doc23')
    expect(text).not.toContain('doc24')
  })
}

for (const [what, ids] of [
  ['of a name that cannot be drawn', [...IDS, 'no\u202Etes']],
  ['of a name that cannot be seen', [...IDS, 'design\u200B']],
  ['of a very long name', [...IDS, 'n'.repeat(65)]],
  ['past those a stepper holds', [...IDS, ...Array.from({ length: 21 }, (_, i) => `doc${i}`)]],
] as const) {
  test(`a document of the schema ${what} is counted`, async ($, on) => {
    fakePay(on, { status: statusOf([...ids]) })
    const text = await drawn($)
    expect(text).toContain("⚠ Not shown here: 1 document of the schema. Review the change's folder")
    expect(text).toContain('Review the plan, then /openspec-apply-change')
  })
}

// A document not drawn is awaited as any other: unwritten, the plan is not ready to review
for (const [what, applyRequires, isPlanning] of [
  ['openspec does not say what applying needs', undefined, true],
  ['applying needs it', ['tasks', 'no\u202Etes'], true],
  ['applying does not need it', ['tasks'], false],
] as const) {
  test(`a document not drawn, still unwritten, when ${what}`, async ($, on) => {
    const artifacts = [...IDS.map(id => ({ id, status: 'done' })), { id: 'no\u202Etes', status: 'ready' }]
    fakePay(on, { status: ran({ changes: [{ changeName: 'add-x', artifacts, ...(applyRequires ? { applyRequires } : {}) }] }) })
    const text = await drawn($)
    expect(text.includes('write a document not shown here')).toBe(isPlanning)
    expect(text.includes('Review the plan')).toBe(!isPlanning)
  })
}

const UNSHOWN = '⚠ Not shown here: 1 change. Review openspec/changes/'
for (const name of ['add-y\u202E', 'add-x\u200B', '\u3164']) {
  test(`a change named ${JSON.stringify(name)} is counted, never named, on both pages`, async ($, on) => {
    fakePay(on, { names: ['add-x', name] })
    for (const args of ['pay', 'all']) {
      const text = await drawn($, args)
      expect(text).toContain(UNSHOWN)
      expect(text).toContain('add-x')
      expect(text).not.toContain(name)
    }
  })
}

test('a module whose only change is not drawn never reads as one without changes', async ($, on) => {
  fakePay(on, { names: ['add-y\u202E'] })
  const changes = (await drawn($)).split('SPECS')[0]!
  expect(changes).toContain(UNSHOWN)
  expect(changes).not.toContain('(none)')
  const overview = await drawn($, 'all')
  expect(overview.indexOf(UNSHOWN)).toBeGreaterThan(overview.indexOf('IN PROGRESS'))
  expect(overview.indexOf(UNSHOWN)).toBeLessThan(overview.indexOf('NO ACTIVE CHANGE'))
})

test('a spec under a capability folder named specs is shown by its whole name', async ($, on) => {
  fakeRepo(on, {
    tree: {
      '/repo': ['.git', 'pay'],
      [PAY]: ['openspec'],
      [CHANGE]: ['specs', file('tasks.md')],
      [`${CHANGE}/specs`]: ['payments'],
      [`${CHANGE}/specs/payments`]: ['specs'],
      [`${CHANGE}/specs/payments/specs`]: ['docs'],
      [`${CHANGE}/specs/payments/specs/docs`]: [file('spec.md')],
    },
    files: path => (path.endsWith('.md') ? '## 1. Data\n\n- [x] 1.1 Table\n' : undefined),
    openspec: ({ command }) => (command === 'list' ? ran({ changes: [{ name: 'add-x', completedTasks: 1, totalTasks: 1 }] }) : command === 'status' ? statusOf(IDS) : ran(NOTHING)),
  })
  expect(await drawn($)).toContain('Archiving will merge 1 spec: payments/specs/docs')
})

// What a line is differs: the pane also ends one at a lone carriage return. A box read so
// in a section never makes up for one outside
test('a task outside the sections is counted whatever the boxes of the sections', async ($, on) => {
  fakePay(on, { docs: { 'tasks.md': '- [ ] Drop the tables\n\n## 1. Data\n\n- [ ] 1.1 Table\r- [ ] 1.2 Index\n' }, tasks: { done: 0, total: 2 } })
  expect(await drawn($)).toContain('⚠ 1 task not listed here')
})

test('openspec status failing for that change alone is said', async ($, on) => {
  fakePay(on, { status: ran({ changes: [{ changeName: 'add-x', status: [{ severity: 'error', message: 'unknown schema' }] }] }, { exitCode: 1 }) })
  expect(await drawn($)).toContain('⚠ openspec status failed: documents may be missing here')
})

test('what a plan ready to archive leaves out is said', async ($, on) => {
  fakePay(on, { docs: { 'tasks.md': TASKS.replace('[ ]', '[x]') }, spec: `### Requirement: One\n${'\n'.repeat(MAX_DOCUMENT)}`, tasks: { done: 1, total: 1 } })
  const text = await drawn($)
  expect(text).toContain('/openspec-archive-change')
  expect(text).toContain("⚠ Read in part: 1 spec. Review the change's folder")
})

test('a document not drawn and awaited is the current step, before apply', async ($, on) => {
  const artifacts = [...IDS.map(id => ({ id, status: 'done' })), { id: 'no\u202Etes', status: 'ready' }]
  fakePay(on, { status: ran({ changes: [{ changeName: 'add-x', artifacts }] }) })
  const text = await drawn($)
  expect(text).toContain('◐ …')
  expect(text).toContain('○ apply')
})

test('a document not drawn, needed to apply and written, leaves an optional one behind', async ($, on) => {
  const hidden = 'n'.repeat(65)
  const artifacts = [...IDS.map(id => ({ id, status: id === 'design' ? 'ready' : 'done' })), { id: hidden, status: 'done' }]
  fakePay(on, { status: ran({ changes: [{ changeName: 'add-x', artifacts, applyRequires: ['tasks', hidden] }] }) })
  const text = await drawn($)
  expect(text).toContain('– design')
  expect(text).toContain('Review the plan')
})

// Past the changes kept, whose turn it is comes from openspec's answers alone
test('a change past those kept still awaits a document not drawn', async ($, on) => {
  const names = Array.from({ length: CHANGES_KEPT + 1 }, (_, i) => `c${i}`)
  const changes = names.map(changeName => ({ changeName, artifacts: [{ id: 'tasks', status: 'done' }, { id: 'no\u202Etes', status: changeName === names.at(-1) ? 'ready' : 'done' }] }))
  fakePay(on, { names, status: ran({ changes }) })
  expect(await drawn($)).toMatch(/CHANGES 51 *50 +YOU *1 +AI/)
})
