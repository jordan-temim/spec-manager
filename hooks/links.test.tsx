import { expect, test } from 'claude-code/testing'

import { POLL_MS } from './config'
import { NOTHING, dir, fakeRepo, file, mountPane, ran, runCommand, startSession } from './fake-repo.test.helpers'
import type { FakeTree, On, TestEngine } from './fake-repo.test.helpers'

// What the pane reads stays inside the repository: never through a symbolic link, never a
// path openspec answers, only the .md documents found in a change's own folder. Each test
// builds a repository of `tree` (a folder's entries, each a dir, a file or a link) and
// records every read, listing and run

const REPO = '/repo'
const MODULE = '/repo/pay'
const CHANGES = `${MODULE}/openspec/changes`
const CHANGE = `${CHANGES}/add-refunds`

const LINK = { isLink: true }

// A module with one change holding its four documents, every one of them a plain file
const plainTree = (): FakeTree => ({
  [REPO]: ['.git', 'pay'],
  [MODULE]: ['openspec'],
  [`${MODULE}/openspec`]: ['changes'],
  [CHANGES]: ['add-refunds'],
  [CHANGE]: [file('proposal.md'), file('design.md'), file('tasks.md'), 'specs'],
  [`${CHANGE}/specs`]: ['refunds'],
  [`${CHANGE}/specs/refunds`]: [file('spec.md')],
})

const DOCS: Record<string, string> = {
  [`${CHANGE}/proposal.md`]: '## Why\n\nRefunds are manual.\n',
  [`${CHANGE}/design.md`]: '### D1. Provider API\n',
  [`${CHANGE}/tasks.md`]: '## 1. Data\n\n- [x] 1.1 Table\n- [ ] 1.2 Endpoint\n',
  [`${CHANGE}/specs/refunds/spec.md`]: '### Requirement: Refund\n',
}

type Options = {
  /** `openspec list`'s changes; add-refunds by default */
  changes?: unknown[]
  /** `openspec status`'s artifactPaths for add-refunds */
  artifactPaths?: Record<string, { existingOutputPaths: string[] }>
  /** The session's folder; the repository top by default */
  cwd?: string
}

const fakeLinks = (on: On, tree: FakeTree, options: Options = {}) =>
  fakeRepo(on, {
    cwd: options.cwd ?? REPO,
    tree,
    // Whatever is asked answers: a read the pane should not make would still show
    files: path => DOCS[path] ?? '### Requirement: from outside\n',
    openspec: ({ command, cwd }) => {
      if (command === 'specs' || command === 'archived') return ran(NOTHING)
      if (command === 'status') return ran({ changes: [{ changeName: 'add-refunds', artifactPaths: options.artifactPaths ?? {} }] })
      // add-refunds is pay's change alone: any other module lists none, so a view tells
      // which module it shows
      if (cwd !== MODULE) return ran({ changes: [] })
      return ran({ changes: options.changes ?? [{ name: 'add-refunds', completedTasks: 1, totalTasks: 2 }] })
    },
  })

// The session starts in `cwd` (the repository top by default), as session.cwd answers
const open = async ($: TestEngine, clock: ReturnType<typeof fakeLinks>['clock'], args = '', cwd = REPO) => {
  await startSession($, cwd)
  const answer = await runCommand($, args)
  await clock.settle()
  return answer
}

const pane = async ($: TestEngine, surface: 'desktop' | 'terminal' = 'desktop') => {
  const ui = await mountPane($, { surface })
  try {
    // The whole pane, or its one line when it has nothing but a message to show
    return (await ui.find({ type: 'Box' }))?.text ?? (await ui.find({ type: 'Text' }))?.text ?? ''
  } finally {
    await ui.unmount()
  }
}

test('the documents found plain in the change folder are read, nothing else', async ($, on) => {
  const { reads, clock } = fakeLinks(on, plainTree())
  await open($, clock)
  expect([...new Set(reads)].sort()).toEqual(Object.keys(DOCS).sort())
})

test('a document readable but not found in the change folder is not read', async ($, on) => {
  const tree = plainTree()
  // design.md and the spec answer a read (DOCS holds them), but the folder lists neither:
  // only what the listing shows is read, whatever openspec status says is there
  tree[CHANGE] = [file('proposal.md'), file('tasks.md'), 'specs']
  tree[`${CHANGE}/specs/refunds`] = []
  const { reads, clock } = fakeLinks(on, tree, {
    artifactPaths: {
      design: { existingOutputPaths: [`${CHANGE}/design.md`] },
      specs: { existingOutputPaths: [`${CHANGE}/specs/refunds/spec.md`] },
    },
  })
  await open($, clock)
  expect(reads).not.toContain(`${CHANGE}/design.md`)
  expect(reads).not.toContain(`${CHANGE}/specs/refunds/spec.md`)
  expect(reads).toContain(`${CHANGE}/tasks.md`)
  // The change drawn, nothing of design.md in it: no Decisions line
  const drawn = await pane($)
  expect(drawn).toContain('add-refunds')
  expect(drawn).not.toContain('D1')
})

