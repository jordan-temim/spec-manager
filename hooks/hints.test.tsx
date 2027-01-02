import { expect, test } from 'claude-code/testing'

import { POLL_MS, SPEC_MAX_DIRS } from './config'
import { NOTHING, fakeRepo, file, mountPane, ran, runCommand } from './fake-repo.test.helpers'
import type { On, TestEngine } from './fake-repo.test.helpers'

// What the pane says under a change, by the state of its files
const MODULE = '/repo/packages/paiement'
const CHANGE = `${MODULE}/openspec/changes/add-refunds`

/** One module, paiement, with one change, add-refunds. `design`: its design.md, none
 *  when empty. `isListed` false: design.md answers a read and openspec status names it,
 *  but the change's folder does not list it, so it must not be read. */
const fakeChange = (on: On, tasks: string, counts: { completedTasks: number; totalTasks: number }, specs: string[], design = '', isListed = true) =>
  fakeRepo(on, {
    tree: {
      '/repo': ['.git', 'packages'],
      '/repo/packages': ['paiement'],
      [MODULE]: ['openspec'],
      [CHANGE]: [...(specs.length > 0 ? ['specs'] : []), file('tasks.md'), ...(design && isListed ? [file('design.md')] : [])],
      [`${CHANGE}/specs`]: specs,
      ...Object.fromEntries(specs.map(name => [`${CHANGE}/specs/${name}`, [file('spec.md')]])),
    },
    files: { [`${CHANGE}/tasks.md`]: tasks, ...(design ? { [`${CHANGE}/design.md`]: design } : {}) },
    openspec: ({ command }) => {
      if (command === 'specs' || command === 'archived') return ran(NOTHING)
      if (command === 'status') {
        const paths = Object.fromEntries(['proposal', 'design', 'tasks'].map(n => [n, { existingOutputPaths: [`${CHANGE}/${n}.md`] }]))
        const specPaths = specs.map(name => `${CHANGE}/specs/${name}/spec.md`)
        const artifacts = specs.length === 0 ? [{ id: 'specs', status: 'skipped' }] : []
        return ran({ changes: [{ changeName: 'add-refunds', artifacts, artifactPaths: { ...paths, specs: { existingOutputPaths: specPaths } } }] })
      }
      return ran({ changes: [{ name: 'add-refunds', ...counts }] })
    },
  })

/** Opens paiement and runs `check` on its pane (the desktop's unless said), unmounting
 *  the pane whatever the check found. */
const withPane = async ($: TestEngine, check: (ui: any) => Promise<void>, surface: 'terminal' | 'desktop' = 'desktop') => {
  await runCommand($, 'paiement')
  const ui = await mountPane($, { surface })
  try {
    await check(ui)
  } finally {
    await ui.unmount()
  }
}

test('ready to archive with no spec to merge: no "will merge 0 specs" line', async ($, on) => {
  fakeChange(on, '## 1. Docs\n\n- [x] 1.1 Write it\n', { completedTasks: 1, totalTasks: 1 }, [])
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: /\/openspec-archive-change/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Archiving will merge/ })).toBe(undefined)
  })
})

test('ready to archive with specs: the line names them', async ($, on) => {
  fakeChange(on, '## 1. Data\n\n- [x] 1.1 Table\n', { completedTasks: 1, totalTasks: 1 }, ['refunds'])
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: /Archiving will merge 1 spec: refunds/ })).toBeDefined()
  })
})

test('ready to archive with several specs: the count is plural, the names in their order', async ($, on) => {
  fakeChange(on, '## 1. Data\n\n- [x] 1.1 Table\n', { completedTasks: 1, totalTasks: 1 }, ['refunds', 'payouts'])
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: /Archiving will merge 2 specs: refunds · payouts/ })).toBeDefined()
  })
})

// More spec folders than are listed: the pane says some are missing, and never that a
// change has none
const MANY_SPECS = Array.from({ length: SPEC_MAX_DIRS + 50 }, (_, i) => `cap${i}`)
const ONLY_NESTED = MANY_SPECS.map(name => `${name}/inner`)

