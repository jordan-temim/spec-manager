import { describe, expect, test } from 'claude-code/testing'

import { parseDesign, parseTasks, specCounts, stripComments, whyLine } from './documents'
import { clip, fileUrl, mdHref, mdText } from './format'
import { artifactsFrom, artifactsFromFiles, effectiveSelection, isDocOf, isNotInstalled, isClearName, isPlainName, matchModule, moduleName, namesOf, nextStep, partialMatches, specName, steps } from './model'
import type { Artifact, Change } from '../types'

const TASKS = `# Tasks

## 1. Setup

- [x] 1.1 Create the skeleton
- [x] 1.2 Add \`.gitignore\`

## 2. Fetch

- [ ] 2.1 *(action utilisateur : clé dans \`.env\`)* Run the capture
- [ ] 2.2 Parse the response

## Workflow follow-up

- Archive once done.
`

// A plan nobody started: its counts and open tasks agree, as parseTasks gives them
const UNTOUCHED = parseTasks('## 1. Work\n\n- [ ] 1.1 One\n- [ ] 1.2 Two\n- [ ] 1.3 Three\n')
const UNTOUCHED_COUNT = {
  done: UNTOUCHED.sections.reduce((n, s) => n + s.done, 0),
  total: UNTOUCHED.sections.reduce((n, s) => n + s.total, 0),
}

const ALL_WRITTEN: Artifact[] = ['proposal', 'specs', 'design', 'tasks'].map(name => ({ name, isDone: true }))

describe('tasks.md', () => {
  test('counts and lists the tasks of each numbered section, skipping sections without any', () => {
    const { sections } = parseTasks(TASKS)
    expect(sections).toEqual([
      {
        num: '1', title: 'Setup', done: 2, total: 2,
        tasks: [
          { id: '1.1', text: 'Create the skeleton', isDone: true },
          { id: '1.2', text: 'Add .gitignore', isDone: true },
        ],
      },
      {
        num: '2', title: 'Fetch', done: 0, total: 2,
        tasks: [
          { id: '2.1', text: '(action utilisateur : clé dans .env) Run the capture', isDone: false },
          { id: '2.2', text: 'Parse the response', isDone: false },
        ],
      },
    ])
  })

  test('a task id may end with a dot', () => {
    const { open } = parseTasks('## 1. Data\n\n- [ ] 1.1. Create the table\n- [ ] 3. Add the index\n')
    expect(open.map(t => [t.id, t.text])).toEqual([['1.1', 'Create the table'], ['3', 'Add the index']])
  })

  test("a decimal that is not one of its section's ids is the task's words", () => {
    const { open } = parseTasks('## 1. Webhook\n\n- [ ] 1.1 Retry\n- [ ] 2.5 seconds at most between tries\n')
    expect(open.map(t => [t.id, t.text])).toEqual([['1.1', 'Retry'], ['', '2.5 seconds at most between tries']])
  })

  test('a bare number opening a task is its words, not an id', () => {
    const { open } = parseTasks('## 1. Webhook\n\n- [ ] 3 retries at most on the webhook\n')
    expect(open).toEqual([{ id: '', text: '3 retries at most on the webhook' }])
  })

  test('a numbered section with no task is left out', () => {
    const { sections } = parseTasks('## 1. Data\n\n- [x] 1.1 Table\n\n## 2. Later\n\nTo be split.\n\n## 3. Screens\n\n- [ ] 3.1 Button\n')
    expect(sections.map(s => s.num)).toEqual(['1', '3'])
  })

  // A "(user action)" mark is no part of OpenSpec: it stays in the task's words, as written
  test('lists open tasks in order, their words as written', () => {
    const { open } = parseTasks(TASKS)
    expect(open).toEqual([
      { id: '2.1', text: '(action utilisateur : clé dans .env) Run the capture' },
      { id: '2.2', text: 'Parse the response' },
    ])
  })
})

describe('whose turn', () => {
  test('a missing artifact is for the AI to write', () => {
    const artifacts = [{ name: 'proposal', isDone: true }, { name: 'specs', isDone: false }]
    const turn = nextStep(artifacts, { done: 0, total: 0 }, [])
    expect(turn.phase).toBe('planning')
    expect(turn.turn).toBe('ai')
    expect(turn.aiNext?.text).toBe('write specs')
  })

  test('a plan written with no task in its tasks.md waits for review, not ready', () => {
    const turn = nextStep(ALL_WRITTEN, { done: 0, total: 0 }, [])
    expect(turn.phase).toBe('review')
    expect(turn.turn).toBe('you')
  })

  test('a fresh plan waits for review', () => {
    const turn = nextStep(ALL_WRITTEN, UNTOUCHED_COUNT, UNTOUCHED.open)
    expect(turn.phase).toBe('review')
    expect(turn.turn).toBe('you')
  })

  // OpenSpec says nothing of who does a task: while tasks are checked, the AI builds, its
  // next task the first one open, whatever its words
  test('tasks under way are the AI to build, the first open one next', () => {
    const { open } = parseTasks(TASKS)
    const turn = nextStep(ALL_WRITTEN, { done: 2, total: 4 }, open)
    expect(turn.phase).toBe('implementing')
    expect(turn.turn).toBe('ai')
    expect(turn.aiNext?.id).toBe('2.1')
  })

  test('all tasks checked is ready to archive', () => {
    const turn = nextStep(ALL_WRITTEN, { done: 4, total: 4 }, [])
    expect(turn.phase).toBe('ready')
    expect(turn.turn).toBe('you')
  })
})

