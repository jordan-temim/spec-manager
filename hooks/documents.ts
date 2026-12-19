// Reading OpenSpec's Markdown documents by their structure: tasks.md, proposal.md,
// design.md and the specs. Pure functions, no `$`.

import type { Section, Task } from '../types'

/** Windows line endings read as plain ones, so a line ending in `\r` still matches. */
export const normalizeNewlines = (text: string) => text.replace(/\r\n?/g, '\n')

/** Markdown emphasis and code marks, which the pane draws as plain words. */
const stripMarks = (text: string) => text.replace(/[`*]/g, '')

/** The numbered sections of tasks.md (`## 1. Title`) with their tasks, and every
 *  unchecked task in order. */
export function parseTasks(markdown: string): { sections: Section[]; open: Task[] } {
  const sections: Section[] = []
  const open: Task[] = []
  let section: Section | undefined
  for (const line of normalizeNewlines(markdown).split('\n')) {
    const heading = line.match(/^##\s+(\d+)\.\s+(.+)$/)
    if (heading) {
      section = { num: heading[1]!, title: heading[2]!.trim(), done: 0, total: 0, tasks: [] }
      sections.push(section)
      continue
    }
    // Any other `## ` heading (Notes, Verification) closes the numbered section: the boxes
    // below it belong to no section
    if (/^##\s/.test(line)) {
      section = undefined
      continue
    }
    const box = line.match(/^\s*[-*] \[([ xX])\]\s+(.+)$/)
    if (!box) continue
    const isDone = box[1] !== ' '
    const { id, text } = splitTaskId(box[2]!, section?.num)
    if (section) {
      section.total++
      if (isDone) section.done++
      section.tasks.push({ id, text, isDone })
    }
    if (!isDone) open.push({ id, text })
  }
  return { sections: sections.filter(s => s.total > 0), open }
}

/**
 * Splits `1.2 Do it`, `1.2. Do it` or `3. Do it` into its id and its text.
 * A bare number with no dot is part of the text ("3 retries at most"), and so is a
 * decimal that is not an id of the current section ("2.5 seconds" under section 1).
 */
function splitTaskId(line: string, sectionNum: string | undefined): Task {
  const [, candidate = '', after = line] = line.match(/^(\d+(?:\.\d+)+|\d+(?=\.))\.?\s+(.+)$/) ?? []
  const isId = candidate !== '' && (!candidate.includes('.') || !sectionNum || candidate.startsWith(`${sectionNum}.`))
  return { id: isId ? candidate : '', text: stripMarks(isId ? after : line).trim() }
}

/** Removes `<!-- -->` comments, again until none is left: a single pass over
 *  `<!<!-- x -->-- y -->` would leave a comment made of what it took out. */
export function stripComments(text: string): string {
  let before: string
  let after = text
  do {
    before = after
    after = before.replace(/<!--[\s\S]*?-->/g, '')
  } while (after !== before)
  return after
}

/** The first sentence of the proposal's `## Why` section, without its Markdown marks. */
export function whyLine(proposal: string): string | undefined {
  // Only up to the next heading: an empty Why must not borrow the next section's text
  const section = normalizeNewlines(proposal).split(/^## Why\s*$/im)[1]?.split(/^#{1,2} /m)[0]
  // The template's <!-- prompt --> comments are not part of the Why
  const line = section === undefined ? undefined : stripComments(section).split('\n').find(l => l.trim() !== '' && !l.startsWith('#'))
  if (!line) return undefined
  const text = line.replace(/^\s*(?:[-*>]|\d+\.)\s+/, '').trim()
  // A sentence ends where the next one starts with a capital, so "e.g. by card" goes on
  return stripMarks(text.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý])/)[0] ?? '')
}

/** A bullet that only says there is no question: "None", "N/A", "Aucune pour l'instant",
 *  "—". Anything longer counts as a question, with or without a question mark. */
export const NO_QUESTION =
  /^(?:(?:none|n\/a|nothing|aucune?|néant|rien|no (?:open )?questions?|pas de questions?(?: ouvertes?)?)(?:\s+(?:yet|so far|for now|at this time|pour l'instant|pour le moment|à ce stade))?[.!]?|[-–—]+)$/i

/** Decision titles (`### D1. Title`) and the open questions of design.md. */
export function parseDesign(markdown: string): { decisions: string[]; openQuestions: string[] } {
  const design = normalizeNewlines(markdown)
  const decisions = [...design.matchAll(/^### (D\d+)\.\s+(.+)$/gm)].map(m => `${m[1]} ${stripMarks(m[2]!).trim()}`)
  const section = design.split(/^## Open Questions\s*$/im)[1]?.split(/^## /m)[0] ?? ''
  // `[ \t]` rather than `\s`: a lone `-` must not take its text from the next line
  const bullets = [...section.matchAll(/^([ \t]*)(?:[-*]|\d+\.)[ \t]+(.+)$/gm)]
  // Only the outermost bullets are questions: those nested under one are its options
  const outer = Math.min(...bullets.map(m => m[1]!.length))
  const openQuestions = bullets
    .filter(m => m[1]!.length === outer)
    .map(m => stripMarks(m[2]!).trim())
    .filter(q => !NO_QUESTION.test(q))
  return { decisions, openQuestions }
}

/** Requirements and scenarios of a spec. Those under a delta spec's
 *  `## REMOVED Requirements` are taken away, not added: they are not counted. */
export function specCounts(markdown: string): { requirements: number; scenarios: number } {
  const spec = normalizeNewlines(markdown).replace(/^## REMOVED Requirements\s*$[\s\S]*?(?=^## |(?![\s\S]))/im, '')
  return {
    requirements: (spec.match(/^### Requirement:/gm) ?? []).length,
    scenarios: (spec.match(/^#### Scenario:/gm) ?? []).length,
  }
}
