import { describe, expect, test } from 'claude-code/testing'

import { CHANGES_KEPT, KEPT_CHARS, LINES_DRAWN, LIST_KEPT, MAX_MODULES, NUM_KEPT, SPECS_KEPT, SPEC_MAX_DIRS, TEXT_KEPT } from './config'
import { deferred, dir, fakeRepo, file, mountPane, ran, runCommand } from './fake-repo.test.helpers'
import type { FakeTree, On } from './fake-repo.test.helpers'
import { cutChange, cutChanges, shares, summarizeModules } from './model'
import { readModule } from './read'
import type { Change, ModuleData } from '../types'

// The pane is drawn again every second, from documents the repository wrote: what is kept
// and drawn of them is limited, and what is left out is said. An ordinary module, even a
// large one, is never cut

type Docs = { tasks: string; specs: number; design?: string; spec?: string }

const DESIGN = '## Decisions\n\n### D1. One\n\n### D2. Two\n\n### D3. Three\n\n## Open Questions\n\n- First?\n- Second?\n'

/** `sections` sections of `tasks` tasks, each of `words` words. */
const plan = (sections: number, tasks: number, words = 60) =>
  Array.from({ length: sections }, (_, s) => `## ${s + 1}. Section ${s + 1}\n\n${Array.from({ length: tasks }, (_, t) => `- [ ] ${s + 1}.${t + 1} ${'word '.repeat(words)}\n`).join('')}\n`).join('')

/** An ordinary plan: a tasks.md of some 20 KB. */
const ORDINARY: Docs = { tasks: plan(8, 8), specs: 3 }
/** One made to hold the pane, of the shortest sections. */
const CRAFTED: Docs = { tasks: '## 1. a\n-[]\n'.repeat(1_500), specs: 3 }
/** Another: every section under the same number, so all open at once, and long lines. */
const LONG: Docs = { tasks: `## 1. ${'t'.repeat(500)}\n${`- [ ] ${'x'.repeat(500)}\n`.repeat(4)}`.repeat(90), specs: 3 }

/** The documents of the default schema, and as many as a schema may give a stepper. */
const USUAL = ['proposal', 'specs', 'design', 'tasks']
const MANY_DOCUMENTS = Array.from({ length: 24 }, (_, i) => `document-${i}`)

const nameOf = (i: number) => `change-${i}`

/** One module, its changes written as given, and its main specs. */
const fakeModule = (on: On, changes: Docs[], { mainSpecs = 30, completedTasks = 0, documents = USUAL, repo = '/repo' } = {}) => {
  const tree: FakeTree = { [repo]: ['.git', 'openspec'], [`${repo}/openspec/changes`]: changes.map((_, i) => nameOf(i)) }
  changes.forEach(({ specs }, i) => {
    const root = `${repo}/openspec/changes/${nameOf(i)}`
    const names = Array.from({ length: specs }, (_, k) => `spec-${k}`)
    tree[root] = [file('proposal.md'), file('design.md'), file('tasks.md'), 'specs']
    tree[`${root}/specs`] = names
    for (const name of names) tree[`${root}/specs/${name}`] = [file('spec.md')]
  })
  return fakeRepo(on, {
    cwd: repo,
    tree,
    files: path => {
      const { tasks, design = DESIGN, spec = '### Requirement: One\n\n#### Scenario: One\n' } = changes[Number(/change-(\d+)/.exec(path)![1])]!
      if (path.endsWith('/proposal.md')) return '## Why\n\nRefunds are manual.\n'
      return path.endsWith('/design.md') ? design : path.endsWith('/spec.md') ? spec : tasks
    },
    openspec: ({ command }) => {
      if (command === 'archived') return ran({ changes: [] })
      if (command === 'specs') return ran({ specs: Array.from({ length: mainSpecs }, (_, i) => ({ id: `main-${i}`, requirementCount: 2 })) })
      if (command === 'status') {
        const artifacts = documents.map(id => ({ id, status: 'done' }))
        return ran({ changes: changes.map((_, i) => ({ changeName: nameOf(i), artifacts })) })
      }
      return ran({ changes: changes.map((_, i) => ({ name: nameOf(i), completedTasks, totalTasks: 64 })) })
    },
  })
}

