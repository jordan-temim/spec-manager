import { expect, test } from 'claude-code/testing'

import { DISCOVER_EVERY_MS, POLL_MS } from './config'
import { deferred, fakeRepo, file, mountPane, never, ran, runCommand } from './fake-repo.test.helpers'
import type { FakeTree, On } from './fake-repo.test.helpers'
import { turnSvg } from './loader'
import { BLUE, CLAY, dotsSvg } from './svg'

// What the pages draw that no other file checks: the loading states, the archive past
// its first names, the help's Marks tab, the overview's tags and counts, a change the AI
// is still planning

// The overview's repository: two OpenSpec modules, two levels down; a third may appear
const DIRS: FakeTree = {
  '/repo': ['.git', 'packages', file('README.md')],
  '/repo/packages': ['paiement', 'catalogue'],
  '/repo/packages/paiement': ['openspec', 'src'],
  '/repo/packages/paiement/openspec/changes': ['pay-v2', 'pay-later'],
  '/repo/packages/catalogue': ['openspec'],
  '/repo/packages/catalogue/openspec/changes': ['variants'],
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

// `gate.isHeld(folder)`: openspec has not answered yet in that folder. `archived`: the
// changes openspec lists as archived, in every module
const fakeModules = (on: On, gate = { isHeld: (_cwd: string) => false }, archived: string[] = [], specs: string[] = []) =>
  fakeRepo(on, {
    tree: DIRS,
    openspec: ({ command, cwd }) => {
      if (gate.isHeld(cwd)) return never()
      if (command === 'specs') return ran({ specs: specs.map(id => ({ id, requirementCount: 1 })) })
      if (command === 'archived') return ran({ changes: archived.map(name => ({ name })) })
      return ran(OPENSPEC[cwd]?.[command] ?? { changes: [] })
    },
  })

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

test('before openspec first answers, the pane says it is loading, and nothing more', async ($, on) => {
  fakeModules(on, { isHeld: () => true })
  // The command waits on openspec, held to the end of the test: once the test ends, the
  // engine drops it, and that rejection is expected
  void runCommand($, 'all').catch(() => undefined)
  const ui = await mountPane($)
  expect((await read(ui)).text).toBe('Loading…')
  await ui.unmount()
})

test('a module found by the periodic search, opened while openspec still reads it, says it is loading', { timeoutMs: 20000 }, async ($, on) => {
  const held = new Set<string>()
  const { clock } = fakeModules(on, { isHeld: cwd => held.has(cwd) })
  await runCommand($, 'all')
  // A third module appears; openspec takes its time in it
  const NEW = '/repo/packages/livraison'
  DIRS['/repo/packages']!.push('livraison')
  DIRS[NEW] = ['openspec']
  held.add(NEW)
  try {
    // The search every 5 minutes finds it; its first read does not come back
    await clock.advance(DISCOVER_EVERY_MS + POLL_MS)
    await clock.settle()
    // Held, as above: its rejection once the test ends is expected
    void runCommand($, 'livraison').catch(() => undefined)
    const ui = await mountPane($)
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
  }
})

test('the archive shows its first names, then how many more, once opened', async ($, on) => {
  fakeModules(on, undefined, ['add-a', 'add-b', 'add-c', 'add-d', 'add-e'])
  await runCommand($, 'paiement')
  const ui = await mountPane($)
  // Closed: the heading and the count alone
  expect((await read(ui)).text).toContain('ARCHIVED 5')
  expect((await read(ui)).text).not.toContain('add-a')
  await ui.press({ key: 'block:archived' })
  const { text } = await read(ui)
  expect(text).toContain('✓ add-a✓ add-b✓ add-c+ 2 more')
  expect(text).not.toContain('add-d')
  await ui.unmount()
})

// openspec gives the names as they are; the pane draws them without their control
// characters, which would make the engine refuse the whole drawing
test('spec ids and archived names are drawn without their control characters', async ($, on) => {
  fakeModules(on, undefined, ['old\x1b]8;;https://x\x1b\\', 'a\x07b', 'c\u2067d'], ['auth\x1b[31m', 'pay\u202Eout'])
  await runCommand($, 'paiement')
  const ui = await mountPane($)
  await ui.press({ key: 'block:specs' })
  await ui.press({ key: 'block:archived' })
  const { text } = await read(ui)
  expect(text).toContain('auth')
  expect(text).toContain('pay out')
  expect(text).toContain('✓ old')
  expect(text).toContain('✓ a b')
  expect(text).toContain('✓ c d')
  expect(text).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/)
  await ui.unmount()
})

