// What each session keeps between its hooks, apart from what the pane draws. Kept per
// session id in case the host runs several sessions in one process. Lost on reload,
// which only costs a fresh read.

import type { EngineInterface } from 'claude-code'

import type { ModuleData } from '../types'

/** The modules found by the last search of the tree. */
export type Discovery = {
  /** The repository top. */
  base: string
  /** The module the session's folder sits in, if any. */
  inside?: string
  paths: string[]
  /** The search stopped early on a very large repository. */
  isCut: boolean
  /** When the search ran. */
  at: number
}

export type Session = {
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
  }
  /** The refresh under way, replays included. A command that needs the modules awaits it. */
  running?: Promise<void>
  /** A forced refresh asked while one runs: replayed after it rather than dropped, with a
   *  new search of the tree if one of the requests asked for it. */
  pending?: { rediscover: boolean }
  discovery?: Discovery
  /** `/spec-manager` asked to start over: the next search picks again what to show. */
  isReset: boolean
  /** Nothing in the repository is read or run before the pane was opened once. */
  hasOpened: boolean
  /** When the next check of the files is due, for the footer's countdown. */
  nextPollAt: number
  /** The polling and the clock, stopped when the session ends or is armed again. */
  timers: { cancel: () => void }[]
}

export const sessions = new Map<string, Session>()

/** Sessions ended by /clear or a resume. The process goes on under a new session id,
 *  with no new session.start and its timers still running: the next new id takes over
 *  the oldest of them. */
export const handedOver: Session[] = []

const newSession = (): Session => ({
  reads: { signatures: new Map(), cache: new Map(), started: 0, newest: new Map() },
  isReset: false,
  hasOpened: false,
  nextPollAt: 0,
  timers: [],
})

export async function sessionOf($: EngineInterface): Promise<Session> {
  // A host that gives no id shares one state between its sessions
  const id = await $.session.id().catch(() => '')
  const session = sessions.get(id) ?? handedOver.shift() ?? newSession()
  sessions.set(id, session)
  return session
}

export const stopTimers = (s: Session) => {
  for (const timer of s.timers) timer.cancel()
  s.timers = []
}

/** Forgets everything kept of a module that is gone. */
export const forgetModule = (s: Session, path: string) => {
  s.reads.signatures.delete(path)
  s.reads.cache.delete(path)
  s.reads.newest.delete(path)
}