describe('plan digest', () => {
  test('reads the first sentence of Why', () => {
    expect(whyLine('# Proposal\n\n## Why\n\nFirst `point`. Second point.\n\n## What Changes\n')).toBe('First point.')
  })

  test('an abbreviation does not end the Why\'s first sentence', () => {
    expect(whyLine('## Why\n\nPayments, e.g. by card, fail at night. Nobody notices.\n')).toBe('Payments, e.g. by card, fail at night.')
    expect(whyLine('## Why\n\nLes paiements, p. ex. par carte, échouent. Personne ne le voit.\n')).toBe('Les paiements, p. ex. par carte, échouent.')
  })

  test('a first sentence wrapped over several lines is read whole, up to a blank line or a bullet', () => {
    expect(whyLine('## Why\n\nCustomers lose their cart when\nthe session ends. Nobody notices.\n')).toBe('Customers lose their cart when the session ends.')
    expect(whyLine('## Why\n\n- Refunds are manual and\n  take days. Support is swamped.\n- Another point.\n')).toBe('Refunds are manual and take days.')
    // A paragraph with no full stop ends at the blank line or the next bullet, never beyond
    expect(whyLine('## Why\n\nRefunds are manual\n\nSecond paragraph.\n')).toBe('Refunds are manual')
    expect(whyLine('## Why\n\nRefunds are manual\n- a bullet\n')).toBe('Refunds are manual')
  })

  test('a quote wrapped over several lines, each opening on >, is read whole', () => {
    expect(whyLine('## Why\n\n> The checkout fails when\n> the card expires. Nobody notices.\n')).toBe('The checkout fails when the card expires.')
    expect(whyLine('## Why\n\n> The checkout fails when\nthe card expires.\n')).toBe('The checkout fails when the card expires.')
    // A quote ends at its blank line like any paragraph
    expect(whyLine('## Why\n\n> The checkout fails\n\n> Another quote.\n')).toBe('The checkout fails')
    // A `>` with no space after it, on the first line as on the others
    expect(whyLine('## Why\n\n>The checkout fails when\n>the card expires. Nobody notices.\n')).toBe('The checkout fails when the card expires.')
    // A quote that opens on empty lines: the Why is its first words
    expect(whyLine('## Why\n\n>\n>\n> The checkout fails. Nobody notices.\n')).toBe('The checkout fails.')
    expect(whyLine('## Why\n\n>\n> \n\n## What Changes\n')).toBe(undefined)
  })

  test('the Markdown marks around a full stop do not hide the end of the sentence', () => {
    expect(whyLine("## Why\n\nC'est **important.** Ensuite on verra.\n")).toBe("C'est important.")
    expect(whyLine('## Why\n\nFini. **Suite** du texte.\n')).toBe('Fini.')
    expect(whyLine('## Why\n\nUse `refund()`. Then wait.\n')).toBe('Use refund().')
  })

  test('a Why opening on a bullet or a quote reads without its mark', () => {
    expect(whyLine('## Why\n\n- Refunds are manual. They take days.\n')).toBe('Refunds are manual.')
    expect(whyLine('## Why\n\n> Refunds are manual.\n')).toBe('Refunds are manual.')
    expect(whyLine('## Why\n\n1. Refunds are manual.\n')).toBe('Refunds are manual.')
  })

  test('an empty Why gives no line, not the next section\'s', () => {
    expect(whyLine('# Proposal\n\n## Why\n\n## What Changes\n\n- Add refunds\n')).toBe(undefined)
  })

  test("the template's comment under Why is not the Why", () => {
    expect(whyLine('## Why\n\n<!-- Explain the motivation for this change. -->\n\nRefunds are manual.\n')).toBe('Refunds are manual.')
    expect(whyLine('## Why\n\n<!-- Explain\nthe motivation -->\n\n## What Changes\n')).toBe(undefined)
  })

  test('a comment that one pass would leave behind is taken out too', () => {
    // One pass took `<!-- x -->` out of `<!<!-- x -->-- y -->` and left `<!-- y -->`
    expect(stripComments('<!<!-- x -->-- y -->Refunds')).toBe('Refunds')
    expect(stripComments('a<!-- 1 --><!-- 2 -->b')).toBe('ab')
    expect(stripComments('no comment')).toBe('no comment')
    // A comment never closed is left as it is: nothing to take out
    expect(stripComments('<!-- open')).toBe('<!-- open')
    expect(whyLine('## Why\n\n<!<!-- x -->-- Explain the motivation -->\n\nRefunds are manual.\n')).toBe('Refunds are manual.')
  })

  test('a proposal with no Why gives no line, not another section\'s', () => {
    expect(whyLine('# Proposal\n\n## What Changes\n\n- Add refunds\n')).toBe(undefined)
  })

  test('reads decisions and the open questions', () => {
    const design = '## Decisions\n\n### D1. Layout\n\n### D2. Data\n\n## Open Questions\n\n- One?\n- Two?\n'
    expect(parseDesign(design)).toEqual({ decisions: ['D1 Layout', 'D2 Data'], openQuestions: ['One?', 'Two?'] })
  })

  test('a bullet that only says there is no question is not one; anything more is, mark or not', () => {
    const questions = (bullet: string) => parseDesign(`## Open Questions\n\n- ${bullet}\n`).openQuestions
    // One object, so a failure names the bullet that was taken for a question
    const bullets = [
      'None', 'None.', 'N/A', 'Aucune', "Aucune pour l'instant.", 'Aucune pour le moment.', 'Nothing yet', '—',
      'No open questions', 'No questions yet.', 'Pas de question', 'Pas de questions ouvertes.',
      // The typographic apostrophe French keyboards type, and "aucune question"
      'Aucune pour l’instant', 'Aucune question', 'Aucune question ouverte.', 'Aucune question pour le moment',
    ]
    expect(Object.fromEntries(bullets.map(b => [b, questions(b)]))).toEqual(Object.fromEntries(bullets.map(b => [b, []])))
    expect(questions('None of the refunds partial?')).toEqual(['None of the refunds partial?'])
    expect(questions('None of the providers support retries, decide the fallback')).toHaveLength(1)
    expect(questions("Rien n'empêche deux écritures concurrentes : faut-il verrouiller")).toHaveLength(1)
    // "Aucune question" alone is none; a real question that opens on "Aucune" stays one
    expect(questions("Aucune question de sécurité n'est tranchée : qui valide ?")).toHaveLength(1)
    expect(questions('Aucune idée du fournisseur, lequel choisir ?')).toHaveLength(1)
    expect(questions('Aucune question ouverte sur le paiement ?')).toHaveLength(1)
  })

  test("a question's sub-bullets are its options, not questions", () => {
    const design = '## Open Questions\n\n- Which provider?\n  - Stripe\n  - Adyen\n- Keep the order open?\n'
    expect(parseDesign(design).openQuestions).toEqual(['Which provider?', 'Keep the order open?'])
    // Indented all alike, they are all questions
    expect(parseDesign('## Open Questions\n\n  - One?\n  - Two?\n').openQuestions).toEqual(['One?', 'Two?'])
  })

  test('a lone bullet or number takes nothing from the next line', () => {
    expect(parseDesign('## Open Questions\n\n-\nA paragraph.\n1.\nAnother.\n').openQuestions).toEqual([])
  })

  test('Why and Open Questions are found whatever the case of their heading', () => {
    expect(whyLine('## why\n\nRefunds are manual.\n')).toBe('Refunds are manual.')
    expect(parseDesign('## Open questions\n\n- Keep the order open?\n').openQuestions).toEqual(['Keep the order open?'])
  })

  test('counts requirements and scenarios', () => {
    const spec = '### Requirement: A\n#### Scenario: a1\n#### Scenario: a2\n### Requirement: B\n#### Scenario: b1\n'
    expect(specCounts(spec)).toEqual({ requirements: 2, scenarios: 3 })
  })

  test("a delta spec's removed requirements are not counted", () => {
    const delta = [
      '## ADDED Requirements', '### Requirement: Partial refund', '#### Scenario: Two items',
      '## REMOVED Requirements', '### Requirement: Manual refund', '**Reason**: automated',
      '## MODIFIED Requirements', '### Requirement: Refund', '#### Scenario: Full',
    ].join('\n')
    expect(specCounts(delta)).toEqual({ requirements: 2, scenarios: 2 })
    // Removed last, up to the end of the file
    expect(specCounts('## ADDED Requirements\n### Requirement: A\n## REMOVED Requirements\n### Requirement: B\n')).toEqual({ requirements: 1, scenarios: 0 })
  })
})

