import { expect, mock, test } from 'claude-code/testing'

// What the pane says under a change, by the state of its files
const MODULE = '/repo/packages/paiement'
const CHANGE = `${MODULE}/openspec/changes/add-refunds`

// `design`: the change's design.md, none when empty. `isListed` false: design.md still
// answers a read, and openspec status still names it, but the change's folder does not
// list it, to show that only a document found in the folder is read
const fakeRepo = (on: any, tasks: string, counts: { completedTasks: number; totalTasks: number }, specs: string[], design = '', isListed = true) => {
  mock.clock(on)
  mock.store(on)
  on('session.cwd', () => ({ value: '/repo' }))
  on('fs.exists', (_: unknown, e: { path: string }) => ({ value: ['/repo/.git', `${MODULE}/openspec`].includes(e.path) }))
  on('fs.list', (_: unknown, e: { path: string }) => {
    const names = e.path === '/repo' ? ['.git', 'packages'] : e.path === '/repo/packages' ? ['paiement'] : e.path === MODULE ? ['openspec'] : []
    // The change's own folder: its documents are read only once found there
    const files = e.path === CHANGE ? ['tasks.md', ...(design && isListed ? ['design.md'] : [])] : specs.some(name => e.path === `${CHANGE}/specs/${name}`) ? ['spec.md'] : []
    const dirs = e.path === CHANGE && specs.length > 0 ? ['specs'] : e.path === `${CHANGE}/specs` ? specs : names
    return {
      value: [
        ...dirs.map(name => ({ name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false })),
        ...files.map(name => ({ name, kind: 'file', size: 0, mtimeMs: 0, isLink: false })),
      ],
    }
  })
  on('fs.read', (_: unknown, e: { path: string }) =>
    e.path === `${CHANGE}/tasks.md` ? { value: tasks } : e.path === `${CHANGE}/design.md` && design ? { value: design } : { deny: 'ENOENT' },
  )
  on('process.run', (_: unknown, e: { argv: readonly string[] }) => {
    const [cmd, verb, flag] = e.argv
    const out = (body: unknown) => ({ value: { exitCode: 0, stdout: JSON.stringify(body), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (flag === '--specs' || flag === '--archived') return out({ specs: [], changes: [] })
    if (verb === 'status') {
      const paths = Object.fromEntries(['proposal', 'design', 'tasks'].map(n => [n, { existingOutputPaths: [`${CHANGE}/${n}.md`] }]))
      const specPaths = specs.map(name => `${CHANGE}/specs/${name}/spec.md`)
      const artifacts = specs.length === 0 ? [{ id: 'specs', status: 'skipped' }] : []
      return out({ changes: [{ changeName: 'add-refunds', artifacts, artifactPaths: { ...paths, specs: { existingOutputPaths: specPaths } } }] })
    }
    return out({ changes: [{ name: 'add-refunds', ...counts }] })
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
}
// paiement opened, `check` run on its pane (the desktop's unless said), the pane unmounted
// whatever the check found
const withPane = async ($: any, check: (ui: any) => Promise<void>, surface: 'terminal' | 'desktop' = 'desktop') => {
  await $.command.run({ command: 'spec-manager', args: 'paiement', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })
  const ui = await $.ui.mount({ plugin: 'spec-manager', surface, component: 'Pane', requestId: 'spec-manager', props: { title: 'Spec Manager', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } })
  try {
    await check(ui)
  } finally {
    await ui.unmount()
  }
}

test('ready to archive with no spec to merge: no "will merge 0 specs" line', async ($, on) => {
  fakeRepo(on, '## 1. Docs\n\n- [x] 1.1 Write it\n', { completedTasks: 1, totalTasks: 1 }, [])
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: /\/openspec-archive-change/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Archiving will merge/ })).toBe(undefined)
  })
})

test('ready to archive with specs: the line names them', async ($, on) => {
  fakeRepo(on, '## 1. Data\n\n- [x] 1.1 Table\n', { completedTasks: 1, totalTasks: 1 }, ['refunds'])
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: /Archiving will merge 1 spec: refunds/ })).toBeDefined()
  })
})

