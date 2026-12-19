// The YOU and AI tags on the desktop, drawn as SVG: a bead in the actor's colour and the
// loader that runs round it

import { BRAND_SANS, turnColor } from './svg'
import type { Turn } from '../types'

// The YOU and AI tags on the desktop: a bead of the actor's colour, as the logo's steps
// are, the word in white inside it, and round it a loader on a faint ring of the same
// colour, running clockwise from noon. Its head never stops: it goes round at one
// steady pace. Behind it the tail waits, so a line draws itself; before it closes the
// loop the tail sets off, gathering speed, and catches the head, wiping the line out;
// the head goes on and draws the next one from there. So the start creeps round the tag. How far the head gets before the tail sets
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