describe('stepper', () => {
  test('marks the first unfinished step as current', () => {
    const change = { artifacts: ALL_WRITTEN, phase: 'implementing' } as Change
    expect(steps(change).map(s => `${s.name}:${s.state}`)).toEqual([
      'proposal:done',
      'specs:done',
      'design:done',
      'tasks:done',
      'apply:current',
      'archive:todo',
    ])
  })

  test('while planning, the missing document is current, the written ones stay done, apply and archive to come', () => {
    const artifacts = ALL_WRITTEN.map(a => (a.name === 'design' ? { ...a, isDone: false } : a))
    const change = { artifacts, phase: 'planning' } as Change
    expect(steps(change).map(s => `${s.name}:${s.state}`)).toEqual([
      'proposal:done',
      'specs:done',
      'design:current',
      'tasks:done',
      'apply:todo',
      'archive:todo',
    ])
  })

  test('ready to archive: apply done, archive current', () => {
    const change = { artifacts: ALL_WRITTEN, phase: 'ready' } as Change
    expect(steps(change).map(s => `${s.name}:${s.state}`)).toEqual([
      'proposal:done',
      'specs:done',
      'design:done',
      'tasks:done',
      'apply:done',
      'archive:current',
    ])
  })
})

describe('modules', () => {
  const base = '/repo'
  const paths = ['/repo', '/repo/packages/paiement', '/repo/packages/catalogue', '/repo/apps/web']
  /** The module the words open, where one is: what else they match is told by matchModule. */
  const resolveModule = (arg: string, paths: string[], base: string) => {
    const match = matchModule(arg, paths, base)
    return match.kind === 'found' ? match.path : undefined
  }

  test('names a module by its path under the repo, the repo itself by its folder', () => {
    expect(moduleName(base, '/repo/packages/paiement')).toBe('packages/paiement')
    expect(moduleName(base, '/repo')).toBe('repo')
  })

  test('/spec-manager <arg> finds a module by full name, last folder or part of it', () => {
    expect(resolveModule('packages/paiement', paths, base)).toBe('/repo/packages/paiement')
    expect(resolveModule('catalogue', paths, base)).toBe('/repo/packages/catalogue')
    expect(resolveModule('web/', paths, base)).toBe('/repo/apps/web')
    expect(resolveModule('paie', paths, base)).toBe('/repo/packages/paiement')
  })

  test('an exact name wins over one it starts, a fragment of several picks none', () => {
    const several = ['/repo/packages/pay-later', '/repo/packages/pay', '/repo/apps/payments']
    // "pay" is a module's whole name, and the start of the two others'
    expect(resolveModule('pay', several, base)).toBe('/repo/packages/pay')
    // A fragment in several names opens none: the command lists them instead
    expect(matchModule('ay', several, base)).toEqual({ kind: 'several', paths: several })
    expect(partialMatches('ay', several, base)).toEqual(several)
    // In one name only, it opens that one
    expect(resolveModule('ment', several, base)).toBe('/repo/apps/payments')
  })

  test('a top folder and a folder in it of the same name are told apart by names that open them', () => {
    const same = ['/work/app', '/work/app/app']
    expect(matchModule('app', same, '/work/app')).toEqual({ kind: 'several', paths: same })
    const names = namesOf('/work/app', same)
    expect(names).toEqual(['work/app', 'work/app/app'])
    expect(names.map(name => resolveModule(name, same, '/work/app'))).toEqual(same)
    expect(namesOf(base, paths)).toEqual(['repo', 'packages/paiement', 'packages/catalogue', 'apps/web'])
  })

  test('a name is found whatever its case', () => {
    expect(resolveModule('Paiement', paths, base)).toBe('/repo/packages/paiement')
    expect(resolveModule('PACKAGES/catalogue', paths, base)).toBe('/repo/packages/catalogue')
    expect(partialMatches('PAIE', paths, base)).toEqual(['/repo/packages/paiement'])
  })

  test('words that name several modules open none of them, whatever the order found', () => {
    const twins = ['/repo/aaa/cart', '/repo/services/cart']
    for (const found of [twins, [...twins].reverse()]) expect(matchModule('cart', found, base)).toEqual({ kind: 'several', paths: found })
    expect(matchModule('services/cart', twins, base)).toEqual({ kind: 'found', path: '/repo/services/cart', others: [] })
    // Told apart by their case alone: as typed, else none
    const cases = ['/repo/Services/cart', '/repo/services/cart']
    expect(matchModule('services/cart', cases, base)).toEqual({ kind: 'found', path: '/repo/services/cart', others: ['/repo/Services/cart'] })
    expect(matchModule('SERVICES/cart', cases, base)).toEqual({ kind: 'several', paths: cases })
  })

  test('a whole name opens its module, and tells of the others it ends', () => {
    expect(matchModule('cart', ['/repo/services/cart', '/repo/cart'], base)).toEqual({ kind: 'found', path: '/repo/cart', others: ['/repo/services/cart'] })
    expect(matchModule('cart', ['/repo/services/cart', '/repo/cart-old'], base)).toEqual({ kind: 'found', path: '/repo/services/cart', others: [] })
  })

  test('a module named "all" is picked by its path, the bare word being the overview\'s', () => {
    const withAll = ['/repo/packages/all', '/repo/packages/paiement']
    expect(resolveModule('all', withAll, base)).toBe('all')
    expect(resolveModule('packages/all', withAll, base)).toBe('/repo/packages/all')
  })

  test('"all" or nothing means the overview, an unknown name nothing', () => {
    expect(resolveModule('all', paths, base)).toBe('all')
    expect(resolveModule('  ', paths, base)).toBe('all')
    expect(matchModule('billing', paths, base)).toEqual({ kind: 'none' })
  })
})

