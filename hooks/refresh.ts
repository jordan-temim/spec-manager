// Keeping the view up to date: the polling while the pane is up, which module is shown,
// which modules are read again, and the clock the footer counts down with.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { AT_ONCE, DISCOVER_EVERY_MS, PANE, POLL_MS, RETRY_FAILED_MS } from './config'
import { discover, openspecAppeared, signature } from './discover'
import { isSamePlace, isSameSearch, isSameTyping, repoTopOf, sessionFolder, slashed } from './files'
import { oneLine } from './format'
import { ALL, effectiveSelection, summarizeModules } from './model'
import { NEEDS_PRESETS } from './openspec'
import { pool } from './pool'
import { readModule } from './read'
import type { ReadDepth } from './read'
import { followPane, forgetModule, isKept, isPaneOf, stopReading, stopTimers } from './session'
import type { Discovery, Session } from './session'
import type { ModuleData, TypedPlace, View } from '../types'

export const view = atom({ plugin: 'spec-manager', key: 'view' } as const, { modules: [] } as View)

const ignore = () => undefined

/** The pane as the engine lists it; undefined on a host that cannot tell. */
async function paneNow($: EngineInterface) {
  const panes = await $.ui.panes().catch(() => undefined)
  return panes && { pane: panes.find(pane => pane.id === PANE) }
}

/** Whether the pane is up, by the engine's record, which outlives a reload: `drawn`, or
 *  `waiting` for a surface to draw it (none attached). `otherwise` on a host that cannot
 *  tell. */
export async function paneOpen($: EngineInterface, otherwise: boolean): Promise<'drawn' | 'waiting' | undefined> {
  const now = await paneNow($)
  if (!now) return otherwise ? 'drawn' : undefined
  if (!now.pane) return undefined
  return now.pane.isPlaced === false ? 'waiting' : 'drawn'
}

/** Keeps the folder the session started in, for a command typed where its folder cannot be
 *  read (openHere). A reload starts again wherever the session is by then: in another
 *  folder, it has moved, and where it started tells nothing any more. */
export async function keepStart($: EngineInterface, cwd: string): Promise<void> {
  if (cwd === '') return
  const folder = slashed(cwd)
  await update($, view, old => ((old.startedIn ?? folder) === folder ? { ...old, startedIn: folder } : { ...old, ...MOVED }))
}
const MOVED = { startedIn: '', presumed: undefined }

/** The session's folder. Refused empty: an empty path would name whatever folder the
 *  process is in at each search. */
async function readFolder($: EngineInterface): Promise<string> {
  const cwd = await sessionFolder($)
  if (cwd === '') throw new Error('the session has no folder')
  return cwd
}

/**
 * `/spec-manager` was just typed: the session's folder is, from now on, the place the pane
 * shows. Read but the look for its repository top failed: kept all the same, and the next
 * search looks again. That folder unreadable, the place stays the one known before; with
 * none known, the pane draws the error alone, and settlePlace() takes it from there.
 * Returns that error, to be told.
 */
export async function openHere($: EngineInterface, s: Session): Promise<string | undefined> {
  let cwd: string
  try {
    cwd = await readFolder($)
  } catch (err) {
    await restorePlace($, s)
    const error = `The session's folder cannot be read: ${oneLine(err instanceof Error ? err.message : String(err))}`
    if (!s.place) await presumePlace($, s, error)
    return error
  }
  const top = await repoTopOf($, cwd).catch(() => undefined)
  // Typed again in the same folder, a look that fails leaves its top as it was known
  const here = { cwd, base: top ?? (s.place?.cwd === cwd ? s.place.base : undefined) }
  // Written to the view first: a state whose place is not the view's lets go of the pane
  const known = s.place
  let before: TypedPlace | undefined
  await update($, view, old => {
    before = old.place
    // An error drawn with no place known was about the folder, read by now
    return { ...old, place: here, presumed: undefined, error: old.place ? old.error : undefined }
  })
  s.presumed = undefined
  // The same object as long as the place is the same: a search under way is still good
  if (!isSamePlace(s.place, here)) s.place = here
  // Typed somewhere else than the pane was, or than this state, which a /clear may hand over
  // from another repository: what it shows, and the modules known, are not this place's
  if ([before, known, s.discovery?.place].some(place => place && !isSameSearch(place, here))) {
    s.discovery = undefined
    // What the command asked for there is not asked for here
    if (s.pending) s.pending.asked = []
    // The refresh under way may be past its search: another is made after it
    if (s.running) void refresh($, s, { force: true }).catch(ignore)
  }
}

