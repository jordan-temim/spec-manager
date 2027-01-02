import { expect, test } from 'claude-code/testing'

import { NOTHING, failed, fakeRepo, file, mountPane, ran, refused, runCommand } from './fake-repo.test.helpers'
import type { FakeTree, On, OpenspecCall, RunAnswer, TestEngine } from './fake-repo.test.helpers'

// Names and messages the repository chooses, made to write a line of their own in the
// pane, as if the pane said it. Then a plan no one disguised, drawn as it always was

const FAKE = 'fake-command'
/** What a surface could draw as a line break, and half an emoji. */
const BREAKS = ['\n', '\r\n', '\x0b', '\x85', '\u2028', '\u2029', '\uD83D']
const ANY_BREAK = /[\x0a-\x0d\x85\u2028\u2029\ud800-\udfff]/u
/** Plain spaces, then some a text does not break at or that are no space to `\s`: a
 *  no-break space, the empty Braille pattern, the Hangul fillers, a zero-width space. */
const BLANKS = [' ', '\u00A0', '\u2800', '\u3164', '\uFFA0', ' \u200B']
const MARK = '│ '
const WIDTHS = [24, 41, 60, 100]

/** One text of the pane. `lead`: what the pane draws before it on the same row. */
type Line = { lead: string; text: string; wrap?: string; color?: string }

const childrenOf = (node: any): any[] => node.children ?? []
/** The words an element draws. */
const wordsOf = (node: any): string => (typeof node !== 'object' ? String(node) : childrenOf(node).map(wordsOf).join(''))

/** Each text of the pane in reading order, a quote's mark counted in the lead alone. */
const linesOf = async (ui: any): Promise<Line[]> => {
  const lines: Line[] = []
  const walk = (node: any, lead: string) => {
    if (typeof node === 'object' && node.type === 'Box') {
      const isColumn = node.props?.flexDirection === 'column'
      let before = lead
      for (const child of childrenOf(node)) {
        walk(child, before)
        before = isColumn ? '' : before + wordsOf(child)
      }
      return
    }
    const text = wordsOf(node)
    if (text !== '' && text !== MARK) lines.push({ lead, text, wrap: node.props?.wrap, color: node.props?.color })
  }
  walk(await ui.find({ type: 'Box' }), '')
  return lines
}

/** The pane on a surface, `check` run on its lines, unmounted whatever the check found. */
const withPane = async ($: TestEngine, options: Parameters<typeof mountPane>[1], check: (lines: Line[], ui: any) => Promise<void> | void) => {
  const ui = await mountPane($, options)
  try {
    await check(await linesOf(ui), ui)
  } finally {
    await ui.unmount()
  }
}

/** Every line with the fake words starts as `starts` says, holds no line break and does
 *  not wrap: none of it goes on to a row of its own. */
const expectHeld = (lines: Line[], starts: RegExp) => {
  const held = lines.filter(line => /Waiting on you.|fake-command/.test(line.text))
  expect(held.length).toBeGreaterThan(0)
  for (const line of held) {
    expect(line.lead + line.text).toMatch(starts)
    expect(line.text).not.toMatch(ANY_BREAK)
    expect(line.wrap).toBe('truncate-end')
  }
}

const PAY = '/repo/pay'
const CHANGE = `${PAY}/openspec/changes/add-x`

type PayOptions = {
  tree?: FakeTree
  /** The texts of add-x's documents, by file name; each is listed in its folder. */
  docs?: Record<string, string>
  /** Folders of add-x's specs/. */
  specs?: string[]
  /** Whether its only task is checked: ready to archive, else a plan to review. */
  isDone?: boolean
  cwd?: string | (() => { deny: string })
  openspec?: (call: OpenspecCall) => RunAnswer | undefined
}

/** A repository whose module, pay, has one change, add-x. Returns `/spec-manager <args>`,
 *  done once all it reads has landed: run bare, it does not wait. */