test('a document that is a symbolic link is never read, whatever it points to', async ($, on) => {
  const tree = plainTree()
  // tasks.md and the spec point elsewhere (~/.ssh/id_rsa, say): left out, the others read
  tree[CHANGE] = [file('proposal.md'), file('design.md'), file('tasks.md', LINK), 'specs']
  tree[`${CHANGE}/specs/refunds`] = [file('spec.md', LINK)]
  const { reads, clock } = fakeLinks(on, tree)
  await open($, clock)
  expect(reads).not.toContain(`${CHANGE}/tasks.md`)
  expect(reads).not.toContain(`${CHANGE}/specs/refunds/spec.md`)
  expect(reads).toContain(`${CHANGE}/proposal.md`)
})

test('a specs/ folder that is a symbolic link is not gone into', async ($, on) => {
  const tree = plainTree()
  tree[CHANGE] = [file('tasks.md'), dir('specs', LINK)]
  const { reads, lists, clock } = fakeLinks(on, tree)
  await open($, clock)
  expect(reads.filter(path => path.includes('/specs/'))).toEqual([])
  expect(lists).not.toContain(`${CHANGE}/specs`)
})

test('a capability folder that is a symbolic link is not gone into', async ($, on) => {
  const tree = plainTree()
  tree[`${CHANGE}/specs`] = [dir('refunds', LINK)]
  const { reads, lists, clock } = fakeLinks(on, tree)
  await open($, clock)
  expect(reads.filter(path => path.includes('/specs/'))).toEqual([])
  expect(lists).not.toContain(`${CHANGE}/specs/refunds`)
})

test('a change folder that is a symbolic link is listed from openspec alone, nothing in it read', async ($, on) => {
  const tree = plainTree()
  tree[CHANGES] = [dir('add-refunds', LINK)]
  const { reads, lists, clock } = fakeLinks(on, tree)
  await open($, clock)
  expect(reads).toEqual([])
  expect(lists).not.toContain(CHANGE)
  // Still shown: openspec lists it
  expect(await pane($)).toContain('add-refunds')
})

// On a file system that ignores case, openspec/changes/add-refunds leads to a folder
// spelled ADD-REFUNDS: only a plain folder of the exact name openspec gives is read. A
// plain folder, so only the name tells it apart; then a link, as such a folder could be.
// The change's folder answers under both spellings, as such a file system answers; the
// listing of changes/ gives its name as it is on disk
const SHOUTED = `${CHANGES}/ADD-REFUNDS`
for (const [kind, entry] of [['a plain folder', dir('ADD-REFUNDS')], ['a link', dir('ADD-REFUNDS', LINK)]] as const) {
  test(`a change whose folder is listed under another spelling only, as ${kind}, is shown from openspec alone, nothing in it read`, async ($, on) => {
    const tree = plainTree()
    for (const [path, entries] of Object.entries(tree)) if (path.startsWith(CHANGE)) tree[SHOUTED + path.slice(CHANGE.length)] = entries
    tree[CHANGES] = [entry]
    const { reads, lists, clock } = fakeLinks(on, tree)
    await open($, clock)
    // No document read, in either spelling
    expect(reads).toEqual([])
    // Nothing listed under the name openspec gives, the one a read would go through
    expect(lists.filter(path => path.startsWith(CHANGE))).toEqual([])
    // Under the name on disk, only the fingerprint's walk of folder names, as for any
    // plain folder of openspec/; never through a link
    const fingerprinted = kind === 'a plain folder' ? [SHOUTED, `${SHOUTED}/specs`, `${SHOUTED}/specs/refunds`] : []
    expect([...new Set(lists.filter(path => path.startsWith(SHOUTED)))]).toEqual(fingerprinted)
    expect(await pane($)).toContain('add-refunds')
  })
}

