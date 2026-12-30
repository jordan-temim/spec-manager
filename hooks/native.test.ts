import { describe, expect, test } from 'claude-code/testing'

import { discover } from './discover'
import { parseDesign, parseTasks, whyLine } from './documents'
import { printable } from './format'
import { isPlainName } from './model'
import { runJson, toArchivedNames, toChangeStatuses, toListedChanges } from './openspec'
import { changeFiles, readModule } from './read'

// What OpenSpec writes or accepts, read the way OpenSpec reads it, and repository text
// made safe to draw

describe('tasks.md as OpenSpec counts it', () => {
  // Each line OpenSpec 2.4 counts as a task (TASK_LINE_PATTERN), done or not
  const TASKS = ['## 1. Setup', '', '- [x] 1.1 a', '- [ x] 1.2 b', '- [-] 1.3 c', '- [] 1.4 d', '1. [ ] 1.5 e', '+ [~] 1.6 f', '* [X] 1.7 g', '2) [ ] 1.8 h'].join('\n')

  test('every bullet and box OpenSpec counts is a task, an x alone is done', () => {
    const { sections, open } = parseTasks(TASKS)
    // openspec list says 3 of 8 for this file: the section says the same
    expect(sections).toHaveLength(1)
    expect({ done: sections[0]!.done, total: sections[0]!.total }).toEqual({ done: 3, total: 8 })
    expect(open.map(task => task.id)).toEqual(['1.3', '1.4', '1.5', '1.6', '1.8'])
  })

  test('a link in a list is no task', () => {
    expect(parseTasks('- [A](https://example.com)\n- [1](./one)\n').open).toEqual([])
  })
})

describe('decisions as OpenSpec writes them', () => {
  test("the ### headings of ## Decisions, numbered or not, the number kept as D1", () => {
    const design = '## Context\n\n### Not a decision\n\n## Decisions\n\n### Decision 1: Use SQLite\n\n### D2: Cache\n\n### D3. Queue\n\n### Retries ###\n\n## Risks\n\n### Not one either\n'
    expect(parseDesign(design).decisions).toEqual(['D1 Use SQLite', 'D2 Cache', 'D3 Queue', 'Retries'])
  })

  test('a # ending a word stays; closing #s after a space go', () => {
    expect(parseDesign('## Decisions\n\n### D3. Move to C#\n\n### Support F# ##\n').decisions).toEqual(['D3 Move to C#', 'Support F#'])
  })

  test('a design without ## Decisions keeps its numbered ### D1. headings', () => {
    expect(parseDesign('# Design\n\n### D1. Layout\n\n### Context\n').decisions).toEqual(['D1 Layout'])
  })
})

describe('changes as openspec lists them', () => {
  test('a folder that only wraps nested change folders is no change', () => {
    const listed = toListedChanges({
      changes: [
        { name: 'group', completedTasks: 0, totalTasks: 0, status: 'no-tasks', nested: ['group/inner'] },
        { name: 'add-x', completedTasks: 1, totalTasks: 2 },
      ],
    })
    expect(listed.map(change => change.name)).toEqual(['add-x'])
  })
})

describe('nested capabilities', () => {
  // A stand-in for the listings changeFiles makes, from one tree of plain folders and files
  const fsOf = (tree: Record<string, string[]>) =>
    ({
      fs: {
        list: async (path: string) => (tree[path] ?? (path.endsWith('/openspec') ? ['changes'] : [])).map(name => ({ name, kind: name.endsWith('.md') ? 'file' : 'dir', size: 0, mtimeMs: 0, isLink: false })),
      },
    }) as any

  test("a change's specs/<area>/<capability>/spec.md is read, as OpenSpec names it", async () => {
    const root = '/repo/openspec/changes/add-auth'
    const $ = fsOf({
      [root]: ['proposal.md', 'specs'],
      [`${root}/specs`]: ['identity', 'billing'],
      [`${root}/specs/identity`]: ['user-auth', 'sessions'],
      [`${root}/specs/identity/user-auth`]: ['spec.md'],
      [`${root}/specs/identity/sessions`]: ['spec.md'],
      [`${root}/specs/billing`]: ['spec.md'],
    })
    // A light read, for an overview card, walks no capability folder: none of it is drawn
    const listed: string[] = []
    const list = $.fs.list
    $.fs.list = async (path: string) => (listed.push(path), list(path))
    const light = await changeFiles($, root, 'light')
    expect(light.specPaths).toEqual([])
    expect(light.artifacts.find((a: { name: string }) => a.name === 'specs')?.isDone).toBe(true)
    expect(listed).toEqual([root, `${root}/specs`])
    const files = await changeFiles($, root)
    expect(files.specPaths).toEqual([`${root}/specs/identity/user-auth/spec.md`, `${root}/specs/identity/sessions/spec.md`, `${root}/specs/billing/spec.md`])
    for (const file of files.specPaths) expect(files.readable.has(file)).toBe(true)
  })
})

