import { expect, test } from 'claude-code/testing'

import { POLL_MS } from './config'
import { deferred, fakeRepo, mountPane, runCommand, startSession } from './fake-repo.test.helpers'
import type { On, TestEngine } from './fake-repo.test.helpers'

// The runner's real timers, which the engine's types leave out (their lib is es2023 alone)
declare function setTimeout(callback: (...args: unknown[]) => void, ms: number): number
declare function clearTimeout(timer: number | undefined): void

// What /spec-manager <module> answers: an ambiguous fragment, a module made since the last
// look, "all" with a single module
// `modules` is read at each call, so a test can add one mid-session; `beforeList` lets a
// test hold a listing where it wants
const fakeModules = (on: On, modules: string[], beforeList?: (path: string) => Promise<void> | void) =>
  fakeRepo(on, {
    tree: () => ({
      '/repo': ['.git', 'packages'],
      '/repo/packages': [...modules],
      ...Object.fromEntries(modules.map(m => [`/repo/packages/${m}`, ['openspec']])),
    }),
    beforeList,
  }).clock

// Waits for a point the plugin should reach, at most a second, its timer cleared after
const reach = async (point: Promise<void>, what: string) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const isThere = await Promise.race([point.then(() => true), new Promise<boolean>(resolve => (timer = setTimeout(() => resolve(false), 1000)))])
    expect(`${what}: ${isThere ? 'reached' : 'never reached'}`).toBe(`${what}: reached`)
  } finally {
    clearTimeout(timer)
  }
}
// What the pane shows, each told by what only it draws: 'overview' (its MODULES frame),
// a module by the name in its header, 'the only module' (a module's view with no header,
// as a repository of one module draws it). Anything else fails the test. (Every
// /spec-manager opens the pane, whatever it picks: what it shows is what changes)
const shownModule = async ($: TestEngine) => {
  const ui = await mountPane($)
  try {
    if (await ui.find({ type: 'Text', text: /^MODULES$/ })) return 'overview'
    const header = (await ui.find({ type: 'Text', text: /^packages\/\S+ · \d+ other modules?$/ }))?.text
    if (header) return header.split(' · ')[0]
    if (await ui.find({ type: 'Text', text: /^CHANGES$/ })) return 'the only module'
    throw new Error('the pane shows neither the overview nor a module')
  } finally {
    await ui.unmount()
  }
}
const run = async ($: TestEngine, args: string) => (await runCommand($, args)).text

test('a fragment in several module names opens none and lists them', async ($, on) => {
  const clock = fakeModules(on, ['payments', 'payroll', 'catalogue'])
  await run($, 'all')
  await clock.settle()
  expect(await run($, 'pay')).toBe('Several modules match "pay": packages/payments, packages/payroll')
  // Still the overview: no candidate opened
  expect(await shownModule($)).toBe('overview')
  expect(await run($, 'roll')).toBe('Showing packages/payroll.')
  expect(await shownModule($)).toBe('packages/payroll')
})

test('a module made since the last look is found by name at once', async ($, on) => {
  const modules = ['paiement', 'catalogue']
  const clock = fakeModules(on, modules)
  expect(await run($, 'paiement')).toBe('Showing packages/paiement.')
  // `openspec init` in a new folder half a minute on: the modules found are not due for
  // another search yet, the command looks again for this name
  modules.push('auth')
  await clock.advance(30000)
  expect(await run($, 'auth')).toBe('Showing packages/auth.')
})

test('a name in no module says so, and lists the modules there are', async ($, on) => {
  const clock = fakeModules(on, ['paiement', 'catalogue'])
  expect(await run($, 'catalogue')).toBe('Showing packages/catalogue.')
  await clock.settle()
  expect(await run($, 'billing')).toBe('No OpenSpec module matches "billing". Modules: packages/paiement, packages/catalogue')
  // The module open before stays open
  expect(await shownModule($)).toBe('packages/catalogue')
})

