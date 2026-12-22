import { expect, test } from 'claude-code/testing'

import { fakeRepo, runCommand } from './fake-repo.test.helpers'
import type { FakeTree } from './fake-repo.test.helpers'

// Modules 5 and 6 levels below the repository top: the first is found, the second is too deep
const DIRS: FakeTree = {
  '/repo': ['.git', 'services'],
  '/repo/services': ['billing', 'a'],
  '/repo/services/billing': ['openspec'],
  '/repo/services/a': ['b'],
  '/repo/services/a/b': ['c'],
  '/repo/services/a/b/c': ['level5', 'd'],
  '/repo/services/a/b/c/level5': ['openspec'],
  '/repo/services/a/b/c/d': ['level6'],
  '/repo/services/a/b/c/d/level6': ['openspec'],
}

test('finds modules up to 5 levels below the repository top, not deeper', async ($, on) => {
  fakeRepo(on, { tree: DIRS })
  expect((await runCommand($, 'level5')).text).toContain('services/a/b/c/level5')
  expect((await runCommand($, 'level6')).text).toContain('No OpenSpec module matches')
})
