// The YOU and AI tags on the desktop, drawn as SVG: a bead in the actor's colour with the
// word inside, and a loader running round it.
//
// The loader runs clockwise from noon on a faint ring of the same colour. Its head goes
// round at a steady pace and draws a line behind it. Before the line closes the loop, the
// tail sets off, speeds up and catches the head, wiping the line out; the head then draws
// the next line from there, so the starting point creeps round the tag. How long each line
// gets is drawn from a seed (the change's name): two tags never move in step, and each
// keeps its rhythm from one drawing of the pane to the next. Under reduced motion only the
// ring is drawn.

import { BRAND_SANS, turnColor } from './svg'
import type { Turn } from '../types'

/** The bead's diameter, in pixels. */
export const TURN_D = 28
/** Lines drawn in one loop of the animation, before it starts over. */
export const TURN_LINES = 7
/** The head's pace, in hundredths of the ring per second: one turn in four seconds. */
export const TURN_PACE = 25
/** Keyframes along each chase of the tail, which speeds up. */
const CHASE_POINTS = 8

// A seed string hashed to a number (FNV-1a), then a stream of numbers from it
// (mulberry32): the same seed always gives the same lines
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
/** A line never ends within this many hundredths of a whole turn from where it started:
 *  the next would start at about the same place, and the start would seem to stand still. */
export const TURN_CREEP = 5
const creeps = (ahead: number, on: number) => {
  const left = (ahead + on) % 100
  return left >= TURN_CREEP && left <= 100 - TURN_CREEP
}
/**
 * The lines of one loop, in hundredths of the ring: `ahead`, how far the head goes before
 * the tail sets off (55 to 90, never the whole ring), and `on`, how much further it goes
 * while the tail catches up (25 to 60). Over the loop the head goes round a whole number
 * of times, so the animation starts over where it ended.
 */
export const turnLines = (seed: string) => {
  const random = randomFrom(seedOf(seed))
  const lines = Array.from({ length: TURN_LINES }, () => {
    const ahead = 55 + Math.round(random() * 35)
    const on = 25 + Math.round(random() * 20)
    // Too close to a whole turn: the chase is cut short so the start moves on
    return { ahead, on: creeps(ahead, on) ? on : on - 2 * TURN_CREEP }
  })
  // Spread what the loop lacks to a whole number of turns over the lines: each takes a
  // hundredth, or jumps past the values that would end it too close to a whole turn.
  // Stops when a round finds no line that can take more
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
/**
 * The animation's keyframes: where the tail stands and how long the line is, over time.
 * The tail stands still while the head draws, then speeds up (as the square of the time)
 * until it meets the head. Played linearly from one keyframe to the next.
 * `from` is where in the loop the tag starts, so tags opened together do not move together.
 */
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
  return { seconds: at, steps, from: random() * at }
}
export const turnSvg = (turn: Turn, seed = '') => {
  const c = TURN_D / 2
  const color = turnColor(turn)
  // A circle's outline starts at three o'clock: turned back a quarter, it starts at noon
  const ring = `cx="${c}" cy="${c}" r="${c - 1.25}" fill="none" stroke="${color}" stroke-width="1.5" transform="rotate(-90 ${c} ${c})"`
  const { seconds, steps, from } = turnKeyframes(`${turn}:${seed}`)
  // Keyframes and classes are shared by every picture of the page: each tag names its own
  // after its seed, and every rule, the reduced-motion one included, targets only that name
  const name = `t${seedOf(`${turn}:${seed}`).toString(36)}`
  const frames = steps
    .map(({ at, tail, length }) => `${((at / seconds) * 100).toFixed(3)}%{stroke-dashoffset:${hundredths(-tail)};stroke-dasharray:${length} ${hundredths(100 - length)}}`)
    .join('')
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${TURN_D}" height="${TURN_D}" viewBox="0 0 ${TURN_D} ${TURN_D}">` +
    // A falling dash offset moves the line clockwise along the ring
    `<style>@keyframes ${name}{${frames}}` +
    `.${name}{animation:${name} ${seconds.toFixed(2)}s linear infinite;animation-delay:-${from.toFixed(2)}s}` +
    `@media (prefers-reduced-motion: reduce){.${name}{display:none}}</style>` +
    `<circle ${ring} stroke-opacity="0.25"/>` +
    `<circle class="${name}" ${ring} pathLength="100" stroke-dasharray="0 100"/>` +
    `<circle cx="${c}" cy="${c}" r="${c - 3.5}" fill="${color}"/>` +
    // "YOU" takes a smaller size than "AI": room is left between its letters and the edge
    `<text x="${c}" y="${c}" text-anchor="middle" dominant-baseline="central" font-family="${BRAND_SANS}" ` +
    `font-size="${turn === 'you' ? 8 : 11}" font-weight="800" fill="#ffffff">${turn === 'you' ? 'YOU' : 'AI'}</text></svg>`
  )
}
