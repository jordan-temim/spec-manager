// Reading OpenSpec's Markdown documents by their structure: tasks.md, proposal.md,
// design.md and the specs. Pure functions, no `$`.

import { printable } from './format'
import type { Section, Task } from '../types'

/** Windows line endings read as plain ones, so a line ending in `\r` still matches. */
export const normalizeNewlines = (text: string) => text.replace(/\r\n?/g, '\n')

/** Markdown emphasis and code marks, which the pane draws as plain words. */
const stripMarks = (text: string) => text.replace(/[`*]/g, '')

/** Repository files are untrusted, and the hooks run synchronously in a shared worker: a
 *  pattern made to backtrack on a long line would freeze the whole plugin. So a document is
 *  read up to its first 256 KiB (counted in characters), and in design.md a line longer
 *  than 2000 characters matches nothing: no decision, no question. tasks.md's lines are
 *  read whatever their length, as OpenSpec counts them: its patterns never backtrack. */
const MAX_DOCUMENT = 256 * 1024
const MAX_LINE = 2000

/** The part of a document that is read, with Windows line endings as plain ones. */
const readPart = (text: string) => normalizeNewlines(text.slice(0, MAX_DOCUMENT))
const isReadable = (line: string) => line.length <= MAX_LINE
/** Whether a document goes on past the part that is read. */
export const isCut = (text: string) => text.length > MAX_DOCUMENT

/** The text after the first match of `heading` and before the next one, as
 *  `text.split(heading)[1]` gives it; undefined with no match. `heading` matches no empty
 *  text and holds no group. Found with `exec`: a split over a pattern took the hooks'
 *  runtime some 100 ns a character, four times what a design's decisions take. */
function sectionAfter(text: string, heading: RegExp): string | undefined {
  const all = new RegExp(heading.source, `${heading.flags}g`)
  if (!all.exec(text)) return undefined
  const start = all.lastIndex
  const next = all.exec(text)
  return text.slice(start, next ? next.index : text.length)
}

/** The text before the first match of `heading`, as `text.split(heading)[0]` gives it. */
function sectionBefore(text: string, heading: RegExp): string {
  const first = heading.exec(text)
  return first ? text.slice(0, first.index) : text
}

/** A task line, read as OpenSpec reads it (TASK_LINE_PATTERN, utils/task-progress.js):
 *  a `-`, `*`, `+`, `1.` or `1)` bullet, then a box. An `x` in the box, either case, is
 *  done; anything else, `[ ]`, `[~]`, `[-]` or `[]`, is still to do. So each section's
 *  counts add up to the change's, which openspec gives. The box is OpenSpec's
 *  `\[(?:\s*([^\]\s]?)\s*\](?![([])|\s+\])`, written so that its two runs of spaces
 *  never share one: OpenSpec's tries every way of sharing the spaces of `- [`, 40k
 *  spaces and `x` between its two runs, which took seconds. */
const TASK_LINE = /^\s*(?:[-*+]|\d{1,9}[.)])\s*\[(?:\s*(?:([^\]\s])\s*)?\](?![([])|\s+\])\s*(.*)/

/** A numbered section of tasks.md, `## 1. Title`, read as `^##\s+(\d+)\.\s+(.+)$`: the
 *  title from its first word on (a line separator, U+2028, is a space a title cannot
 *  hold); a title of spaces alone gives an empty one, as that pattern does. */
const SECTION = /^##\s+(\d+)\.(?:\s+(\S.*)|\s+[^\S\u2028\u2029])$/

/** The numbered sections of tasks.md (`## 1. Title`) with their tasks, every unchecked
 *  task in order, and how many tasks are in no numbered section. */
export function parseTasks(markdown: string): { sections: Section[]; open: Task[]; outside: number } {
  const sections: Section[] = []
  const open: Task[] = []
  let outside = 0
  let section: Section | undefined
  for (const line of readPart(markdown).split('\n')) {
    const heading = line.match(SECTION)
    if (heading) {
      section = { num: heading[1]!, title: printable(stripMarks(heading[2] ?? '')).trim(), done: 0, total: 0, tasks: [] }
      sections.push(section)
      continue
    }
    // Any other `## ` heading (Notes, Verification) closes the numbered section: the boxes
    // below it belong to no section
    if (/^##\s/.test(line)) {
      section = undefined
      continue
    }
    const box = line.match(TASK_LINE)
    if (!box) continue
    const isDone = (box[1] ?? '').toLowerCase() === 'x'
    const { id, text } = splitTaskId(box[2]!.trim(), section?.num)
    if (section) {
      section.total++
      if (isDone) section.done++
      section.tasks.push({ id, text, isDone })
    } else outside++
    if (!isDone) open.push({ id, text })
  }
  return { sections: sections.filter(s => s.total > 0), open, outside }
}

/**
 * Splits `1.2 Do it`, `1.2. Do it` or `3. Do it` into its id and its text.
 * A bare number with no dot is part of the text ("3 retries at most"), and so is a
 * decimal that is not an id of the current section ("2.5 seconds" under section 1).
 */
function splitTaskId(line: string, sectionNum: string | undefined): Task {
  const [, candidate = '', after = line] = line.match(/^(\d+(?:\.\d+)+|\d+(?=\.))\.?\s+(.+)$/) ?? []
  const isId = candidate !== '' && (!candidate.includes('.') || !sectionNum || candidate.startsWith(`${sectionNum}.`))
  return { id: isId ? candidate : '', text: printable(stripMarks(isId ? after : line)).trim() }
}

/** Removes `<!-- -->` comments, each from its `<!--` to the first `-->` after it, in one
 *  pass: what is kept so far is checked again as it grows, so the `<!--` that taking
 *  `<!-- x -->` out of `<!<!-- x -->-- y -->` makes is found too, and no comment is left.
 *  A comment never closed is kept as it is. */
export function stripComments(text: string): string {
  const OPEN = '<!--'
  if (!text.includes(OPEN)) return text
  // What is kept, as character codes: taking a comment out only sets `length` back, so
  // each character is copied once however long the text kept before the comment
  const kept = new Uint16Array(text.length)
  let length = 0
  const keep = (from: number, to: number) => {
    for (let i = from; i < to; i++) kept[length++] = text.charCodeAt(i)
  }
  const keptEndsWith = (part: string) => {
    if (part.length > length) return false
    for (let i = 0; i < part.length; i++) if (kept[length - part.length + i] !== part.charCodeAt(i)) return false
    return true
  }
  let at = 0
  for (;;) {
    // A `<!--` whose first characters end what is kept, and whose last start the text left
    let open = -1
    for (let joined = 3; joined > 0 && open < 0; joined--) {
      if (keptEndsWith(OPEN.slice(0, joined)) && text.startsWith(OPEN.slice(joined), at)) {
        open = length - joined
        keep(at, at + OPEN.length - joined)
        at += OPEN.length - joined
      }
    }
    if (open < 0) {
      const next = text.indexOf(OPEN, at)
      if (next < 0) break
      open = length + next - at
      keep(at, next + OPEN.length)
      at = next + OPEN.length
    }
    const close = text.indexOf('-->', at)
    if (close < 0) break
    length = open
    at = close + '-->'.length
  }
  keep(at, text.length)
  // Back to a string, a slice at a time: spreading all of it at once would overflow the stack
  let out = ''
  for (let i = 0; i < length; i += 8192) out += String.fromCharCode(...kept.subarray(i, Math.min(i + 8192, length)))
  return out
}

/** The first sentence of the proposal's `## Why` section, without its Markdown marks. */
export function whyLine(proposal: string): string | undefined {
  // Only up to the next heading: an empty Why must not borrow the next section's text
  const why = sectionAfter(readPart(proposal), /^## Why\s*$/im)
  const section = why === undefined ? undefined : sectionBefore(why, /^#{1,2} /m)
  // The template's <!-- prompt --> comments are not part of the Why
  const lines = section === undefined ? [] : stripComments(section).split('\n')
  const QUOTE = /^\s*>\s?/
  // A quote's empty lines (`>` alone) are blank too: the Why starts at its first words
  const start = lines.findIndex(l => l.replace(QUOTE, '').trim() !== '' && !l.startsWith('#'))
  if (start < 0) return undefined
  // The whole first paragraph: a sentence wrapped at 80 columns goes on on the next line,
  // up to a blank line or the next bullet. In a quote, each line of it opens on `>`, the
  // first as the others: all have their `>` taken off, with or without a space after it
  const BULLET = /^\s*(?:[-*>]|\d+\.)\s+/
  const isQuote = QUOTE.test(lines[start]!)
  const unquote = (l: string) => (isQuote && QUOTE.test(l) ? l.replace(QUOTE, '') : l)
  const rest = lines.slice(start + 1).map(unquote)
  const end = rest.findIndex(l => l.trim() === '' || BULLET.test(l) || l.startsWith('#'))
  const paragraph = [unquote(lines[start]!), ...(end < 0 ? rest : rest.slice(0, end))]
  // The marks off first: "**important.** Then" must still end at its full stop
  const text = stripMarks(paragraph.map(l => l.trim()).join(' ').replace(BULLET, '')).trim()
  // A sentence ends where the next one starts with a capital, so "e.g. by card" goes on
  return printable(text.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý])/)[0] ?? '')
}

/** A bullet that only says there is no question: "None", "N/A", "Aucune pour l’instant",
 *  "Aucune question ouverte", "—". Either apostrophe. Anything longer counts as a
 *  question, with or without a question mark. */
export const NO_QUESTION =
  /^(?:(?:none|n\/a|nothing|aucune?(?: questions?(?: ouvertes?)?)?|néant|rien|no (?:open )?questions?|pas de questions?(?: ouvertes?)?)(?:\s+(?:yet|so far|for now|at this time|pour l['’]instant|pour le moment|à ce stade))?[.!]?|[-–—]+)$/i

/** A decision's heading: its title, after a number OpenSpec's guides give it or not
 *  (`### Decision 1: Title`, `### D1. Title`, `### D1: Title`, `### Title`). The number
 *  is kept as `D1`, so decisions numbered either way read alike. */
const DECISION = /^###\s+(?:(?:D|Decision\s*)(\d+)\s*[.:\-–—]\s*)?(\S(?:.*\S)?)/i
/** What may follow a title: spaces, or closing `#`s after a space. */
const AFTER_TITLE = /^(?:\s+#+)?\s*$/
/** A decision's number and its separator, the title not read yet. */
const NUMBER = /^###\s+(?:D|Decision\s*)(\d+)\s*[.:\-–—]/i
/** A space other than a line separator (U+2028, U+2029), which `.` does not take. */
const SPACE = /[^\S\u2028\u2029]/

type Decision = { num?: string; title: string }

/** A decision's number and title, or nothing for a line that is no decision heading:
 *  what `^###\s+(?:(?:D|Decision\s*)(\d+)\s*[.:\-–—]\s*)?(.+?)(?:\s+#+)?\s*$` gave,
 *  without its lazy title, which made the time grow with the square of the line. */
function readDecision(line: string): Decision | undefined {
  // No words after the number, or after `###`: that pattern took a space as the title,
  // so `### D1: ` is decision D1 and `###  ` a decision without words
  const number = line.match(NUMBER)
  const rest = number ? line.slice(number[0].length) : ''
  if (number && rest.trim() === '' && SPACE.test(rest)) return { num: number[1], title: '' }
  if (line.startsWith('###') && line.slice(3).trim() === '' && SPACE.test(line.slice(4))) return { title: '' }
  const heading = line.match(DECISION)
  const after = heading ? line.slice(heading[0].length) : ''
  if (!heading || !AFTER_TITLE.test(after)) return undefined
  // Closing `#`s go only after a space, as in Markdown: `### Support F# ##` reads
  // `Support F#`, `### Move to C#` keeps its `#`. When a closing run follows a line
  // separator, which no title crosses, the title keeps its own `#`s
  let title = heading[2]!
  let hashes = title.length
  while (title[hashes - 1] === '#') hashes--
  let words = hashes
  while (words > 0 && /\s/.test(title[words - 1]!)) words--
  if (!after.includes('#') && words > 0 && words < hashes && hashes < title.length) title = title.slice(0, words)
  return { num: heading[1], title }
}

/** Decision titles and the open questions of design.md. The decisions are the `###`
 *  headings of its `## Decisions` section, as OpenSpec's template has it; a design without
 *  that section has those numbered `### D1.` anywhere. `isPartial`: some may be missing,
 *  the document being cut or a heading or a bullet too long to be read. */
export function parseDesign(markdown: string): { decisions: string[]; openQuestions: string[]; isPartial?: true } {
  const design = readPart(markdown)
  const decisionsAll = sectionAfter(design, /^## Decisions\s*$/im)
  const decisionsSection = decisionsAll === undefined ? undefined : sectionBefore(decisionsAll, /^## /m)
  const decisions = (decisionsSection ?? design)
    .split('\n')
    .map(line => (isReadable(line) ? readDecision(line) : undefined))
    .filter((d): d is Decision => d !== undefined && (decisionsSection !== undefined || d.num !== undefined))
    .map(d => printable(stripMarks(`${d.num ? `D${d.num} ` : ''}${d.title}`)).trim())
  const section = sectionBefore(sectionAfter(design, /^## Open Questions\s*$/im) ?? '', /^## /m)
  // `[ \t]` rather than `\s`: a lone `-` must not take its text from the next line
  const bullets = section
    .split('\n')
    .filter(isReadable)
    .flatMap(line => [...line.matchAll(/^([ \t]*)(?:[-*]|\d+\.)[ \t]+(.+)$/gm)])
  // Only the outermost bullets are questions: those nested under one are its options
  const outer = Math.min(...bullets.map(m => m[1]!.length))
  const openQuestions = bullets
    .filter(m => m[1]!.length === outer)
    .map(m => printable(stripMarks(m[2]!)).trim())
    .filter(q => !NO_QUESTION.test(q))
  const isMissed = (text: string, start: RegExp) => text.split('\n').some(line => !isReadable(line) && start.test(line))
  const isPartial = isCut(markdown) || isMissed(decisionsSection ?? design, /^###\s/) || isMissed(section, /^[ \t]*(?:[-*]|\d+\.)[ \t]/)
  return { decisions, openQuestions, ...(isPartial ? { isPartial } : {}) }
}

/** Requirements and scenarios of a spec. Those under a delta spec's
 *  `## REMOVED Requirements` are taken away, not added: they are not counted. */
export function specCounts(markdown: string): { requirements: number; scenarios: number } {
  const spec = readPart(markdown).replace(/^## REMOVED Requirements\s*$[\s\S]*?(?=^## |(?![\s\S]))/im, '')
  return {
    requirements: (spec.match(/^### Requirement:/gm) ?? []).length,
    scenarios: (spec.match(/^#### Scenario:/gm) ?? []).length,
  }
}
