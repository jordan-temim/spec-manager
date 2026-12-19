// The palette and what the desktop draws as SVG: bars, step dots, the stepper, the wordmark

import type { StepState } from './model'
import type { Change, Progress, Turn } from '../types'

export const BAR_W = 60
export const BAR_H = 6
// Palette, shared with live-review: terracotta for the AI (Claude's colour), blue for you
// (as Claude's own design system splits them), meadow green for the spec: here the tasks
// checked off against it, in live-review a drift from it. A warm and a cool actor told
// apart at a glance, and a third hue far from both; mid tones, readable on both the light
// and the dark theme
export const CLAY = '#d97757' // the AI: Claude's terracotta
export const BLUE = '#378ADD' // you
export const GREEN = '#5fa83a' // the spec: progress bars, a card's frame under the pointer, "spec" in the logo
export const THREAD = '#b4b2a9' // the wordmark's thread between its steps
export const MUTED = '#8f8d86' // done steps, labels of upcoming steps: only the current step is coloured
export const WASH = '#88878010' // a light see-through grey behind frames and cards, on the desktop
export const TRACK = 'rgba(128,128,128,0.35)'
// Upcoming steps: a pale fill, and a dark grey outline that keeps them visible on a white pane
export const TODO_FILL = 'rgba(128,128,128,0.22)'
export const TODO_STROKE = '#6e6c66'
export const turnColor = (turn: Turn) => (turn === 'you' ? BLUE : CLAY)