/** What the pane draws: its words in reading order, how many elements and texts, and the
 *  keys of its elements. */
const drawingOf = async (ui: any) => {
  const words: string[] = []
  const keys: string[] = []
  let nodes = 0
  const walk = (node: any) => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (node === undefined || node === null || typeof node === 'boolean') return
    nodes++
    if (typeof node !== 'object') return void words.push(String(node))
    const key = node.key ?? node.props?.key
    if (key !== undefined && key !== null) keys.push(String(key))
    if (node.type === 'Markdown') words.push(node.props.text)
    walk(node.children ?? node.props?.children)
  }
  walk(await ui.find({ type: 'Box' }))
  return { text: words.join(''), nodes, keys }
}

/** How many times `part` is in `text`. */
const count = (text: string, part: string) => text.split(part).length - 1

/** The engine refuses a drawing of more elements and texts than this, and draws nothing. */
const MAX_NODES = 20_000

/** The module drawn, closed then with SPECS open. */
const drawn = async ($: Parameters<typeof mountPane>[0], surface: 'desktop' | 'terminal') => {
  const ui = await mountPane($, { surface })
  const closed = await drawingOf(ui)
  await ui.press({ key: 'block:specs' })
  const open = await drawingOf(ui)
  await ui.unmount()
  expect(Math.max(closed.nodes, open.nodes)).toBeLessThan(MAX_NODES)
  return { closed, open }
}

