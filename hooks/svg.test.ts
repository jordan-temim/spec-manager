import { describe, expect, test } from 'claude-code/testing'

import { BAR_H, BAR_W, BLUE, BRAND_SVG, CLAY, DOT, DOT_GAP, GREEN, MUTED, TODO_FILL, TODO_STROKE, TURN_D, TURN_LINES, TURN_PACE, barSvg, dotsSvg, dotsWidth, stepperSvg, turnKeyframes, turnLines, turnSvg } from './svg'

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
  test('still: nothing in it moves', () => {
    expect(BRAND_SVG).toContain('>spec</tspan>')
    expect(BRAND_SVG).not.toContain('<style>')
    expect(BRAND_SVG).not.toContain('class=')
  })
})

describe('YOU and AI tags', () => {
  const arc = (svg: string) => /<circle class="spin [^"]+"[^>]*>/.exec(svg)?.[0] ?? ''
  test('a bead of the actor colour with the word in white, the loader on a ring of the same colour', () => {
    for (const [turn, color, word] of [['ai', CLAY, 'AI'], ['you', BLUE, 'YOU']] as const) {
      const svg = turnSvg(turn)
      expect(svg).toContain(`width="${TURN_D}" height="${TURN_D}"`)
      expect(svg).toMatch(new RegExp(`fill="#ffffff">${word}</text>`))
      expect(svg).toContain(`r="${TURN_D / 2 - 3.5}" fill="${color}"/>`)
      expect(arc(svg)).toContain(`stroke="${color}"`)
      // From noon, clockwise: the circle's outline turned back a quarter
      expect(arc(svg)).toContain(`transform="rotate(-90 ${TURN_D / 2} ${TURN_D / 2})"`)
    }
  })
  test('a line draws itself clockwise; its tail sets off before the loop closes and wipes it where they meet', () => {
    for (const { ahead, on } of turnLines('add-refunds')) {
      expect(ahead).toBeGreaterThanOrEqual(55)
      expect(ahead).toBeLessThanOrEqual(90)
      expect(on).toBeGreaterThan(20)
    }
    const { steps } = turnKeyframes('add-refunds')
    const head = (step: { tail: number; length: number }) => step.tail + step.length
    steps.forEach((step, i) => {
      // Never the whole outline, never a tail past its head
      expect(step.length).toBeGreaterThanOrEqual(0)
      expect(step.length).toBeLessThan(100)
      if (i === 0) return
      const before = steps[i - 1]!
      // Clockwise only, and the head never stops: one pace from the first point to the last
      expect(step.at).toBeGreaterThan(before.at)
      expect(step.tail).toBeGreaterThanOrEqual(before.tail)
      expect(Math.abs((head(step) - head(before)) / (step.at - before.at) - TURN_PACE)).toBeLessThan(0.5)
    })
    // Lines start where the tail met the head, nothing showing; the start creeps round
    const starts = steps.filter(step => step.length === 0)
    expect(starts.length).toBe(TURN_LINES + 1)
    expect(new Set(starts.slice(0, TURN_LINES).map(step => Math.round(step.tail % 100))).size).toBe(TURN_LINES)
    // The loop ends a whole number of turns on, where it started: it starts over unseen
    expect(Math.round(head(steps[steps.length - 1]!) * 100) % 10000).toBe(0)
  })
  test('the tail sets off from rest and gathers speed until it meets the head', () => {
    const { steps } = turnKeyframes('add-refunds')
    // The first chase: the points after the line is drawn
    const chase = steps.slice(1, 10)
    const speeds = chase.slice(1).map((step, i) => (step.tail - chase[i]!.tail) / (step.at - chase[i]!.at))
    speeds.slice(1).forEach((speed, i) => expect(speed).toBeGreaterThan(speeds[i]!))
    expect(speeds[0]!).toBeLessThan(TURN_PACE)
    expect(speeds[speeds.length - 1]!).toBeGreaterThan(TURN_PACE)
  })
  test('drawn in the outline: a dash and the rest of the outline as a gap, pulled clockwise, at an even pace', () => {
    const svg = turnSvg('ai', 'add-refunds')
    expect(arc(svg)).toContain('pathLength="100" stroke-dasharray="0 100"')
    const { seconds, steps, from } = turnKeyframes('ai:add-refunds')
    const second = steps[1]!
    expect(svg).toContain(`${((second.at / seconds) * 100).toFixed(3)}%{stroke-dashoffset:0;stroke-dasharray:${second.length} ${100 - second.length}}`)
    const name = /class="spin (t[0-9a-z]+)"/.exec(svg)?.[1]
    expect(svg).toContain(`@keyframes ${name}{0.000%{`)
    // Straight from point to point: no easing that would stop the head at each one
    expect(svg).toContain(`.${name}{animation:${name} ${seconds.toFixed(2)}s linear infinite;animation-delay:-${from.toFixed(2)}s}`)
    expect(svg).not.toContain('ease')
    expect(svg).toMatch(/<circle [^>]*stroke-opacity="0.25"\/>/)
  })
  test("each change its own pace, kept from one drawing to the next", () => {
    // The same change, the same source: the frame drawing it is never made anew
    expect(turnSvg('you', 'add-refunds')).toBe(turnSvg('you', 'add-refunds'))
    // Two changes, two paces
    expect(turnLines('you:add-refunds')).not.toEqual(turnLines('you:add-payouts'))
    expect(turnSvg('you', 'add-refunds')).not.toBe(turnSvg('you', 'add-payouts'))
    // Opened together, they start at different places in their loops
    expect(turnKeyframes('you:add-refunds').from).not.toBe(turnKeyframes('you:add-payouts').from)
    expect(turnKeyframes('you:add-refunds').from).toBeLessThan(turnKeyframes('you:add-refunds').seconds)
    // Each under its own name: drawn into one page, they would share their keyframes
    const name = (svg: string) => /class="spin (t[0-9a-z]+)"/.exec(svg)?.[1]
    expect(name(turnSvg('you', 'add-refunds'))).not.toBe(name(turnSvg('you', 'add-payouts')))
  })
  test('under reduced motion the arc is hidden, the track stays', () => {
    expect(turnSvg('you')).toContain('@media (prefers-reduced-motion: reduce){.spin{display:none}}')
  })
})