test('ready to archive with several specs: the count is plural, the names in their order', async ($, on) => {
  fakeRepo(on, '## 1. Data\n\n- [x] 1.1 Table\n', { completedTasks: 1, totalTasks: 1 }, ['refunds', 'payouts'])
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: /Archiving will merge 2 specs: refunds · payouts/ })).toBeDefined()
  })
})

test('a plan whose tasks.md has no task does not promise to move on at the first one', async ($, on) => {
  fakeRepo(on, '# Tasks\n\nTo be written.\n', { completedTasks: 0, totalTasks: 0 }, ['refunds'])
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: /tasks\.md lists no task yet/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /first task is checked/ })).toBe(undefined)
  })
})

test('199 of 200 tasks reads 99%, not 100%', async ($, on) => {
  const tasks = '## 1. Work\n\n' + Array.from({ length: 200 }, (_, i) => `- [${i < 199 ? 'x' : ' '}] 1.${i + 1} Task`).join('\n') + '\n'
  fakeRepo(on, tasks, { completedTasks: 199, totalTasks: 200 }, ['refunds'])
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
    expect(source).toMatch(new RegExp(`<circle class="spin t[0-9a-z]+"[^>]*stroke="${color}"`))
    expect(source).toMatch(new RegExp(`<circle cx="[\\d.]+" cy="[\\d.]+" r="[\\d.]+" fill="${color}"/>`))
    expect(source).toContain(`fill="#ffffff">${word}</text>`)
    expect(source).not.toContain(other)
  }
}

test("the reader's plan to review waits on the reader, with what to type", async ($, on) => {
  fakeRepo(on, '## 1. Data\n\n- [ ] 1.1 Table\n', { completedTasks: 0, totalTasks: 1 }, ['refunds'])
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
  fakeRepo(on, '## 1. Data\n\n- [ ] 1.1 Table\n', { completedTasks: 0, totalTasks: 1 }, ['refunds'], '## Decisions\n\n### D1. Provider API\n' + QUESTION, false)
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
    fakeRepo(on, '## 1. Data\n\n- [x] 1.1 Table\n- [ ] 1.2 Endpoint\n\n## 2. Docs\n\n- [ ] 2.1 Write it\n', { completedTasks: 1, totalTasks: 3 }, ['refunds'], '## Decisions\n\n### D1. Provider API\n')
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
  fakeRepo(on, REVIEW[0], REVIEW[1], [...REVIEW[2]], QUESTION)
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
    fakeRepo(on, REVIEW[0], REVIEW[1], [...REVIEW[2]], '## Decisions\n\n### D1. Provider API\n')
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
  fakeRepo(on, '', { completedTasks: 0, totalTasks: 0 }, ['refunds'], '## Decisions\n\n### D1. Provider API\n')
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: /^Tasks$/ })).toBeDefined()
    expect(await ui.find({ type: 'Markdown', text: /tasks\.md/ })).toBe(undefined)
    expect(await ui.find({ type: 'Markdown', text: /design\.md/ })).toBeDefined()
  })
})

test('a design with no open question raises no warning', async ($, on) => {
  fakeRepo(on, REVIEW[0], REVIEW[1], [...REVIEW[2]], '## Decisions\n\n### D1. Provider API\n\n## Open Questions\n\nNone.\n')
  await withPane($, async ui => {
    expect(await ui.find({ type: 'Text', text: /open question/ })).toBe(undefined)
    expect(await ui.find({ type: 'Text', text: /^\? $/ })).toBe(undefined)
  })
})

test("a spec's name too long for its line is cut, its ↗ kept", async ($, on) => {
  const long = 'refunds-with-a-name-far-too-long-for-the-pane'
  fakeRepo(on, REVIEW[0], REVIEW[1], [long], '## Decisions\n\n### D1. Provider API\n')
  await withPane($, async ui => {
    const text: string = ((await ui.find({ type: 'Markdown', text: /^refunds-/ })) as any)?.props?.text ?? ''
    expect(text).toMatch(/^refunds-with-a-[^ ]*… \[↗\]\(file:\/\/.+\/specs\/refunds-with-a-name-far-too-long-for-the-pane\/spec\.md\)$/)
    expect(text.split(' [')[0]!.length).toBeLessThan(long.length)
  })
})