test('ready to archive with more specs than are listed: the count is a minimum', async ($, on) => {
  fakeChange(on, '## 1. Data\n\n- [x] 1.1 Table\n', { completedTasks: 1, totalTasks: 1 }, MANY_SPECS)
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: new RegExp(`^Archiving will merge at least ${SPEC_MAX_DIRS} specs:$`) })).toBeDefined()
    // Too many for one row: a row each
    for (const i of [0, 1, SPEC_MAX_DIRS - 1]) expect(await ui.find({ type: 'Text', text: new RegExp(`^▪ cap${i}$`) })).toBeDefined()
  })
})

test('a plan to review with more specs than are listed: the first ones, then a line saying so', async ($, on) => {
  fakeChange(on, '## 1. Data\n\n- [ ] 1.1 Table\n', { completedTasks: 0, totalTasks: 1 }, MANY_SPECS)
  await withPane($, async ui => {
    expect(await ui.find({ key: `spec:${CHANGE}/specs/cap${SPEC_MAX_DIRS - 1}/spec.md` })).toBeDefined()
    expect(await ui.find({ key: `spec:${CHANGE}/specs/cap${SPEC_MAX_DIRS}/spec.md` })).toBe(undefined)
    expect(await ui.find({ type: 'Text', text: /Not shown here: 50 folders or links/ })).toBeDefined()
  })
})

test('a plan to review with all its specs listed says nothing of a limit', async ($, on) => {
  fakeChange(on, '## 1. Data\n\n- [ ] 1.1 Table\n', { completedTasks: 0, totalTasks: 1 }, MANY_SPECS.slice(0, SPEC_MAX_DIRS))
  await withPane($, async ui => {
    expect(await ui.find({ key: `spec:${CHANGE}/specs/cap${SPEC_MAX_DIRS - 1}/spec.md` })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Not shown here/ })).toBe(undefined)
  })
})

test('no spec found among the folders listed: said as not shown, never as none', async ($, on) => {
  let isDone = false
  fakeRepo(on, {
    tree: {
      '/repo': ['.git', 'packages'],
      '/repo/packages': ['paiement'],
      [MODULE]: ['openspec'],
      [CHANGE]: ['specs', file('tasks.md')],
      [`${CHANGE}/specs`]: MANY_SPECS,
      ...Object.fromEntries(MANY_SPECS.map(name => [`${CHANGE}/specs/${name}`, ['inner']])),
      ...Object.fromEntries(ONLY_NESTED.map(name => [`${CHANGE}/specs/${name}`, [file('spec.md')]])),
    },
    files: path => (path === `${CHANGE}/tasks.md` ? `## 1. Data\n\n- [${isDone ? 'x' : ' '}] 1.1 Table\n` : undefined),
    openspec: ({ command }) => {
      if (command === 'status') return ran({ changes: [{ changeName: 'add-refunds', artifacts: ['proposal', 'specs', 'tasks'].map(id => ({ id, status: 'done' })) }] })
      return ran(command === 'list' ? { changes: [{ name: 'add-refunds', completedTasks: isDone ? 1 : 0, totalTasks: 1 }] } : NOTHING)
    },
  })
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: /Not shown here: 150 folders or links/ })).toBeDefined()
  })
  isDone = true
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: /Not shown here: 150 folders or links/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Archiving will merge/ })).toBe(undefined)
  })
})

test('a plan whose tasks.md has no task does not promise to move on at the first one', async ($, on) => {
  fakeChange(on, '# Tasks\n\nTo be written.\n', { completedTasks: 0, totalTasks: 0 }, ['refunds'])
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: /tasks\.md lists no task yet/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /first task is checked/ })).toBe(undefined)
  })
})

test('199 of 200 tasks reads 99%, not 100%', async ($, on) => {
  const tasks = '## 1. Work\n\n' + Array.from({ length: 200 }, (_, i) => `- [${i < 199 ? 'x' : ' '}] 1.${i + 1} Task`).join('\n') + '\n'
  fakeChange(on, tasks, { completedTasks: 199, totalTasks: 200 }, ['refunds'])
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: /(^|\D)99%/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /100%/ })).toBe(undefined)
  })
})