describe('selection', () => {
  test('a single module is shown directly, even one that appeared after the overview was picked', () => {
    expect(effectiveSelection('all', ['/repo'])).toBe('/repo')
    expect(effectiveSelection(undefined, ['/repo'])).toBe('/repo')
    expect(effectiveSelection('/gone', ['/repo'])).toBe('/repo')
  })

  test('with several modules, keeps a known pick and falls back to the overview', () => {
    const paths = ['/repo/a', '/repo/b']
    expect(effectiveSelection('/repo/b', paths)).toBe('/repo/b')
    expect(effectiveSelection('all', paths)).toBe('all')
    expect(effectiveSelection('/gone', paths)).toBe('all')
  })
})

describe('skipped documents', () => {
  // openspec status for a change with skip_specs: true in its .openspec.yaml
  const status = {
    artifactPaths: {
      proposal: { existingOutputPaths: ['proposal.md'] },
      specs: { existingOutputPaths: [] },
      design: { existingOutputPaths: ['design.md'] },
      tasks: { existingOutputPaths: ['tasks.md'] },
    },
    artifacts: [
      { id: 'proposal', status: 'done' },
      { id: 'specs', status: 'skipped' },
      { id: 'design', status: 'done' },
      { id: 'tasks', status: 'done' },
    ],
  }

  test('a skipped document counts as done, so the plan is complete', () => {
    const artifacts = artifactsFrom(status)
    expect(artifacts.find(a => a.name === 'specs')).toEqual({ name: 'specs', isDone: true, isSkipped: true })
    expect(nextStep(artifacts, UNTOUCHED_COUNT, UNTOUCHED.open).phase).toBe('review')
    // On the stepper: done, marked skipped, and the current step is past it
    const stepper = steps({ artifacts, phase: 'review' } as Change)
    expect(stepper.find(s => s.name === 'specs')).toEqual({ name: 'specs', state: 'done', isSkipped: true })
    expect(stepper.find(s => s.state === 'current')?.name).toBe('apply')
  })

  test('without openspec status, the documents are read from the change folder', () => {
    const artifacts = artifactsFromFiles(['proposal.md', 'specs', '.openspec.yaml'], ['refunds'])
    expect(artifacts.map(a => [a.name, a.isDone])).toEqual([['proposal', true], ['specs', true], ['design', false], ['tasks', false]])
    const turn = nextStep(artifacts, { done: 0, total: 0 }, [])
    expect(turn.phase).toBe('planning')
    expect(turn.aiNext?.text).toBe('write design')
  })

  test('without openspec status, a folder holding every document is a plan to review', () => {
    const artifacts = artifactsFromFiles(['proposal.md', 'design.md', 'tasks.md', 'specs'], ['refunds'])
    expect(artifacts.every(a => a.isDone)).toBe(true)
    expect(nextStep(artifacts, UNTOUCHED_COUNT, UNTOUCHED.open).phase).toBe('review')
  })

  test('without a verdict from openspec, a document is done when its files exist', () => {
    const { artifacts: _, ...older } = status
    expect(artifactsFrom(older).find(a => a.name === 'specs')?.isDone).toBe(false)
    // ... and the documents whose files are there are done, none of them skipped
    expect(artifactsFrom(older).filter(a => a.isDone).map(a => a.name)).toEqual(['proposal', 'design', 'tasks'])
    expect(artifactsFrom(older).some(a => a.isSkipped)).toBe(false)
  })
})