describe('text from the repository', () => {
  test('escape sequences are taken out, other control characters and overrides become spaces', () => {
    expect(printable('\x1b[31merror\x1b[0m: bad\x07 schema')).toBe('error: bad  schema')
    expect(printable('ok\u202Egnp.exe')).toBe('ok gnp.exe')
    expect(printable('line one\nline\ttwo')).toBe('line one\nline\ttwo')
  })

  // Every kind of escape sequence goes whole, its body with it: none leaves `]8;;…` or
  // `(B` behind in the pane
  test('links, titles, character sets, saved cursors and 8-bit CSI are taken out whole', () => {
    expect(printable('a\x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\ b')).toBe('alink b')
    expect(printable('a\x1b]0;title\x07b')).toBe('ab')
    expect(printable('a\x1b(Bb\x1b7c\x1b8d')).toBe('abcd')
    expect(printable('a\x9b31mb')).toBe('ab')
  })

  test("a tasks.md section's title is drawn without its marks or control characters", () => {
    expect(parseTasks('## 1. **Data**\x1b[2J model\n\n- [ ] 1.1 a\n').sections[0]!.title).toBe('Data model')
  })

  test('a name holding a control character or an override is no plain name', () => {
    expect(isPlainName('a\x1b[31mb')).toBe(false)
    expect(isPlainName('a\nb')).toBe(false)
    expect(isPlainName('ok\u202Egnp')).toBe(false)
    expect(isPlainName('add-refunds')).toBe(true)
  })

  test('tasks, Why, decisions and questions are read without control characters; archived names are kept whole', () => {
    expect(parseTasks('- [ ] 1.1 Do \x1b[2Jit\n').open[0]!.text).toBe('Do it')
    expect(whyLine('## Why\n\nPay \x07now.\n')).toBe('Pay  now.')
    expect(parseDesign('## Decisions\n\n### D1. A\x07B\n\n## Open Questions\n\n- Which\x00one?\n')).toEqual({ decisions: ['D1 A B'], openQuestions: ['Which one?'] })
    // Names are kept as openspec gives them; the pane cleans them where it draws them
    expect(toArchivedNames({ changes: [{ name: 'old\x1b]8;;x' }] })).toEqual(['old\x1b]8;;x'])
    // The latest archived first, by the date archive puts in the name: openspec's own order
    // follows the files' last edit, which archiving keeps
    const listed = { changes: [{ name: '2026-12-20-new-one' }, { name: '2026-11-02-b' }, { name: 'undated' }, { name: '2026-12-20-old-one' }, { name: '2026-11-02-a' }] }
    expect(toArchivedNames(listed)).toEqual(['2026-12-20-new-one', '2026-12-20-old-one', '2026-11-02-b', '2026-11-02-a', 'undated'])
  })

  // openspec status exits 1 when one change cannot be read (a folder that only holds
  // others, a change on an unknown schema), and still prints every other change's status
  test('a status that fails for one change keeps the others it printed', async () => {
    const answer = { changes: [{ changeName: 'good', artifacts: [{ id: 'specs', status: 'skipped' }] }, { changeName: 'group', error: 'nested' }] }
    const failed = () => Promise.resolve({ exitCode: 1, stdout: JSON.stringify(answer), stderr: '' })
    expect(await runJson(failed(), 'openspec status', true)).toEqual(answer)
    // The other commands still fail as before, and so does a status that printed no answer
    await expect(runJson(failed(), 'openspec list')).rejects.toThrow('openspec list failed')
    await expect(runJson(Promise.resolve({ exitCode: 1, stdout: 'oops', stderr: 'boom' }), 'openspec status', true)).rejects.toThrow(/^boom$/)
    await expect(runJson(Promise.resolve({ exitCode: 1, stdout: '{"x":1}', stderr: '' }), 'openspec status', true)).rejects.toThrow('openspec status failed')
  })

  test("openspec's coloured error reads as words", async () => {
    const run = Promise.resolve({ exitCode: 1, stdout: '', stderr: '\x1b[31mError:\x1b[0m bad schema\n' })
    await expect(runJson(run, 'openspec list')).rejects.toThrow(/^Error: bad schema$/)
  })
})

