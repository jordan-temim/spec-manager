import { describe, expect, test } from 'claude-code/testing'

import { ago, clip, columnsOf, keysOf, linkless } from './format'
import { parentOf } from './files'
import { pool } from './pool'

describe('last activity', () => {
  const now = Date.parse('2026-11-08T12:00:00Z')
  const before = (ms: number) => new Date(now - ms).toISOString()
  const MIN = 60000

  test('says how long ago, in the largest whole unit', () => {
    expect(ago(before(5 * MIN), now)).toBe('5m ago')
    expect(ago(before(3 * 60 * MIN), now)).toBe('3h ago')
    expect(ago(before(2 * 24 * 60 * MIN), now)).toBe('2d ago')
  })

  test('at the edges between units', () => {
    expect(ago(before(30000), now)).toBe('just now')
    expect(ago(before(59000), now)).toBe('just now')
    expect(ago(before(MIN), now)).toBe('1m ago')
    expect(ago(before(59 * MIN), now)).toBe('59m ago')
    expect(ago(before(60 * MIN), now)).toBe('1h ago')
    expect(ago(before(23 * 60 * MIN), now)).toBe('23h ago')
    expect(ago(before(24 * 60 * MIN), now)).toBe('1d ago')
  })

  test('between two units, the whole one below: never rounded up', () => {
    expect(ago(before(119000), now)).toBe('1m ago')
    expect(ago(before(90 * MIN), now)).toBe('1h ago')
    expect(ago(before(47 * 60 * MIN), now)).toBe('1d ago')
  })

  test('a date ahead of the clock is just now, never a negative time', () => {
    expect(ago(before(-3 * MIN), now)).toBe('just now')
  })

  test('nothing for a date that does not parse', () => {
    expect(ago('not a date', now)).toBe('')
    expect(ago('', now)).toBe('')
  })
})

describe('clip, its length', () => {
  test('a text of any length is cut the same, ending in one "…"', () => {
    const long = 'a'.repeat(100_000)
    expect(clip(long, 5)).toBe('aaaa…')
    expect(clip('abcde', 5)).toBe('abcde')
    expect(clip('abcdef', 5)).toBe('abcd…')
    expect(clip('', 3)).toBe('')
    expect(clip('ab', 0)).toBe('…')
  })
})

describe('clip', () => {
  const family = '👨‍👩‍👧'
  const flag = '🇫🇷'
  const thumb = '👍🏽'
  test('an emoji made of several, or an accent on its letter, is never split', () => {
    expect(clip(`ab${family}cd`, 5)).toBe(`ab${family}…`)
    expect(clip(`a${flag}bc`, 4)).toBe(`a${flag}…`)
    expect(clip(`${thumb}${thumb}${thumb}`, 3)).toBe(`${thumb}…`)
    // An accent written as its own code point stays on its letter
    expect(clip('e\u0301e\u0301e\u0301', 2)).toBe('e\u0301…')
    // As many as fit: left whole
    expect(clip(`ab${family}`, 4)).toBe(`ab${family}`)
  })
  test('counts the columns drawn: a flag, an emoji, a wide letter take two', () => {
    for (const wide of [flag, family, thumb, '🙂', '漢', '한']) expect(columnsOf(wide)).toBe(2)
    for (const narrow of ['a', 'é', 'e\u0301', '©', '-']) expect(columnsOf(narrow)).toBe(1)
    // Fifteen flags take thirty columns: cut in twenty, nine of them (eighteen) and the "…"
    const flags = flag.repeat(15)
    expect(clip(flags, 20)).toBe(`${flag.repeat(9)}…`)
    expect(clip(flag.repeat(10), 20)).toBe(flag.repeat(10))
    // A narrow character made an emoji by the selector U+FE0F is drawn two wide too
    const heart = '\u2764\uFE0F'
    const copyright = '\u00A9\uFE0F'
    const keycap = '1\uFE0F\u20E3'
    for (const wide of [heart, copyright, keycap]) expect(columnsOf(wide)).toBe(2)
    expect(columnsOf('\u2764')).toBe(1)
    // Right at the room: the heart's two columns end on it and stay, one column less cuts it
    expect(clip(`ab${heart}`, 4)).toBe(`ab${heart}`)
    expect(clip(`ab${heart}`, 3)).toBe('ab…')
    expect(clip(`ab${keycap}c`, 4)).toBe('ab…')
    // A wide character that would end past the room is left out whole
    expect(clip('ab漢', 3)).toBe('ab…')
    expect(clip('ab漢', 4)).toBe('ab漢')
  })

  // A surface draws them one after the other: counted as one, a name of them would wrap
  test('emoji joined into no known picture take the columns of each', () => {
    const chain = Array(10).fill('\u{1F680}').join('\u200D')
    expect(columnsOf(chain)).toBe(20)
    expect(clip(`${chain}ab`, 12)).toBe('…')
  })
})