describe('tasks.md variants', () => {
  test('an upper-case X, a star bullet and an indented task all count', () => {
    const { sections, open } = parseTasks('## 1. Mixed\n\n- [X] 1.1 Upper\n* [x] 1.2 Star\n  - [ ] 1.3 Indented\n')
    expect(sections[0]).toMatchObject({ done: 2, total: 3 })
    expect(open.map(t => t.id)).toEqual(['1.3'])
  })
})

describe('Windows line endings', () => {
  const crlf = (text: string) => text.replace(/\n/g, '\r\n')

  test('tasks.md in CRLF reads as in LF', () => {
    expect(parseTasks(crlf(TASKS))).toEqual(parseTasks(TASKS))
    expect(parseTasks(crlf(TASKS)).sections.length).toBe(2)
  })

  test('proposal, design and spec in CRLF read as in LF', () => {
    expect(whyLine(crlf('## Why\n\nFirst point. Second.\n\n## What Changes\n'))).toBe('First point.')
    expect(parseDesign(crlf('### D1. Layout\n\n## Open Questions\n\n- One?\n'))).toEqual({ decisions: ['D1 Layout'], openQuestions: ['One?'] })
    expect(specCounts(crlf('### Requirement: A\n#### Scenario: B\n'))).toEqual({ requirements: 1, scenarios: 1 })
  })
})

