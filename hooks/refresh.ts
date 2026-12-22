// Keeping the view up to date: the polling while the pane is up, which module is shown,
// which modules are read again, and the clock the footer counts down with.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { AT_ONCE, DISCOVER_EVERY_MS, PANE, POLL_MS, RETRY_FAILED_MS } from './config'
import { discover, openspecAppeared, signature } from './discover'
import { ALL, effectiveSelection, summarizeModule } from './model'
import { pool } from './pool'
import { readModule } from './read'
import type { ReadDepth } from './read'
import { forgetModule, isKept, stopTimers } from './session'
import type { Discovery, Session } from './session'
import type { ModuleData, View } from '../types'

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

/**
 * Starts the polling: the files every 15 seconds, and the clock every second. Arming
 * again replaces the timers rather than adding to them. The timers are in place before
 * the first wait, so two calls at once never both arm.
 * `refreshNow` false when the caller runs the first refresh itself.
 */
export async function arm($: EngineInterface, s: Session, refreshNow = true) {
  // Closed since the caller decided to arm (while the pane was being opened): nothing
  // to poll for
  if (!s.hasOpened) return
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
  // Closed without its close seen: nothing to keep up to date any more
  if (now && !now.pane) {
    if (s.timers === timers) stopTimers(s)
    return
  }
  // Open but drawn nowhere yet (no surface attached): nothing to read for
  if (now?.pane?.isPlaced === false) return
  // A look that fails counts as nothing appeared: the refresh still runs, and with it the
  // search of the whole tree every few minutes
  const isWaitingForModule = s.discovery?.paths.length === 0 && (await openspecAppeared($, s.discovery.base).catch(() => false))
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
 *  module read in full. Returns what is actually shown. */
export async function select($: EngineInterface, s: Session, wanted: string): Promise<string> {
  const { discovery } = s
  const selected = discovery ? (effectiveSelection(wanted, discovery.paths) ?? wanted) : wanted
  const cached = s.reads.cache.get(selected)
  await update($, view, old => ({ ...old, selected, selectedData: cached }))
  if (selected !== ALL) void loadSelected($, s, selected)
  // Remembered after it is shown: a store that fails costs the next session's pick, never
  // this one
  if (discovery) await $.store.set(selectionKey(discovery.base), selected).catch(() => undefined)
  return selected
}

/** Reads a module and keeps the result, unless a read that started later landed first. */
export async function readIfNewest($: EngineInterface, s: Session, path: string, depth: ReadDepth): Promise<ModuleData | undefined> {
  const n = ++s.reads.started
  const data = await readModule($, path, depth)
  if (n < (s.reads.newest.get(path) ?? 0)) return undefined
  s.reads.newest.set(path, n)
  s.reads.cache.set(path, data)
  return data
}

/** Reads the selected module in full and shows it, if it is still the one selected. */
export async function loadSelected($: EngineInterface, s: Session, path: string): Promise<void> {
  try {
    const data = await readIfNewest($, s, path, 'full')
    if (data) await update($, view, old => (old.selected === path ? { ...old, selectedData: data } : old))
  } catch {
    // The session went away mid-read: nothing left to draw
  }
}

export type RefreshOptions = {
  /** Read every module again, whether its files moved or not. */
  force?: boolean
  /** Search the tree for modules again now, rather than every few minutes. */
  rediscover?: boolean
}

/**
 * Brings the view up to date. Only one refresh runs at a time: a call made while one runs
 * waits for it, and a forced one, or one asking for a new search of the tree, is replayed
 * right after it rather than dropped: the one under way may have searched already.
 */
export function refresh($: EngineInterface, s: Session, { force = false, rediscover = false }: RefreshOptions = {}): Promise<void> {
  if (s.running) {
    if (force || rediscover) {
      s.pending = { rediscover: (s.pending?.rediscover ?? false) || rediscover, force: (s.pending?.force ?? false) || force }
    }
    return s.running
  }
  const run = async () => {
    try {
      await refreshOnce($, s, { force, rediscover })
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

async function refreshOnce($: EngineInterface, s: Session, { force, rediscover }: Required<RefreshOptions>): Promise<void> {
  try {
    const now = await $.clock.now()
    const discovery = await currentDiscovery($, s, now, rediscover)
    const wanted = (await read($, view)).selected
    const selected = effectiveSelection(wanted, discovery.paths)
    const { stale, gone } = await checkSignatures($, s, discovery.paths, { selected, force, now })
    if (stale.length === 0 && gone.length === 0 && selected === wanted) {
      // Nothing moved: only say when it was last checked. Modules that all failed are not
      // read again before their wait is over, and their error stays shown until then
      const failure = failureOfAll(s, discovery.paths)
      await update($, view, old => ({ ...old, ...(failure ? {} : { updatedAt: now }), now, error: failure }))
      return
    }
    // The selected module is read in full, the others only for their overview cards
    await pool(stale, AT_ONCE, path => readIfNewest($, s, path, path === selected ? 'full' : 'light'))
    const failure = await publish($, s, discovery, { wanted, selected, now })
    // Every module failed: said in place of the pane. Their fingerprints are kept, so they
    // are tried again by the rule for failed modules, not at every check
    if (failure) await update($, view, old => ({ ...old, error: failure }))
  } catch (err) {
    s.reads.signatures.clear()
    const message = err instanceof Error ? err.message : String(err)
    await update($, view, old => ({ ...old, error: message }))
  }
}

/** The modules last found, searched for again when asked or when the search is old. A
 *  new search also picks what to show, the first time or after `/spec-manager` reset it. */
async function currentDiscovery($: EngineInterface, s: Session, now: number, rediscover: boolean): Promise<Discovery> {
  // A copy: `/spec-manager` may reset s.discovery while this awaits
  const known = s.discovery
  if (!rediscover && known && now - known.at <= DISCOVER_EVERY_MS) return known
  const before = (await read($, view)).selected
  const discovery = { ...(await discover($)), at: now }
  s.discovery = discovery
  // Read after the search: a reset asked while it ran counts too
  const isReset = s.isReset
  s.isReset = false
  if (!known || isReset || before === undefined) {
    const selected = await initialSelection($, discovery)
    // A module the reader picked while the search ran stays picked
    await update($, view, old => (old.selected === before ? { ...old, selected } : old))
  }
  return discovery
}

/**
 * Which modules to read again: those whose files moved, those that failed once their
 * wait is over, the selected one while only its light read is at hand; all of them when
 * forced. Modules no longer found are forgotten.
 */
async function checkSignatures($: EngineInterface, s: Session, paths: string[], { selected, force, now }: { selected?: string; force: boolean; now: number }) {
  const signatures = await pool(paths, AT_ONCE, path => signature($, path))
  const stale = paths.filter((path, i) => {
    const cached = s.reads.cache.get(path)
    const isRetryDue = cached?.error !== undefined && now >= (s.reads.retryAt.get(path) ?? 0)
    return force || !cached || isRetryDue || signatures[i] !== s.reads.signatures.get(path) || (path === selected && cached.isLight)
  })
  // A module read now waits its time before a retry, should this read fail
  for (const path of stale) s.reads.retryAt.set(path, now + RETRY_FAILED_MS)
  // Every module something was kept of: an error clears the signatures but not the cache
  const known = new Set([...s.reads.signatures.keys(), ...s.reads.cache.keys()])
  const gone = [...known].filter(path => !paths.includes(path))
  for (const path of gone) forgetModule(s, path)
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
async function publish($: EngineInterface, s: Session, { base, paths }: Discovery, { wanted, selected, now }: { wanted?: string; selected?: string; now: number }): Promise<string | undefined> {
  const failure = failureOfAll(s, paths)
  if (failure) return failure
  const all = paths.map(path => s.reads.cache.get(path)).filter((data): data is ModuleData => data !== undefined)
  const modules = all.map(data => summarizeModule(base, data))
  const selectedData = all.find(data => data.path === selected)
  // A module picked while this refresh ran keeps its pick: select() fills it in
  let shown = selected
  await update($, view, old => {
    shown = old.selected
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
