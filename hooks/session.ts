// What each session keeps between its hooks, apart from what the pane draws. Kept per
// session id (per folder on a host that gives none) in case the host runs several
// sessions in one process. Lost on reload, which only costs a fresh read.

import type { EngineInterface, TimerCall } from 'claude-code'

import { HANDOVER_MS } from './config'
import { isSamePlace, sessionFolder } from './files'

import type { ModuleData, TypedPlace, View } from '../types'

/** The modules found by the last search of the tree. */
export type Discovery = {
  /** The repository top. */
  base: string
  /** The module the session's folder sits in, if any. */
  inside?: string
  paths: string[]
  /** The search stopped early on a very large repository. */
  isCut: boolean
  /** More than `MAX_MODULES` modules were found: `paths` holds only that many. */
  isCapped?: boolean
  /** When the search ran. */
  at: number
  /** The place it was made for. */
  place: TypedPlace
}

export type Session = {
  /** The folder the session was created in: a session handed over goes on only there. */
  cwd: string
  /** What was last read of each module, by path. */
  reads: {
    /** Fingerprint of each module's files: a module is read again only when it changes. */
    signatures: Map<string, string>
    /** The latest read of each module, light or full: a module opens at once from here. */
    cache: Map<string, ModuleData>
    /** Reads are numbered as they start, and each module keeps the number of its newest
     *  read that landed: a slow read ending after a newer one is dropped. */
    started: number
    newest: Map<string, number>
    /** When a module whose read failed may be read again with its files unchanged. */
    retryAt: Map<string, number>
  }
  /** The refresh under way, replays included. A command that needs the modules awaits it. */
  running?: Promise<void>
  /** A refresh asked while one runs, forced, with a new search of the tree or by
   *  /spec-manager: replayed after it rather than dropped, with all any of them asked.
   *  `askedIn`: where /spec-manager was typed for `asked`. */
  pending?: { rediscover: boolean; force: boolean; asked: 'all' | string[]; askedIn?: TypedPlace }
  /** Where `/spec-manager` was last typed: the one repository searched, read and run in.
   *  Without it none is, until the command is typed (again). Replaced, never changed in
   *  place: a search under way tells by it that the command was typed elsewhere. */
  place?: TypedPlace
  /** With no `place`: where the session started, the command typed while its folder could
   *  not be read. Nothing is searched there before settlePlace() has made it the place. */
  presumed?: TypedPlace
  discovery?: Discovery
  /** `/spec-manager` asked to start over: the next search picks again what to show. */
  isReset: boolean
  /** Nothing in the repository is read or run before the pane was opened once. */
  hasOpened: boolean
  /** How many times the pane was closed or the session let go: a drawing that started
   *  before does not start the polling again after it, and a refresh under way stops. */
  closes: number
  /** When the next check of the files is due, for the footer's countdown. */
  nextPollAt: number
  /** The polling and the clock, stopped when the session ends or is armed again. */
  timers: { cancel: () => void }[]
  /** While handed over: the timer that lets the session go if no other takes it. */
  expiry?: { cancel: () => void }
}

export const sessions = new Map<string, Session>()

/** Sessions ended by /clear or a resume. The process goes on under a new session id,
 *  with no new session.start and its timers still running: the next new id in the same
 *  folder takes over the oldest of them. A new id elsewhere, another session of the
 *  process, starts afresh: it must not show another repository's modules. */
export const handedOver: Session[] = []

/** Lets a session handed over go: it leaves the list and reads nothing more. */
const letGo = (s: Session) => {
  const at = handedOver.indexOf(s)
  if (at >= 0) handedOver.splice(at, 1)
  s.expiry?.cancel()
  s.expiry = undefined
  stopReading(s)
}

/** Keeps an ended session for the one that goes on in its folder, for `HANDOVER_MS` at
 *  most: none takes it then, none will, and its timers would read the repository for
 *  nothing. Only the latest per folder: an older one there will never be taken.
 *  `after` is the engine's `$.clock.after`. */
export const handOver = (ended: Session, after: TimerCall) => {
  // A session whose folder is unknown cannot be told from another repository's: let go
  if (ended.cwd === '') return stopReading(ended)
  for (const older of handedOver.filter(s => s.cwd === ended.cwd)) letGo(older)
  handedOver.push(ended)
  // A session taken had its wait cancelled then: handed over again, it waits its whole time
  ended.expiry = after(HANDOVER_MS, () => letGo(ended))
}

