import { expect, test } from 'claude-code/testing'

import { dir, fakeRepo, file, mountPane, ran, runCommand, startSession } from './fake-repo.test.helpers'
import type { FakeTree, On, RunInit } from './fake-repo.test.helpers'

// Spec Manager reads OpenSpec files, runs openspec alone (never git), and nothing of the
// conversation. This test runs a whole session against a fake repository, records every
// call the plugin makes outside itself, and fails on anything beyond that.

const REPO = '/repo'
const MODULE = '/repo/packages/paiement'
const CHANGE = `${MODULE}/openspec/changes/add-refunds`

const DIRS: FakeTree = {
  '/repo': ['.git', 'packages'],
  '/repo/packages': ['paiement'],
  [MODULE]: ['openspec', 'src'],
  [CHANGE]: [file('proposal.md'), file('design.md'), file('tasks.md'), dir('specs')],
  [`${CHANGE}/specs`]: ['refunds'],
  [`${CHANGE}/specs/refunds`]: [file('spec.md')],
}
const EXISTING = new Set(['/repo/.git', `${MODULE}/openspec`])
const FILES: Record<string, string> = {
  [`${CHANGE}/proposal.md`]: '# Proposal\n\n## Why\n\nRefunds are manual. They take two days.\n',
  [`${CHANGE}/design.md`]: '## Decisions\n\n### D1. Provider API\n\n## Open Questions\n\n- Keep the order open?\n',
  [`${CHANGE}/tasks.md`]: '## 1. Data\n\n- [x] 1.1 Table\n- [ ] 1.2 Add the key\n',
  [`${CHANGE}/specs/refunds/spec.md`]: '### Requirement: Refund\n#### Scenario: Full\n',
}
const ARTIFACTS = {
  proposal: { existingOutputPaths: [`${CHANGE}/proposal.md`] },
  specs: { existingOutputPaths: [`${CHANGE}/specs/refunds/spec.md`] },
  design: { existingOutputPaths: [`${CHANGE}/design.md`] },
  tasks: { existingOutputPaths: [`${CHANGE}/tasks.md`] },
}

type Seen = { reads: string[]; lists: string[]; exists: string[]; started: { argv: string[]; init?: RunInit }[]; conversation: string[] }

// `cwd`: the session's folder, the repository top unless said
const session = (on: On, cwd = REPO) => {
  const exists: string[] = []
  const conversation: string[] = []
  const { clock, reads, lists, started } = fakeRepo(on, {
    cwd,
    tree: DIRS,
    exists: path => {
      exists.push(path)
      return EXISTING.has(path)
    },
    files: FILES,
    openspec: ({ command }) => {
      if (command === 'status') return ran({ changes: [{ changeName: 'add-refunds', artifactPaths: ARTIFACTS }] })
      if (command === 'specs') return ran({ specs: [] })
      if (command === 'archived') return ran({ changes: [] })
      return ran({ changes: [{ name: 'add-refunds', completedTasks: 1, totalTasks: 2, lastModified: '2026-10-15T10:00:00Z' }] })
    },
  })
  // The ways a plugin could reach the conversation, or send anything out: each is
  // recorded and refused, and the test fails if the plugin asks for any of them
  for (const event of ['session.messages', 'model.complete', 'model.fork', 'agent.spawn', 'http.fetch']) {
    on(event as any, () => {
      conversation.push(event)
      return { deny: 'not for Spec Manager' }
    })
  }
  const seen: Seen = { reads, lists, exists, started, conversation }
  return { seen, clock }
}

// What a session may have done: read the changes' OpenSpec documents, listed and tested
// folders of the repository, run openspec in listing mode with its telemetry off; nothing of
// the conversation
const expectOpenSpecOnly = (seen: Seen) => {
  // Nothing of the conversation, nothing sent out
  expect(seen.conversation).toEqual([])

  // Files read: the change's own OpenSpec documents, nothing else
  const doc = /^\/repo\/.+\/openspec\/changes\/[^/]+\/(proposal\.md|design\.md|tasks\.md|specs\/.+\/spec\.md)$/
  expect(seen.reads.length > 0).toBe(true)
  for (const path of seen.reads) expect(doc.test(path)).toBe(true)

  // Folders listed: inside the repository only, names and times, no file contents
  for (const path of seen.lists) expect(path === REPO || path.startsWith(`${REPO}/`)).toBe(true)

  // Paths tested: inside the repository only, and only whether a folder is a repository
  // top, holds openspec/, or has its changes/ or specs/ reached under another name
  for (const path of seen.exists) {
    expect(path.startsWith(`${REPO}/`)).toBe(true)
    expect(/\/(\.git|openspec|openspec\/changes|openspec\/specs)$/.test(path)).toBe(true)
  }

  // Commands: openspec in read-only listing mode, nothing else (git included)
  expect(seen.started.length > 0).toBe(true)
  seen.started.forEach(({ argv, init }) => {
    const [cmd, verb] = argv
    expect(cmd).toBe('openspec')
    expect(['list', 'status'].includes(verb ?? '')).toBe(true)
    expect(argv.includes('--json')).toBe(true)
    // Stopped if it hangs, after at most 15 seconds
    // A positive number: 0 or less would set no limit in many process APIs
    const timeout = init?.timeoutMs
    expect(typeof timeout === 'number' && timeout > 0 && timeout <= 15000).toBe(true)
    // Its telemetry off: nothing sent out through it
    expect(init?.env?.OPENSPEC_TELEMETRY).toBe('0')
    expect(init?.env?.DO_NOT_TRACK).toBe('1')
    // git refuses to run: no preset is downloaded
    expect(init?.env?.GIT_CONFIG_COUNT).toBe('no-download')
    expect(init?.env?.GIT_CONFIG_PARAMETERS).toBe('no-download')
  })
}

test('a whole session reads OpenSpec files and runs openspec only, and nothing of the conversation', async ($, on) => {
  const { seen, clock } = session(on)
  await startSession($, REPO)
  await clock.settle()
  // Before /spec-manager nothing at all: no folder listed, no file read, no openspec or git
  // run, however long the session waits
  await clock.advance(10 * 60000)
  await clock.settle()
  expect(seen).toEqual({ reads: [], lists: [], exists: [], started: [], conversation: [] })
  await runCommand($, 'paiement')
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await mountPane($, { surface })
    expect(await ui.find({ type: 'Text', text: /add-refunds/ })).toBeDefined()
    await ui.unmount()
  }
  // A few polls, the countdown ticking in between
  await clock.advance(35000)
  await clock.settle()

  expectOpenSpecOnly(seen)
})

test('a session started in a module looks at nothing until /spec-manager, then OpenSpec files and openspec only', async ($, on) => {
  const { seen, clock } = session(on, MODULE)
  await startSession($, MODULE)
  await clock.advance(10 * 60000)
  await clock.settle()
  // Its own openspec/ right there, and still nothing looked at
  expect(seen).toEqual({ reads: [], lists: [], exists: [], started: [], conversation: [] })
  await runCommand($)
  await clock.settle()
  // The way up from the session's folder stops at its module's openspec/: no folder above
  // it is asked for one. The module is listed first, then the search of the tree starts
  // from the top. The module's openspec/ is listed too, to see it is an OpenSpec root
  expect(seen.exists.filter(path => path.endsWith('/openspec'))).toEqual([`${MODULE}/openspec`])
  expect(seen.lists.slice(0, 3)).toEqual([MODULE, `${MODULE}/openspec`, REPO])
  // A few polls, the countdown ticking in between
  await clock.advance(35000)
  await clock.settle()
  expectOpenSpecOnly(seen)
})