test('"all" with several modules shows the overview', async ($, on) => {
  fakeModules(on, ['paiement', 'catalogue'])
  expect(await run($, 'paiement')).toBe('Showing packages/paiement.')
  expect(await run($, 'all')).toBe('Showing every OpenSpec module.')
  expect(await shownModule($)).toBe('overview')
})

test('"all" with a single module says it shows that module', async ($, on) => {
  fakeModules(on, ['paiement'])
  expect(await run($, 'all')).toBe('Showing packages/paiement.')
  expect(await shownModule($)).toBe('the only module')
})

test('when the search itself fails, the command says why rather than "no match"', async ($, on) => {
  fakeRepo(on, { tree: {}, cwd: () => ({ deny: 'no working directory' }) })
  const answer = await run($, 'paiement')
  expect(answer).toContain('no working directory')
  expect(answer).not.toContain('No OpenSpec module matches')
  // Its error is the repository's or openspec's words: shown, never sent to the model
  const again = await runCommand($, 'paiement')
  expect(ownKeys(again)).toEqual(['isTextDisplayOnly', 'text'])
  expect(again.isTextDisplayOnly).toBe(true)
})

test('when nothing in the session\'s folder can be looked at, the command says why too', async ($, on) => {
  fakeRepo(on, {
    tree: {},
    exists: () => {
      throw new Error('EACCES')
    },
  })
  const answer = await runCommand($, 'paiement')
  expect(answer.text).toMatch(/^openspec: .*fs\.exists/)
  expect(answer.text).not.toContain('No OpenSpec module matches')
  expect(ownKeys(answer)).toEqual(['isTextDisplayOnly', 'text'])
  expect(answer.isTextDisplayOnly).toBe(true)
})

// /spec-manager auth while the 10-second poll is reading: that poll does not search the
// tree, so the command waits for it, then searches itself, and finds the module made since
test('a module made while a poll is under way is still found by name', async ($, on) => {
  const modules = ['paiement', 'catalogue']
  // Once armed, the poll's look at paiement's files holds until the test lets it go
  let isArmed = false
  const held = deferred()
  const released = deferred()
  const clock = fakeModules(on, modules, async path => {
    if (isArmed && path === '/repo/packages/paiement/openspec') {
      isArmed = false
      held.resolve()
      await released.promise
    }
  })

  await startSession($)
  // Nothing is read before /spec-manager: the command starts the pane and its polling
  await runCommand($)
  await clock.settle()
  // auth made, and the next poll caught mid-read
  modules.push('auth')
  isArmed = true
  const polling = clock.advance(POLL_MS)
  // The held poll is let go whatever happens, so a failure here reads as itself
  let answer: Promise<unknown> = Promise.resolve()
  try {
    await reach(held.promise, 'the poll held mid-read')
    let isAnswered = false
    answer = run($, 'auth').then(text => {
      isAnswered = true
      return text
    })
    // While the poll is held, the command waits for it: no answer, real time given
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(isAnswered).toBe(false)
  } finally {
    released.resolve()
  }
  // Both awaited together: a command that failed reads as this test's failure
  const [, text] = await Promise.all([polling, answer])
  expect(text).toBe('Showing packages/auth.')
})

test('a name that is a module\'s whole name opens it, even inside another\'s', async ($, on) => {
  fakeModules(on, ['pay', 'payments'])
  expect(await run($, 'pay')).toBe('Showing packages/pay.')
})

test('with no module in the repository, any name or "all" says there is none', async ($, on) => {
  fakeModules(on, [])
  expect(await run($, 'paiement')).toBe('No OpenSpec module in this repository (no openspec/ folder).')
  expect(await run($, 'all')).toBe('No OpenSpec module in this repository (no openspec/ folder).')
})

/** The fields the plugin's answer carries: the engine adds its own `ref` to each. */
const ownKeys = (answer: object) => Object.keys(answer).filter(key => key !== 'ref').sort()