for (const surface of ['desktop', 'terminal'] as const) {
  describe(`on the ${surface}`, () => {
    for (const [changes, repo] of [[20, '/repo'], [CHANGES_KEPT, '/repo'], [CHANGES_KEPT, '/home/someone/Desktop/work/company-monorepo/packages/payments']] as const) {
      test(`${changes} ordinary changes and the main specs are drawn whole, in ${repo}`, { timeoutMs: 60000 }, async ($, on) => {
        const { clock } = fakeModule(on, Array(changes).fill(ORDINARY), { repo })
        await runCommand($)
        await clock.settle()
        const { text } = (await drawn($, surface)).open
        expect(text).not.toContain(' more')
        expect(text).toContain(`CHANGES ${changes}`)
        // Of each change: its 3 specs, 3 decisions, 2 questions and 8 sections
        expect(count(text, '1 req · 1 scen')).toBe(3 * changes)
        for (const line of ['D1 One', 'D2 Two', 'D3 Three', 'First?', 'Second?', '1 Section 1', '8 Section 8']) expect(count(text, line)).toBe(changes)
        expect(text).toContain('SPECS 30')
        expect(count(text, '▪ ')).toBe(30)
      })
    }

    // 256 KiB of sections, every one drawn again at each tick of the clock
    test('a tasks.md made of 20,000 sections: the first ones drawn, the others counted', { timeoutMs: 60000 }, async ($, on) => {
      const { clock } = fakeModule(on, [{ tasks: '## 1. a\n-[]\n'.repeat(20_000), specs: 3 }])
      await runCommand($)
      await clock.settle()
      const ui = await mountPane($, { surface })
      const first = await drawingOf(ui)
      expect(first.text).toContain('20000 sections')
      expect(count(first.text, '0/1')).toBe(LIST_KEPT)
      expect(first.text).toContain(`+ ${20_000 - LIST_KEPT} more sections`)
      expect(first.nodes).toBeLessThan(3000)
      // A tick redraws no more than that
      await clock.advance(1000)
      expect((await drawingOf(ui)).nodes).toBe(first.nodes)
      await ui.unmount()
    })

    test('a design.md and a section of thousands of lines: the first ones drawn, the others counted', { timeoutMs: 60000 }, async ($, on) => {
      const design = `## Decisions\n\n${'### D1. One\n'.repeat(3000)}\n## Open Questions\n\n${'- Why?\n'.repeat(3000)}`
      const { clock } = fakeModule(on, [{ tasks: `## 1. a\n${'- [ ] b\n'.repeat(3000)}`, specs: SPEC_MAX_DIRS + 20, design }])
      await runCommand($)
      await clock.settle()
      const ui = await mountPane($, { surface })
      await ui.press({ key: 'section:/repo:change-0:1' })
      const { text } = await drawingOf(ui)
      for (const line of ['D1 One', 'Why?', '◦ ']) expect(count(text, line)).toBe(LIST_KEPT)
      expect(count(text, '1 req · 1 scen')).toBe(SPEC_MAX_DIRS)
      expect(text).toContain('3000 open questions to settle')
      // Decisions, questions and tasks, then specs
      expect(count(text, `+ ${3000 - LIST_KEPT} more`)).toBe(3)
      expect(text).toContain('Not shown here: 20 folders or links')
      await ui.unmount()
    })

    for (const [crafted, kind] of [[CRAFTED, 'short sections'], [LONG, 'long lines']] as const) {
      test(`one change crafted of ${kind} is cut, and takes nothing from the others nor from SPECS`, { timeoutMs: 60000 }, async ($, on) => {
        const { clock } = fakeModule(on, Array.from({ length: 20 }, (_, i) => (i === 3 ? crafted : ORDINARY)), { completedTasks: 1 })
        await runCommand($)
        await clock.settle()
        const { text } = (await drawn($, surface)).open
        expect(text).toMatch(/\+ \d+ more/)
        // The others: 8 sections each, the first open on its 8 tasks
        for (const line of ['1 Section 1', '8 Section 8', '◦ 1.1 ', '◦ 1.8 ']) expect(count(text, line)).toBe(19)
        expect(count(text, '▪ ')).toBe(30)
      })
    }

    // With the steps of a schema of many documents, which the terminal draws one by one
    for (const documents of [USUAL, MANY_DOCUMENTS]) {
      test(`hundreds of crafted changes of ${documents.length} documents: the first ones drawn, the others counted`, { timeoutMs: 60000 }, async ($, on) => {
        const { clock, reads } = fakeModule(on, Array(200).fill(CRAFTED), { completedTasks: 1, mainSpecs: 2000, documents })
        await runCommand($)
        await clock.settle()
        // Not one document of a change past the limit was read
        const changesRead = new Set(reads.map(path => path.split('/')[4]))
        expect(changesRead.size).toBe(CHANGES_KEPT)
        expect(changesRead.has(nameOf(CHANGES_KEPT))).toBe(false)
        const { text } = (await drawn($, surface)).open
        expect(text).toContain('CHANGES 200')
        expect(text).toContain(`+ ${200 - CHANGES_KEPT} more changes`)
        expect(text).toContain('SPECS 2000')
        expect(count(text, '▪ ')).toBe(SPECS_KEPT)
        expect(text).toContain(`+ ${2000 - SPECS_KEPT} more`)
      })
    }

    test('sections numbered with hundreds of digits: short keys, and everything after them drawn', { timeoutMs: 20000 }, async ($, on) => {
      const numbered = Array.from({ length: 100 }, (_, i) => `## ${100 + i}${'7'.repeat(600)}. a\n- [ ] b\n`).join('')
      const { clock } = fakeModule(on, [{ tasks: numbered, specs: 3 }], { completedTasks: 1 })
      await runCommand($)
      await clock.settle()
      const { text, keys } = (await drawn($, surface)).open
      expect(count(text, '0/1')).toBe(100)
      expect(count(text, '▪ ')).toBe(30)
      expect(Math.max(...keys.map(key => key.length))).toBeLessThan(100)
    })

    // A folder whose openspec/changes is a file or a link fails before any openspec starts:
    // a repository may hold two thousand of them, as many as the search lists
    test('an overview of hundreds of modules that fail: those kept are drawn, and the footer says some are not', { timeoutMs: 60000 }, async ($, on) => {
      const names = Array.from({ length: 698 }, (_, i) => `m${i}`)
      const tree: FakeTree = { '/repo': ['.git', 'good', 'calm', ...names], '/repo/good': ['openspec'], '/repo/calm': ['openspec'] }
      names.forEach((name, i) => {
        tree[`/repo/${name}`] = ['openspec']
        tree[`/repo/${name}/openspec`] = [i % 2 === 0 ? file('changes') : dir('changes', { isLink: true })]
      })
      const { clock } = fakeRepo(on, {
        tree,
        openspec: ({ command, cwd }) => ran({ changes: command === 'list' && cwd === '/repo/good' ? [{ name: 'add-x', completedTasks: 0, totalTasks: 1 }] : [] }),
      })
      await runCommand($, 'all')
      await clock.settle()
      const ui = await mountPane($, { surface })
      const { text, nodes } = await drawingOf(ui)
      expect(text).toContain(`MODULES ${MAX_MODULES}`)
      // The modules that answer are all there, before those that fail
      for (const line of ['add-x', 'NO ACTIVE CHANGEcalm', 'OPENSPEC FAILED']) expect(text).toContain(line)
      expect(count(text, 'is a symbolic link')).toBe(MAX_MODULES - 2)
      expect(text).toContain(`only ${MAX_MODULES} modules kept`)
      expect(nodes).toBeLessThan(5000)
      await ui.unmount()
    })
  })
}