// The stepper in dots, for a module's card, one per step (six with the spec-driven
// documents): done grey, current in the actor's colour, upcoming outlined
export const DOT = 8
export const DOT_GAP = 3
export const dotsWidth = (total: number) => Math.max(0, total * (DOT + DOT_GAP) - DOT_GAP)
export const dotsSvg = (current: number, total: number, currentFill: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${dotsWidth(total)}" height="${DOT}" viewBox="0 0 ${dotsWidth(total)} ${DOT}">` +
  Array.from({ length: total }, (_, i) => i)
    .map(i => {
      const x = i * (DOT + DOT_GAP)
      if (i < current) return `<rect x="${x}" width="${DOT}" height="${DOT}" rx="2" fill="${MUTED}"/>`
      if (i === current) return `<rect x="${x}" width="${DOT}" height="${DOT}" rx="2" fill="${currentFill}"/>`
      return `<rect x="${x + 0.5}" y="0.5" width="${DOT - 1}" height="${DOT - 1}" rx="2" fill="none" stroke="${TODO_STROKE}"/>`
    })
    .join('') +
  `</svg>`
export const BRAND_W = 176
export const BRAND_H = 28
export const BRAND_SANS = "system-ui,-apple-system,'Segoe UI','Inter','Noto Sans','DejaVu Sans',sans-serif"
// The wordmark: a fixed SVG, larger and heavier than text can be (an image cannot follow
// the theme, so its colours read on both). A change's life told in the pane's colours:
// a step done in grey, one the AI took in terracotta, the open one waiting on you in
// blue; then "spec" in the spec's green and "manager" in the neutral grey. It stays
// still: whose move it is turns on the YOU and AI tags
export const BRAND_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" width="${BRAND_W}" height="${BRAND_H}" viewBox="0 0 ${BRAND_W} ${BRAND_H}">` +
  // The thread stops at the open step's edge; the words in one text, spaced by the font
  `<line x1="5" y1="14" x2="31" y2="14" stroke="${THREAD}" stroke-width="2"/>` +
  `<circle cx="5" cy="14" r="4" fill="${MUTED}"/>` +
  `<circle cx="21" cy="14" r="4" fill="${CLAY}"/>` +
  `<circle cx="37" cy="14" r="5" fill="none" stroke="${BLUE}" stroke-width="2.4"/>` +
  `<text x="50" y="20" font-family="${BRAND_SANS}" font-size="18" letter-spacing="-0.3">` +
  `<tspan font-weight="800" fill="${GREEN}">spec</tspan><tspan dx="5" font-weight="500" fill="${MUTED}">manager</tspan></text></svg>`

// The YOU and AI tags on the desktop: a bead of the actor's colour, as the logo's steps
// are, the word in white inside it, and round it a loader on a faint ring of the same
// colour, running clockwise from noon. Its head
// never stops: it goes round at one steady pace. Behind it the tail waits, so a line
// draws itself; before it closes the loop the tail sets off, gathering speed, and
// catches the head, wiping the line out; the head goes on and draws the next one from
// there. So the start creeps round the tag. How far the head gets before the tail sets
// off, and how far it goes on, are drawn from a seed: the tag's change, so two tags
// never move together, nor start their loop at the same place, and each keeps its own
// source from one drawing of the pane to the next, the frame it is drawn in playing
// on. Still under reduced motion: the track alone
export const TURN_D = 28
// Lines in one loop of the animation; the head's pace, in hundredths of the outline a
// second (a turn in four seconds); points drawn along each chase
export const TURN_LINES = 7
export const TURN_PACE = 25
const CHASE_POINTS = 8
// A string to a number, then numbers from it (mulberry32): the same seed, the same lines
const seedOf = (text: string) => {
  let h = 2166136261
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return h >>> 0
}
const randomFrom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const hundredths = (n: number) => Math.round(n * 100) / 100
// Each line, in hundredths of the outline: how far the head goes before the tail sets
// off (55 to 90: never the whole loop), then how much further while the tail catches
// up (25 to 60). The head goes round a whole number of times in the loop, so the loop
// starts over where it ended. A line never goes round within 5 of a whole turn, or the
// next would start about where it did and the start would seem to stand still
export const TURN_CREEP = 5
const creeps = (ahead: number, on: number) => {
  const left = (ahead + on) % 100
  return left >= TURN_CREEP && left <= 100 - TURN_CREEP
}
export const turnLines = (seed: string) => {
  const random = randomFrom(seedOf(seed))
  const lines = Array.from({ length: TURN_LINES }, () => {
    const ahead = 55 + Math.round(random() * 35)
    const on = 25 + Math.round(random() * 20)
    // Past a whole turn by a hair: the chase cut short to leave the start some way on
    return { ahead, on: creeps(ahead, on) ? on : on - 2 * TURN_CREEP }
  })
  // What the loop lacks to a whole number of turns, added to the lines in turn: each
  // takes a hundredth, or leaps the few that would bring it within 5 of a whole turn.
  // A round in which none can take any more ends it
  let short = (100 - (lines.reduce((sum, { ahead, on }) => sum + ahead + on, 0) % 100)) % 100
  let isTaken = true
  while (short > 0 && isTaken) {
    isTaken = false
    for (const line of lines) {
      const step = [1, 2 * TURN_CREEP + 1].find(k => k <= short && line.on + k <= 60 && creeps(line.ahead, line.on + k))
      if (step === undefined || short === 0) continue
      line.on += step
      short -= step
      isTaken = true
    }
  }
  return lines
}
// Where the tail stands (the offset, pulled back) and how long the line is, over time,
// played in straight lines from one point to the next: the head at one pace, the tail
// still while the line draws, then speeding up (as the square of the time) until it
// meets the head. The pattern repeats every outline (a dash, then the rest of the
// outline as a gap), so a line that crosses the start of the outline shows on both sides
export const turnKeyframes = (seed: string) => {
  const random = randomFrom(seedOf(seed) ^ 0x9e3779b9)
  const steps: { at: number; tail: number; length: number }[] = [{ at: 0, tail: 0, length: 0 }]
  let at = 0
  let tail = 0
  for (const { ahead, on } of turnLines(seed)) {
    at += ahead / TURN_PACE
    steps.push({ at, tail, length: ahead })
    const chase = on / TURN_PACE
    for (let i = 1; i <= CHASE_POINTS; i++) {
      const s = i / CHASE_POINTS
      const head = tail + ahead + on * s
      const behind = tail + (ahead + on) * s * s
      steps.push({ at: at + chase * s, tail: hundredths(behind), length: hundredths(head - behind) })
    }
    at += chase
    tail = hundredths(tail + ahead + on)
  }
  // Where in its loop the tag starts, from the same seed: opened together, tags do not
  // start together
  return { seconds: at, steps, from: random() * at }
}
export const turnSvg = (turn: Turn, seed = '') => {
  const c = TURN_D / 2
  const color = turnColor(turn)
  // A circle's outline starts at three o'clock and runs clockwise: turned back a quarter,
  // it starts at noon
  const ring = `cx="${c}" cy="${c}" r="${c - 1.25}" fill="none" stroke="${color}" stroke-width="1.5" transform="rotate(-90 ${c} ${c})"`
  const { seconds, steps, from } = turnKeyframes(`${turn}:${seed}`)
  // Named after the seed: pictures drawn into one page share their keyframes and classes
  const name = `t${seedOf(`${turn}:${seed}`).toString(36)}`
  const frames = steps
    .map(({ at, tail, length }) => `${((at / seconds) * 100).toFixed(3)}%{stroke-dashoffset:${hundredths(-tail)};stroke-dasharray:${length} ${hundredths(100 - length)}}`)
    .join('')
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${TURN_D}" height="${TURN_D}" viewBox="0 0 ${TURN_D} ${TURN_D}">` +
    // A falling offset pulls the line along the ring clockwise. The loop ends where it
    // started, a whole number of turns on, so it starts over unseen
    `<style>@keyframes ${name}{${frames}}` +
    `.${name}{animation:${name} ${seconds.toFixed(2)}s linear infinite;animation-delay:-${from.toFixed(2)}s}` +
    `@media (prefers-reduced-motion: reduce){.spin{display:none}}</style>` +
    `<circle ${ring} stroke-opacity="0.25"/>` +
    `<circle class="spin ${name}" ${ring} pathLength="100" stroke-dasharray="0 100"/>` +
    `<circle cx="${c}" cy="${c}" r="${c - 3.5}" fill="${color}"/>` +
    // Three letters in the bead take a smaller size than two
    `<text x="${c}" y="${c}" text-anchor="middle" dominant-baseline="central" font-family="${BRAND_SANS}" ` +
    `font-size="${turn === 'you' ? 9 : 11}" font-weight="800" fill="#ffffff">${turn === 'you' ? 'YOU' : 'AI'}</text></svg>`
  )
}
// A step's number on the help page, white in a round of the colour of who takes it
export const NUMBER_D = 20
export const numberSvg = (n: number, fill: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${NUMBER_D}" height="${NUMBER_D}" viewBox="0 0 ${NUMBER_D} ${NUMBER_D}">` +
  `<circle cx="10" cy="10" r="10" fill="${fill}"/>` +
  `<text x="10" y="14" text-anchor="middle" font-family="${BRAND_SANS}" font-size="12" font-weight="700" fill="#ffffff">${n}</text></svg>`

// The current step in the colour of whoever takes it
export const actorColor = (change: Change) => turnColor(change.turn)

// Drawn in real pixels: the desktop pane's font gives text cells no fixed width
export const barSvg = ({ done, total }: Progress) => {
  // Within the bar, whatever counts openspec gives
  const ratio = done / total
  const fill = Number.isFinite(ratio) ? Math.min(BAR_W, Math.max(0, ratio * BAR_W)) : 0
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${BAR_W}" height="${BAR_H}" viewBox="0 0 ${BAR_W} ${BAR_H}">` +
    `<clipPath id="r"><rect width="${BAR_W}" height="${BAR_H}" rx="${BAR_H / 2}"/></clipPath>` +
    `<g clip-path="url(#r)"><rect width="${BAR_W}" height="${BAR_H}" fill="${TRACK}"/>` +
    `<rect width="${fill.toFixed(1)}" height="${BAR_H}" fill="${GREEN}"/></g></svg>`
  )
}