/** Keeps where the session started as the place to presume, its repository top looked for
 *  at once: a clone made over that folder later would be another one. */
async function presumePlace($: EngineInterface, s: Session, error: string) {
  const cwd = (await read($, view)).startedIn
  const presumed = cwd ? { cwd, base: await repoTopOf($, cwd).catch(() => undefined) } : undefined
  await update($, view, old => (old.place ? old : { ...old, presumed, error }))
  if (!s.place) s.presumed = presumed
}

/**
 * The command was typed while the session's folder could not be read: which repository it
 * was for is not known. The first folder read since tells. In the repository the session
 * started in, the session is taken as never having moved, and that is the place. Anywhere
 * else it may have got there after the command: the pane waits for it to be typed again,
 * even if the session comes back. Returns whether the place is known.
 */
async function settlePlace($: EngineInterface, s: Session, presumed: TypedPlace): Promise<boolean> {
  const cwd = await readFolder($).catch(() => undefined)
  // Still unreadable: the error drawn stands, and the next poll asks again
  if (cwd === undefined) return false
  const topOf = (folder: string) => repoTopOf($, folder).catch(() => undefined)
  const base = await topOf(cwd)
  // The look for its top failing, only that very folder is known to be in the repository
  const isThere = base === undefined ? cwd === presumed.cwd : isSameSearch({ cwd, base }, { cwd: presumed.cwd, base: presumed.base ?? (await topOf(presumed.cwd)) })
  const place = isThere ? { cwd, base: base ?? presumed.base } : undefined
  // Typed again meanwhile, or settled by another state: that one decides
  let isOpen = false
  await update($, view, old => {
    isOpen = !old.place && isSamePlace(old.presumed, presumed)
    if (!isOpen) return old
    return place ? { ...old, place, presumed: undefined, error: undefined } : { ...old, ...MOVED }
  })
  if (isSamePlace(s.presumed, presumed)) {
    s.presumed = undefined
    if (isOpen) s.place = place
    if (!s.place) stopTimers(s)
  }
  return s.place !== undefined
}

/** Takes back the place the command was typed in from the one kept with the view, once a
 *  reload lost the session's own. */
export async function restorePlace($: EngineInterface, s: Session): Promise<void> {
  const shown = await read($, view)
  followPane(s, shown)
  // A state handed over by /clear may be of another repository than the pane is on
  if (s.place && shown.place && !isSameTyping(s.place, shown.place)) {
    s.place = shown.place
    s.discovery = undefined
    if (s.pending) s.pending.asked = []
  }
}

/**
 * Starts the polling: the files every 30 seconds, and the clock every second. Arming
 * again replaces the timers rather than adding to them. The timers are in place before
 * the first wait, so two calls at once never both arm.
 * `refreshNow` false when the caller runs the first refresh itself.
 */
export async function arm($: EngineInterface, s: Session, refreshNow = true) {
  // Closed since the caller decided to arm (while the pane was being opened): nothing
  // to poll for
  if (!s.hasOpened) return
  // Nothing says where /spec-manager was typed: nothing to poll, as the session's folder by
  // now may be in a repository it was never typed in. With a place presumed, the polls ask
  // for that folder alone until settlePlace() has the answer
  if (!s.place && !s.presumed) return
  // A state kept nowhere (a session with neither id nor folder) gets its first read, but
  // no polling: no close could find its timers to stop them
  if (!isKept(s)) {
    if (refreshNow) void refresh($, s, { force: true }).catch(ignore)
    return
  }
  stopTimers(s)
  s.timers = [
    $.clock.every(POLL_MS, () => {
      void poll($, s).catch(ignore)
      void $.clock
        .now()
        .then(now => {
          s.nextPollAt = now + POLL_MS
        })
        .catch(ignore)
    }),
    $.clock.every(1000, () => {
      void moveClock($).catch(ignore)
    }),
  ]
  if (refreshNow) void refresh($, s, { force: true }).catch(ignore)
  // The countdown only: a clock that cannot say the time leaves it as it was. Nothing in
  // arm() rejects, so a caller that does not wait for it has no failure to miss
  const now = await $.clock.now().catch(() => undefined)
  if (now !== undefined) s.nextPollAt = now + POLL_MS
}

