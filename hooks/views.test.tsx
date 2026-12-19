import { expect, mock, test } from 'claude-code/testing'

import { DISCOVER_EVERY_MS, POLL_MS } from './load'
import { turnSvg } from './loader'

// What the pages draw that no other file checks: the loading states, the archive past
// its first names, the help's Marks tab, the overview's tags and counts, a change the AI
// is still planning

// The overview's repository: two OpenSpec modules, two levels down; a third may appear
const DIRS: Record<string, [string, 'dir' | 'file'][]> = {
  '/repo': [['.git', 'dir'], ['packages', 'dir'], ['README.md', 'file']],
  '/repo/packages': [['paiement', 'dir'], ['catalogue', 'dir']],
  '/repo/packages/paiement': [['openspec', 'dir'], ['src', 'dir']],
  '/repo/packages/catalogue': [['openspec', 'dir']],
}
const EXISTING = new Set(['/repo/.git', '/repo/packages/paiement/openspec', '/repo/packages/catalogue/openspec'])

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

// Every command but openspec refused and kept: the pane runs openspec alone, git included
// `gate.isHeld(folder)`: openspec has not answered yet in that folder
const fakeRepo = (on: any, gate = { isHeld: (_cwd: string) => false }, archived: string[] = []) => {
  const unexpected: string[][] = []
  const clock = mock.clock(on)
  mock.store(on)
  // A hook beneath the plugins answers a call on $ with { value } (or refuses it with { deny })
  on('session.cwd', () => ({ value: '/repo' }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({ value: EXISTING.has(e.path) }))
  on('fs.list', (_: unknown, e: { path: string }) => ({
    value: (DIRS[e.path] ?? []).map(([name, kind]) => ({ name, kind, size: 0, mtimeMs: 0, isLink: false })),
  }))
  on('fs.read', () => ({ deny: 'ENOENT' }))
  on('process.run', (_: unknown, e: { argv: readonly string[]; init?: { cwd?: string } }) => {
    if (gate.isHeld(e.init?.cwd ?? '')) return new Promise(() => {})
    if (e.argv[0] !== 'openspec') {
      unexpected.push([...e.argv])
      return { deny: `not openspec: ${e.argv[0]}` }
    }
    const [, verb, flag] = e.argv
    const answers = OPENSPEC[e.init?.cwd ?? ''] ?? {}
    const body = flag === '--specs' ? { specs: [] } : flag === '--archived' ? { changes: archived.map(name => ({ name })) } : answers[verb ?? '']
    return { value: { exitCode: 0, stdout: JSON.stringify(body ?? { changes: [] }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  return { unexpected, clock }
}

const runCommand = ($: any, args: string) =>
  $.command.run({ command: 'spec-manager', args, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })

const PANE = { component: 'Pane', requestId: 'spec-manager' } as const
const props = { title: 'OpenSpec', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } as const


// The pane in reading order, as a reader goes through it: each text, each picture by
// what it says ("[YOU]"), and the pictures themselves, in order
const read = async (ui: any) => {
  const words: string[] = []
  const pictures: any[] = []
  const walk = (node: any) => {
    if (node === null || node === undefined || node === false) return
    if (typeof node === 'string' || typeof node === 'number') return void words.push(String(node))
    if (Array.isArray(node)) return node.forEach(walk)
    if (node.type === 'Svg') {
      pictures.push(node)
      return void words.push(`[${node.props.alt}]`)
    }
    walk(node.children ?? node.props?.children)
  }
  // The pane's outermost element: a box, or a line of text alone
  walk((await ui.find({ type: 'Box' })) ?? (await ui.find({ type: 'Text' })))
  return { text: words.join(''), words, pictures }
}
const mount = ($: any, surface: 'terminal' | 'desktop' = 'desktop') => $.ui.mount({ plugin: 'spec-manager', surface, ...PANE, props })

test('before openspec first answers, the pane says it is loading, and nothing more', async ($, on) => {
  fakeRepo(on, { isHeld: () => true })
  void runCommand($, 'all')
  const ui = await mount($)
  expect((await read(ui)).text).toBe('Loading…')
  await ui.unmount()
})

test('a module found by the periodic search, opened while openspec still reads it, says it is loading', { timeoutMs: 20000 }, async ($, on) => {
  const held = new Set<string>()
  const { clock } = fakeRepo(on, { isHeld: cwd => held.has(cwd) })
  await runCommand($, 'all')
  // A third module appears; openspec takes its time in it
  const NEW = '/repo/packages/livraison'
  DIRS['/repo/packages']!.push(['livraison', 'dir'])
  DIRS[NEW] = [['openspec', 'dir']]
  EXISTING.add(`${NEW}/openspec`)
  held.add(NEW)
  try {
    // The search every 5 minutes finds it; its first read does not come back
    await clock.advance(DISCOVER_EVERY_MS + POLL_MS)
    await clock.settle()
    void runCommand($, 'livraison')
    const ui = await mount($)
    let text = ''
    for (let i = 0; i < 20 && !text.includes('Loading'); i++) text = (await read(ui)).text
    // Named by its folder, not yet among the modules listed; never a dead end
    expect(text).toContain('livraison · 2 other modules')
    expect(text).toContain('Loading module…')
    expect(text).not.toContain('CHANGES')
    expect(await ui.find({ key: 'modules:all' })).toBeDefined()
    await ui.unmount()
  } finally {
    DIRS['/repo/packages']!.pop()
    delete DIRS[NEW]
    EXISTING.delete(`${NEW}/openspec`)
  }
})

test('the archive shows its first names, then how many more, once opened', async ($, on) => {
  fakeRepo(on, undefined, ['add-a', 'add-b', 'add-c', 'add-d', 'add-e'])
  await runCommand($, 'paiement')
  const ui = await mount($)
  // Closed: the heading and the count alone
  expect((await read(ui)).text).toContain('ARCHIVED 5')
  expect((await read(ui)).text).not.toContain('add-a')
  await ui.press({ key: 'block:archived' })
  const { text } = await read(ui)
  expect(text).toContain('✓ add-a✓ add-b✓ add-c+ 2 more')
  expect(text).not.toContain('add-d')
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`on the ${surface}, the help's Marks tab shows each mark as the pane draws it`, async ($, on) => {
    fakeRepo(on)
    await runCommand($, 'paiement')
    const ui = await mount($, surface)
    await ui.press({ key: 'help:open' })
    await ui.press({ key: 'help-tab:marks' })
    const { text, pictures } = await read(ui)
    expect(text).toContain('Your move, on a change of yours')
    expect(text).toContain("The AI's move")
    expect(text).toContain('◦A task to do: the AI builds them all')
    expect(text).toContain('✓Done')
    if (surface === 'desktop') {
      // The beads with their loader, the bar, and the ↗ that opens a document
      expect(pictures.find(p => p.props.alt === 'YOU')?.props.source).toBe(turnSvg('you', 'help'))
      expect(pictures.find(p => p.props.alt === 'AI')?.props.source).toBe(turnSvg('ai', 'help'))
      expect(text).toContain('[2 of 3]Tasks checked, against the spec')
      expect(text).toContain('↗Opens the document the line was read from, in the Files tab')
    } else {
      // No picture: the words in reverse video, the count for the bar, no link to open
      expect(pictures).toEqual([])
      expect(((await ui.find({ type: 'Text', text: /^ YOU $/ })) as any)?.props?.inverse).toBe(true)
      expect(((await ui.find({ type: 'Text', text: /^ AI $/ })) as any)?.props?.inverse).toBe(true)
      expect(text).toContain('2/3Tasks checked, against the spec')
      expect(text).not.toContain('↗')
    }
    await ui.unmount()
  })
}

test("the overview counts yours, then the AI's, and tags each change, its loader its own", async ($, on) => {
  fakeRepo(on)
  await runCommand($, 'all')
  const ui = await mount($)
  const { text, pictures } = await read(ui)
  // Two modules; one change waits on you, two on the AI: yours first
  expect(text).toContain('MODULES 21 [YOU]  2 [AI]IN PROGRESS')
  // Each change line: its name, its dots, its tag
  expect(text).toContain('variants[step 2 of 3][YOU]')
  expect(text).toContain('pay-v2[step 5 of 6][AI]')
  expect(text).toContain('pay-later[step 1 of 6][AI]')
  // A line's loader keyed by its change: two changes of the AI's never move together
  const tags = pictures.filter(p => p.props.alt === 'AI' || p.props.alt === 'YOU')
  const sources = tags.map(tag => tag.props.source)
  expect(sources).toContain(turnSvg('you', 'variants'))
  expect(sources).toContain(turnSvg('ai', 'pay-v2'))
  expect(sources).toContain(turnSvg('ai', 'pay-later'))
  for (const tag of tags) expect(tag.props.isInteractive).toBe(true)
  await ui.unmount()
})

test('a count at zero draws no tag: a module whose changes all wait on the AI', async ($, on) => {
  fakeRepo(on)
  await runCommand($, 'paiement')
  const ui = await mount($)
  const { text } = await read(ui)
  expect(text).toContain('CHANGES 22 [AI][AI]pay-v2')
  expect(text).not.toContain('[YOU]')
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`on the ${surface}, a change the AI is still planning: its tag, its step, what it does next, nothing waiting on you`, async ($, on) => {
    fakeRepo(on)
    await runCommand($, 'paiement')
    const ui = await mount($, surface)
    const { text } = await read(ui)
    const planning = text.slice(text.indexOf('pay-later'))
    if (surface === 'desktop') expect(text).toContain('[AI]pay-later')
    else expect(text).toContain(' AI pay-later')
    expect(planning).toContain(surface === 'desktop' ? '[Planning]' : '◐ proposal')
    expect(planning).toContain('▶ AI nextwrite proposal')
    expect(text).not.toContain('Waiting on you')
    await ui.unmount()
  })
}
