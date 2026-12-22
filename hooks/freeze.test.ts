import { describe, expect, test } from 'claude-code/testing'

import { parseDesign, parseTasks, stripComments, whyLine } from './documents'
import { keysOf } from './format'
import { isNotInstalled } from './model'
import { runJson } from './openspec'

// Repository files are untrusted and the hooks run synchronously in a shared worker: text
// written so that a pattern backtracks must still be read at once, or the plugin freezes

/** A clock in milliseconds, as fine as the runtime has one. */
const now = typeof performance === 'object' && typeof performance.now === 'function' ? () => performance.now() : () => Date.now()

/** What `read` gives for `input`, and the milliseconds it took. `read` runs once before
 *  on `warmUp`, a small input of the same kind: compiling the patterns and the first,
 *  slower run of the code are not counted. */
const timed = <I, T>(read: (input: I) => T, input: I, warmUp: I): [T, number] => {
  read(warmUp)
  const start = now()
  const out = read(input)
  return [out, now() - start]
}

/** Each input below took the code before these fixes well over 10 s (from 13 s to
 *  more than 5 min); the fixed code takes a few milliseconds to a few hundred. The
 *  room between them is for a loaded machine or a pause of the garbage collector. */
const SLOW = 2000

/** The limits documents.ts states: longer lines are skipped, longer documents cut. */
const MAX_LINE = 2000
const MAX_DOCUMENT = 256 * 1024

/** `count` lines of `line`, as many as fit under the document cap. */
const filling = (line: string, count = Math.floor(MAX_DOCUMENT / (line.length + 1)) - 2) => Array(count).fill(line).join('\n')

/** `read` run `times` times over, as a refresh reads the documents of many changes:
 *  under the size caps, one document takes the code before the fixes a few hundred
 *  milliseconds, not seconds. */
const times =
  <I, T>(count: number, read: (input: I) => T) =>
  (input: I): T => {
    for (let i = 1; i < count; i++) read(input)
    return read(input)
  }