/** One look at the files, while the pane is up and drawn. While no module exists, it only
 *  checks where `openspec init` is run, rather than walking a large repository each time;
 *  the whole tree is still searched every few minutes. */
async function poll($: EngineInterface, s: Session) {
  // The timers this poll runs under: closed and opened again while it waits, the pane is
  // polled by newer ones, which this poll must not stop
  const timers = s.timers
  const now = await paneNow($)
  // Closed without its close seen: nothing to keep up to date any more. `hasOpened` stays
  // as it is: /spec-manager may be opening the pane again right now, and arm() goes by it
  if (now && !now.pane) {
    if (s.timers === timers) stopReading(s, s.hasOpened)
    return
  }
  // Open but drawn nowhere yet (no surface attached): nothing to read for
  if (now?.pane?.isPlaced === false) return
  // A look that fails counts as nothing appeared: the refresh still runs, and with it the
  // search of the whole tree every few minutes
  const { discovery, place } = s
  const isWaitingForModule =
    discovery?.paths.length === 0 && place !== undefined && (await openspecAppeared($, { cwd: place.cwd, base: discovery.base }).catch(() => false))
  await refresh($, s, { rediscover: isWaitingForModule })
}

/** The store key of the module last picked in a repository. */
const selectionKey = (base: string) => `selected:${base}`

/** The module to show after a search: the one the session sits in, else the one last
 *  picked in this repository, else the overview. A lone module is always shown. */
async function initialSelection($: EngineInterface, { base, inside, paths }: Discovery): Promise<string> {
  if (paths.length <= 1) return paths[0] ?? ALL
  if (inside) return inside
  const remembered = await $.store.get(selectionKey(base))
  return typeof remembered === 'string' && (remembered === ALL || paths.includes(remembered)) ? remembered : ALL
}

/** Shows a module (or the overview): at once from what was already read, then that
 *  module read in full. Returns what is actually shown. `isAsked`: by /spec-manager, not by
 *  a button (RefreshOptions). */
export async function select($: EngineInterface, s: Session, wanted: string, isAsked = false): Promise<string> {
  const { discovery, place } = s
  const selected = discovery ? (effectiveSelection(wanted, discovery.paths) ?? wanted) : wanted
  const cached = s.reads.cache.get(selected)
  // The command typed in another folder since (isPaneOf): the pane is no longer here to
  // show it
  let isShown = false
  await update($, view, old => {
    isShown = isPaneOf(s, old)
    return isShown ? { ...old, selected, selectedData: cached } : old
  })
  if (isShown && selected !== ALL) void loadSelected($, s, selected, isAsked && isSameTyping(place, s.place))
  // Remembered after it is shown: a store that fails costs the next session's pick, never
  // this one
  if (discovery) await $.store.set(selectionKey(discovery.base), selected).catch(() => undefined)
  return selected
}

/** Reads a module and keeps the result, unless a read that started later landed first. */
export async function readIfNewest($: EngineInterface, s: Session, path: string, depth: ReadDepth, isAsked = () => false): Promise<ModuleData | undefined> {
  const n = ++s.reads.started
  const data = await readModule($, path, depth, isAsked)
  const newest = s.reads.newest.get(path) ?? 0
  // A later read, with git blocked, may end before the download this one waited for
  const isPastDownload = isAsked() && data.error === undefined && s.reads.cache.get(path)?.error === NEEDS_PRESETS
  if (n < newest && !isPastDownload) return undefined
  s.reads.newest.set(path, Math.max(n, newest))
  s.reads.cache.set(path, data)
  return data
}