test('the changes past the limit still count, each for who takes its next step', async ($, on) => {
  const names = Array.from({ length: CHANGES_KEPT + 3 }, (_, i) => nameOf(i))
  const { clock } = fakeRepo(on, {
    tree: { '/repo': ['.git', 'openspec'], '/repo/openspec/changes': names },
    openspec: ({ command }) => {
      if (command === 'status') return ran({ changes: names.map(changeName => ({ changeName, artifacts: [{ id: 'tasks', status: 'done' }] })) })
      // All under way, the AI's, but the last one: every task checked, yours to archive
      if (command === 'list') return ran({ changes: names.map((name, i) => ({ name, completedTasks: i === names.length - 1 ? 2 : 1, totalTasks: 2 })) })
      return ran({ changes: [], specs: [] })
    },
  })
  await runCommand($)
  await clock.settle()
  const ui = await mountPane($, { surface: 'terminal' })
  expect((await drawingOf(ui)).text).toContain(`CHANGES ${CHANGES_KEPT + 3}1  YOU   ${CHANGES_KEPT + 2}  AI `)
  await ui.unmount()
})

// Each document is read up to its own 256 Ki characters, whatever the others hold: one cut
// partway would be shown as if it were whole
test('blank lines and large documents take nothing from the other documents', { timeoutMs: 60000 }, async ($, on) => {
  const spec = `${'### Requirement: One\n\n#### Scenario: One\n\n'.repeat(3)}${'A line of the spec.\n'.repeat(400)}### Requirement: Last\n`
  const docs: Docs = { tasks: `${plan(4, 4)}${'\n'.repeat(8000)}## 5. Last\n- [ ] 5.1 End\n`, specs: 5, design: `${'\n'.repeat(4000)}${DESIGN}`, spec }
  const { clock } = fakeModule(on, Array(CHANGES_KEPT).fill(docs))
  await runCommand($)
  await clock.settle()
  const ui = await mountPane($, { surface: 'terminal' })
  const { text } = await drawingOf(ui)
  await ui.unmount()
  expect(count(text, 'Refunds are manual.')).toBe(CHANGES_KEPT)
  expect(count(text, '2 open questions to settle')).toBe(CHANGES_KEPT)
  expect(count(text, '5 sections · 64 tasks')).toBe(CHANGES_KEPT)
  expect(count(text, '4 req · 3 scen')).toBe(5 * CHANGES_KEPT)
})

