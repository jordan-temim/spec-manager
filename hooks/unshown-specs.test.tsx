import { describe, expect, test } from 'claude-code/testing'

import { SPEC_DEPTH } from './config'
import { NOTHING, dir, failed, fakeRepo, file, mountPane, ran, runCommand } from './fake-repo.test.helpers'
import type { FakeEntry, FakeTree, On, TestEngine } from './fake-repo.test.helpers'
import { isUnderSpecs, unshownSpecs } from './model'
import { toChangeStatuses, toListedChanges } from './openspec'
import { changeFiles } from './read'

// A change may hold more specs than the capabilities the pane lists: OpenSpec hands the
// AI that applies the change every file its schema names, and archives the spec.md of
// every capability, however named or nested. What the pane does not list, it says it does
// not: a plan is approved from what is drawn
const MODULE = '/repo/pay'
const CHANGE = `${MODULE}/openspec/changes/add-refunds`
const SPECS = `${CHANGE}/specs`
const LINK = { isLink: true }

type Folders = Record<string, (string | FakeEntry)[]>
type Document = { outputPath?: string; existingOutputPaths: string[] }

/** The files of `folders` OpenSpec matches, as absolute paths: `*.md` in the default schema. */
const matched = (folders: Folders, pattern = /\.md$/) =>
  Object.entries(folders).flatMap(([path, entries]) =>
    entries.flatMap(entry => (typeof entry !== 'string' && entry.kind === 'file' && pattern.test(entry.name) ? [[SPECS, path, entry.name].filter(Boolean).join('/')] : [])),
  )

/** What `openspec status` says of add-refunds, every document done. `documents`: where
 *  each is written and its files, tasks.md aside. */
const statusOf = (documents: Record<string, Document>, changeRoot = CHANGE) => ({
  changes: [
    {
      changeName: 'add-refunds',
      changeRoot,
      artifacts: ['proposal', 'specs', 'design', 'tasks'].map(id => ({ id, status: 'done' })),
      artifactPaths: { tasks: { outputPath: 'tasks.md', existingOutputPaths: [`${changeRoot}/tasks.md`] }, ...documents },
    },
  ],
})

type Options = {
  /** The folders from specs/ down, each by its path in it ('' for specs/ itself). */
  folders?: Folders
  /** The entry of the change's folder standing for specs/. */
  entry?: FakeEntry
  /** Whether the file system finds `<change>/specs`, by whatever entry. */
  isFound?: boolean
  /** Every task checked: ready to archive. A plan to review otherwise. */
  isReady?: boolean
  /** `openspec status`'s answer; the default schema's by default, a failure when null. */
  status?: unknown
  /** The store openspec reads the change from, as `openspec list` names it. */
  store?: string
  /** The entries of the module's openspec/. */
  openspec?: (string | FakeEntry)[]
}

const fakeSpecs = (on: On, { folders = {}, entry = dir('specs'), isFound = true, isReady = false, status, store, openspec = ['changes'] }: Options) => {
  const hasChanges = openspec.includes('changes')
  const tree: FakeTree = {
    '/repo': ['.git', 'pay'],
    [MODULE]: ['openspec'],
    [`${MODULE}/openspec`]: openspec,
    ...(hasChanges ? { [CHANGE]: [file('tasks.md'), ...(isFound || entry.name !== 'specs' ? [entry] : [])] } : {}),
    ...Object.fromEntries(Object.entries(folders).map(([path, entries]) => [path ? `${SPECS}/${path}` : SPECS, entries])),
  }
  return fakeRepo(on, {
    tree,
    exists: path => (path === SPECS ? isFound : path in tree || path === '/repo/.git'),
    // Whatever is asked answers: a read the pane should not make would still show
    files: path => (path.endsWith('/tasks.md') ? `## 1. Data\n\n- [${isReady ? 'x' : ' '}] 1.1 Table\n` : '### Requirement: One\n'),
    openspec: ({ command }) => {
      if (command === 'specs' || command === 'archived') return ran(NOTHING)
      if (command === 'status') return status === null ? failed('boom') : ran(status ?? statusOf({ specs: { outputPath: 'specs/**/*.md', existingOutputPaths: matched(folders) } }))
      const root = store ? { path: '/stores/team', source: 'declared', store_id: store } : { path: MODULE, source: 'nearest' }
      return ran({ changes: [{ name: 'add-refunds', completedTasks: isReady ? 1 : 0, totalTasks: 1 }], root })
    },
  })
}