// Module names and openspec's errors come from the repository: every answer of the command
// is for the person alone, none goes into a request to the model
test('every answer of /spec-manager is shown to the person, never sent to the model', async ($, on) => {
  const clock = fakeModules(on, ['payments', 'payroll'])
  for (const args of ['', 'all', 'payments', 'pay', 'nothing-here']) {
    const answer = await runCommand($, args)
    await clock.settle()
    // Exactly a text and the flag: a `context` or any other field could reach the model
    expect({ args, keys: ownKeys(answer), isTextDisplayOnly: answer.isTextDisplayOnly }).toEqual({ args, keys: ['isTextDisplayOnly', 'text'], isTextDisplayOnly: true })
  }
})

test('in a repository with no module, the answers are shown to the person alone too', async ($, on) => {
  const clock = fakeModules(on, [])
  for (const args of ['payments', 'all']) {
    const answer = await runCommand($, args)
    await clock.settle()
    expect(answer.text).toContain('No OpenSpec module')
    expect(ownKeys(answer)).toEqual(['isTextDisplayOnly', 'text'])
    expect(answer.isTextDisplayOnly).toBe(true)
  }
})

// Folder names come from the repository, and the host may draw an answer as Markdown or make
// links of the addresses it finds: none is to lead anywhere from a message that reads as the
// plugin's own. Each module here is given by its path from the repository top
const fakePaths = (on: On, paths: string[]) => {
  const tree: Record<string, string[]> = { '/repo': ['.git'] }
  for (const path of paths) {
    let parent = '/repo'
    for (const name of path.split('/')) {
      if (!tree[parent]!.includes(name)) tree[parent]!.push(name)
      parent = `${parent}/${name}`
      tree[parent] ??= []
    }
    tree[parent]!.push('openspec')
  }
  return fakeRepo(on, { tree })
}

/** Checks the three answers that name modules, for folders each given with how it shows:
 *  no match, several (`fragment` is in every name) and the one shown, asked for by its real
 *  name. */
const expectNamed = async ($: TestEngine, on: On, shown: Record<string, string>, fragment: string) => {
  fakePaths(on, Object.keys(shown))
  const list = Object.values(shown).join(', ')
  expect(await run($, 'nothing-here')).toBe(`No OpenSpec module matches "nothing-here". Modules: ${list}`)
  expect(await run($, fragment)).toBe(`Several modules match "${fragment}": ${list}`)
  for (const [name, asShown] of Object.entries(shown)) expect(await run($, name)).toBe(`Showing ${asShown}.`)
}

test('a folder named like a Markdown link makes no link in any answer', ($, on) =>
  expectNamed(
    $,
    on,
    {
      '[Update the openspec CLI](https:192.0.2.1)': '·Update the openspec CLI·(https·192.0.2.1)',
      // The same spread over nested folders
      'docs/[Update/the CLI](https:/192.0.2.1)': 'docs/·Update/the CLI·(https·/192.0.2.1)',
    },
    'update',
  ))

test('an image, a link definition, a tag or a link between brackets makes none either', ($, on) =>
  expectNamed(
    $,
    on,
    {
      '![docs](https:192.0.2.1)': '··docs·(https·192.0.2.1)',
      '[docs]: https:192.0.2.1': '·docs·· https·192.0.2.1',
      '<https:192.0.2.1?docs>': '·https·192.0.2.1?docs·',
      '<a href=https:192.0.2.1>docs<': '·a href=https·192.0.2.1·docs·',
    },
    'docs',
  ))

test('a folder named like a bare address makes no link in any answer', ($, on) =>
  expectNamed(
    $,
    on,
    {
      // Linked as it is, it reads www.claude.com and opens 192.0.2.1
      'www.claude.com@192.0.2.1': 'www·claude.com·192.0.2.1',
      'docs (www.192.0.2.1)': 'docs (www·192.0.2.1)',
      'docs/me@192.0.2.1': 'docs/me·192.0.2.1',
      'https:/192.0.2.1': 'https·/192.0.2.1',
    },
    '192',
  ))

