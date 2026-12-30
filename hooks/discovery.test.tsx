import { expect, test } from 'claude-code/testing'

import { fakeRepo, runCommand } from './fake-repo.test.helpers'

// How the search for modules goes: a few folders listed at a time. (A search cut short is
// tested on its own, in discover.test.ts)

test('the search lists a few folders at a time, however deep the tree', async ($, on) => {
  // Two levels of ten: a limit per level would let ten times ten run at once
  const ten = Array.from({ length: 10 }, (_, i) => `d${i}`)
  // Every listing takes a turn, so that the ones started together overlap; how many run
  // at once is counted
  const inFlight = { now: 0, max: 0 }
  const { clock, lists } = fakeRepo(on, {
    tree: {
      '/repo': ['.git', 'a', 'big'],
      '/repo/a': ['openspec'],
      '/repo/big': ten,
      ...Object.fromEntries(ten.map(name => [`/repo/big/${name}`, ten])),
    },
    beforeList: async () => {
      inFlight.now++
      inFlight.max = Math.max(inFlight.max, inFlight.now)
      await Promise.resolve()
      inFlight.now--
    },
  })
  await runCommand($)
  await clock.settle()
  expect(lists.length).toBeGreaterThan(100)
  // Several at once, never more than four
  expect(inFlight.max).toBeGreaterThan(1)
  expect(inFlight.max).toBeLessThanOrEqual(4)
})
