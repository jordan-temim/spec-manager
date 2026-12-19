// Spec Manager: a pane showing the OpenSpec changes of the repository, read from its
// files alone. The hooks: session start and end, the /spec-manager command, the pane.

import { atom, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { PANE, POLL_MS, TITLE } from './config'
import { openspecAppeared } from './discover'
import { hasOwnOpenspec, parentOf, repoTopOf } from './files'
import { ALL, matchModule, moduleName } from './model'
import { renderPane } from './pane'
import { lastError, moveClock, refresh, select } from './refresh'
import { handedOver, sessionOf, sessions, stopTimers } from './session'
import type { Session } from './session'
import type { HelpTab } from '../types'

// Every file that reads or writes a piece of state declares its atom itself: the
// validator only follows atoms declared in the file's own consts
const help = atom({ plugin: 'spec-manager', key: 'help' } as const, '' as '' | HelpTab)

const ignore = () => undefined

/**
 * Starts the polling: the files every 15 seconds, and the clock every second. Arming
 * again replaces the timers rather than adding to them.
 * `refreshNow` false when the caller runs the first refresh itself.
 */
async function arm($: EngineInterface, s: Session, refreshNow = true) {
  if (refreshNow) void refresh($, s, { force: true }).catch(ignore)
  s.nextPollAt = (await $.clock.now()) + POLL_MS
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
}

/** One look at the files. While no module exists, it only checks where `openspec init`
 *  is run, rather than walking a large repository each time; the whole tree is still
 *  searched every few minutes. */
async function poll($: EngineInterface, s: Session) {
  const isWaitingForModule = s.discovery?.paths.length === 0 && (await openspecAppeared($, s.discovery.base))
  await refresh($, s, { rediscover: isWaitingForModule })
}

/** Whether the session's folder, or a folder above it up to the repository top, holds an
 *  openspec/ of its own. Told by listing those folders and nothing else: a session start
 *  outside OpenSpec reads nothing more. */
async function isInsideModule($: EngineInterface) {
  const cwd = await $.session.cwd()
  const top = await repoTopOf($, cwd)
  for (let dir = cwd; dir.length >= top.length && dir !== ''; dir = parentOf(dir)) {
    if (await hasOwnOpenspec($, dir)) return true
  }
  return false
}

/**
 * The module `/spec-manager <arg>` names. When it is not among the modules known, one may
 * have appeared since: the search under way is awaited, then the tree searched once more.
 * A typo costs one walk of the tree, never a second one beside the first.
 */
async function findModule($: EngineInterface, s: Session, arg: string) {
  // No modules yet: wait for the search under way, or start one
  if (!s.discovery) await (s.running ?? refresh($, s, { force: true, rediscover: true })).catch(ignore)
  const match = () => (s.discovery ? matchModule(arg, s.discovery.paths, s.discovery.base) : undefined)
  while (match()?.kind === 'none' && s.running) await s.running.catch(ignore)
  if (match()?.kind === 'none') await refresh($, s, { rediscover: true }).catch(ignore)
  return match()
}

export const register: Register = on => {
  // A session ended by /clear or a resume hands its state over to the session that goes
  // on in this process; any other end stops its timers
  on('session.end', async ($, e, next) => {
    const ended = sessions.get(e.sessionId)
    sessions.delete(e.sessionId)
    if (ended && (e.reason === 'clear' || e.reason === 'resume')) handedOver.push(ended)
    else if (ended) stopTimers(ended)
    return next(e)
  })

  // The pane opens by itself only where OpenSpec is: in the session's folder or a folder
  // above it. Anywhere else nothing is read or run until /spec-manager. A start that comes
  // again once the pane was opened (an enable, a worker respawn) resumes the polling.
  // Whatever fails, next(e) is still called: this hook never holds the session up.
  on('session.start', async ($, e, next) => {
    try {
      await $.command.register({ name: 'spec-manager', description: 'Show the Spec Manager pane (OpenSpec changes)' })
      const s = await sessionOf($)
      if (!s.hasOpened && (await isInsideModule($))) {
        s.hasOpened = true
        const isOpen = $.ui.open({ id: PANE, title: TITLE }).then(
          () => true,
          () => false,
        )
        await arm($, s)
        // Refused (no surface to place it on yet): nothing stays armed for a pane not
        // shown, and /spec-manager opens it later. Checked after arming, so the timers exist
        void isOpen.then(ok => {
          if (ok) return
          s.hasOpened = false
          stopTimers(s)
        })
      } else if (s.hasOpened) await arm($, s)
    } catch {
      // No pane for this session; nothing else is held up
    }
    return next(e)
  })

  // /spec-manager            opens the pane and looks for the modules again
  // /spec-manager <module>   shows that module (its folder name or the end of its path)
  // /spec-manager all        shows the overview
  on('command.run', { command: 'spec-manager' }, async ($, e) => {
    const s = await sessionOf($)
    const arg = e.args.trim()
    s.hasOpened = true
    await $.ui.open({ id: PANE, title: TITLE })
    if (s.timers.length === 0) await arm($, s, false)
    // Leave the help page: it would hide the module or overview the command shows
    await update($, help, () => '')

    if (arg === '') {
      s.discovery = undefined
      s.isReset = true
      void refresh($, s, { force: true }).catch(ignore)
      return { text: 'Spec Manager pane opened.' }
    }

    const match = await findModule($, s, arg)
    const { discovery } = s
    if (!match || !discovery) {
      // The search itself failed: say why rather than "no match"
      const error = await lastError($)
      return { text: error ? `openspec: ${error}` : `No OpenSpec module matches "${arg}".` }
    }
    if (discovery.paths.length === 0) return { text: 'No OpenSpec module in this repository (no openspec/ folder).' }
    const nameOf = (path: string) => moduleName(discovery.base, path)
    if (match.kind === 'several') return { text: `Several modules match "${arg}": ${match.paths.map(nameOf).join(', ')}` }
    if (match.kind === 'none') return { text: `No OpenSpec module matches "${arg}". Modules: ${discovery.paths.map(nameOf).join(', ')}` }
    // "all" with a single module shows that module
    const shown = await select($, s, match.path)
    return { text: shown === ALL ? 'Showing every OpenSpec module.' : `Showing ${nameOf(shown)}.` }
  })

  // The matcher is written out: the validator reads it from this file's own literals
  on('ui.render', { component: 'Pane', requestId: 'spec-manager' }, ($, e) => renderPane($, e))
}
