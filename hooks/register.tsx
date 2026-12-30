// Spec Manager: a pane showing the OpenSpec changes of the repository, read from its
// files alone. The hooks: session start and end, the /spec-manager command, the pane.

import { atom, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { PANE, TITLE } from './config'
import { ALL, matchModule, moduleName } from './model'
import { renderPane } from './pane'
import { arm, lastError, paneOpen, refresh, select } from './refresh'
import { endedKey, handOver, sessionOf, sessions, stopTimers } from './session'
import type { Session } from './session'
import type { HelpTab } from '../types'

// Every file that reads or writes a piece of state declares its atom itself: the
// validator only follows atoms declared in the file's own consts
const help = atom({ plugin: 'spec-manager', key: 'help' } as const, '' as '' | HelpTab)

const ignore = () => undefined

/** What /spec-manager answers: shown to the person, never sent to the model. Module names
 *  and openspec's errors come from the repository, and the conversation gets nothing of it. */
const say = (text: string) => ({ text, isTextDisplayOnly: true as const })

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
  // Whatever fails, next(e) is still called: this hook never holds the end up.
  on('session.end', async ($, e, next) => {
    // endedKey catches the engine's refusals itself; a failure all the same falls back
    // to the event's id
    const key = await endedKey($, e.sessionId).catch(() => e.sessionId)
    const ended = sessions.get(key)
    sessions.delete(key)
    if (ended && (e.reason === 'clear' || e.reason === 'resume')) handOver(ended, (ms, fn) => $.clock.after(ms, fn))
    else if (ended) stopTimers(ended)
    return next(e)
  })

  // The pane never opens by itself: a session start only registers /spec-manager, and
  // nothing in the repository is listed, read or run until that command. A start that
  // comes again while the pane is up (a reload, an enable, a worker respawn) finds its
  // timers gone and resumes the polling.
  // Whatever fails, next(e) is still called: this hook never holds the session up.
  on('session.start', async ($, e, next) => {
    try {
      await $.command.register({ name: 'spec-manager', description: 'Show the Spec Manager pane (OpenSpec changes)' })
      const s = await sessionOf($)
      const closes = s.closes
      const open = await paneOpen($, s.hasOpened)
      // Closed while the engine was asked: it stays closed. Up but drawn nowhere yet:
      // nothing is read until a surface draws it, which arms it
      if (open && s.closes === closes) {
        s.hasOpened = true
        if (open === 'drawn') await arm($, s)
      }
    } catch {
      // No pane for this session; nothing else is held up
    }
    return next(e)
  })

  // A closed pane reads nothing more: its polling and clock stop, until /spec-manager
  // opens it again
  on('ui.close', { id: 'spec-manager' }, async ($, e, next) => {
    // Stopped before the close goes on, so an arm() still waiting sees it closed. A
    // session that cannot be found has nothing to stop
    const s = await sessionOf($).catch(() => undefined)
    if (s) {
      s.hasOpened = false
      s.closes++
      stopTimers(s)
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
    const opened = await $.ui.open({ id: PANE, title: TITLE })
    // A pane no surface draws yet (none attached) polls nothing: its first drawing arms it.
    // Opened again after a close, what it last read is old: read afresh at once. The bare
    // command reads everything afresh itself, below
    if (s.timers.length === 0 && opened?.isPlaced !== false) await arm($, s, arg !== '')
    // Leave the help page: it would hide the module or overview the command shows
    await update($, help, () => '')

    if (arg === '') {
      s.discovery = undefined
      s.isReset = true
      void refresh($, s, { force: true }).catch(ignore)
      return say('Spec Manager pane opened.')
    }

    const match = await findModule($, s, arg)
    const { discovery } = s
    if (!match || !discovery) {
      // The search itself failed: say why rather than "no match"
      const error = await lastError($)
      return say(error ? `openspec: ${error}` : `No OpenSpec module matches "${arg}".`)
    }
    if (discovery.paths.length === 0) return say('No OpenSpec module in this repository (no openspec/ folder).')
    const nameOf = (path: string) => moduleName(discovery.base, path)
    if (match.kind === 'several') return say(`Several modules match "${arg}": ${match.paths.map(nameOf).join(', ')}`)
    if (match.kind === 'none') return say(`No OpenSpec module matches "${arg}". Modules: ${discovery.paths.map(nameOf).join(', ')}`)
    // "all" with a single module shows that module
    const shown = await select($, s, match.path)
    return say(shown === ALL ? 'Showing every OpenSpec module.' : `Showing ${nameOf(shown)}.`)
  })

  // The matcher is written out: the validator reads it from this file's own literals
  on('ui.render', { component: 'Pane', requestId: 'spec-manager' }, ($, e) => renderPane($, e))
}