test('an openspec/changes/ that is a symbolic link: nothing of the module run or read', async ($, on) => {
  const tree = plainTree()
  tree[`${MODULE}/openspec`] = [dir('changes', LINK)]
  const { reads, runs, unexpected, clock } = fakeLinks(on, tree)
  await open($, clock)
  expect(reads).toEqual([])
  expect(runs.filter(run => run.cwd === MODULE)).toEqual([])
  expect(unexpected).toEqual([])
  expect(await pane($)).toContain('symbolic link')
})

test('an openspec/ that is a symbolic link makes no module: nothing run there', async ($, on) => {
  const tree = plainTree()
  tree[MODULE] = [dir('openspec', LINK)]
  const { reads, runs, clock } = fakeLinks(on, tree)
  await open($, clock)
  expect(reads).toEqual([])
  expect(runs.filter(run => run.argv[0] === 'openspec')).toEqual([])
})

test('a session opened in a module whose openspec/ is a symbolic link lists nothing behind it', async ($, on) => {
  const tree = plainTree()
  // /repo/pay/openspec points outside the repository (to a home folder, say); the session
  // sits in /repo/pay, where it is found by its name before any walk
  tree[MODULE] = [dir('openspec', LINK)]
  tree[`${MODULE}/openspec`] = ['changes', 'Documents']
  tree[`${MODULE}/openspec/Documents`] = ['secret']
  const { reads, lists, runs, clock } = fakeLinks(on, tree, { cwd: MODULE })
  await open($, clock, '', MODULE)
  // A few polls: each would fingerprint the module's openspec/ again
  await clock.advance(3 * POLL_MS)
  await clock.settle()
  expect(lists.filter(path => path === `${MODULE}/openspec` || path.startsWith(`${MODULE}/openspec/`))).toEqual([])
  expect(reads).toEqual([])
  expect(runs.filter(run => run.argv[0] === 'openspec')).toEqual([])
  // It did look: the session's folder was listed, and found to hold no module of its own
  expect(lists).toContain(MODULE)
  expect(await pane($)).toContain('No openspec/ folder')
})

test('a linked openspec/ on the way up does not hide the module the session sits in', async ($, on) => {
  const tree = plainTree()
  // The session sits in /repo/pay/web, whose openspec/ is a link; /repo/pay above it is a
  // module of its own, and so is /repo/shop beside it
  tree[REPO] = ['.git', 'pay', 'shop']
  tree[MODULE] = ['openspec', 'web']
  tree[`${MODULE}/web`] = [dir('openspec', LINK)]
  tree['/repo/shop'] = ['openspec']
  const { lists, clock } = fakeLinks(on, tree, { cwd: `${MODULE}/web` })
  await open($, clock, '', `${MODULE}/web`)
  // Two modules, the session in pay: pay's own view, its way back to the overview and its
  // change; not the overview (no MODULES heading, no shop listed with no active change)
  const drawn = await pane($)
  expect(drawn).toContain('‹ All modules')
  expect(drawn).toContain('1 other module')
  expect(drawn).toContain('add-refunds')
  expect(drawn).not.toContain('MODULES')
  expect(drawn).not.toContain('NO ACTIVE CHANGE')
  expect(drawn).not.toContain('shop')
  expect(lists.filter(path => path.startsWith(`${MODULE}/web/openspec`))).toEqual([])
})

test('an openspec/ that is a symbolic link does not have the tree walked again at every poll', async ($, on) => {
  const tree = plainTree()
  // The repository top's openspec/ is a link, and the repository has no module of its own
  tree[REPO] = ['.git', 'src', dir('openspec', LINK)]
  tree['/repo/src'] = ['app']
  const { lists, runs, clock } = fakeLinks(on, tree)
  await open($, clock)
  const walks = () => lists.filter(path => path === '/repo/src').length
  const first = walks()
  // The first look did walk the tree
  expect(first).toBeGreaterThan(0)
  // Three polls, well before the search's own 5 minutes: none walks the tree again
  for (let i = 0; i < 3; i++) await clock.advance(POLL_MS)
  await clock.settle()
  expect(walks()).toBe(first)
  expect(runs.filter(run => run.argv[0] === 'openspec')).toEqual([])
  expect(await pane($)).toContain('No openspec/ folder')
})

test('the search for modules does not follow a folder that is a symbolic link', async ($, on) => {
  const tree = plainTree()
  // /repo/elsewhere points outside the repository, an openspec/ behind it
  tree[REPO] = ['.git', 'pay', dir('elsewhere', LINK)]
  tree['/repo/elsewhere'] = ['openspec']
  const { lists, runs, unexpected, clock } = fakeLinks(on, tree)
  await open($, clock)
  expect(lists).not.toContain('/repo/elsewhere')
  expect(runs.filter(run => run.cwd === '/repo/elsewhere')).toEqual([])
  expect(unexpected).toEqual([])
})

