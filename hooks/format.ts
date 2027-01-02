// Words and links the pane writes: times, the footer, text cut to a width, and Markdown
// that stays plain text. Pure, no `$`.

import { SCAN_MAX_DIRS, VERSION } from './config'

/** "20:35:37" */
export const clock = (ms: number) => {
  const d = new Date(ms)
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':')
}

/** What the footer tells of the polling. */
export type PaneClock = {
  /** When the next check of the files is due. */
  nextPollAt: number
  /** When the files were last checked. */
  updatedAt: number
  /** The current time, as the pane's clock last moved. */
  now?: number
  /** The search for modules stopped early on a very large repository. */
  isCut: boolean
}

/** "updated at 20:35:37 · refresh in 2s", a note when the search stopped early, and the
 *  plugin's version. */
export const footer = ({ nextPollAt, updatedAt, now, isCut }: PaneClock) => {
  const left = now === undefined ? undefined : Math.max(0, Math.ceil((nextPollAt - now) / 1000))
  const countdown = left === undefined ? '' : ` · refresh in ${left}s`
  // Modules further down a repository too large to search whole may be missing
  const cut = isCut ? ` · search stopped after ${SCAN_MAX_DIRS} folders` : ''
  return `updated at ${clock(updatedAt)}${countdown}${cut} · v${VERSION}`
}

/** "5m ago"; empty for a date that does not parse. */
export const ago = (iso: string, now: number) => {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return ''
  const minutes = Math.max(0, Math.floor((now - at) / 60000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h ago`
  return `${Math.floor(minutes / (60 * 24))}d ago`
}

/** A key for each item by what it says, not by its place: an item put before it leaves
 *  its key as it was. The same words a second time take "#2", and so on, past any key
 *  already given: "a", "a", "a#2" give "a", "a#2", "a#2#2", never one key twice. */
export const keysOf = (prefix: string, items: string[]): string[] => {
  const given = new Set<string>()
  // The last number each item's words took: a key once given stays given, so the next
  // repeat goes on from there, not from #2 again (10k repeats took seconds)
  const taken = new Map<string, number>()
  return items.map(item => {
    let n = taken.get(item) ?? 1
    let key = n === 1 ? `${prefix}:${item}` : `${prefix}:${item}#${n}`
    while (given.has(key)) key = `${prefix}:${item}#${++n}`
    taken.set(item, n)
    given.add(key)
    return key
  })
}

/** "1 spec", "3 specs" */
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Made once: clip runs on every text the pane shows. Absent where the runtime has none */
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined

/** What a reader sees as one character, one at a time: a family or a flag emoji, an
 *  accent added to its letter. By code points where the runtime cannot tell. */
function* graphemes(text: string): Generator<string> {
  if (!segmenter) return yield* text
  for (const one of segmenter.segment(text)) yield one.segment
}

/** Characters a terminal draws two columns wide: emoji shown as pictures (a flag, a
 *  family, a skin tone), and the wide scripts of East Asia */
const WIDE =
  /\p{Emoji_Presentation}|\uFE0F|\p{Regional_Indicator}|[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]|[\u{20000}-\u{3FFFD}]/u

/** The columns one character takes: two for a wide one, one for any other */
export const columnsOf = (char: string) => (WIDE.test(char) ? 2 : 1)

/** Text cut to `max` columns, ending in "…". Each character as a reader sees it, never
 *  split (an emoji, an accent on its letter), and as wide as it is drawn: a flag takes
 *  two columns. A Markdown element wraps instead of truncating: this cuts first. The text
 *  is looked at only up to the cut, whatever its length. */
export const clip = (text: string, max: number) => {
  const head: string[] = []
  let width = 0
  // How many characters fit with the "…" after them, in `max - 1` columns
  let fits = 0
  for (const char of graphemes(text)) {
    width += columnsOf(char)
    head.push(char)
    if (width <= max - 1) fits = head.length
    if (width > max) return `${head.slice(0, fits).join('')}…`
  }
  return text
}

/** A file:// URL of an absolute path, Windows paths included. Characters a URL reads as
 *  its own (#, ?, %) are escaped. */
export const fileUrl = (path: string) => {
  const slashed = path.replace(/\\/g, '/')
  // `&` too: Markdown and HTML decode `&sol;` or `&period;` in a link back into `/` and
  // `.`, so a folder named with them would lead elsewhere than the file shown
  return `file://${slashed.startsWith('/') ? '' : '/'}${encodeURI(slashed).replace(/[?#&]/g, c => encodeURIComponent(c))}`
}

/** Text written into Markdown as plain words, on one line: `add_user_auth` stays as
 *  written, a name like `www.example.com` or an email never becomes a link, and no folder
 *  name makes a heading, a list or a table. Every ASCII punctuation mark is escaped, as
 *  Markdown allows, and any run of spaces or line breaks is one space. */
export const mdText = (text: string) => text.replace(/\s+/g, ' ').replace(/[!-/:-@[-`{-~]/g, c => `\\${c}`)

/** Escape sequences, taken out whole: a CSI (`ESC [`, a colour, or its 8-bit form), an
 *  OSC (`ESC ]`, a link or a title, ended by BEL or `ESC \`), and the short ones
 *  (`ESC ( B`, `ESC 7`). */
const ESCAPES = /\x1b\[[0-?]*[ -/]*[@-~]|\x9b[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[ -/]*[0-~]/g

/** Text from the repository made safe to draw: escape sequences (a coloured error from
 *  openspec) taken out, every other control character and the bidirectional overrides,
 *  which reorder what is drawn, turned into spaces. Line breaks and tabs stay. The pane
 *  refuses a whole drawing that holds a single control character. */
export const printable = (text: string) =>
  text.replace(ESCAPES, '').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ')

/** A Markdown link target with its parentheses and spaces encoded, so a path holding
 *  them stays one link. */
export const mdHref = (url: string) => url.replace(/[()\s]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