// A hairline the width of the pane: stretched by the slot, one pixel high
export const RULE_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="1" viewBox="0 0 2000 1" preserveAspectRatio="none">` +
  `<rect width="2000" height="1" fill="${TRACK}"/></svg>`

// Text written into an SVG: &, < and > would break the picture
export const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export const TAB_W = 70
export const TAB_H = 22
export const TAB_TIP = 8
// The current step has no fill of its own: it takes the colour of whoever holds it
export const TAB_STYLE: Record<StepState, { fill?: string; text: string; weight: number }> = {
  done: { fill: MUTED, text: '#ffffff', weight: 600 },
  current: { text: '#ffffff', weight: 700 },
  todo: { fill: TODO_FILL, text: MUTED, weight: 600 },
}

export const SHINE_W = 28
export const SHINE_S = 6

// Chevron tabs, each notched into the one before it. The current tab carries a light
// band sweeping left to right (CSS, off under reduced motion), drawn under the label
export const stepperWidth = (count: number) => count * (TAB_W + 2) + TAB_TIP

export const stepperSvg = (list: { name: string; state: StepState; isSkipped?: boolean }[], currentFill: string) => {
  const width = stepperWidth(list.length)
  let shine = ''
  const tabs = list.map((step, i) => {
    const x = i * (TAB_W + 2)
    const { text, weight } = TAB_STYLE[step.state]
    const fill = step.state === 'current' ? currentFill : TAB_STYLE[step.state].fill
    const notch = i === 0 ? `${x},${TAB_H / 2}` : `${x + TAB_TIP},${TAB_H / 2}`
    // Upcoming tabs are pale: a dark grey outline keeps them visible on a white pane.
    // Inset by half the stroke so the outline is not clipped at the edges
    const inset = step.state === 'todo' ? 0.5 : 0
    // The first tab's left edge is the picture's: inset too, or half its outline is cut
    const left = i === 0 ? x + inset : x
    const points = [
      `${left},${inset}`,
      `${x + TAB_W},${inset}`,
      `${x + TAB_W + TAB_TIP - inset},${TAB_H / 2}`,
      `${x + TAB_W},${TAB_H - inset}`,
      `${left},${TAB_H - inset}`,
      i === 0 ? `${left},${TAB_H / 2}` : notch,
    ]
    const outline = step.state === 'todo' ? ` stroke="${TODO_STROKE}" stroke-width="1"` : ''
    // A skipped document reads "– specs": passed, without a file
    const label = `${step.state === 'done' ? (step.isSkipped ? '– ' : '✓ ') : ''}${xml(step.name)}`
    if (step.state === 'current') {
      const from = x - SHINE_W
      const to = x + TAB_W + TAB_TIP
      shine +=
        // Names keyed by position: keyframes are global to a document holding several steppers
        `<style>@keyframes sweep${i}{0%{transform:translateX(${from}px)}70%,100%{transform:translateX(${to}px)}}` +
        `.shine${i}{animation:sweep${i} ${SHINE_S}s ease-in-out infinite}` +
        `@media (prefers-reduced-motion: reduce){.shine${i}{display:none}}</style>` +
        `<clipPath id="cur${i}"><polygon points="${points.join(' ')}"/></clipPath>`
    }
    const band =
      step.state === 'current'
        ? `<g clip-path="url(#cur${i})"><rect class="shine${i}" width="${SHINE_W}" height="${TAB_H}" fill="url(#glow)"/></g>`
        : ''
    return (
      `<polygon points="${points.join(' ')}" fill="${fill}"${outline}/>` +
      band +
      `<text x="${x + (TAB_W + TAB_TIP) / 2 + (i === 0 ? -2 : 2)}" y="${TAB_H / 2}" fill="${text}" font-weight="${weight}" ` +
      `font-size="12" font-family="system-ui, sans-serif" text-anchor="middle" dominant-baseline="central">${label}</text>`
    )
  })
  const glow =
    `<linearGradient id="glow" x1="0" x2="1" y1="0" y2="0">` +
    `<stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.5" stop-color="#fff" stop-opacity="0.45"/>` +
    `<stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${TAB_H}" viewBox="0 0 ${width} ${TAB_H}">` +
    `<defs>${glow}${shine}</defs>${tabs.join('')}</svg>`
  )
}