// Until its full read lands, a module opened from the overview is drawn from its light
// read: as whole there, however many modules were read together
test('a module just opened shows its tasks whole, whatever the number of modules', { timeoutMs: 60000 }, async ($, on) => {
  const names = Array.from({ length: 40 }, (_, i) => `m${i}`)
  const tree: FakeTree = { '/repo': ['.git', ...names] }
  for (const name of names) {
    tree[`/repo/${name}`] = ['openspec']
    tree[`/repo/${name}/openspec/changes/add-x`] = [file('tasks.md'), 'specs']
    tree[`/repo/${name}/openspec/changes/add-x/specs`] = ['pay']
  }
  const held = deferred()
  const { clock } = fakeRepo(on, {
    tree,
    files: () => plan(6, 12, 110),
    openspec: async ({ command }) => {
      if (command === 'specs') await held.promise
      return ran(command === 'list' ? { changes: [{ name: 'add-x', completedTasks: 1, totalTasks: 72 }] } : { changes: [], specs: [] })
    },
  })
  await runCommand($, 'all')
  await clock.settle()
  await runCommand($, 'm7')
  const ui = await mountPane($)
  try {
    const { text } = await drawingOf(ui)
    expect(text).toContain('SPECS …')
    expect(count(text, '0/12')).toBe(6)
    expect(count(text, '◦ 1.')).toBe(12)
    expect(text).not.toContain(' more')
    await ui.unmount()
  } finally {
    held.resolve()
  }
  await clock.settle()
})

/** The engine calls a read makes, answered for `changes` changes of these documents.
 *  `nested`: each folder of specs/ is an area holding that many capabilities. */
const engineOf = (changes: number, { tasks, specs }: Docs, nested = 0) => {
  const entry = (name: string) => ({ name, kind: name.endsWith('.md') ? 'file' : 'dir', size: 0, mtimeMs: 0, isLink: false })
  const names = Array.from({ length: changes }, (_, i) => nameOf(i))
  const reads: string[] = []
  const entriesOf = (path: string) => {
    if (path === '/repo') return ['openspec']
    if (path === '/repo/openspec') return ['changes', 'specs']
    if (path === '/repo/openspec/changes') return names
    if (path.endsWith('/specs')) return Array.from({ length: specs }, (_, i) => `spec-${i}`)
    if (nested > 0 && /\/spec-\d+$/.test(path)) return Array.from({ length: nested }, (_, i) => `part-${i}`)
    return /\/(?:spec|part)-\d+$/.test(path) ? ['spec.md'] : ['proposal.md', 'design.md', 'tasks.md', 'specs']
  }
  const engine = {
    fs: {
      exists: async () => true,
      list: async (path: string) => entriesOf(path).map(entry),
      read: async (path: string) => (reads.push(path), path.endsWith('/tasks.md') ? tasks : path.endsWith('/design.md') ? DESIGN : '### Requirement: One\n'),
    },
    process: {
      run: async (argv: string[]) => {
        const isList = argv.length === 3
        return { exitCode: 0, stdout: JSON.stringify({ changes: isList ? names.map(name => ({ name, completedTasks: 1, totalTasks: 64 })) : [], specs: [] }), stderr: '' }
      },
    },
  }
  return { $: engine as any, reads }
}