// Every YOU / AI tag the pane draws, walked down from its outermost box
const tagsOf = async (ui: any) => {
  const pictures: any[] = []
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(walk)
    if (node.type === 'Svg') pictures.push(node)
    walk(node.children ?? node.props?.children)
  }
  walk(await ui.find({ type: 'Box' }))
  return pictures.filter(p => /^(YOU|AI)$/.test(p.props.alt))
}
// Each tag on one side: a bead of that side's colour with its word, the loader turning on
// a ring of the same colour, drawn in a frame that keeps playing; none of the other side
const expectTags = (tags: any[], word: 'YOU' | 'AI') => {
  const [color, other] = word === 'YOU' ? ['#378ADD', '#d97757'] : ['#d97757', '#378ADD']
  expect(tags.length).toBeGreaterThan(0)
  for (const tag of tags) {
    const source = tag.props.source as string
    expect(tag.props.alt).toBe(word)
    expect(tag.props.isInteractive).toBe(true)
    expect(source).toMatch(new RegExp(`<circle class="t[0-9a-z]+"[^>]*stroke="${color}"`))
    // The ring turns: its class runs an endless animation of that name, whose frames move
    // the line along the ring
    const name = /<circle class="(t[0-9a-z]+)"/.exec(source)![1]!
    expect(source).toMatch(new RegExp(`\\.${name}\\{animation:${name} [\\d.]+s linear infinite;`))
    const frames = new RegExp(`@keyframes ${name}\\{(.*?\\})\\}`).exec(source)?.[1] ?? ''
    const offsets = new Set([...frames.matchAll(/stroke-dashoffset:(-?[\d.]+)/g)].map(m => m[1]))
    expect(offsets.size).toBeGreaterThan(1)
    expect(source).toMatch(new RegExp(`<circle cx="[\\d.]+" cy="[\\d.]+" r="[\\d.]+" fill="${color}"/>`))
    expect(source).toContain(`fill="#ffffff">${word}</text>`)
    expect(source).not.toContain(other)
  }
}

test("the reader's plan to review waits on the reader, with what to type", async ($, on) => {
  fakeChange(on, '## 1. Data\n\n- [ ] 1.1 Table\n', { completedTasks: 0, totalTasks: 1 }, ['refunds'])
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: /Waiting on you/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /\/openspec-apply-change/ })).toBeDefined()
    // The logo stays still; the tag says it, a loader turning round the blue one alone
    const logo = ((await ui.find({ type: 'Svg' })) as any)?.props?.source as string
    expect(logo).toContain('>spec</tspan>')
    expect(logo).not.toMatch(/<style|<animate|<set|animation|class=/)
    expectTags(await tagsOf(ui), 'YOU')
  })
})

// A plan under review with one open question in its design
const QUESTION = '## Open Questions\n\n- Keep the order open?\n'

