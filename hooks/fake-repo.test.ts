import { expect, test } from 'claude-code/testing'

import { commandOf } from './fake-repo.test.helpers'

// The fake openspec answers each run by what it is: the tests' answers for the changes
// never go to the specs, the archive, or a run the plugin does not make
test('the fake tells the four runs of the plugin apart, and no other passes for one', () => {
  expect(commandOf(['openspec', 'list', '--json'])).toBe('list')
  expect(commandOf(['openspec', 'list', '--specs', '--sort', 'name', '--json'])).toBe('specs')
  expect(commandOf(['openspec', 'list', '--archived', '--json'])).toBe('archived')
  expect(commandOf(['openspec', 'status', '--all', '--json'])).toBe('status')
  for (const argv of [
    ['openspec', 'show', 'add-refunds'],
    ['openspec', 'validate', '--specs'],
    ['openspec', 'archive', 'add-refunds'],
    ['openspec', 'status', '--specs'],
    ['openspec', 'list', '--specs', '--archived'],
    ['openspec'],
    // The plugin's own runs without --json: no JSON is asked, none is answered
    ['openspec', 'list'],
    ['openspec', 'list', '--specs', '--sort', 'name'],
    ['openspec', 'list', '--archived'],
    ['openspec', 'status', '--all'],
    // A flag too many
    ['openspec', 'list', '--json', '--long'],
    ['openspec', 'status', '--all', '--json', '--change', 'x'],
    // Arguments split wrong: the same words, but two of them in one argument
    ['openspec', 'list --json'],
    ['openspec', 'list', '--specs --sort', 'name', '--json'],
    ['openspec list --archived --json'],
    ['openspec', 'status', '--all --json'],
  ]) {
    expect(commandOf(argv)).toBe(undefined)
  }
})