// openspec reads the nearest root: an openspec/ folder with changes/, specs/ or a config.
// One without them makes it read the module above; and on a file system that ignores
// case, a link spelled `Changes` stands for changes/
describe('OpenSpec roots', () => {
  type Item = string | { name: string; isLink: true }
  const standIn = (tree: Record<string, Item[]>) => {
    const runs: string[][] = []
    const $ = {
      session: { cwd: async () => '/repo' },
      fs: {
        exists: async (path: string) => path === '/repo/.git' || Object.keys(tree).some(dir => dir === path || (tree[dir.slice(0, dir.lastIndexOf('/'))] ?? []).includes(path.slice(path.lastIndexOf('/') + 1))),
        list: async (path: string) =>
          (tree[path] ?? []).map(item => (typeof item === 'string' ? { name: item, kind: item.includes('.') ? 'file' : 'dir', size: 0, mtimeMs: 0, isLink: false } : { name: item.name, kind: 'other', size: 0, mtimeMs: 0, isLink: true })),
      },
      process: { run: async (argv: string[]) => (runs.push(argv), { exitCode: 0, stdout: '{"changes":[]}', stderr: '' }) },
    } as any
    return { $, runs }
  }

  test('an openspec/ with no changes/, specs/ or config is no module, and is not read', async () => {
    const tree: Record<string, Item[]> = { '/repo': ['.git', 'api', 'pay'], '/repo/api': ['openspec'], '/repo/api/openspec': ['petstore.yaml'], '/repo/pay': ['openspec'], '/repo/pay/openspec': ['config.yaml'] }
    const { $, runs } = standIn(tree)
    expect((await discover($)).paths).toEqual(['/repo/pay'])
    const read = await readModule($, '/repo/api', 'light')
    expect(read.error).toMatch(/holds no changes\/, specs\/ or config\.yaml/)
    expect(runs).toEqual([])
  })

  // openspec runs in the module's folder: where the command search looks there first (Windows),
  // a program of the repository named openspec or node would start instead
  test('a module holding a program named openspec or node is not run', async () => {
    for (const name of ['openspec.cmd', 'OpenSpec.EXE', 'node.exe', 'openspec.ps1']) {
      const { $, runs } = standIn({ '/repo/m': ['openspec', name], '/repo/m/openspec': ['changes'] })
      expect((await readModule($, '/repo/m', 'light')).error).toContain(`${name} sits in the module's folder`)
      expect(runs).toEqual([])
    }
  })

  test('document names from a schema the repository defines are dropped when unsafe', () => {
    const statuses = toChangeStatuses({ changes: [{ changeName: 'x', artifacts: [{ id: 'proposal', status: 'done' }, { id: 'pro\x1b[31mposal', status: 'ready' }, { id: 'a\nb', status: 'ready' }, { id: '../x', status: 'ready' }], artifactPaths: { proposal: { existingOutputPaths: ['proposal.md'] }, 'b\u202Ec': {} } }] })
    expect(statuses[0]!.artifacts).toEqual([{ id: 'proposal', status: 'done' }])
    expect(Object.keys(statuses[0]!.artifactPaths)).toEqual(['proposal'])
  })

  // The stepper draws each document: a schema of one huge name, or of hundreds of
  // documents, would make a drawing larger than the pane takes
  test('a schema of huge names or of hundreds of documents is drawn up to a stepper', () => {
    const ids = [...Array.from({ length: 400 }, (_, i) => `doc${i}`), 'x'.repeat(140_000)]
    const [status] = toChangeStatuses({ changes: [{ changeName: 'x', artifacts: [{ id: 'y'.repeat(65), status: 'ready' }, ...ids.map(id => ({ id, status: 'ready' }))], artifactPaths: Object.fromEntries(ids.map(id => [id, {}])) }] })
    expect(status!.artifacts.map(a => a.id)).toEqual(ids.slice(0, 24))
    expect(Object.keys(status!.artifactPaths)).toEqual(ids.slice(0, 24))
  })

  test('a link spelled in another case is refused as the folder it stands for', async () => {
    for (const [tree, why] of [
      [{ '/repo/m': [{ name: 'OpenSpec', isLink: true }] }, 'openspec/ is a symbolic link'],
      [{ '/repo/m': ['openspec'], '/repo/m/openspec': ['specs', { name: 'Changes', isLink: true }] }, 'openspec/changes/ is a symbolic link'],
      [{ '/repo/m': ['openspec'], '/repo/m/openspec': ['changes', { name: 'specs', isLink: true }] }, 'openspec/specs/ is a symbolic link'],
    ] as [Record<string, Item[]>, string][]) {
      const { $, runs } = standIn(tree)
      expect((await readModule($, '/repo/m', 'light')).error).toContain(why)
      expect(runs).toEqual([])
    }
  })

  // APFS reads `ſ` (U+017F) as `s`, HFS+ skips U+200C: lower case alone misses these spellings, so
  // the file system is asked whether the exact path leads anywhere
  test('a link the file system takes for changes/ or specs/, however spelled, is refused', async () => {
    for (const [name, folder] of [['change\u017F', 'changes'], ['\u017Fpecs', 'specs'], ['chan\u200Cges', 'changes']]) {
      const { $, runs } = standIn({ '/repo/m': ['openspec'], '/repo/m/openspec': ['config.yaml', { name: name!, isLink: true }] })
      const exists = $.fs.exists
      $.fs.exists = async (path: string) => path === `/repo/m/openspec/${folder}` || exists(path)
      expect((await readModule($, '/repo/m', 'light')).error).toContain(`openspec/${folder}/ leads to an entry of another name`)
      expect(runs).toEqual([])
    }
  })
})