test('a design.md that answers a read but is not in the change folder is not read, nor linked', async ($, on) => {
  fakeChange(on, '## 1. Data\n\n- [ ] 1.1 Table\n', { completedTasks: 0, totalTasks: 1 }, ['refunds'], '## Decisions\n\n### D1. Provider API\n' + QUESTION, false)
  await withPane($, async ui => {
    // The change is drawn, its plan up for review ...
    expect(await ui.find({ type: 'Text', text: /add-refunds/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^● Waiting on you$/ })).toBeDefined()
    // ... with nothing of design.md: no Decisions line, no open question, no link to it
    expect(await ui.find({ type: 'Markdown', text: /Decisions/ })).toBe(undefined)
    expect(await ui.find({ type: 'Text', text: /Decisions|D1 Provider API/ })).toBe(undefined)
    expect(await ui.find({ type: 'Text', text: /open question/ })).toBe(undefined)
    expect(await ui.find({ type: 'Markdown', text: /design\.md/ })).toBe(undefined)
  })
})
// While the AI builds, tasks.md opens from its own line above the sections, on the
// desktop; the terminal shows the label alone. The other documents stay with the review
for (const surface of ['terminal', 'desktop'] as const) {
  test(`on the ${surface}, implementing: the Tasks line ${surface === 'desktop' ? 'opens tasks.md' : 'stays plain'}`, async ($, on) => {
    fakeChange(on, '## 1. Data\n\n- [x] 1.1 Table\n- [ ] 1.2 Endpoint\n\n## 2. Docs\n\n- [ ] 2.1 Write it\n', { completedTasks: 1, totalTasks: 3 }, ['refunds'], '## Decisions\n\n### D1. Provider API\n')
    await withPane(
      $,
      async ui => {
        expect(await ui.find({ type: 'Text', text: /^2 sections · 3 tasks$/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /^1 Data$/ })).toBeDefined()
        if (surface === 'desktop') {
          // The AI builds: every tag is the AI's, its loader in terracotta
          expectTags(await tagsOf(ui), 'AI')
          expect(((await ui.find({ type: 'Markdown', text: /^\*\*Tasks\*\*/ })) as any)?.props?.text).toBe(`**Tasks** [↗](file://${CHANGE}/tasks.md)`)
          expect(await ui.find({ type: 'Markdown', text: /design\.md|proposal\.md|spec\.md/ })).toBe(undefined)
        } else {
          // No picture on the terminal: the tag is the word in reverse video
          expect(await tagsOf(ui)).toEqual([])
          expect(((await ui.find({ type: 'Text', text: /^ AI $/ })) as any)?.props?.inverse).toBe(true)
          expect(await ui.find({ type: 'Text', text: /^ YOU $/ })).toBe(undefined)
          expect(await ui.find({ type: 'Markdown' })).toBe(undefined)
          expect(await ui.find({ type: 'Text', text: /^Tasks$/ })).toBeDefined()
        }
      },
      surface,
    )
  })
}

const REVIEW = ['## 1. Data\n\n- [ ] 1.1 Table\n', { completedTasks: 0, totalTasks: 1 }, ['refunds']] as const

test('open questions on a plan: in your blue', async ($, on) => {
  fakeChange(on, REVIEW[0], REVIEW[1], [...REVIEW[2]], QUESTION)
  await withPane($, async ui => {
    const colorOf = async (text: RegExp) => ((await ui.find({ type: 'Text', text })) as any)?.props?.color
    expect(await colorOf(/^⚠ 1 open question to settle$/)).toBe('#378ADD')
    expect(await colorOf(/^\? $/)).toBe('#378ADD')
  })
})

// Each line of the plan opens the document it was read from by a ↗ beside it (a document
// with nothing in it gives none), on the desktop; the terminal, which opened nothing and
// wrote the whole URL out, shows the labels alone
for (const surface of ['terminal', 'desktop'] as const) {
  test(`on the ${surface}, the plan's labels ${surface === 'desktop' ? 'open their documents' : 'stay plain'}`, async ($, on) => {
    fakeChange(on, REVIEW[0], REVIEW[1], [...REVIEW[2]], '## Decisions\n\n### D1. Provider API\n')
    await withPane($, async ui => {
      // The markdown a label is drawn with: its words, then the ↗ alone a link to its file
      const markdownOf = async (words: string) => ((await ui.find({ type: 'Markdown', text: new RegExp(`^(\\*\\*)?${words}\\b`) })) as any)?.props
      expect(await ui.find({ type: 'Link' })).toBe(undefined)
      if (surface === 'desktop') {
        expect((await markdownOf('Decisions'))?.text).toBe(`**Decisions** [↗](file://${CHANGE}/design.md)`)
        expect((await markdownOf('Tasks'))?.text).toBe(`**Tasks** [↗](file://${CHANGE}/tasks.md)`)
        expect((await markdownOf('refunds'))?.text).toBe(`refunds [↗](file://${CHANGE}/specs/refunds/spec.md)`)
        // Labels dim as the others, a spec's name in plain text
        expect((await markdownOf('Decisions'))?.dimColor).toBe(true)
        expect((await markdownOf('refunds'))?.dimColor).toBe(false)
        // No proposal.md here: no Why line, so no link to it
        expect(await ui.find({ type: 'Markdown', text: /proposal\.md/ })).toBe(undefined)
      } else {
        expect(await ui.find({ type: 'Markdown' })).toBe(undefined)
        expect(await ui.find({ type: 'Text', text: /↗|file:/ })).toBe(undefined)
        expect(await ui.find({ type: 'Text', text: /^Decisions$/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /^Tasks$/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /^refunds$/ })).toBeDefined()
      }
    }, surface)
  })
}

