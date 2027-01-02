// Spec Manager: a pane showing the OpenSpec changes of the repository, read from its
// files alone. The hooks: session start and end, the /spec-manager command, the pane.

import { atom, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { PANE, TITLE } from './config'
import { isSameTyping } from './files'
import { linkless, oneLine } from './format'
import { ALL, matchModule, moduleName, namesOf } from './model'
import { renderPane } from './pane'
import { arm, keepStart, lastError, openHere, paneOpen, readAsked, refresh, restorePlace, select } from './refresh'
import { endedKey, handOver, sessionOf, sessions, stopReading } from './session'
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
 * have appeared since, as one of several may be gone: the search under way is awaited,
 * then the tree searched once more.
 * A typo costs one walk of the tree, never a second one beside the first.
 */
async function findModule($: EngineInterface, s: Session, arg: string) {
  // No modules yet: wait for the search under way, or start one
  if (!s.discovery) await (s.running ?? refresh($, s, { force: true, rediscover: true })).catch(ignore)
  const match = () => (s.discovery ? matchModule(arg, s.discovery.paths, s.discovery.base) : undefined)
  const isUnsure = () => ['none', 'several'].includes(match()?.kind ?? '')
  while (isUnsure() && s.running) await s.running.catch(ignore)
  if (isUnsure()) await refresh($, s, { rediscover: true }).catch(ignore)
  return match()
}

/** A folder's name or an openspec error in the command's answers. It is the repository's
 *  own: it writes no line and makes no link in a message that reads as the plugin's. */
const shownText = (name: string) => linkless(oneLine(name))

export const register: Register = on => {
  // A session ended by /clear or a resume hands its state over to the session that goes
  // on in this process; any other end stops its timers and the refresh under way
  // Whatever fails, next(e) is still called: this hook never holds the end up.
  on('session.end', async ($, e, next) => {
    // endedKey catches the engine's refusals itself; a failure all the same falls back
    // to the event's id
    const key = await endedKey($, e.sessionId).catch(() => e.sessionId)
    const ended = sessions.get(key)
    sessions.delete(key)
    if (ended && (e.reason === 'clear' || e.reason === 'resume')) handOver(ended, (ms, fn) => $.clock.after(ms, fn))
    else if (ended) stopReading(ended)
    return next(e)
  })

  // The pane never opens by itself: a session start only registers /spec-manager, and
  // nothing in the repository is listed, read or run until that command. A start that
  // comes again while the pane is up (a reload, an enable, a worker respawn) finds its
  // timers gone and resumes the polling, in the repository /spec-manager was typed in; that
  // one not known, it waits for the command.
  // Whatever fails, next(e) is still called: this hook never holds the session up.
  on('session.start', async ($, e, next) => {
    try {
      await $.command.register({ name: 'spec-manager', description: 'Show the Spec Manager pane (OpenSpec changes)' })
      await keepStart($, e.cwd).catch(ignore)
      const s = await sessionOf($)
      const closes = s.closes
      const open = await paneOpen($, s.hasOpened)
      if (open) await restorePlace($, s)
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

  // A closed pane reads nothing more: its polling, its clock and the refresh under way
  // stop, until /spec-manager opens it again
  on('ui.close', { id: 'spec-manager' }, async ($, e, next) => {
    // Stopped before the close goes on, so an arm() still waiting sees it closed. A
    // session that cannot be found has nothing to stop
    const s = await sessionOf($).catch(() => undefined)
    if (s) stopReading(s)
    return next(e)
  })

  // /spec-manager            opens the pane and looks for the modules again
  // /spec-manager <module>   shows that module (its folder name or the end of its path)
  // /spec-manager all        shows the overview
  on('command.run', { command: 'spec-manager' }, async ($, e) => {
    const s = await sessionOf($)
    const arg = e.args.trim()
    // Typed here, so for this repository alone: the pane searches no other, wherever the
    // session's folder goes next
    const unread = await openHere($, s)
    const typed = s.place
    s.hasOpened = true
    const opened = await $.ui.open({ id: PANE, title: TITLE })
    // A pane no surface draws yet (none attached) polls nothing: its first drawing arms it.
    // Opened again after a close, what it last read is old: read afresh at once. The bare
    // command reads everything afresh itself, below. Its folder unreadable, it asks for it
    // again at once
    if (s.timers.length === 0 && opened?.isPlaced !== false) await arm($, s, arg !== '' || !s.place)
    // Leave the help page: it would hide the module or overview the command shows
    await update($, help, () => '')

    // The session's folder unreadable, nothing says which repository this is: the pane stays
    // on the one the command was typed in before. With none, it reads nothing until the
    // folder can be read and is where the session started, or the command is typed again
    if (unread !== undefined && !s.place) return say(`${unread}\nType /spec-manager again.`)
    const answer = (text: string) =>
      say(unread === undefined ? text : `${text}\n${unread}\nThe pane stays where the command was last typed: ${shownText(s.place?.cwd ?? '')}. Type /spec-manager again.`)

    // Typed again in another repository while this one was opening or searching: the pane
    // is there now, and these words named nothing of it
    const isHere = () => isSameTyping(s.place, typed)
    const movedOn = () => say('/spec-manager was typed in another repository since: the pane shows that one.')
    if (!isHere()) return movedOn()

    if (arg === '') {
      s.discovery = undefined
      s.isReset = true
      void refresh($, s, { force: true, asked: 'all', askedIn: typed }).catch(ignore)
      return answer('Spec Manager pane opened.')
    }

    const match = await findModule($, s, arg)
    if (!isHere()) return movedOn()
    const { discovery } = s
    if (!match || !discovery) {
      // The search itself failed: say why rather than "no match"
      const error = await lastError($)
      return answer(error ? `openspec: ${shownText(error)}` : `No OpenSpec module matches "${arg}".`)
    }
    if (discovery.paths.length === 0) return answer('No OpenSpec module in this repository (no openspec/ folder).')
    const nameOf = (path: string) => shownText(moduleName(discovery.base, path))
    if (match.kind === 'several') return answer(`Several modules match "${arg}": ${namesOf(discovery.base, match.paths).map(shownText).join(', ')}`)
    if (match.kind === 'none') return answer(`No OpenSpec module matches "${arg}". Modules: ${discovery.paths.map(nameOf).join(', ')}`)
    // "all" with a single module shows that module
    const isSure = match.others.length === 0
    const shown = await select($, s, match.path, isSure)
    // Typed, it also lets openspec download the presets missing there, and there alone:
    // not where the words name another module as well
    if (isSure) readAsked($, s, match.path === ALL ? 'all' : [match.path], typed)
    const others = isSure ? '' : ` "${arg}" also names: ${match.others.map(nameOf).join(', ')}.`
    return answer(shown === ALL ? 'Showing every OpenSpec module.' : `Showing ${nameOf(shown)}.${others}`)
  })

  // The matcher is written out: the validator reads it from this file's own literals
  on('ui.render', { component: 'Pane', requestId: 'spec-manager' }, ($, e) => renderPane($, e))
}