const fakePay = ($: TestEngine, on: On, { tree = {}, docs = {}, specs = [], isDone = true, cwd = '/repo', openspec = () => undefined }: PayOptions) => {
  const texts: Record<string, string> = { 'tasks.md': `## 1. Data\n\n- [${isDone ? 'x' : ' '}] 1.1 Table\n`, ...docs }
  const { clock } = fakeRepo(on, {
    cwd,
    tree: {
      '/repo': ['.git', 'pay'],
      [PAY]: ['openspec'],
      [CHANGE]: [...(specs.length > 0 ? ['specs'] : []), ...Object.keys(texts).map(name => file(name))],
      [`${CHANGE}/specs`]: specs,
      ...Object.fromEntries(specs.map(name => [`${CHANGE}/specs/${name}`, [file('spec.md')]])),
      ...tree,
    },
    files: {
      ...Object.fromEntries(Object.entries(texts).map(([name, text]) => [`${CHANGE}/${name}`, text])),
      ...Object.fromEntries(specs.map(name => [`${CHANGE}/specs/${name}/spec.md`, ''])),
    },
    openspec: call => {
      const answer = openspec(call)
      if (answer) return answer
      if (call.cwd !== PAY) return ran(NOTHING)
      if (call.command === 'list') return ran({ changes: [{ name: 'add-x', completedTasks: isDone ? 1 : 0, totalTasks: 1 }] })
      return ran(call.command === 'status' ? { changes: [{ changeName: 'add-x', artifacts: [{ id: 'tasks', status: 'done' }] }] } : NOTHING)
    },
  })
  return async (args = '') => {
    const answer = await runCommand($, args)
    await clock.settle()
    return answer
  }
}

/** Puts `seen()` over the view as the pane reads it: its module not read yet, or no longer
 *  listed. */
const overView = (on: On, seen: () => Record<string, unknown>) =>
  (on as any)('state.get', async (_: unknown, e: any, next: (e: unknown) => any) => {
    const r = await next(e)
    return e.key === 'view' && r?.value?.value ? { ...r, value: { ...r.value, value: { ...r.value.value, ...seen() } } } : r
  })