/** What the pane draws of the module, as one text. */
const drawn = async ($: TestEngine) => {
  await runCommand($, 'pay')
  const ui = await mountPane($, { surface: 'terminal' })
  try {
    return (await ui.find({ type: 'Box' }))?.text ?? ''
  } finally {
    await ui.unmount()
  }
}

const notShown = (what: string) => `⚠ Not shown here: ${what}. Review the change's folder`
const notRead = (what: string) => `⚠ Not read here: ${what}. Review the change's folder`
const SPEC = [file('spec.md')]
// A capability folder at the last level read, and one more level below it
const LAST = Array.from({ length: SPEC_DEPTH }, (_, i) => `l${i + 1}`)
const deepFolders = Object.fromEntries(LAST.map((_, i) => [LAST.slice(0, i + 1).join('/'), [LAST[i + 1] ?? 'below']]))

// Beside the spec the pane lists, refunds: what it does not, and how it counts it
const BESIDE: [string, Folders, string][] = [
  ['a folder whose name holds a text-direction character', { '': ['refunds', 'auth\u202E'], 'auth\u202E': SPEC }, '1 folder or link'],
  ['a folder whose name holds a control character', { '': ['refunds', 'auth\x07'], 'auth\x07': SPEC }, '1 folder or link'],
  ['such a folder nested in a capability', { '': ['refunds'], refunds: [...SPEC, 'auth\u202E'], 'refunds/auth\u202E': SPEC }, '1 folder or link'],
  ['a folder nested deeper than the pane reads', { '': ['refunds', 'l1'], ...deepFolders, [`${LAST.join('/')}/below`]: SPEC }, '1 folder or link'],
  ['a linked folder', { '': ['refunds', dir('auth', LINK)], auth: SPEC }, '1 folder or link'],
  ['a linked spec.md', { '': ['refunds', 'auth'], auth: [file('spec.md', LINK)] }, '1 folder or link'],
  ['several of them', { '': ['refunds', dir('auth', LINK), 'login\u202E'] }, '2 folders or links'],
  ['a .md file right in specs/', { '': ['refunds', file('login.md')] }, '1 other file'],
  ['a spec.md right in specs/', { '': ['refunds', file('spec.md')] }, '1 other file'],
  ['a .md file beside a spec.md', { '': ['refunds'], refunds: [...SPEC, file('auth.md')] }, '1 other file'],
  ['a spec.md in another case', { '': ['refunds', 'auth'], auth: [file('Spec.md'), file('login.MD')] }, '2 other files'],
  ['a .md file whose name holds a text-direction character', { '': ['refunds', file('login\u202E.md')] }, '1 other file'],
]

for (const [what, folders, left] of BESIDE) {
  test(`a plan to review with ${what}: the Specs say so, under the one listed`, async ($, on) => {
    const { reads } = fakeSpecs(on, { folders: { refunds: SPEC, ...folders } })
    const text = await drawn($)
    expect(text).toContain('refunds 1 req · 0 scen')
    expect(text).toContain(notShown(left))
    // Counted from names alone: nothing of it is read, nor its name drawn
    expect([...new Set(reads)].sort()).toEqual([`${SPECS}/refunds/spec.md`, `${CHANGE}/tasks.md`])
    expect(text).not.toMatch(/auth|login|below|[\u202E\x07]/)
  })

  test(`ready to archive with ${what}: at least the spec listed is merged`, async ($, on) => {
    fakeSpecs(on, { folders: { refunds: SPEC, ...folders }, isReady: true })
    const text = await drawn($)
    expect(text).toContain('Archiving will merge at least 1 spec: refunds')
    expect(text).toContain(notShown(left))
  })
}