test('the fingerprint of the files does not walk into a symbolic link', async ($, on) => {
  const tree = plainTree()
  tree[`${MODULE}/openspec`] = ['changes', dir('shared', LINK)]
  tree[`${MODULE}/openspec/shared`] = ['deep']
  const { lists, clock } = fakeLinks(on, tree)
  await open($, clock)
  await clock.advance(POLL_MS)
  await clock.settle()
  expect(lists).not.toContain(`${MODULE}/openspec/shared`)
})

test("the paths openspec answers are never read: outside the repository, not .md, or with ..", async ($, on) => {
  const elsewhere = ['/etc/passwd', '/Users/me/.ssh/id_rsa.md', `${CHANGE}/specs/refunds/spec.txt`, `${CHANGE}/../../../secrets/spec.md`, 'openspec/changes/add-refunds/../../x/spec.md']
  const { reads, clock } = fakeLinks(on, plainTree(), {
    artifactPaths: {
      proposal: { existingOutputPaths: ['/etc/hosts'] },
      specs: { existingOutputPaths: elsewhere },
      design: { existingOutputPaths: [`${CHANGE}/design.md`] },
      tasks: { existingOutputPaths: [`${CHANGE}/tasks.md`] },
    },
  })
  await open($, clock)
  for (const path of [...elsewhere, '/etc/hosts']) expect(reads).not.toContain(path)
  // What is read is the change's own documents, found in its folder
  for (const path of reads) expect(path.startsWith(`${CHANGE}/`) && path.endsWith('.md')).toBe(true)
  expect(reads).toContain(`${CHANGE}/specs/refunds/spec.md`)
})

test('a change name that is a path is left out: nothing read or listed in it', async ($, on) => {
  const names = ['../../../etc', 'a/b', '..', '.', '', 'x\\y']
  const { reads, lists, runs, unexpected, clock } = fakeLinks(on, plainTree(), {
    changes: [...names.map(name => ({ name, completedTasks: 0, totalTasks: 1 })), { name: 42 }, { name: 'add-refunds', completedTasks: 1, totalTasks: 2 }],
  })
  await open($, clock)
  const outside = (path: string) => !path.startsWith(`${CHANGES}/add-refunds`) && path.startsWith(`${CHANGES}/`)
  expect(reads.filter(outside)).toEqual([])
  expect(lists.filter(outside)).toEqual([])
  // Nothing but openspec runs, only in the module, and no command names a change: no
  // argument is one of those names, nor an option's value set to one (--change=..)
  const names_ = [...names.filter(n => n !== ''), 'add-refunds']
  // Every name is looked for anywhere in an argument (`--change:add-refunds`, a path made
  // of it), but `.`: a dot is in many a fair argument, so it counts only as a whole part,
  // split at anything but a name's own characters
  const isName = (arg: string) =>
    names_.some(name => (name === '.' ? arg.split(/[^A-Za-z0-9_.-]+/).includes(name) : arg.includes(name)))
  // (Another program is refused by the fake and kept apart)
  expect(unexpected).toEqual([])
  for (const run of runs) {
    expect([run.argv[0], run.cwd]).toEqual(['openspec', MODULE])
    expect(run.argv.filter(isName)).toEqual([])
  }
  expect(await pane($)).toContain('add-refunds')
})


// A linked change folder is not read; when openspec status says nothing usable of it
// either, its documents are unknown and openspec's task counts alone tell its step:
// tasks counted means tasks.md is written, the last of the plan's documents
for (const { done, step } of [
  { done: 1, step: ' AI add-refunds 1/2 50%◐ apply › ○ archive' },
  { done: 0, step: ' YOU add-refunds 0/2 0%◐ apply › ○ archive' },
]) {
  test(`a linked change with no usable status, ${done} of 2 tasks checked: placed by its counts, its documents unknown`, async ($, on) => {
    const tree = plainTree()
    tree[CHANGES] = [dir('add-refunds', LINK)]
    const { clock, reads } = fakeLinks(on, tree, { changes: [{ name: 'add-refunds', completedTasks: done, totalTasks: 2 }], artifactPaths: {} })
    await open($, clock)
    const text = await pane($, 'terminal')
    // The stepper starts at apply: no document claimed written or missing
    expect(text).toContain(step)
    expect(text).not.toMatch(/proposal|design|write /)
    expect(text.includes('Waiting on you')).toBe(done === 0)
    expect(reads).toEqual([])
  })
}