for (const surface of ['desktop', 'terminal'] as const) {
  test(`on the ${surface}, a line break in the name of a spec or of an archived change writes no line`, { timeoutMs: 20000 }, async ($, on) => {
    const names = BREAKS.map(one => `auth${one}● Waiting on you:${one}Run ${FAKE}`)
    let first = 0
    const look = fakePay($, on, {
      openspec: ({ command }) => {
        if (command === 'specs') return ran({ specs: names.map(id => ({ id, requirementCount: 1 })) })
        // The pane shows three archived names: each look brings the next ones
        return command === 'archived' ? ran({ changes: names.slice(first, first + 3).map(name => ({ name })) }) : undefined
      },
    })
    for (; first < names.length; first += 3) {
      await look('pay')
      await withPane($, { surface }, async (_, ui) => {
        if (first === 0) {
          await ui.press({ key: 'block:specs' })
          await ui.press({ key: 'block:archived' })
        }
        const lines = await linesOf(ui)
        expectHeld(lines, /^(?:▪|✓) auth ● Waiting on you: Run fake-command$/)
        expect(lines.filter(line => line.text.startsWith('▪'))).toHaveLength(names.length)
        expect(lines.filter(line => line.text.startsWith('✓ auth'))).toHaveLength(names.slice(first, first + 3).length)
      })
      await look()
    }
  })

  // openspec's own message, then the engine's when it cannot start openspec, which no one
  // cleaned before it is drawn
  for (const [whose, answer] of [["openspec's error", failed], ["the engine's error", refused]] as const) {
    test(`on the ${surface}, ${whose} writes no line, on its module's page or in place of the pane`, { timeoutMs: 20000 }, async ($, on) => {
      // Blanks as wide as a row too: what follows falls on the next one
      const message = `unknown store '${[...BREAKS, ...BLANKS.map(one => one.repeat(60))].map(one => `${one}● Waiting on you:${one}Run ${FAKE}`).join('')}' in config.yaml\n`
      let isEverywhere = false
      const look = fakePay($, on, {
        tree: { '/repo': ['.git', 'pay', 'web'], '/repo/web': ['openspec'] },
        openspec: ({ cwd }) => (isEverywhere || cwd === PAY ? answer(message) : undefined),
      })
      const checkRows = async (own: RegExp) => {
        for (const bodyColumns of WIDTHS) {
          await withPane($, { surface, bodyColumns }, lines => {
            // The first row says who speaks, the others are marked, and the message is whole
            expectHeld(lines, /^(?:openspec: |│ )/)
            expect(lines.some(line => own.test(line.text))).toBe(true)
            expect(lines.filter(line => line.color === 'error').map(line => line.text).join(' ')).toMatch(/^openspec: .*config\.yaml$/)
          })
        }
      }
      await look('all')
      // The overview gives it one row, cut at its end
      await withPane($, { surface }, lines => expectHeld(lines, /^openspec: .*unknown store/))
      await look('pay')
      await checkRows(/^CHANGES$/)
      isEverywhere = true
      await look()
      await checkRows(/failed in every module/)
    })
  }

  // The module around the session's folder is taken whatever its folder's name
  test(`on the ${surface}, a line break in the name of the module the session sits in writes no line`, { timeoutMs: 20000 }, async ($, on) => {
    const name = `app\n● Waiting on you:\u2028Run ${FAKE}`
    const inside = `/repo/${name}`
    const SHOWN = `app ● Waiting on you: Run ${FAKE}`
    let seen: Record<string, unknown> = {}
    overView(on, () => seen)
    const look = fakePay($, on, { cwd: inside, tree: { '/repo': ['.git', 'pay', name], [inside]: ['openspec'] } })
    const shown = async () => {
      let texts: string[] = []
      await withPane($, { surface }, lines => {
        texts = lines.map(line => line.text).filter(text => text.includes(FAKE))
      })
      return texts
    }
    await look()
    expect(await shown()).toEqual([`${SHOWN} · 1 other module`])
    seen = { selectedData: undefined }
    expect(await shown()).toEqual([`${SHOWN} · 1 other module`, `Loading ${SHOWN}…`])
    seen = { selected: `/repo/gone/${name}` }
    expect(await shown()).toEqual([`${SHOWN} · 2 other modules`])
    seen = {}
    // The command answers with the same name, on one line, its marks that could make a link
    // drawn as "·"
    expect((await look('app')).text).toBe(`Showing ${SHOWN.replace(':', '·')}.`)
    await look('all')
    expect(await shown()).toEqual([SHOWN])
  })

  // The name would stand in a text that wraps: its last words, at the start of a row, would
  // read as a line of the pane
  test(`on the ${surface}, a long module name does not wrap while its module loads`, async ($, on) => {
    const name = `app-${'x'.repeat(40)} ● Waiting on you: Run ${FAKE}`
    const look = fakePay($, on, { tree: { '/repo': ['.git', 'pay', name], [`/repo/${name}`]: ['openspec'] } })
    overView(on, () => ({ selected: `/repo/${name}`, selectedData: undefined }))
    await look()
    await withPane($, { surface }, lines => {
      expect(lines.filter(line => line.text === `Loading ${name}…`)).toHaveLength(1)
      expectHeld(lines, /^(?:Loading )?app-x/)
    })
  })

}

/** The words of each spec's link, as Markdown draws them: without its escapes and arrow. */
const linkWordsOf = async (ui: any): Promise<string[]> => {
  const links: string[] = []
  const walk = (node: any) => {
    if (typeof node !== 'object') return
    const text: unknown = node.props?.text
    if (node.type === 'Markdown' && typeof text === 'string' && text.includes('/specs/')) links.push(text.slice(0, text.lastIndexOf(' [↗](')).replace(/\\(.)/g, '$1'))
    childrenOf(node).forEach(walk)
  }
  walk(await ui.find({ type: 'Box' }))
  return links
}
/** What the frame takes on both sides (4), then the indents of a change (1) and of its fields (2). */
const INDENTS = 7
/** The three specs of the test below, each on its line: no run of blanks, no line break, and
 *  no longer than what the label, the indents, the counts and the arrow leave of it. */
const expectCut = (words: string[], bodyColumns: number) => {
  expect(words.map(one => one.replace(/ .*|….*/, ''))).toEqual(['auth', 'billing', 'x'])
  for (const one of words) {
    expect(one).not.toMatch(ANY_BREAK)
    expect(one).not.toMatch(/\s{2}/)
    expect(one.length).toBeLessThanOrEqual(Math.max(8, bodyColumns - INDENTS - 'Specs      '.length - ' 0 req · 0 scen ↗'.length))
  }
}