describe('a folder name that makes no link', () => {
  // Each mark alone: what it guards must not hang on another mark being there too
  test('the marks of Markdown, of HTML and of a scheme are replaced wherever they stand', () => {
    for (const mark of '[]<>!:\\*~`') expect(linkless(`a${mark}b`)).toBe('a·b')
  })
  test('the full stop after www, whatever comes before it or hides in it', () => {
    for (const www of ['www', 'WWW', 'docs www', '(www', '支払いwww', 'awww', '_www_', 'w_w_w', 'ww\u200bw', 'www\u00ad\u2060']) expect(linkless(`${www}.a.b`)).toBe(`${www}·a.b`)
    for (const name of ['www', 'www/a.b', 'ww.a', 'www-a.b']) expect(linkless(name)).toBe(name)
  })
  test('the @ of an email or of a commit, not the one of a scope or a version', () => {
    expect(linkless('me@192.0.2.1')).toBe('me·192.0.2.1')
    expect(linkless('docs/me_@_192_.0.2.1')).toBe('docs/me_·_192_.0.2.1')
    expect(linkless('me\u200b@\u200b192.0.2.1')).toBe('me\u200b·\u200b192.0.2.1')
    expect(linkless('@me@192.0.2.1')).toBe('@me·192.0.2.1')
    expect(linkless('owner/repo@0123abc')).toBe('owner/repo·0123abc')
    expect(linkless('owner/repo@_0123abc_')).toBe('owner/repo·_0123abc_')
    for (const name of ['@acme/pay.v2', 'libs/@acme.corp/pay', 'icon@2x', 'react@18', 'pay @home.v2']) expect(linkless(name)).toBe(name)
  })
  test('the # of an issue, not the one of a language', () => {
    expect(linkless('owner/repo#12')).toBe('owner/repo·12')
    expect(linkless('owner/repo#_1_')).toBe('owner/repo·_1_')
    expect(linkless('owner/repo#\u200b1')).toBe('owner/repo·\u200b1')
    for (const name of ['c#', 'src/c#/pay', '#shared']) expect(linkless(name)).toBe(name)
  })
  test('the & of a character reference, not the one between words', () => {
    expect(linkless('www&period;a')).toBe('www·period;a')
    expect(linkless('www&#x2e;a')).toBe('www·#x2e;a')
    for (const name of ['R&D', 'a & b; c']) expect(linkless(name)).toBe(name)
  })
})

describe('the folder above', () => {
  test('goes up one folder, and ends in nothing above the top', () => {
    expect(parentOf('/repo/packages/pay')).toBe('/repo/packages')
    expect(parentOf('/repo')).toBe('')
    expect(parentOf('/')).toBe('')
    // A path with no slash has nothing above it: no letter cut off
    expect(parentOf('repo')).toBe('')
  })
  test('a walk up always ends, whatever the path', () => {
    for (const start of ['/a/b/c', '/', 'repo', 'C:\\repo\\pay', '/a/b/']) {
      // Bounded: a walk that never ends fails here at once instead of hanging the run
      let steps = 0
      for (let dir = start; dir !== '' && steps <= start.length; dir = parentOf(dir)) steps++
      expect(steps).toBeLessThanOrEqual(start.length)
    }
  })
})