describe('what one read of a module keeps', () => {
  const isWhole = (change: Change) => change.leftOut === undefined && change.sections.every(section => section.tasks.length === section.total)

  test('ordinary changes are kept whole, up to the limit on their number', { timeoutMs: 20000 }, async () => {
    for (const changes of [12, 20, 36, CHANGES_KEPT]) {
      const data = await readModule(engineOf(changes, ORDINARY).$, '/repo', 'full')
      expect(data.error).toBe(undefined)
      expect(data.changes).toHaveLength(changes)
      expect(data.changesLeftOut).toBe(undefined)
      expect(data.changes.every(isWhole)).toBe(true)
    }
  })

  test('crafted changes: their number, their lists, and the characters of them all are limited', { timeoutMs: 60000 }, async () => {
    // 60 sections of 60 tasks with long words: each list within its limit, all too long
    const long = Array.from({ length: 60 }, (_, s) => `## ${s}. a\n${`- [ ] ${'"'.repeat(60)}\n`.repeat(60)}`).join('')
    for (const docs of [CRAFTED, { tasks: long, specs: 3 }]) {
      const data = await readModule(engineOf(300, docs).$, '/repo', 'full')
      expect(data.changes).toHaveLength(CHANGES_KEPT)
      expect(data.changesLeftOut).toEqual({ youCount: 0, aiCount: 300 - CHANGES_KEPT })
      // Each cut list adds how many it leaves out: a little over the limit
      expect(JSON.stringify(data).length).toBeLessThan(KEPT_CHARS * 1.1)
      for (const { sections } of data.changes) {
        expect(sections.length).toBeGreaterThan(0)
        expect(sections.length).toBeLessThanOrEqual(LIST_KEPT)
      }
    }
  })

  test("a change's specs: those listed are read, the folders past the limit are counted", async () => {
    const { $, reads } = engineOf(1, { tasks: '', specs: 90 }, 3)
    const [change] = (await readModule($, '/repo', 'full')).changes
    // 90 areas, then the first of the three capabilities in each, up to the limit
    const listed = SPEC_MAX_DIRS - 90
    expect(change!.digest.specs).toHaveLength(listed)
    expect(change!.digest.unshownSpecs?.folders).toBe(90 * 3 - listed)
    expect(reads.filter(path => path.endsWith('/spec.md'))).toHaveLength(listed)
  })
})

test("a change's documents are asked for together, not one after the other", async () => {
  const { $, reads } = engineOf(1, ORDINARY)
  const answered = deferred()
  const read = $.fs.read
  $.fs.read = async (path: string) => {
    const text = await read(path)
    await answered.promise
    return text
  }
  const loading = readModule($, '/repo', 'full')
  for (let turn = 0; turn < 500; turn++) await Promise.resolve()
  const asked = reads.map(path => path.slice(path.lastIndexOf('/') + 1))
  answered.resolve()
  await loading
  for (const name of ['proposal.md', 'design.md', 'tasks.md', 'spec.md']) expect(asked).toContain(name)
})