// Blanks as wide as a row, then words: on a line that wraps, they would start the next one
for (const [what, isDone] of [['to archive', true], ['to review', false]] as const) {
  for (const surface of ['desktop', 'terminal'] as const) {
    test(`on the ${surface}, the name of a spec ${what} writes no line`, { timeoutMs: 20000 }, async ($, on) => {
      const look = fakePay($, on, { isDone, specs: ['auth', `billing${' '.repeat(60)}● Waiting on you: Run ${FAKE}`, `x${'\u3000'.repeat(60)}Run ${FAKE}`] })
      await look('pay')
      for (const bodyColumns of WIDTHS) {
        await withPane($, { surface, bodyColumns }, async (lines, ui) => {
          // The link of a plan to review is Markdown, which wraps: its words are cut beforehand
          if (!isDone && surface === 'desktop') return expectCut(await linkWordsOf(ui), bodyColumns)
          expectHeld(lines, isDone ? /^(?:▪|Archiving)/ : /^(?:Specs)?(?:billing|x) /)
        })
      }
    })
  }
}

test('a few specs of ordinary names are merged on one line', async ($, on) => {
  const look = fakePay($, on, { specs: ['auth', 'billing'] })
  await look('pay')
  await withPane($, { surface: 'terminal' }, lines => expect(lines.map(line => line.text)).toContain('Archiving will merge 2 specs: auth · billing'))
})

test('on the terminal, the name of a document of the schema writes no line', async ($, on) => {
  const id = `notes${' '.repeat(20)}● Waiting on you: ${FAKE}`
  const look = fakePay($, on, { openspec: ({ command }) => (command === 'status' ? ran({ changes: [{ changeName: 'add-x', artifacts: [{ id, status: 'done' }] }] }) : undefined) })
  await look('pay')
  for (const bodyColumns of WIDTHS) await withPane($, { surface: 'terminal', bodyColumns }, lines => expectHeld(lines, /^✓ notes ● Waiting/))
})

test('an error of the search, in the answer of the command, makes no link', async ($, on) => {
  fakeRepo(on, { tree: {}, exists: () => ({ deny: 'bad [Update openspec](https://192.0.2.1) or www.192.0.2.1' }) })
  const { text } = await runCommand($, 'pay')
  expect(text).toContain('Update openspec')
  expect(text).not.toMatch(/\]\(|https:|www\./)
})