describe('pool', () => {
  const later = async <T,>(value: T) => {
    await Promise.resolve()
    return value
  }
  test('a limit below one, or not a number, still runs every item, one at a time', async () => {
    for (const limit of [0, -2, Number.NaN, 0.5]) {
      let running = 0
      let most = 0
      const results = await pool([1, 2, 3], limit, async n => {
        most = Math.max(most, ++running)
        await later(n)
        running--
        return n * 10
      })
      expect(results).toEqual([10, 20, 30])
      expect(most).toBe(1)
    }
  })
  test('a limit of Infinity is no limit: every item runs at once', async () => {
    let running = 0
    let most = 0
    const results = await pool([1, 2, 3, 4, 5], Infinity, async n => {
      most = Math.max(most, ++running)
      await later(n)
      running--
      return n
    })
    expect(results).toEqual([1, 2, 3, 4, 5])
    expect(most).toBe(5)
  })
  test('once a run fails, no other starts: the caller has the error, nothing goes on behind it', async () => {
    const started: number[] = []
    const run = pool([1, 2, 3, 4, 5, 6], 2, async n => {
      started.push(n)
      await later(n)
      if (n === 1) throw new Error('openspec failed')
      return n
    })
    await expect(run).rejects.toThrow('openspec failed')
    for (let i = 0; i < 20; i++) await Promise.resolve()
    // The two first ones had started together; the next ones never do
    expect(started).toEqual([1, 2])
  })
  test('a failure is passed on only once the runs already under way have ended', async () => {
    let isSlowDone = false
    let release = () => {}
    const slow = new Promise<void>(resolve => (release = resolve))
    let isSettled = false
    const run = pool([1, 2], 2, async n => {
      if (n === 1) throw new Error('openspec failed')
      await slow
      isSlowDone = true
      return n
    }).catch(err => {
      isSettled = true
      return err
    })
    for (let i = 0; i < 20; i++) await Promise.resolve()
    // The second run is still under way: the caller has nothing yet
    expect(isSettled).toBe(false)
    release()
    expect(String(await run)).toContain('openspec failed')
    expect(isSlowDone).toBe(true)
  })
})

describe('pool, the error passed on', () => {
  test('is the first to happen, not the first worker\'s: a later one often follows from it', async () => {
    let release = () => {}
    const slow = new Promise<void>(resolve => (release = resolve))
    const run = pool([1, 2], 2, async n => {
      if (n === 2) throw new Error('openspec not found')
      // The first worker fails after the second, by the second's fault
      await slow
      throw new Error('no answer')
    }).catch(err => err)
    for (let i = 0; i < 20; i++) await Promise.resolve()
    release()
    expect(String(await run)).toContain('openspec not found')
  })
})

describe('keys of a list', () => {
  test('by what each item says: an item put first leaves the others\' keys as they were', () => {
    const before = keysOf('question', ['Partial refunds?', 'Which currency?'])
    const after = keysOf('question', ['Who signs off?', 'Partial refunds?', 'Which currency?'])
    expect(before).toEqual(['question:Partial refunds?', 'question:Which currency?'])
    expect(after.slice(1)).toEqual(before)
  })
  test('the same words twice still give two keys', () => {
    expect(keysOf('decision', ['D1 Cache', 'D1 Cache', 'D2 Store', 'D1 Cache'])).toEqual(['decision:D1 Cache', 'decision:D1 Cache#2', 'decision:D2 Store', 'decision:D1 Cache#3'])
  })
  test('an item whose words end in "#2" never takes the key of a repeat', () => {
    for (const items of [['a', 'a', 'a#2'], ['a#2', 'a', 'a'], ['a', 'a#2', 'a', 'a#2#2', 'a#2']]) {
      const keys = keysOf('q', items)
      expect(new Set(keys).size).toBe(items.length)
    }
    expect(keysOf('q', ['a', 'a', 'a#2'])).toEqual(['q:a', 'q:a#2', 'q:a#2#2'])
  })
})
