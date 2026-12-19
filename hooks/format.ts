// Words and links the pane writes: times, the footer, text cut to a width, and Markdown
// that stays plain text. Pure, no `$`.

import { SCAN_MAX_DIRS } from './config'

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

/** "updated at 20:35:37 · refresh in 2s", and a note when the search stopped early. */
export const footer = ({ nextPollAt, updatedAt, now, isCut }: PaneClock) => {
  const left = now === undefined ? undefined : Math.max(0, Math.ceil((nextPollAt - now) / 1000))
  const countdown = left === undefined ? '' : ` · refresh in ${left}s`
  // Modules further down a repository too large to search whole may be missing
  const cut = isCut ? ` · search stopped after ${SCAN_MAX_DIRS} folders` : ''
  return `updated at ${clock(updatedAt)}${countdown}${cut}`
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

/** "1 spec", "3 specs" */
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Text cut to `max` characters, ending in "…". Counted by code points, so an emoji at
 *  the cut stays whole. A Markdown element wraps instead of truncating: this cuts first. */
export const clip = (text: string, max: number) => {
  const chars = [...text]
  return chars.length <= max ? text : `${chars.slice(0, Math.max(0, max - 1)).join('')}…`
}

/** A file:// URL of an absolute path, Windows paths included. Characters a URL reads as
 *  its own (#, ?, %) are escaped. */
export const fileUrl = (path: string) => {
  const slashed = path.replace(/\\/g, '/')
  return `file://${slashed.startsWith('/') ? '' : '/'}${encodeURI(slashed).replace(/[?#]/g, c => encodeURIComponent(c))}`
}

/** Text written into Markdown as plain words: `add_user_auth` stays as written, and a
 *  name like `www.example.com` or an email never becomes a link. */
export const mdText = (text: string) => text.replace(/[\\[\]*_`<>#.:@~]/g, c => `\\${c}`)

/** A Markdown link target with its parentheses and spaces encoded, so a path holding
 *  them stays one link. */
export const mdHref = (url: string) => url.replace(/[()\s]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