describe('text made to backtrack is read at once', () => {
  test('a box opened on 250k spaces and never closed', () => {
    const tasks = (spaces: number) => `## 1. Setup\n- [${' '.repeat(spaces)}x\n- [ ] 1.1 Real`
    const [{ open }, ms] = timed(parseTasks, tasks(250_000), tasks(100))
    expect(open.map(task => task.text)).toEqual(['Real'])
    expect(ms).toBeLessThan(SLOW)
  })

  test('boxes of 1990 spaces, line after line up to the size cap, in 100 documents', () => {
    const tasks = (lines?: number) => `## 1. Setup\n- [x] 1.1 Done\n${filling(`- [${' '.repeat(1990)}x`, lines)}\n`
    const [{ sections, open }, ms] = timed(times(100, parseTasks), tasks(), tasks(1))
    expect(sections.map(s => [s.done, s.total])).toEqual([[1, 1]])
    expect(open).toEqual([])
    expect(ms).toBeLessThan(SLOW)
  })

  test('section headings whose spaces end on a line separator, up to the size cap, in 100 documents', () => {
    const tasks = (lines?: number) => `${filling(`## 1.${' '.repeat(1990)} `, lines)}\n## 2. Real\n- [ ] 2.1 Task`
    const [{ sections }, ms] = timed(times(100, parseTasks), tasks(), tasks(1))
    expect(sections.map(s => s.title)).toEqual(['Real'])
    expect(ms).toBeLessThan(SLOW)
  })

  test('a decision heading of 200k characters', () => {
    const design = (spaces: number) => `## Decisions\n\n### a${' '.repeat(spaces)}b\n\n### D2. Real ##\n`
    const [{ decisions }, ms] = timed(parseDesign, design(200_000), design(100))
    expect(decisions).toEqual(['D2 Real'])
    expect(ms).toBeLessThan(SLOW)
  })

  test('decision headings of 1990 spaces between two words, up to the size cap, in 50 documents', () => {
    const heading = `### a${' '.repeat(1990)}b`
    const design = (lines?: number) => `## Decisions\n\n${filling(heading, lines)}\n`
    const [{ decisions }, ms] = timed(times(50, parseDesign), design(), design(1))
    expect(decisions.length).toBeGreaterThan(100)
    for (const decision of decisions) expect(decision).toBe(heading.slice(4))
    expect(ms).toBeLessThan(SLOW)
  })

  test('100k comments opened and never closed', () => {
    // Slow before the fix where each `<!--` searched the rest of the text for its end
    // (20k took Node 2 s); the runtime of these tests found that end at once
    const opened = (count: number) => '<!--'.repeat(count)
    const [kept, ms] = timed(stripComments, opened(100_000), opened(10))
    expect(kept).toBe(opened(100_000))
    const why = (count: number) => `## Why\n\n${opened(count)} Refunds are manual.\n`
    const [line, whyMs] = timed(whyLine, why(50_000), why(10))
    expect(line).toBe(`${opened(50_000)} Refunds are manual.`)
    expect(ms + whyMs).toBeLessThan(SLOW)
  })

  test('comments nested 60k deep, each made whole as the one inside it is taken out', () => {
    // `<!<!-- -->--x-->`: taking out `<!-- -->` joins `<!` and `--` into a new `<!--`.
    // Taken out one pass at a time, as before the fix, that made 60k passes
    const nested = (depth: number) => `${'<!'.repeat(depth)}<!-- -->${'--x-->'.repeat(depth)}Refunds`
    const [kept, ms] = timed(stripComments, nested(60_000), nested(10))
    expect(kept).toBe('Refunds')
    expect(ms).toBeLessThan(SLOW)
  })

  test('a long text then 30k empty comments', () => {
    // Each comment taken out cut back the text kept so far: Node copied it each time,
    // 16 s for 1 MiB of text before 30k `<!---->`
    const text = (length: number, count: number) => `${'a'.repeat(length)}${'<!---->'.repeat(count)}`
    const [kept, ms] = timed(stripComments, text(1 << 20, 30_000), text(100, 10))
    expect(kept).toBe('a'.repeat(1 << 20))
    // The same within the size cap: 128 KiB of a Why, then 18k comments
    const why = (length: number, count: number) => `## Why\n\n${text(length, count)}\n`
    const [line, whyMs] = timed(whyLine, why(128 * 1024, 18_000), why(100, 10))
    expect(line).toBe('a'.repeat(128 * 1024))
    expect(ms + whyMs).toBeLessThan(SLOW)
  })

  test('20k comments closed, each after the last', () => {
    const closed = (count: number) => '<!-- note -->a'.repeat(count)
    const [kept, ms] = timed(stripComments, closed(20_000), closed(10))
    expect(kept).toBe('a'.repeat(20_000))
    expect(ms).toBeLessThan(SLOW)
  })

  test('keys of 20k identical items', () => {
    const [keys, ms] = timed((items: string[]) => keysOf('q', items), Array(20_000).fill('a'), Array(10).fill('a'))
    expect(keys.slice(0, 3)).toEqual(['q:a', 'q:a#2', 'q:a#3'])
    expect(keys[19_999]).toBe('q:a#20000')
    expect(new Set(keys).size).toBe(20_000)
    expect(ms).toBeLessThan(SLOW)
  })
})

describe('keys of a list, as they were given before', () => {
  /** The keys as keysOf first gave them, one search from #2 per item. */
  const reference = (prefix: string, items: string[]) => {
    const given = new Set<string>()
    return items.map(item => {
      let key = `${prefix}:${item}`
      for (let n = 2; given.has(key); n++) key = `${prefix}:${item}#${n}`
      given.add(key)
      return key
    })
  }

  test('the same keys for lists whose words end in "#2", "#3", repeated or not', () => {
    const words = ['a', 'a#2', 'a#3', 'a#2#2', 'a#2#3', 'b', 'a#', '#2']
    // A fixed sequence, so a failure reads the same each run
    let seed = 7
    const next = () => (seed = (seed * 48271) % 2147483647)
    for (let round = 0; round < 500; round++) {
      const items = Array.from({ length: 1 + (next() % 12) }, () => words[next() % words.length]!)
      expect(keysOf('q', items)).toEqual(reference('q', items))
    }
  })
})

// openspec repeats values of the repository in its messages (a store name in config.yaml):
// the message of a failure is tested at each drawing of the pane, every second
describe("openspec's messages", () => {
  test('a failure message is cut to its beginning', async () => {
    const stderr = `Warning: store 'spawn ${'openspec'.repeat(25_000)}'\n`
    const error = await runJson(Promise.resolve({ exitCode: 1, stdout: '', stderr }), 'openspec list').catch((err: Error) => err.message)
    expect(String(error).length).toBeLessThanOrEqual(2001)
    expect(String(error)).toEndWith('…')
  })

  test('a long word after "spawn" is tested at once, and the real messages still match', () => {
    const long = `spawn ${'openspec'.repeat(60_000)}`
    const [answer, ms] = timed(isNotInstalled, long, long.slice(0, 1000))
    expect(answer).toBe(false)
    expect(ms).toBeLessThan(SLOW)
    expect(isNotInstalled(`spawn /x/${'openspec'.repeat(25_000)} ENOENT`)).toBe(true)
    expect(isNotInstalled('spawn openspec ENOENT')).toBe(true)
    expect(isNotInstalled('Error: spawn /home/me/.local/bin/OpenSpec ENOENT')).toBe(true)
    expect(isNotInstalled('spawn git ENOENT')).toBe(false)
  })
})

describe('limits on what is read', () => {
  // tasks.md is counted as OpenSpec counts it, every line whatever its length: a section's
  // totals add up to the change's
  test('a task line of any length is counted, and a heading of any length closes a section', () => {
    const task = (length: number) => `- [ ] ${'t'.repeat(length - 6)}`
    const { sections, open } = parseTasks(`## 1. Setup\n${task(MAX_LINE)}\n- [x] ${'t'.repeat(100_000)}\n${task(100_000)}\n`)
    expect(sections.map(s => [s.done, s.total])).toEqual([[1, 3]])
    expect(open.map(t => t.text.length)).toEqual([MAX_LINE - 6, 100_000 - 6])
    // A heading however long closes the numbered section: the task below it is in none
    const closed = parseTasks(`## 1. Setup\n- [ ] 1.1 In\n## ${'h'.repeat(100_000)}\n- [ ] Out\n`)
    expect(closed.sections.map(s => s.total)).toEqual([1])
    expect(closed.open.map(t => t.text)).toEqual(['In', 'Out'])
  })

  test(`in design.md, a line of up to ${MAX_LINE} characters is read, a longer one is skipped`, () => {

    const decision = (length: number) => `### ${'d'.repeat(length - 4)}`
    const { decisions } = parseDesign(`## Decisions\n\n${decision(MAX_LINE)}\n${decision(MAX_LINE + 1)}\n`)
    expect(decisions.map(d => d.length)).toEqual([MAX_LINE - 4])

    const question = (length: number) => `- ${'q'.repeat(length - 2)}`
    const { openQuestions } = parseDesign(`## Open Questions\n\n${question(MAX_LINE)}\n${question(MAX_LINE + 1)}\n`)
    expect(openQuestions.map(q => q.length)).toEqual([MAX_LINE - 2])
  })

  test('only the first 256 KiB of a document is read, however long it is', () => {
    const filler = `${'x'.repeat(99)}\n`.repeat(MAX_DOCUMENT / 100 + 1)
    const { open } = parseTasks(`## 1. Setup\n- [ ] 1.1 First\n${filler}- [ ] 1.2 Past the cap\n`)
    expect(open.map(t => t.id)).toEqual(['1.1'])
    const { decisions } = parseDesign(`## Decisions\n\n### First\n${filler}### Past the cap\n`)
    expect(decisions).toEqual(['First'])

    // 16 MiB of tasks: only the first 256 KiB of it is gone through
    const tasks = (count: number) => `## 1. Setup\n${'- [ ] 1.1 Task\n'.repeat(count)}`
    const huge = tasks(1_100_000)
    const [{ sections }, ms] = timed(parseTasks, huge, tasks(100))
    expect(sections[0]!.total).toBe(parseTasks(huge.slice(0, MAX_DOCUMENT)).sections[0]!.total)
    expect(sections[0]!.total).toBeLessThan(MAX_DOCUMENT / 15)
    expect(ms).toBeLessThan(SLOW)
  })
})