// Nothing the pane can list, though OpenSpec may take something up
const ALONE: [string, Options, string][] = [
  ['only a folder of a refused name', { folders: { '': ['auth\u202E'], 'auth\u202E': SPEC } }, '1 folder or link'],
  ['only a .md file', { folders: { '': [file('login.md')] } }, '1 other file'],
  ['a specs/ that is a symbolic link', { entry: dir('specs', LINK), folders: { '': ['auth'], auth: SPEC } }, '1 folder or link'],
  ['a Specs/ the file system takes for specs/', { entry: dir('Specs'), folders: { '': ['auth'], auth: SPEC } }, '1 folder or link'],
  // APFS reads `ſ` (U+017F) as `s`: lower case alone would miss it
  ['a specs/ spelled in a way only the file system knows', { entry: dir('\u017Fpecs'), folders: { '': ['auth'], auth: SPEC } }, '1 folder or link'],
]
for (const [what, options, left] of ALONE) {
  test(`${what}: never "none", and nothing of it read`, async ($, on) => {
    const { reads } = fakeSpecs(on, options)
    const text = await drawn($)
    expect(text).toContain(notShown(left))
    expect(text).not.toMatch(/Specs\s*none/)
    expect([...new Set(reads)]).toEqual([`${CHANGE}/tasks.md`])
  })

  test(`ready to archive with ${what}: said, with no count of specs`, async ($, on) => {
    fakeSpecs(on, { ...options, isReady: true })
    const text = await drawn($)
    expect(text).toContain(notShown(left))
    expect(text).not.toContain('Archiving will merge')
  })
}

// Nothing OpenSpec takes up is left out: no notice, or it would soon be passed over
const ALL_SHOWN: [string, Options, string][] = [
  ['specs all listed, nested ones too', { folders: { '': ['refunds', 'identity'], refunds: SPEC, identity: ['login'], 'identity/login': SPEC } }, 'identity/login 1 req'],
  ['files the schema does not name', { folders: { '': ['refunds', file('.DS_Store')], refunds: [...SPEC, file('flow.png'), file('notes.txt')] } }, 'refunds 1 req'],
  ['no specs/', { isFound: false }, 'none'],
  // Where case counts, OpenSpec finds no specs/ there either
  ['a Specs/ the file system tells from specs/', { entry: dir('Specs'), isFound: false }, 'none'],
  ['specs all listed, openspec status failing', { folders: { '': ['refunds'], refunds: SPEC }, status: null }, 'refunds 1 req'],
  // A repository reached through a link (/tmp on macOS): openspec answers resolved paths
  [
    'specs all listed, openspec naming the folder by another path',
    { folders: { '': ['refunds'], refunds: SPEC }, status: statusOf({ specs: { outputPath: 'specs/**/*.md', existingOutputPaths: [`/private${SPECS}/refunds/spec.md`] } }, `/private${CHANGE}`) },
    'refunds 1 req',
  ],
]
for (const [what, options, shown] of ALL_SHOWN) {
  test(`${what}: no notice`, async ($, on) => {
    fakeSpecs(on, options)
    const text = await drawn($)
    expect(text).toContain(shown)
    expect(text).not.toMatch(/Not (shown|read) here/)
  })
}