/** Reads the selected module in full and shows it, if it is still the one selected. */
export async function loadSelected($: EngineInterface, s: Session, path: string, isAsked = false): Promise<void> {
  const { closes } = s
  try {
    const data = await readIfNewest($, s, path, 'full', () => isAsked && s.closes === closes)
    if (data) await update($, view, old => (old.selected === path && isPaneOf(s, old) ? { ...old, selectedData: data } : old))
  } catch {
    // The session went away mid-read: nothing left to draw
  }
}

export type RefreshOptions = {
  /** Read every module again, whether its files moved or not. */
  force?: boolean
  /** Search the tree for modules again now, rather than every few minutes. */
  rediscover?: boolean
  /** The modules /spec-manager was just typed for: there, openspec may download the presets
   *  it lacks. Never given for a poll, a reload or a button. */
  asked?: Asked
  /** Where it was typed for them; the session's place by default. */
  askedIn?: TypedPlace
}

/** Every module, or these ones. */
export type Asked = 'all' | string[]
const isAskedFor = (asked: Asked, path: string) => asked === 'all' || asked.includes(path)
const bothAsked = (one: Asked, other: Asked): Asked => (one === 'all' || other === 'all' ? 'all' : [...one, ...other])

/** /spec-manager typed for modules already read: reads again those that
 *  failed, or whose presets wait for it. A refresh under way may be about to find one, so this one then follows it. */
export function readAsked($: EngineInterface, s: Session, asked: Asked, askedIn?: TypedPlace): void {
  const isWaiting = [...s.reads.cache].some(([path, data]) => data.error !== undefined && isAskedFor(asked, path))
  if (isWaiting || s.running) void refresh($, s, { asked, askedIn }).catch(ignore)
}

/**
 * Brings the view up to date. Only one refresh runs at a time: a call made while one runs
 * waits for it, and one forced, asked by /spec-manager or for a new search, is replayed
 * right after it rather than dropped: the one under way may have searched already. Closing
 * the pane drops it, and stops the one under way.
 */
export function refresh($: EngineInterface, s: Session, { force = false, rediscover = false, asked = [], askedIn = s.place }: RefreshOptions = {}): Promise<void> {
  // `askedIn` is kept with what was asked: the command may be typed in another repository
  // before this refresh gets to the modules, and it asked for none there
  if (s.running) {
    if (force || rediscover || asked.length > 0) {
      const { pending } = s
      s.pending = {
        rediscover: (pending?.rediscover ?? false) || rediscover,
        force: (pending?.force ?? false) || force,
        asked: pending && isSameTyping(pending.askedIn, askedIn) ? bothAsked(pending.asked, asked) : asked,
        askedIn,
      }
    }
    return s.running
  }
  const run = async () => {
    try {
      await refreshOnce($, s, { force, rediscover, asked, askedIn })
      while (s.pending) {
        const again = s.pending
        s.pending = undefined
        await refreshOnce($, s, again)
      }
    } finally {
      // Cleared in the same turn as the last check for pending work: a forced refresh
      // asked from now on starts anew instead of waiting on this finished one
      if (s.running === current) s.running = undefined
    }
  }
  const current = run()
  s.running = current
  return current
}