describe('sharing a limit', () => {
  test('sizes that fit together are served whole; past that, only the largest are cut, evenly', () => {
    expect(shares([3, 1, 2], 6)).toEqual([3, 1, 2])
    expect(shares([100, 1, 2], 10)).toEqual([7, 1, 2])
    expect(shares([100, 1, 50], 11)).toEqual([5, 1, 5])
    expect(shares([5, 5], 0)).toEqual([0, 0])
    expect(shares([5, 5], -3)).toEqual([0, 0])
    expect(shares([], 10)).toEqual([])
  })

  const change = (tasks: number, text = 'task'): Change => ({
    name: 'add-x',
    tasks: { done: 0, total: tasks },
    artifacts: [],
    sections: [
      { num: '1', title: 'One', done: 0, total: tasks, tasks: Array.from({ length: tasks }, (_, i) => ({ id: `1.${i}`, text, isDone: false })) },
      { num: '2', title: 'Two', done: 0, total: 1, tasks: [{ id: '2.1', text, isDone: false }] },
    ],
    digest: { why: 'Because.', specs: [], decisions: ['D1 One'], openQuestions: ['First?'] },
    phase: 'review',
    turn: 'you',
  })

  test('a change within the limits is given back as it was', () => {
    expect(cutChange(change(LIST_KEPT), KEPT_CHARS)).toEqual(change(LIST_KEPT))
  })

  test('a change too long loses tasks of its longest section first, never more characters than asked', () => {
    const cut = cutChange(change(90), 2000)
    expect(JSON.stringify(cut).length).toBeLessThanOrEqual(2000)
    expect(cut.leftOut).toBe(undefined)
    expect(cut.digest).toEqual(change(90).digest)
    expect(cut.sections.map(section => section.total)).toEqual([90, 1])
    expect(cut.sections[0]!.tasks.length).toBeGreaterThan(10)
    expect(cut.sections[0]!.tasks.length).toBeLessThan(90)
    expect(cut.sections[1]!.tasks).toHaveLength(1)
  })

  test('what two cuts leave out adds up', () => {
    const many = { ...change(1), digest: { ...change(1).digest, decisions: Array.from({ length: LIST_KEPT + 20 }, (_, i) => `D${i}`) } }
    const once = cutChange(many, KEPT_CHARS)
    expect(once.leftOut).toEqual({ sections: 0, specs: 0, decisions: 20, openQuestions: 0 })
    const twice = cutChange(once, 700)
    expect(twice.digest.decisions.length + twice.leftOut!.decisions).toBe(LIST_KEPT + 20)
    expect(twice.digest.decisions.length).toBeLessThan(LIST_KEPT)
  })

  test('among the changes of a module, only the longest are cut', () => {
    const [first, crafted, last] = cutChanges([change(8), change(100, 'x'.repeat(500)), change(8)], 10_000)
    expect(first).toEqual(change(8))
    expect(last).toEqual(change(8))
    expect(crafted!.sections[0]!.tasks.length).toBeLessThan(100)
  })

  test('each text is cut to its first characters, no emoji split in two, and a section number to its first digits', () => {
    const long = { ...change(1, `${'x'.repeat(TEXT_KEPT - 1)}😀😀`), digest: { ...change(1).digest, why: 'y'.repeat(100_000) } }
    long.sections[0]!.num = '7'.repeat(600)
    const { sections, digest } = cutChange(long, KEPT_CHARS)
    expect(sections[0]!.num).toBe(`${'7'.repeat(NUM_KEPT)}…`)
    expect(sections[0]!.tasks[0]!.text).toBe(`${'x'.repeat(TEXT_KEPT - 1)}…`)
    expect(digest.why).toBe(`${'y'.repeat(TEXT_KEPT)}…`)
  })

  test('the overview shares its change lines between the modules, and counts every change', () => {
    const module = (path: string, changes: number, others = 0): ModuleData => ({
      path,
      changes: Array.from({ length: changes }, () => change(1)),
      ...(others > 0 ? { changesLeftOut: { youCount: others, aiCount: 0 } } : {}),
      specs: [],
      archived: [],
      archivedTotal: 0,
    })
    const few = summarizeModules('/repo', [module('/repo/a', 3), module('/repo/b', 50)])
    expect(few.map(one => one.changeLines.length)).toEqual([3, 50])
    const many = summarizeModules('/repo', [module('/repo/a', 3), ...Array.from({ length: 99 }, (_, i) => module(`/repo/m${i}`, 50, 7))])
    expect(many[0]!.changeLines).toHaveLength(3)
    expect(many.reduce((lines, one) => lines + one.changeLines.length, 0)).toBeLessThanOrEqual(LINES_DRAWN)
    expect(many[1]).toMatchObject({ changeCount: 57, youCount: 57, aiCount: 0 })
  })
})

test('a module card says how many changes it leaves out', async ($, on) => {
  const names = Array.from({ length: CHANGES_KEPT + 4 }, (_, i) => nameOf(i))
  const { clock } = fakeRepo(on, {
    tree: { '/repo': ['.git', 'a', 'b'], '/repo/a': ['openspec'], '/repo/a/openspec/changes': names, '/repo/b': ['openspec'] },
    openspec: ({ command, cwd }) => ran({ changes: cwd === '/repo/a' && command === 'list' ? names.map(name => ({ name, completedTasks: 0, totalTasks: 1 })) : [] }),
  })
  await runCommand($, 'all')
  await clock.settle()
  const ui = await mountPane($)
  const { text } = await drawingOf(ui)
  expect(text).toContain(nameOf(CHANGES_KEPT - 1))
  expect(text).not.toContain(nameOf(CHANGES_KEPT))
  expect(text).toContain('+ 4 more')
  await ui.unmount()
})