// The files of the specs are the schema's to name, and the schema the repository's: what
// `openspec status` lists is compared with what the pane does
describe('a schema whose specs are not only .md files', () => {
  const TEXTS: Folders = { '': ['refunds', 'auth'], refunds: [...SPEC, file('flow.png')], auth: [file('login.txt')] }
  const REFUNDS = `${SPECS}/refunds/spec.md`
  const LOGIN = `${SPECS}/auth/login.txt`
  const DEFAULT = { outputPath: 'specs/**/*.md', existingOutputPaths: [REFUNDS] }
  const CASES: [string, Record<string, Document>, string][] = [
    ['every file of specs/', { specs: { outputPath: 'specs/**/*', existingOutputPaths: matched(TEXTS, /./) } }, '2 other files'],
    ['its .txt files too', { specs: { outputPath: 'specs/**/*.{md,txt}', existingOutputPaths: [LOGIN, REFUNDS] } }, '1 other file'],
    ['a second document in specs/', { specs: DEFAULT, rules: { outputPath: './specs/**/*.txt', existingOutputPaths: [LOGIN] } }, '1 other file'],
    ['a document of any folder', { specs: DEFAULT, notes: { outputPath: '**/*.txt', existingOutputPaths: [`${CHANGE}/todo.txt`, LOGIN] } }, '1 other file'],
    ['specs written elsewhere', { specs: { outputPath: 'rules/*.txt', existingOutputPaths: [`${CHANGE}/rules/login.txt`] } }, '1 other file'],
    // Names the stepper does not draw, or past the documents it holds: the AI is given them
    ['a document of an unsafe name', { specs: DEFAULT, 'ru\u202Eles': { outputPath: 'specs/**/*.txt', existingOutputPaths: [LOGIN] } }, '1 other file'],
    [
      'a document past the ones drawn',
      { specs: DEFAULT, ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`doc${i}`, { existingOutputPaths: [`${CHANGE}/doc${i}.md`] }])), last: { outputPath: 'specs/**/*.txt', existingOutputPaths: [LOGIN] } },
      '1 other file',
    ],
  ]
  for (const [what, documents, left] of CASES) {
    test(`${what}: the plan to review counts the files it does not show`, async ($, on) => {
      const { reads } = fakeSpecs(on, { folders: TEXTS, status: statusOf(documents) })
      const text = await drawn($)
      expect(text).toContain('refunds 1 req · 0 scen')
      expect(text).toContain(notShown(left))
      expect(text).not.toMatch(/login|\u202E/)
      expect([...new Set(reads)].sort()).toEqual([REFUNDS, `${CHANGE}/tasks.md`])
    })
  }

  test('ready to archive: the files openspec lists are counted above the command', async ($, on) => {
    fakeSpecs(on, { folders: TEXTS, isReady: true, status: statusOf({ specs: { outputPath: 'specs/**/*', existingOutputPaths: matched(TEXTS, /./) } }) })
    const text = await drawn($)
    expect(text).toContain('Archiving will merge at least 1 spec: refunds')
    expect(text).toContain(notShown('2 other files'))
  })

  test('only such files: never "none"', async ($, on) => {
    fakeSpecs(on, { folders: { '': ['auth'], auth: TEXTS.auth! }, status: statusOf({ specs: { outputPath: 'specs/**/*.txt', existingOutputPaths: [LOGIN] } }) })
    const text = await drawn($)
    expect(text).toContain(notShown('1 other file'))
    expect(text).not.toMatch(/Specs\s*none/)
  })

  // Without openspec's word on the change, any file under specs/ may be one of its specs
  for (const [what, status] of [
    ['failing', null],
    ['failing for this change alone', { changes: [{ changeName: 'add-refunds', status: [{ message: 'unknown schema' }] }] }],
    ['naming no folder', { changes: [{ ...statusOf({ specs: DEFAULT }).changes[0]!, changeRoot: undefined }] }],
  ] as const) {
    test(`openspec status ${what}: every other file of specs/ is counted`, async ($, on) => {
      fakeSpecs(on, { folders: TEXTS, status })
      expect(await drawn($)).toContain(notShown('2 other files'))
    })
  }
})

// A module whose config.yaml declares a `store:` has its changes in a folder outside the
// repository, which the pane does not read: it says so rather than "none"
describe('a change kept in a store', () => {
  const STORED = '/stores/team/openspec/changes/add-refunds'
  const status = statusOf({ specs: { outputPath: 'specs/**/*.md', existingOutputPaths: [`${STORED}/specs/auth/spec.md`, `${STORED}/specs/refunds/spec.md`] } }, STORED)
  const inStore: Options = { openspec: [file('config.yaml')], store: 'team', status }

  test('a plan to review: how many spec files openspec lists, none of them read', async ($, on) => {
    const { reads, lists } = fakeSpecs(on, inStore)
    const text = await drawn($)
    expect(text).toContain(notRead('2 spec files'))
    expect(text).not.toMatch(/Specs\s*none/)
    expect(text).not.toMatch(/auth|stores/)
    expect(reads).toEqual([])
    expect(lists.filter(path => path !== '/repo' && !path.startsWith('/repo/'))).toEqual([])
  })

  test('ready to archive: said above the command', async ($, on) => {
    fakeSpecs(on, { ...inStore, isReady: true })
    const text = await drawn($)
    expect(text).toContain(`${notRead('2 spec files')}/openspec-archive-change`)
    expect(text).not.toContain('Archiving will merge')
  })

  test('openspec status not saying which files: said all the same', async ($, on) => {
    fakeSpecs(on, { ...inStore, status: null })
    const text = await drawn($)
    expect(text).toContain(notRead('its specs'))
    expect(text).not.toMatch(/Specs\s*none/)
  })

  // OpenSpec takes a changes/ holding a store's own mark for no root of the repository, and
  // reads the store: a change of the same name there is not the one applied
  test('a folder of the same name in openspec/changes/: not read in its place', async ($, on) => {
    const { reads } = fakeSpecs(on, { ...inStore, openspec: [file('config.yaml'), 'changes'], folders: { '': ['refunds'], refunds: SPEC } })
    const text = await drawn($)
    expect(text).toContain(notRead('2 spec files'))
    expect(text).not.toContain('refunds 1 req')
    expect(reads).toEqual([])
  })
})