test('an address written with a character reference makes no link in any answer', ($, on) =>
  expectNamed($, on, { 'www&#46;192.0.2.1': 'www··46;192.0.2.1', 'www&period;192.0.2.1': 'www·period;192.0.2.1' }, 'www'))

// "https:`", "`" and "claude.com:@192.0.2.1", nested, read https://claude.com:@192.0.2.1 once
// Markdown has drawn the marks away
for (const mark of ['`', '*', '_', '~']) {
  test(`an address split by "${mark}", which Markdown draws away, makes no link in any answer`, ($, on) => {
    // `_` stays, ordinary in a name: the address is broken beside it
    const [shown, stop] = mark === '_' ? ['_', '·'] : ['·', '.']
    return expectNamed(
      $,
      on,
      {
        [`https:${mark}/${mark}/claude.com:@192.0.2.1`]: `https·${shown}/${shown}/claude.com··192.0.2.1`,
        [`w${mark}w${mark}w.claude.com@192.0.2.1`]: `w${shown}w${shown}w${stop}claude.com·192.0.2.1`,
      },
      'claude',
    )
  })
}

test('folders named like a reference to a GitHub issue or commit make no link in any answer', ($, on) =>
  expectNamed(
    $,
    on,
    {
      'openspec-update/install#1': 'openspec-update/install·1',
      'openspec-update/cli@0123abc': 'openspec-update/cli·0123abc',
    },
    'openspec-update',
  ))

// What an answer shows of these can be typed back as it is
test('a name that forms no link is shown exactly as written in every answer', ($, on) => {
  const names = ['pay.v2', 'src/Acme.Billing', 'app (old)', 'c++', 'c#', "l'app", '@acme/pay', 'libs/@acme.corp/pay', 'R&D', 'icon@2x', 'add_user_auth', 'www', '🚀 launch', 'été', 'модуль', '支払い/モジュール', 'می\u200cخواهم']
  // Every name in one folder, whose name is the fragment they share
  return expectNamed($, on, Object.fromEntries(names.map(name => [`my.apps/${name}`, `my.apps/${name}`])), 'my.apps')
})

test('a scoped name at the repository top is shown as written too', ($, on) =>
  expectNamed($, on, { '@acme/pay': '@acme/pay', '@acme/pay.v2': '@acme/pay.v2' }, '@acme'))

test('a name in brackets stays readable, and is found by its real name or what is inside', async ($, on) => {
  fakePaths(on, ['app/[slug]', 'app/slugs'])
  expect(await run($, 'app/[slug]')).toBe('Showing app/·slug·.')
  expect(await run($, '[slug]')).toBe('Showing app/·slug·.')
  expect(await run($, 'slug')).toBe('Several modules match "slug": app/·slug·, app/slugs')
})

test('the argument is repeated as typed', async ($, on) => {
  fakePaths(on, ['@acme/pay.v2@192.0.2.1', '@acme/pay.v2@192.0.2.2'])
  const modules = '@acme/pay.v2·192.0.2.1, @acme/pay.v2·192.0.2.2'
  for (const typed of ['pay.v3', '[slug]', 'c#1', 'me@192.0.2.3', 'https://192.0.2.3']) {
    expect(await run($, typed)).toBe(`No OpenSpec module matches "${typed}". Modules: ${modules}`)
  }
  expect(await run($, 'pay.v2@192.0')).toBe(`Several modules match "pay.v2@192.0": ${modules}`)
})

test('an error keeps its punctuation', async ($, on) => {
  const error = "EACCES: permission denied, stat '/repo/.git' [errno 13]"
  fakeRepo(on, { tree: {}, cwd: () => ({ deny: error }) })
  const answer = await run($, 'pay')
  expect(answer).toMatch(/^The session's folder cannot be read: /)
  expect(answer).toContain(error)
})