describe('spec paths from openspec', () => {
  test('a spec is named by its folders under the specs/ of its change', () => {
    const change = '/repo/specs/pay/openspec/changes/add-refunds'
    expect(specName(`${change}/specs/refunds/spec.md`, change)).toBe('refunds')
    expect(specName(`${change}/specs/billing/refunds/spec.md`, change)).toBe('billing/refunds')
    // A capability folder named `specs` is part of the name
    expect(specName(`${change}/specs/payments/specs/docs/spec.md`, change)).toBe('payments/specs/docs')
    expect(specName(`${change}/specs/auth/specs/spec.md`, change)).toBe('auth/specs')
  })

})

describe('tasks.md headings', () => {
  test('an unnumbered ## heading ends the numbered section before it', () => {
    const { sections, open } = parseTasks('## 1. Data\n\n- [x] 1.1 Table\n\n## Verification\n\n- [ ] Run it by hand\n\n## 2. Screens\n\n- [ ] 2.1 Button\n')
    expect(sections.map(s => [s.num, s.done, s.total])).toEqual([['1', 1, 1], ['2', 0, 1]])
    // Still a task to do, in no section
    expect(open.map(t => t.text)).toEqual(['Run it by hand', 'Button'])
  })
})

describe('openspec status without paths', () => {
  test('verdicts alone still list the documents', () => {
    const artifacts = artifactsFrom({ artifacts: [{ id: 'proposal', status: 'done' }, { id: 'design', status: 'ready' }] })
    expect(artifacts).toEqual([{ name: 'proposal', isDone: true }, { name: 'design', isDone: false }])
    expect(nextStep(artifacts, { done: 0, total: 0 }, []).phase).toBe('planning')
  })

  test('paths for some documents only: the verdicts keep the cycle in order', () => {
    const one = {
      artifacts: ['proposal', 'specs', 'design', 'tasks'].map(id => ({ id, status: id === 'design' ? 'ready' : 'done' })),
      artifactPaths: { proposal: { existingOutputPaths: ['proposal.md'] }, tasks: { existingOutputPaths: ['tasks.md'] } },
    }
    expect(artifactsFrom(one).map(a => a.name)).toEqual(['proposal', 'specs', 'design', 'tasks'])
    expect(nextStep(artifactsFrom(one), { done: 0, total: 0 }, []).aiNext?.text).toBe('write design')
  })

  // design.md is optional in spec-driven: /openspec-propose often writes none, and
  // openspec still calls it "ready". Once the documents apply needs are written, the
  // change is out of planning, and design shows as left out
  test('an optional document left unwritten does not hold a change in planning', () => {
    const noDesign = {
      artifacts: ['proposal', 'specs', 'design', 'tasks'].map(id => ({ id, status: id === 'design' ? 'ready' : 'done' })),
      applyRequires: ['tasks'],
    }
    const artifacts = artifactsFrom(noDesign)
    expect(artifacts.find(a => a.name === 'design')).toEqual({ name: 'design', isDone: true, isSkipped: true })
    expect(nextStep(artifacts, { done: 0, total: 2 }, []).phase).toBe('review')
    expect(nextStep(artifacts, { done: 1, total: 2 }, [{ id: '1.2', text: 'B' }])).toEqual({ phase: 'implementing', turn: 'ai', aiNext: { id: '1.2', text: 'B' } })
    expect(nextStep(artifacts, { done: 2, total: 2 }, []).phase).toBe('ready')
    // tasks.md not written yet: still planning, the next document awaited
    const early = { ...noDesign, artifacts: noDesign.artifacts.map(a => (a.id === 'tasks' ? { ...a, status: 'blocked' } : a)) }
    expect(nextStep(artifactsFrom(early), { done: 0, total: 0 }, []).aiNext?.text).toBe('write design')
  })

  test('the change folder alone: design.md left unwritten once tasks.md is, as in spec-driven', () => {
    expect(artifactsFromFiles(['proposal.md', 'tasks.md'], ['refunds']).find(a => a.name === 'design')).toEqual({ name: 'design', isDone: true, isSkipped: true })
    expect(artifactsFromFiles(['proposal.md'], ['refunds']).find(a => a.name === 'design')).toEqual({ name: 'design', isDone: false })
  })

  // OpenSpec still asks for the specs once tasks.md is written (its next step is
  // `openspec instructions specs`, and validate fails without one): not left out, unless
  // the change says skip_specs, which status reports as skipped
  test('specs left unwritten keep a change in planning; skip_specs leaves them out', () => {
    const paths = { proposal: { outputPath: 'proposal.md', existingOutputPaths: ['p'] }, specs: { outputPath: 'specs/**/*.md', existingOutputPaths: [] }, design: { outputPath: 'design.md', existingOutputPaths: [] }, tasks: { outputPath: 'tasks.md', existingOutputPaths: ['t'] } }
    const noSpecs = {
      artifacts: [{ id: 'proposal', status: 'done' }, { id: 'specs', status: 'ready' }, { id: 'design', status: 'ready' }, { id: 'tasks', status: 'done' }],
      artifactPaths: paths,
      applyRequires: ['tasks'],
    }
    const artifacts = artifactsFrom(noSpecs)
    expect(artifacts.find(a => a.name === 'specs')).toEqual({ name: 'specs', isDone: false })
    expect(nextStep(artifacts, { done: 0, total: 1 }, [{ id: '1.1', text: 'A' }])).toEqual({ phase: 'planning', turn: 'ai', aiNext: { id: '', text: 'write specs' } })
    // skip_specs: status says so, and the change moves on
    const skipped = artifactsFrom({ ...noSpecs, artifacts: noSpecs.artifacts.map(a => (a.id === 'specs' ? { ...a, status: 'skipped' } : a)) })
    expect(skipped.find(a => a.name === 'specs')).toEqual({ name: 'specs', isDone: true, isSkipped: true })
    expect(nextStep(skipped, { done: 0, total: 1 }, []).phase).toBe('review')
  })

  test('the change folder alone: specs left unwritten keep a change in planning', () => {
    const artifacts = artifactsFromFiles(['proposal.md', 'tasks.md'], [])
    expect(artifacts.find(a => a.name === 'specs')).toEqual({ name: 'specs', isDone: false })
    expect(nextStep(artifacts, { done: 0, total: 1 }, []).aiNext?.text).toBe('write specs')
  })

  test('neither paths nor verdicts: nothing, so the change folder is read instead', () => {
    expect(artifactsFrom({ changeName: 'x' })).toEqual([])
  })
})