describe('Windows', () => {
  // Elsewhere a backslash is part of a folder's name: the session's folder is kept as is
  test('a folder name holding a backslash on Linux or macOS is not rewritten', async () => {
    const tree: Record<string, string[]> = { '/home/u/a\\b': ['.git', 'openspec'] }
    const $ = {
      session: { cwd: async () => '/home/u/a\\b' },
      fs: {
        exists: async (path: string) => path === '/home/u/a\\b/.git' || path === '/home/u/a\\b/openspec',
        list: async (path: string) => (tree[path] ?? (path.endsWith('/openspec') ? ['changes'] : [])).map(name => ({ name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false })),
      },
    } as any
    expect(await discover($)).toEqual({ base: '/home/u/a\\b', inside: '/home/u/a\\b', paths: ['/home/u/a\\b'], isCut: false })
  })

  // The session's folder with backslashes: the walk up still finds the repository top and
  // the module above the session's folder
  test('a session folder written with backslashes finds its repository and module', async () => {
    const tree: Record<string, string[]> = { 'C:/repo': ['.git', 'openspec', 'src'], 'C:/repo/src': [] }
    const $ = {
      session: { cwd: async () => 'C:\\repo\\src' },
      fs: {
        exists: async (path: string) => path === 'C:/repo/.git' || path === 'C:/repo/openspec',
        list: async (path: string) => (tree[path] ?? (path.endsWith('/openspec') ? ['changes'] : [])).map(name => ({ name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false })),
      },
    } as any
    expect(await discover($)).toEqual({ base: 'C:/repo', inside: 'C:/repo', paths: ['C:/repo'], isCut: false })
  })
})