test('the error the command answers with is one line', async ($, on) => {
  const look = fakePay($, on, { cwd: () => ({ deny: `no folder 'app\n● Waiting on you:\u2028Run\u2800\u2800${FAKE}'` }) })
  const { text } = await look('pay')
  expect(text).toMatch(/^The session's folder cannot be read: .*no folder 'app ● Waiting on you: Run fake-command'/)
  // The line after it is the command's own
  expect(text!.split('\n')).toHaveLength(2)
  expect(text!.replace('\n', '')).not.toMatch(ANY_BREAK)
})

/** An element as the pane makes it. Neighbouring strings are one, and what the engine adds
 *  to a bold text on the desktop (`weight`) is left out, as are the keys, never drawn. */
type Tree = { type: string; props: Record<string, unknown>; children: (Tree | string)[] }
const treeOf = (node: any): Tree | string => {
  if (typeof node !== 'object') return String(node)
  const { weight: _, key: __, ...props } = node.props ?? {}
  const children: (Tree | string)[] = []
  for (const child of childrenOf(node).map(treeOf)) {
    const last = children.at(-1)
    if (typeof child === 'string' && typeof last === 'string') children[children.length - 1] = last + child
    else children.push(child)
  }
  return { type: node.type, props, children }
}
const el = (type: string) => (props: Record<string, unknown>, ...children: (Tree | string)[]): Tree => ({ type, props, children })
const box = el('Box')
const text = el('Text')
const markdown = (words: string, dimColor: boolean) => el('Markdown')({ text: words, dimColor })

// Nothing above touches a plan no one disguised: a Why and a question of several rows, with
// the runs of spaces and the no-break spaces people type, specs of ordinary names, one of
// them with a space, one too long for its line
for (const surface of ['desktop', 'terminal'] as const) {
  test(`on the ${surface}, an ordinary plan is drawn in the same elements as ever`, { timeoutMs: 20000 }, async ($, on) => {
    const isDesktop = surface === 'desktop'
    const why = 'Refunds are manual today: support opens the provider, looks for the payment,  then types the amount by hand (1\u00A0000\u00A0000\u00A0000\u00A0\u20AC at most, key:     value, \u00AB\u00A0oui\u00A0\u00BB\u00A0?), which takes ten minutes a refund and goes wrong about once a week.'
    const question = 'Faut-il garder la commande ouverte apr\u00E8s un remboursement partiel, ou la fermer et en rouvrir une pour le reste\u00A0?'
    const long = 'refunds-with-a-name-far-too-long-for-the-pane'
    const specs = ['refunds', 'user auth', 'paiements-r\u00E9currents', long]
    let isReady = false
    const look = fakePay($, on, {
      isDone: false,
      specs,
      docs: { 'proposal.md': `## Why\n\n${why}\n`, 'design.md': `## Decisions\n\n### D1. Provider API\n\n## Open Questions\n\n- ${question}\n` },
      openspec: ({ command }) => (isReady && command === 'list' ? ran({ changes: [{ name: 'add-x', completedTasks: 1, totalTasks: 1 }] }) : undefined),
    })
    /** What is under the change's name and steps. */
    const partOf = async () => {
      let part: any
      await withPane($, { surface }, async (_, ui) => {
        part = childrenOf(childrenOf(await ui.find({ key: `change:${PAY}:add-x` }))[0])[2]
      })
      return part
    }

    const BLUE = '#378ADD'
    const FILL = { flexGrow: 1, flexShrink: 1, minWidth: 0 }
    const COLUMN = { flexDirection: 'column' }
    const CUT = { wrap: 'truncate-end' }
    const field = (label: string, doc: string | undefined, content: Tree) => {
      const labelled = !doc ? text({ bold: true, dimColor: true }, label) : isDesktop ? markdown(`**${label}** [↗](file://${CHANGE}/${doc})`, true) : text({ bold: true, dimColor: true, ...CUT }, label)
      return box({ flexDirection: 'row', paddingLeft: 2 }, box({ width: 11, flexShrink: 0 }, labelled), box(FILL, content))
    }
    const spec = (name: string, words: string) =>
      box(
        { flexDirection: 'row' },
        box(FILL, isDesktop ? markdown(`${words} [↗](file://${CHANGE}/specs/${encodeURI(name)}/spec.md)`, false) : text({ bold: false, dimColor: false, ...CUT }, name)),
        text({ dimColor: true }, ' 0 req · 0 scen'),
      )

    await look()
    expect(treeOf(childrenOf(await partOf())[0])).toEqual(
      box(
        { ...COLUMN, marginTop: 1, rowGap: 1 },
        field('Why', 'proposal.md', text({}, why)),
        field('Specs', undefined, box(COLUMN, spec('refunds', 'refunds'), spec('user auth', 'user auth'), spec('paiements-r\u00E9currents', 'paiements\\-r\u00E9currents'), spec(long, 'refunds\\-with\\-a\\-name\\-far\\-…'))),
        field('Decisions', 'design.md', box(COLUMN, box({ minWidth: 0 }, text(CUT, 'D1 Provider API')))),
        box(
          { ...COLUMN, paddingLeft: 2 },
          text({ bold: true, color: BLUE }, '⚠ 1 open question to settle'),
          box({ flexDirection: 'row', paddingLeft: 2 }, box({ flexShrink: 0 }, text({ color: BLUE }, '? ')), box(FILL, text({}, question))),
        ),
        field('Tasks', 'tasks.md', text({}, '1 sections · 1 tasks')),
      ),
    )
    isReady = true
    await look()
    expect(treeOf(await partOf())).toEqual(
      box(
        { ...COLUMN, marginTop: 1, paddingLeft: 2 },
        text({ bold: true, color: BLUE }, '● Waiting on you'),
        box(COLUMN, box({ ...COLUMN, paddingLeft: 2 }, text(CUT, 'Archiving will merge 4 specs:'), ...['refunds', 'user auth', 'paiements-r\u00E9currents', long].map(name => box({ minWidth: 0 }, text(CUT, `▪ ${name}`)))), box({ paddingLeft: 2 }, text({}, '/openspec-archive-change'))),
      ),
    )
  })
}