describe('openspec missing or failing', () => {
  test('only a missing program is a PATH matter', () => {
    expect(isNotInstalled('spawn openspec ENOENT')).toBe(true)
    expect(isNotInstalled('spawn /home/me/.local/bin/openspec ENOENT')).toBe(true)
    // openspec ran and met a missing file: its own answer
    expect(isNotInstalled("ENOENT: no such file or directory, open 'openspec/config.yaml'")).toBe(false)
    expect(isNotInstalled('bash: openspec: command not found')).toBe(true)
    expect(isNotInstalled('sh: 1: openspec: not found')).toBe(true)
    expect(isNotInstalled("'openspec' is not recognized as an internal or external command")).toBe(true)
    // openspec's own answers, however they are worded
    expect(isNotInstalled('Change "add-refunds" not found')).toBe(false)
    expect(isNotInstalled('config.yaml not found in openspec/')).toBe(false)
  })
})

describe('file links', () => {
  test('an absolute path, as a file:// URL', () => {
    expect(fileUrl('/repo/openspec/changes/add-refunds/design.md')).toBe('file:///repo/openspec/changes/add-refunds/design.md')
  })
  test('spaces, accents, # and ? escaped; a Windows path gets its third slash', () => {
    expect(fileUrl('/repo/mes docs/écran#1?.md')).toBe('file:///repo/mes%20docs/%C3%A9cran%231%3F.md')
    expect(fileUrl('C:\\repo\\design.md')).toBe('file:///C:/repo/design.md')
    // Elsewhere a `\` is part of a name: the link stays on the file shown
    expect(fileUrl('/repo/pay\\api/tasks.md')).toBe('file:///repo/pay%5Capi/tasks.md')
    // A folder named with character references stays that name, never a way up
    expect(fileUrl('/repo/specs/&period;&period;&sol;x/spec.md')).toBe('file:///repo/specs/%26period;%26period;%26sol;x/spec.md')
  })
})

