import { describe, expect, test } from 'claude-code/testing'

import { BAR_H, BAR_W, BLUE, BRAND_S, CLAY, DOT, DOT_GAP, GREEN, MUTED, TODO_FILL, TODO_STROKE, barSvg, brandPhase, brandSvg, dotsSvg, dotsWidth, stepperSvg } from './svg'

describe('card dots', () => {
  const dots = (svg: string) => (svg.match(/<rect /g) ?? []).length

  test('one dot per step, whatever the schema gives', () => {
    expect(dots(dotsSvg(4, 6, CLAY))).toBe(6)
    expect(dots(dotsSvg(1, 3, CLAY))).toBe(3)
    // The current one filled with the actor's colour, at its place
    // Done before it in grey, to come after it outlined, neither in the actor's colour
    const [, done, current, upcoming] = dotsSvg(1, 3, CLAY).split('<rect ')
    expect(current).toContain(`fill="${CLAY}"`)
    expect(done).toContain(`fill="${MUTED}"`)
    expect(upcoming).toContain('fill="none"')
    expect(upcoming).toContain(`stroke="${TODO_STROKE}"`)
    expect(`${done}${upcoming}`).not.toContain(CLAY)
  })

  test('a current step outside the dots colours none of them', () => {
    // Past the last: all done, grey; before the first: all to come, outlined
    for (const svg of [dotsSvg(6, 6, CLAY), dotsSvg(-1, 3, CLAY)]) expect(svg).not.toContain(CLAY)
    for (const dot of dotsSvg(6, 6, CLAY).split('<rect ').slice(1)) expect(dot).toContain(`fill="${MUTED}"`)
    for (const dot of dotsSvg(-1, 3, CLAY).split('<rect ').slice(1)) {
      expect(dot).toContain('fill="none"')
      expect(dot).toContain(`stroke="${TODO_STROKE}"`)
    }
    expect(dots(dotsSvg(6, 6, CLAY))).toBe(6)
    expect(dots(dotsSvg(-1, 3, CLAY))).toBe(3)
  })

  test('the dots take their width from their number, never below zero', () => {
    expect(dotsWidth(6)).toBe(6 * DOT + 5 * DOT_GAP)
    expect(dotsWidth(0)).toBe(0)
    expect(dotsWidth(-1)).toBe(0)
  })
})

describe('bar', () => {
  test('its filled part stays within the bar, whatever the counts', () => {
    const filled = (svg: string) => svg.match(new RegExp(`<rect width="([-\\d.]+)" height="${BAR_H}" fill="${GREEN}"`))?.[1]
    expect(filled(barSvg({ done: -2, total: 4 }))).toBe('0.0')
    expect(filled(barSvg({ done: 9, total: 4 }))).toBe(BAR_W.toFixed(1))
    expect(filled(barSvg({ done: 2, total: 4 }))).toBe((BAR_W / 2).toFixed(1))
    // No task at all, or a total left out: an empty bar, never Infinity or NaN
    expect(filled(barSvg({ done: 0, total: 0 }))).toBe('0.0')
    expect(filled(barSvg({ done: 2, total: 0 }))).toBe('0.0')
    expect(filled(barSvg({ done: 2, total: Number.NaN }))).toBe('0.0')
    // A count openspec left out: an empty bar, never width="NaN"
    expect(filled(barSvg({ done: Number.NaN, total: 4 }))).toBe('0.0')
    expect(filled(barSvg({ done: undefined as unknown as number, total: 4 }))).toBe('0.0')
  })
})