test('a document with nothing in it gives its label no ↗', async ($, on) => {
  // tasks.md read, but empty: the Tasks line stays, without a link
  fakeChange(on, '', { completedTasks: 0, totalTasks: 0 }, ['refunds'], '## Decisions\n\n### D1. Provider API\n')
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: /^Tasks$/ })).toBeDefined()
    expect(await ui.find({ type: 'Markdown', text: /tasks\.md/ })).toBe(undefined)
    expect(await ui.find({ type: 'Markdown', text: /design\.md/ })).toBeDefined()
  })
})

test('a design with no open question raises no warning', async ($, on) => {
  fakeChange(on, REVIEW[0], REVIEW[1], [...REVIEW[2]], '## Decisions\n\n### D1. Provider API\n\n## Open Questions\n\nNone.\n')
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: /open question/ })).toBe(undefined)
    expect(await ui.find({ type: 'Text', text: /^\? $/ })).toBe(undefined)
  })
})

test("a spec's name too long for its line is cut, its ↗ kept", async ($, on) => {
  const long = 'refunds-with-a-name-far-too-long-for-the-pane'
  fakeChange(on, REVIEW[0], REVIEW[1], [long], '## Decisions\n\n### D1. Provider API\n')
  await withPane($, async ui => {
    // Its words escaped as Markdown, each `-` as `\-`, which draws as written
    const text: string = ((await ui.find({ type: 'Markdown', text: /^refunds\\-/ })) as any)?.props?.text ?? ''
    expect(text).toMatch(/^refunds\\-with\\-a\\-[^ ]*… \[↗\]\(file:\/\/.+\/specs\/refunds-with-a-name-far-too-long-for-the-pane\/spec\.md\)$/)
    // The name as drawn, its escapes undone: cut, and never on a lone `\` before the `…`
    const drawn = text.split(' [')[0]!
    expect(drawn).not.toMatch(/(^|[^\\])(\\\\)*\\…/)
    expect(drawn.replace(/\\(.)/g, '$1').length).toBeLessThan(long.length)
  })
})

test("each list under a change keeps its elements by what they show, not by their place", async ($, on) => {
  const design = '### D1. Provider API\n\n### D2. Storage\n\n## Open Questions\n\n- Partial refunds?\n- Which currency?\n'
  fakeChange(on, '## 1. Data\n\n- [ ] 1.1 Table\n\n## 2. API\n\n- [ ] 2.1 Endpoint\n', { completedTasks: 0, totalTasks: 2 }, ['refunds', 'ledger'], design)
  // The plan to review: its specs, decisions and open questions
  await withPane($, async ui => {
    for (const name of ['refunds', 'ledger']) expect(await ui.find({ key: `spec:${CHANGE}/specs/${name}/spec.md` })).toBeTruthy()
    // By their words alone, no place in them: one put first would leave these as they are
    expect(await ui.find({ key: 'decision:D1 Provider API' })).toBeTruthy()
    expect(await ui.find({ key: 'decision:D2 Storage' })).toBeTruthy()
    expect(await ui.find({ key: 'question:Partial refunds?' })).toBeTruthy()
    expect(await ui.find({ key: 'question:Which currency?' })).toBeTruthy()
  })
})

test('each step of the stepper on the terminal keeps its element by its name', async ($, on) => {
  fakeChange(on, '## 1. Data\n\n- [x] 1.1 Table\n\n## 2. API\n\n- [ ] 2.1 Endpoint\n', { completedTasks: 1, totalTasks: 2 }, ['refunds'])
  await withPane(
    $,
    async ui => {
      for (const name of ['proposal', 'apply', 'archive']) expect(await ui.find({ key: `step:${name}` })).toBeTruthy()
    },
    'terminal',
  )
})