// The search leaves out a folder below its start whose name holds a control character, but
// the folder it starts in and the one the session sits in are listed whatever their names
const ODD = 'pay\x1b[31m\x85two\u202Ethree\nfour'
const ODD_SHOWN = 'pay two three four'
for (const [where, cwd, tree] of [
  ['around the session', `/repo/${ODD}`, { '/repo': ['.git', ODD, 'catalogue'], [`/repo/${ODD}`]: ['openspec'], '/repo/catalogue': ['openspec'] }],
  ['at the repository top', `/${ODD}`, { [`/${ODD}`]: ['.git', 'openspec', 'catalogue'], [`/${ODD}/catalogue`]: ['openspec'] }],
] as [string, string, FakeTree][]) {
  test(`a module ${where} is named without its control characters, and still opens`, async ($, on) => {
    const { runs } = fakeRepo(on, { cwd, tree })
    for (const surface of ['desktop', 'terminal'] as const) {
      expect((await runCommand($, 'all')).text).toBe('Showing every OpenSpec module.')
      const ui = await mountPane($, { surface })
      const overview = (await read(ui)).text
      expect(overview).toContain('MODULES 2')
      expect(overview).toContain(ODD_SHOWN)
      expect(overview).not.toMatch(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/)
      // Its button opens it by its path, which stays as it is
      await ui.press({ key: `open:${cwd}` })
      const page = (await read(ui)).text
      expect(page).toContain(`${ODD_SHOWN} · 1 other module`)
      expect(page).not.toMatch(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/)
      await ui.unmount()
    }
    expect(runs.some(run => run.cwd === cwd)).toBe(true)
    // The command's answers name it the same way
    expect((await runCommand($, 'pay')).text).toBe(`Showing ${ODD_SHOWN}.`)
    const unknown = (await runCommand($, 'billing')).text
    expect(unknown).toContain(ODD_SHOWN)
    expect(unknown).not.toMatch(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/)
    // Both names hold an "a"
    expect((await runCommand($, 'a')).text).toMatch(new RegExp(`^Several modules match "a": .*${ODD_SHOWN}`))
  })
}

// The search leaves out a folder named with a control character or an override, but the
// module around the session's folder is always listed: its name is cleaned where it is made
for (const surface of ['desktop', 'terminal'] as const) {
  test(`on the ${surface}, a module in a session folder named with control characters is drawn without them`, async ($, on) => {
    const ODD = '/repo/pa\x07y\x1b[31m\u202Eout\nnow'
    const CLEAN = 'pa y out now'
    const UNSAFE = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/
    // The session's folder holds no openspec/ yet: the two other modules are read first
    const tree: FakeTree = { '/repo': ['.git', 'catalogue', 'livraison'], '/repo/catalogue': ['openspec'], '/repo/livraison': ['openspec'], [ODD]: [] }
    const held = deferred()
    let isHeld = false
    const { clock } = fakeRepo(on, {
      tree,
      cwd: ODD,
      openspec: async () => {
        if (isHeld) await held.promise
        return ran({ changes: [], specs: [] })
      },
    })
    const drawn = async () => {
      const ui = await mountPane($, { surface })
      const { text } = await read(ui)
      await ui.unmount()
      return text
    }
    await runCommand($)
    await clock.settle()

    // `openspec init` in it, and openspec slow to answer: picked, named by its path alone
    tree[ODD] = ['openspec']
    isHeld = true
    await runCommand($)
    let text = ''
    for (let i = 0; i < 20 && !text.includes('Loading module'); i++) text = await drawn()
    expect(text).toContain(`${CLEAN} · 2 other modules`)
    expect(text).not.toMatch(UNSAFE)

    // Read: its own page, then its line in the overview
    held.resolve()
    await clock.settle()
    text = await drawn()
    expect(text).toContain(`${CLEAN} · 2 other modules`)
    expect(text).toContain('CHANGES')
    expect(text).not.toMatch(UNSAFE)
    await runCommand($, 'all')
    text = await drawn()
    expect(text).toContain('MODULES 3')
    expect(text).toContain(CLEAN)
    expect(text).not.toMatch(UNSAFE)

    // What the command answers
    expect((await runCommand($, 'out')).text).toBe(`Showing ${CLEAN}.`)
    expect((await runCommand($, 'billing')).text).toBe(`No OpenSpec module matches "billing". Modules: ${CLEAN}, catalogue, livraison`)
  })
}