describe('stepper', () => {
  test("only the current step takes the actor's colour; done ones grey, upcoming ones outlined", () => {
    const steps = [
      { name: 'proposal', state: 'done' as const },
      { name: 'apply', state: 'current' as const },
      { name: 'archive', state: 'todo' as const },
    ]
    const tabs = stepperSvg(steps, CLAY).split('<polygon ').slice(1)
    // The current step's clip path is a polygon too, in the defs before the tabs
    const [done, current, upcoming] = tabs.filter(tab => tab.includes(' fill='))
    expect(done).toContain(`fill="${MUTED}"`)
    expect(current).toContain(`fill="${CLAY}"`)
    expect(upcoming).toContain(`fill="${TODO_FILL}"`)
    expect(upcoming).toContain(`stroke="${TODO_STROKE}"`)
    expect(`${done}${upcoming}`).not.toContain(CLAY)
  })

  test('with no current step, or none at all, a plain SVG with no actor colour', () => {
    const done = stepperSvg([{ name: 'proposal', state: 'done' }, { name: 'archive', state: 'done' }], CLAY)
    const upcoming = stepperSvg([{ name: 'apply', state: 'todo' }, { name: 'archive', state: 'todo' }], CLAY)
    const empty = stepperSvg([], CLAY)
    for (const svg of [done, upcoming, empty, dotsSvg(0, 0, CLAY)]) {
      expect(svg.startsWith('<svg ')).toBe(true)
      expect(svg.endsWith('</svg>')).toBe(true)
      expect(svg).not.toContain(CLAY)
      // No shine without a current step, so nothing points at a clip path that is not there
      expect(svg).not.toContain('url(#cur')
    }
  })

  test('a step name is written into the SVG as text, not markup', () => {
    const svg = stepperSvg([{ name: 'a<b & c', state: 'current' }, { name: 'archive', state: 'todo' }], CLAY)
    expect(svg).toContain('a&lt;b &amp; c')
    expect(svg).not.toContain('a<b')
  })
})

describe('logo', () => {
  // The circle a class marks: the step that bumps
  const bumped = (svg: string, name: string) => new RegExp(`<circle class="${name}"[^>]*(fill|stroke)="([^"]+)"`).exec(svg)?.[2]
  test('at rest, nothing waiting: no dot, no bump, nothing that moves', () => {
    const svg = brandSvg()
    expect(svg).not.toContain('<style>')
    expect(svg).not.toContain('class=')
  })
  test("the AI's move: the dot runs to the terracotta, which bumps; the blue stays still", () => {
    const svg = brandSvg('ai')
    expect(bumped(svg, 'smai')).toBe(CLAY)
    expect(svg).not.toContain('class="smyou"')
    expect(svg).toContain('<circle class="smrun" cx="5"')
  })
  test('your move: the dot runs to the blue, which bumps; the terracotta stays still', () => {
    const svg = brandSvg('you')
    expect(bumped(svg, 'smyou')).toBe(BLUE)
    expect(svg).not.toContain('class="smai"')
  })
  test('both: the terracotta bumps first, then the blue', () => {
    const svg = brandSvg('both')
    const start = (name: string) => Number(new RegExp(`@keyframes ${name}\\{0%,(\\d+)%`).exec(svg)?.[1])
    expect(bumped(svg, 'smai')).toBe(CLAY)
    expect(bumped(svg, 'smyou')).toBe(BLUE)
    expect(start('smai')).toBeLessThan(start('smyou'))
  })
  test('drawn anew each second, the loop goes on where it was instead of starting over', () => {
    // Every moving part starts as far back into the loop as the clock is into it
    const delays = (svg: string) => svg.match(/animation-delay:-([\d.]+)s/g) ?? []
    expect(delays(brandSvg('both', 2_000))).toEqual(Array(3).fill('animation-delay:-2.00s'))
    expect(delays(brandSvg('ai', 1_000))).toEqual(Array(2).fill('animation-delay:-1.00s'))
    // One second later, one second further; past a whole loop, back near its start
    expect((brandPhase(3_000) - brandPhase(2_000)).toFixed(2)).toBe("1.00")
    expect(brandPhase(BRAND_S * 1000 + 250).toFixed(2)).toBe("0.25")
    // Without a clock, from the start; at rest, nothing to start anywhere
    expect(delays(brandSvg('both'))).toEqual([])
    expect(brandSvg(undefined, 2_000)).not.toContain('animation')
  })
  test('under reduced motion the dot is hidden and no step bumps', () => {
    expect(brandSvg('both')).toContain('@media (prefers-reduced-motion: reduce){.smrun{display:none}.smai,.smyou{animation:none}}')
  })
})