async function refreshOnce($: EngineInterface, s: Session, { force, rediscover, asked, askedIn }: Required<Omit<RefreshOptions, 'askedIn'>> & Pick<RefreshOptions, 'askedIn'>): Promise<void> {
  // The pane is closed: nothing to read for
  if (!s.hasOpened) return
  // Closed since this refresh started, even if opened again meanwhile: opening the pane
  // asks for a refresh of its own
  const { closes } = s
  const isOver = () => s.closes !== closes
  // The pane is on another place by now: this state polls no more, and has nothing to read
  if (!isPaneOf(s, await read($, view))) return stopTimers(s)
  if (!s.place && s.presumed && !(await settlePlace($, s, s.presumed))) return
  const typed = s.place
  try {
    const now = await $.clock.now()
    const discovery = await currentDiscovery($, s, now, rediscover)
    // Typed in another repository since, even while the search ran, which then went on
    // there: the modules asked for were the first one's
    const askedHere = isSameTyping(s.place, askedIn) ? asked : []
    // The command may be typed in another repository at any moment from here on: what was
    // found in this one is then neither read nor shown
    const isWanted = (shown: View) => isPaneOf(s, shown) && s.place !== undefined && isSameSearch(discovery.place, s.place)
    const shown = await read($, view)
    if (!isWanted(shown)) return
    const wanted = shown.selected
    const selected = effectiveSelection(wanted, discovery.paths)
    const { stale, gone } = await checkSignatures($, s, discovery.paths, { selected, force, asked: askedHere, now, isOver })
    // Stopped: nothing is shown, so the fingerprints go, for the next refresh to read every
    // module again
    if (isOver()) return s.reads.signatures.clear()
    const failure = failureOfAll(s, discovery.paths)
    // An error drawn in place of the pane, and a module read well since: there is more to
    // show than the time of this check
    const isRecovered = shown.error !== undefined && !failure
    if (stale.length === 0 && gone.length === 0 && selected === wanted && !isRecovered) {
      // Nothing moved: only say when it was last checked. Modules that all failed are not
      // read again before their wait is over, and their error stays shown until then
      await update($, view, old => (isWanted(old) ? { ...old, ...(failure ? {} : { updatedAt: now }), now, error: failure } : old))
      return
    }
    // The selected module is read in full, the others only for their overview cards
    await pool(stale, AT_ONCE, async path => {
      if (!isOver() && isWanted(await read($, view))) await readIfNewest($, s, path, path === selected ? 'full' : 'light', () => isAskedFor(askedHere, path) && !isOver())
    })
    // Closed, or the command typed in another repository: modules may have been left unread
    if (isOver() || !isWanted(await read($, view))) return s.reads.signatures.clear()
    // Forgotten only now that the view drops them: forgotten by a refresh then stopped, they
    // would stay on the view, with nothing left to tell the next one that they are gone
    for (const path of gone) forgetModule(s, path)
    const published = await publish($, s, discovery, { wanted, selected, now, isWanted })
    // Every module failed: said in place of the pane. Their fingerprints are kept, so they
    // are tried again by the rule for failed modules, not at every check
    if (published) await update($, view, old => (isWanted(old) ? { ...old, error: published } : old))
  } catch (err) {
    s.reads.signatures.clear()
    const message = err instanceof Error ? err.message : String(err)
    await update($, view, old => (isPaneOf(s, old) && s.place?.cwd === typed?.cwd ? { ...old, error: message } : old))
  }
}

/** The modules last found, searched for again when asked or when the search is old. A
 *  new search also picks what to show, the first time or after `/spec-manager` reset it. */
async function currentDiscovery($: EngineInterface, s: Session, now: number, rediscover: boolean): Promise<Discovery> {
  // A copy: `/spec-manager` may reset s.discovery while this awaits
  const known = s.discovery
  if (!rediscover && known && now - known.at <= DISCOVER_EVERY_MS) return known
  const before = (await read($, view)).selected
  // Only the repository /spec-manager was typed in, wherever the session's folder is by now
  const typed = s.place
  if (!typed) throw new Error('type /spec-manager to choose the repository')
  // Its top, when the look for it failed as the command was typed, is looked for again
  // from the folder kept then
  const place = { cwd: typed.cwd, base: typed.base ?? (await repoTopOf($, typed.cwd)) }
  const discovery = { ...(await discover($, place)), at: now, place }
  // Typed elsewhere while the search ran: its modules are not the ones to show
  if (s.place !== typed) return currentDiscovery($, s, now, rediscover)
  s.discovery = discovery
  // Read after the search: a reset asked while it ran counts too
  const isReset = s.isReset
  s.isReset = false
  if (typed.base === undefined) {
    // The view first, as in openHere, and only while it is still on that folder
    await update($, view, old => (isSamePlace(old.place, typed) ? { ...old, place } : old))
    if (s.place === typed) s.place = place
  }
  if (!known || isReset || before === undefined) {
    const selected = await initialSelection($, discovery)
    // A module the reader picked while the search ran stays picked
    await update($, view, old => (old.selected === before && isPaneOf(s, old) ? { ...old, selected } : old))
  }
  return discovery
}