for (const surface of ['desktop', 'terminal'] as const) {
  test(`on the ${surface}, the help's Marks tab shows each mark as the pane draws it`, async ($, on) => {
    fakeModules(on)
    await runCommand($, 'paiement')
    const ui = await mountPane($, { surface })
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
  fakeModules(on)
  await runCommand($, 'all')
  const ui = await mountPane($)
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
  fakeModules(on)
  await runCommand($, 'paiement')
  const ui = await mountPane($)
  const { text } = await read(ui)
  expect(text).toContain('CHANGES 22 [AI][AI]pay-v2')
  expect(text).not.toContain('[YOU]')
  await ui.unmount()
})

for (const surface of ['desktop', 'terminal'] as const) {
  test(`on the ${surface}, a change the AI is still planning: its tag, its step, what it does next, nothing waiting on you`, async ($, on) => {
    fakeModules(on)
    await runCommand($, 'paiement')
    const ui = await mountPane($, { surface })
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

test("the overview's lists keep each element by its module or change, not by its place", async ($, on) => {
  const { clock } = fakeModules(on)
  await runCommand($, 'all')
  const ui = await mountPane($)
  // Each element found by its key says the module or change of that key
  const says = async (key: string, ...words: string[]) => {
    const node = await ui.find({ key })
    expect(node).toBeTruthy()
    const { text } = await read({ find: async () => node })
    for (const word of words) expect(text).toContain(word)
  }
  const order = async () => {
    const { text } = await read(ui)
    return ['packages/catalogue', 'packages/paiement', 'pay-v2', 'pay-later'].sort((a, b) => text.indexOf(a) - text.indexOf(b))
  }
  expect(await order()).toEqual(['packages/catalogue', 'packages/paiement', 'pay-v2', 'pay-later'])
  const checkKeys = async () => {
    await says('card:/repo/packages/catalogue', 'packages/catalogue', 'variants')
    await says('card:/repo/packages/paiement', 'packages/paiement', 'pay-v2', 'pay-later')
    for (const name of ['variants', 'pay-v2', 'pay-later']) await says(`change:${name}`, name)
  }
  await checkKeys()
  // The order turns over: variants goes back to planning, the AI's turn, and older than
  // paiement's changes; openspec lists pay-later first
  const catalogue = structuredClone(OPENSPEC['/repo/packages/catalogue']!)
  const paiement = structuredClone(OPENSPEC['/repo/packages/paiement']!)
  try {
    const list = (OPENSPEC['/repo/packages/catalogue']!.list as any).changes[0]
    list.lastModified = '2026-10-01T10:00:00Z'
    ;(OPENSPEC['/repo/packages/catalogue']!.status as any).changes[0].artifactPaths = {}
    ;(OPENSPEC['/repo/packages/paiement']!.list as any).changes.reverse()
    // A bare /spec-manager reads every module again
    await runCommand($, '')
    // Every read of the reset landed before the order is looked at: the whole order is
    // checked, never its first module alone
    await clock.settle()
    expect(await order()).toEqual(['packages/paiement', 'pay-later', 'pay-v2', 'packages/catalogue'])
    await checkKeys()
  } finally {
    OPENSPEC['/repo/packages/catalogue'] = catalogue
    OPENSPEC['/repo/packages/paiement'] = paiement
    await ui.unmount()
  }
})

// The turn has to reach the pictures: without it, a waiting step is drawn filled again
test('on the desktop, a step waiting for you is drawn outlined and one the AI holds filled, in the overview and in a change', async ($, on) => {
  fakeModules(on)
  await runCommand($, 'all')
  const ui = await mountPane($)
  const source = async (alt: string) => (await read(ui)).pictures.find(p => p.props.alt === alt)?.props.source as string
  expect(await source('step 2 of 3')).toBe(dotsSvg(1, 3, BLUE, true))
  expect(await source('step 5 of 6')).toBe(dotsSvg(4, 6, CLAY))

  await runCommand($, 'catalogue')
  const waiting = await source('Plan to review')
  expect(waiting).toContain(`fill="none" stroke="${BLUE}"`)
  expect(waiting).not.toContain('@keyframes')

  await runCommand($, 'paiement')
  const building = await source('Implementing')
  expect(building).toContain(`fill="${CLAY}"`)
  expect(building).toContain('@keyframes')
  await ui.unmount()
})