// The same change seen twice: between the two looks a spec, a decision and an open
// question are put first. The ones already shown keep their keys: none is keyed by its
// place, which the new one took
test('an element put first in a list under a change leaves the others their keys', async ($, on) => {
  let isSecond = false
  const specs = () => (isSecond ? ['audit', 'refunds', 'ledger'] : ['refunds', 'ledger'])
  const design = () =>
    (isSecond ? '### D3. Webhooks\n\n' : '') +
    '### D1. Provider API\n\n### D2. Storage\n\n## Open Questions\n\n' +
    (isSecond ? '- Who signs off?\n' : '') +
    '- Partial refunds?\n- Which currency?\n'
  // design.md written again: its time changes, so the next look reads it again
  const mtimeMs = () => (isSecond ? 2 : 1)
  const { clock } = fakeRepo(on, {
    tree: () => ({
      '/repo': ['.git', 'packages'],
      '/repo/packages': ['paiement'],
      [MODULE]: ['openspec'],
      [`${MODULE}/openspec`]: ['changes'],
      [`${MODULE}/openspec/changes`]: ['add-refunds'],
      [CHANGE]: ['specs', file('tasks.md', { mtimeMs: mtimeMs() }), file('design.md', { mtimeMs: mtimeMs() })],
      [`${CHANGE}/specs`]: specs(),
      ...Object.fromEntries(specs().map(name => [`${CHANGE}/specs/${name}`, [file('spec.md')]])),
    }),
    files: path => (path === `${CHANGE}/tasks.md` ? '## 1. Data\n\n- [ ] 1.1 Table\n' : path === `${CHANGE}/design.md` ? design() : undefined),
    openspec: ({ command }) => {
      if (command === 'specs' || command === 'archived') return ran(NOTHING)
      if (command === 'status') {
        const paths = Object.fromEntries(['proposal', 'design', 'tasks'].map(n => [n, { existingOutputPaths: [`${CHANGE}/${n}.md`] }]))
        const specPaths = specs().map(name => `${CHANGE}/specs/${name}/spec.md`)
        return ran({ changes: [{ changeName: 'add-refunds', artifacts: [], artifactPaths: { ...paths, specs: { existingOutputPaths: specPaths } } }] })
      }
      return ran({ changes: [{ name: 'add-refunds', completedTasks: 0, totalTasks: 1, lastModified: `2026-10-15T10:0${mtimeMs()}:00Z` }] })
    },
  })
  const BEFORE = [
    `spec:${CHANGE}/specs/refunds/spec.md`,
    `spec:${CHANGE}/specs/ledger/spec.md`,
    'decision:D1 Provider API',
    'decision:D2 Storage',
    'question:Partial refunds?',
    'question:Which currency?',
  ]
  const ADDED = [`spec:${CHANGE}/specs/audit/spec.md`, 'decision:D3 Webhooks', 'question:Who signs off?']
  await withPane($, async ui => {
    const textOf = async (key: string) => ((await ui.find({ key })) as any)?.text as string | undefined
    const first = new Map<string, string | undefined>()
    for (const key of BEFORE) first.set(key, await textOf(key))
    for (const key of BEFORE) expect(first.get(key)).toBeTruthy()
    for (const key of ADDED) expect(await textOf(key)).toBe(undefined)
    isSecond = true
    await clock.advance(POLL_MS)
    await clock.settle()
    // The new ones are drawn: the look did see them
    for (const key of ADDED) expect(await textOf(key)).toBeTruthy()
    // Each element already shown has the key it had, over the same words
    for (const key of BEFORE) expect(await textOf(key)).toBe(first.get(key))
  })
})

test('each section under a change keeps its element by what it shows', async ($, on) => {
  fakeChange(on, '## 1. Data\n\n- [x] 1.1 Table\n\n## 2. API\n\n- [ ] 2.1 Endpoint\n', { completedTasks: 1, totalTasks: 2 }, ['refunds'])
  await withPane(
    $,
    async ui => {
      // The block of each section, apart from its chevron's key, which a press finds
      for (const num of ['1', '2']) {
        expect(await ui.find({ key: `block:${MODULE}:add-refunds:${num}` })).toBeTruthy()
        expect((await ui.find({ key: `section:${MODULE}:add-refunds:${num}` }))?.type).toBe('Button')
      }
    },
    'terminal',
  )
})