const newSession = (cwd: string): Session => ({
  cwd,
  reads: { signatures: new Map(), cache: new Map(), started: 0, newest: new Map(), retryAt: new Map() },
  isReset: false,
  hasOpened: false,
  closes: 0,
  nextPollAt: 0,
  timers: [],
})

/** The key a session's state is kept under: its id, or its folder on a host that gives
 *  no id. Keyed by folder, a session in another repository never takes over a pane opened
 *  elsewhere, and reads nothing there before its own /spec-manager. */
const keyOf = (id: string, cwd: string) => (id === '' ? `${BY_FOLDER}${cwd}` : id)
const BY_FOLDER = 'folder:'

/** The key the state of the session a `session.end` names is kept under, as sessionOf
 *  chose it: the event's id; without one, the engine's; without either, its folder. A key
 *  is never borrowed from another source when the first one known holds nothing: it would
 *  be another session's (after /clear the engine may already give the next one's id).
 *  With nothing known, '', under which no state is ever kept: the end drops no other's. */
export async function endedKey($: EngineInterface, sessionId: string): Promise<string> {
  if (sessionId !== '') return sessionId
  const id = await $.session.id().catch(() => '')
  if (id !== '') return id
  const cwd = await sessionFolder($).catch(() => '')
  return cwd === '' ? '' : keyOf('', cwd)
}

/** Whether the state is kept between hooks. One that is not never polls: nothing could
 *  stop its timers. */
export const isKept = (s: Session) => [...sessions.values()].includes(s)

/**
 * Whether the pane is still on the place this state was opened on, as the view tells.
 * A session id has one state: once it has a place, the pane never leaves it. On a host that
 * gives none, the command typed in another folder makes a second state for the same pane;
 * and a state handed over goes on a while beside the next session's. Two of them on one
 * pane would each put their own repository in it in turn: the one it left stops.
 */
export const isPaneOf = (s: Session, { place, presumed }: View) => {
  if (!place && !presumed) return true
  const isKeptById = [...sessions].some(([key, kept]) => kept === s && !key.startsWith(BY_FOLDER))
  if (isKeptById && s.place) return true
  return isSamePlace(s.place, place) && isSamePlace(s.presumed, presumed)
}

/** Takes the place the command was typed in from the view: a reload or a /clear lost the
 *  session's own, or the pane left it for another. */
export const followPane = (s: Session, shown: View) => {
  if ((s.place || s.presumed) && isPaneOf(s, shown)) return
  s.place = shown.place
  s.presumed = shown.presumed
  s.discovery = undefined
}

export async function sessionOf($: EngineInterface): Promise<Session> {
  const id = await $.session.id().catch(() => '')
  const known = id === '' ? undefined : sessions.get(id)
  if (known) return known
  const cwd = await sessionFolder($).catch(() => '')
  // Neither an id nor a folder: nothing tells this session from another, so it takes no
  // state over and keeps none
  if (id === '' && cwd === '') return newSession('')
  const key = keyOf(id, cwd)
  // Looked up again after that wait: another hook of the same session may have made it
  // meanwhile, and two states for one session would each go their own way
  const made = sessions.get(key)
  if (made) return made
  // A folder unknown takes nothing over: it may be another repository's
  const at = cwd === '' ? -1 : handedOver.findIndex(s => s.cwd === cwd)
  const session = at >= 0 ? handedOver.splice(at, 1)[0]! : newSession(cwd)
  session.expiry?.cancel()
  session.expiry = undefined
  sessions.set(key, session)
  return session
}

export const stopTimers = (s: Session) => {
  for (const timer of s.timers) timer.cancel()
  s.timers = []
}

/** Nothing more is read for a pane closed or a session over: its timers stop, the refresh
 *  waiting for its turn is dropped, and the one under way stops before its next module.
 *  `hasOpened`: false, unless the caller leaves it as it is. */
export const stopReading = (s: Session, hasOpened = false) => {
  s.hasOpened = hasOpened
  s.closes++
  s.pending = undefined
  stopTimers(s)
}

/** Forgets everything kept of a module that is gone. A read of it started before is
 *  dropped when it lands: it must not bring the module back. `readIfNewest` numbers a
 *  read `++started` and drops it below `newest`: `started + 1` drops every read under
 *  way, the last started included, and keeps the next one. */
export const forgetModule = (s: Session, path: string) => {
  s.reads.signatures.delete(path)
  s.reads.cache.delete(path)
  s.reads.retryAt.delete(path)
  s.reads.newest.set(path, s.reads.started + 1)
}