test('on the desktop, the notice is drawn in your colour', async ($, on) => {
  fakeSpecs(on, { folders: { '': ['refunds', dir('auth', LINK), file('login.md')], refunds: SPEC } })
  await runCommand($, 'pay')
  const ui = await mountPane($)
  try {
    const line = (await ui.find({ type: 'Text', text: /^⚠ Not shown here/ })) as any
    expect(line?.text).toBe(notShown('1 folder or link, 1 other file'))
    expect(line?.props?.color).toBe('#378ADD')
  } finally {
    await ui.unmount()
  }
})

test('a specs/ that cannot be looked for counts as passed over; a light read does not look', async () => {
  let asked = 0
  const $ = {
    fs: {
      list: async () => [{ name: 'tasks.md', kind: 'file', size: 0, mtimeMs: 0, isLink: false }],
      exists: async () => (asked++, Promise.reject(new Error('EACCES'))),
    },
  } as any
  expect((await changeFiles($, CHANGE)).passedOver).toEqual([{ path: 'specs', isFile: false }])
  expect(asked).toBe(1)
  expect((await changeFiles($, CHANGE, 'light')).passedOver).toEqual([])
  expect(asked).toBe(1)
})

describe("openspec's answers", () => {
  test('the files of the specs are given by their path in the change, on Windows too', () => {
    const root = 'C:\\repo\\openspec\\changes\\x'
    const files = (changeRoot: unknown, artifactPaths: unknown) => toChangeStatuses({ changes: [{ changeName: 'x', changeRoot, artifactPaths }] })[0]!.specFiles
    expect(files(root, { specs: { outputPath: 'specs/**/*', existingOutputPaths: [`${root}\\specs\\auth\\login.txt`, `${root}\\specs\\auth\\login.txt`] } })).toEqual(['specs/auth/login.txt'])
    // Elsewhere a backslash is part of a name
    expect(files('/r/x', { specs: { existingOutputPaths: ['/r/x/specs/a\\b/spec.md'] } })).toEqual(['specs/a\\b/spec.md'])
    // The other documents' files are not the specs'; a path out of the folder is kept whole
    expect(files('/r/x', { proposal: { outputPath: 'proposal.md', existingOutputPaths: ['/r/x/proposal.md'] }, specs: { existingOutputPaths: ['/r/xy/spec.md', 4] }, odd: null })).toEqual(['/r/xy/spec.md'])
    expect(files(undefined, { specs: { existingOutputPaths: ['/r/x/specs/a/spec.md'] } })).toBe(undefined)
    expect(files('/r/x', undefined)).toBe(undefined)
  })

  test('a change openspec lists from a store is marked, one of the repository is not', () => {
    const changes = [{ name: 'x', completedTasks: 0, totalTasks: 1 }]
    expect(toListedChanges({ changes, root: { path: '/stores/team', store_id: 'team' } })[0]!.isInStore).toBe(true)
    for (const root of [undefined, null, { path: '/repo', source: 'nearest' }]) expect(toListedChanges({ changes, root })).toEqual(changes)
  })

  test('a pattern under specs/, however written', () => {
    for (const path of ['specs/**/*.md', './specs/*', './/specs/x', '.\\specs\\x', 'Specs/a.md']) expect(isUnderSpecs(path)).toBe(true)
    for (const path of ['specs', 'myspecs/a', 'docs/specs/a', 'proposal.md', '']) expect(isUnderSpecs(path)).toBe(false)
  })

  // Repository files are untrusted: many, and deep, they must not hold the pane
  test('thousands of files nested very deep are counted at once', () => {
    const deep = `specs/${'a/'.repeat(2000)}`
    const files = Array.from({ length: 5000 }, (_, i) => `${deep}${i}.txt`)
    const start = Date.now()
    expect(unshownSpecs([], [], files)).toEqual({ folders: 0, files: 5000 })
    expect(unshownSpecs([{ path: 'specs/a/a/a/a', isFile: false }], [], files)).toEqual({ folders: 1, files: 0 })
    expect(Date.now() - start).toBeLessThan(2000)
  })
})