describe('markdown links', () => {
  test("words keep Markdown's marks as written", () => {
    expect(mdText('add_user_auth')).toBe('add\\_user\\_auth')
    expect(mdText('a]b*c')).toBe('a\\]b\\*c')
  })
  test("words keep Markdown's opening bracket and backslash as written", () => {
    expect(mdText('a[b\\c_d')).toBe('a\\[b\\\\c\\_d')
  })
  // A name the renderer would turn into a link by itself stays words: never a link out of
  // the pane to a site, an address or a URL the repository chose
  test('a name that reads as a site, an email or a URL is escaped out of being a link', () => {
    expect(mdText('www.example.com')).toBe('www\\.example\\.com')
    expect(mdText('me@example.org')).toBe('me\\@example\\.org')
    expect(mdText('https://example.com')).toBe('https\\:\\/\\/example\\.com')
    expect(mdText('~a~')).toBe('\\~a\\~')
    expect(mdText('add-refunds')).toBe('add\\-refunds')
  })
  // A folder name may hold line breaks and Markdown's block marks: drawn as one line of
  // words, it never starts a heading, a list, a table or a code block of its own
  test('a name with line breaks or block marks stays one line of words', () => {
    expect(mdText('a\nSpoofed\n===\n\n| a | b |')).toBe('a Spoofed \\=\\=\\= \\| a \\| b \\|')
    expect(mdText('- item')).toBe('\\- item')
    expect(mdText('    code')).toBe(' code')
    expect(mdText('!x &amp; y')).toBe('\\!x \\&amp\\; y')
    // Headings, quotes, other bullets and numbered items, code fences
    expect(mdText('# Title')).toBe('\\# Title')
    expect(mdText('> q')).toBe('\\> q')
    expect(mdText('+ x')).toBe('\\+ x')
    expect(mdText('1. x')).toBe('1\\. x')
    expect(mdText('1) x')).toBe('1\\) x')
    expect(mdText('```js')).toBe('\\`\\`\\`js')
    expect(mdText('~~~')).toBe('\\~\\~\\~')
    // Every line ending and a leading tab are one space
    expect(mdText('a\r\nb\rc')).toBe('a b c')
    expect(mdText('\tcode')).toBe(' code')
  })
  test("a file's URL keeps its escapes: only what fileUrl leaves, ( and ), is encoded", () => {
    expect(mdHref(fileUrl('/repo/mes docs/a(1).md'))).toBe('file:///repo/mes%20docs/a%281%29.md')
  })
  test('words cut with "…" past their room', () => {
    expect(clip('abcdef', 4)).toBe('abc…')
    expect(clip('abcd', 4)).toBe('abcd')
    // Counted in the columns drawn: an emoji takes two, and is kept whole or left out
    expect(clip('ab🙂cd', 5)).toBe('ab🙂…')
    expect(clip('ab🙂cd', 4)).toBe('ab…')
    expect(clip('ab🙂c', 5)).toBe('ab🙂c')
  })
  test("a target's parentheses and spaces encoded", () => {
    expect(mdHref('file:///repo/a(1) b.md')).toBe('file:///repo/a%281%29%20b.md')
  })
})

describe('what the pane may read', () => {
  const change = '/repo/pay/openspec/changes/add-refunds'

  test("a change's name is one folder, never a path", () => {
    for (const name of ['add-refunds', 'add refunds', 'v2.1-fix', '...x']) expect(isPlainName(name)).toBe(true)
    for (const name of ['', '.', '..', 'a/b', '../etc', 'a\\b', 'a\u0000b', 42, undefined, null]) expect(isPlainName(name)).toBe(false)
  })

  test('a name that could pass for another one is not clear', () => {
    const family = '\u{1F468}\u200D\u{1F469}'
    for (const name of ['add-refunds', 'add refunds', 'é', '\u0646\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645', family, '\u2764\uFE0F', `go ${family}`]) expect(isClearName(name)).toBe(true)
    for (const name of ['1\uFE0F\u20E3-step', '\u{1F680}', '\u652F\u4ED8', '\u652F\u3000\u4ED8', '\u0915\u094D\u200D\u0937']) expect(isClearName(name)).toBe(true)
    // Each draws as the same name without it, or with a plain space
    for (const name of ['\u652F\u200D\u4ED8', '\u05D0\u200D\u05D1', '\u{1F680}\uFE0F', '1\uFE0F', 'a\u00A0b', 'a\u2003b', 'a\u2800b', 'a\uFFF9b']) expect(isClearName(name)).toBe(false)
    const unseen = ['\u200B', '\u200C', '\u200D', '\u200E', '\u200F', '\u061C', '\u2060', '\uFEFF', '\u00AD', '\u3164', '\uFE0F']
    for (const one of unseen) for (const name of [`auth${one}`, `au${one}th`, one]) expect(isClearName(name)).toBe(false)
    for (const name of [' ', 'auth ', ' auth', 'auth\u2800', '\u2800', 'auth\u00A0', 'a/b', 'a\u202Eb']) expect(isClearName(name)).toBe(false)
  })

  test('a document is a .md file inside the change folder, without a way out of it', () => {
    for (const file of ['tasks.md', 'specs/refunds/spec.md', 'notes..md']) expect(isDocOf(`${change}/${file}`, change)).toBe(true)
    const outside = [
      '/etc/passwd',
      `${change}/tasks.txt`,
      `${change}/tasks.md.bak`,
      `${change}/../other/tasks.md`,
      `${change}/specs/../../../x.md`,
      `${change}/./tasks.md`,
      `${change}//tasks.md`,
      `${change}-other/tasks.md`,
      `${change}.md`,
      'openspec/changes/add-refunds/tasks.md',
    ]
    for (const file of outside) expect(isDocOf(file, change)).toBe(false)
  })
})