/**
 * Which modules to read again: those whose files moved, those that failed once their
 * wait is over, those that failed once /spec-manager asks for them, the selected one while only its light read is at hand; all of them when
 * forced. `gone`: the modules no longer found, for the caller to forget once it takes
 * them off the view. No module is looked at any more once `isOver`.
 */
async function checkSignatures($: EngineInterface, s: Session, paths: string[], { selected, force, asked, now, isOver }: { selected?: string; force: boolean; asked: Asked; now: number; isOver: () => boolean }) {
  const signatures = await pool(paths, AT_ONCE, async path => (isOver() ? '' : signature($, path)))
  const stale = paths.filter((path, i) => {
    const cached = s.reads.cache.get(path)
    const isRetryDue = cached?.error !== undefined && now >= (s.reads.retryAt.get(path) ?? 0)
    const isAwaited = cached?.error !== undefined && isAskedFor(asked, path)
    return force || !cached || isRetryDue || isAwaited || signatures[i] !== s.reads.signatures.get(path) || (path === selected && cached.isLight)
  })
  // A module read now waits its time before a retry, should this read fail
  for (const path of stale) s.reads.retryAt.set(path, now + RETRY_FAILED_MS)
  // Every module something was kept of: an error clears the signatures but not the cache
  const known = new Set([...s.reads.signatures.keys(), ...s.reads.cache.keys()])
  const gone = [...known].filter(path => !paths.includes(path))
  paths.forEach((path, i) => s.reads.signatures.set(path, signatures[i]!))
  return { stale, gone }
}

/** openspec's error when it failed in every module read, else undefined. */
function failureOfAll(s: Session, paths: string[]): string | undefined {
  const all = paths.map(path => s.reads.cache.get(path)).filter((data): data is ModuleData => data !== undefined)
  const failed = all.filter(data => data.error)
  return failed.length > 0 && failed.length === all.length ? failed[0]!.error : undefined
}

/** Puts what was read into the view. Returns openspec's error when it failed in every
 *  module, and then leaves the view as it was. */
async function publish(
  $: EngineInterface,
  s: Session,
  { base, paths }: Discovery,
  { wanted, selected, now, isWanted }: { wanted?: string; selected?: string; now: number; isWanted: (shown: View) => boolean },
): Promise<string | undefined> {
  const failure = failureOfAll(s, paths)
  if (failure) return failure
  const all = paths.map(path => s.reads.cache.get(path)).filter((data): data is ModuleData => data !== undefined)
  const modules = summarizeModules(base, all)
  const selectedData = all.find(data => data.path === selected)
  // A module picked while this refresh ran keeps its pick: select() fills it in
  let shown = selected
  await update($, view, old => {
    shown = isWanted(old) ? old.selected : undefined
    if (!isWanted(old)) return old
    return old.selected === wanted
      ? { ...old, modules, selected, selectedData, updatedAt: now, now, error: undefined }
      : { ...old, modules, updatedAt: now, now, error: undefined }
  })
  // The pick's full read may have lost to this refresh's newer light read of the same
  // module: the module shown is read in full again
  if (shown && shown !== ALL && s.reads.cache.get(shown)?.isLight) void loadSelected($, s, shown)
}

/** Moves the clock the countdown and relative times read. Each move redraws the pane,
 *  so only while it is shown (always, on a host that cannot tell). */
export async function moveClock($: EngineInterface): Promise<void> {
  const panes = await $.ui.panes().catch(() => undefined)
  if (panes && !panes.some(pane => pane.id === PANE && pane.isShown)) return
  const now = await $.clock.now()
  await update($, view, old => ({ ...old, now }))
}

/** The error the last refresh failed on, if any. */
export async function lastError($: EngineInterface): Promise<string | undefined> {
  return (await read($, view)).error
}
