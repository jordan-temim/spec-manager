// The pane: reads the state and picks the page to draw, the help, the overview of the
// modules, or one module.

import { atom, read } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import { helpPage } from './help'
import { kitOf } from './kit'
import { ALL, isNotInstalled } from './model'
import { modulePage } from './module'
import { overviewPage } from './overview'
import { arm, paneOpen } from './refresh'
import { sessionOf } from './session'
import type { Session } from './session'
import type { HelpTab, View } from '../types'

// Every file that reads or writes a piece of state declares its atom itself: the
// validator only follows atoms declared in the file's own consts
const view = atom({ plugin: 'spec-manager', key: 'view' } as const, { modules: [] } as View)
const expanded = atom({ plugin: 'spec-manager', key: 'expanded' } as const, {} as Record<string, boolean>)
const help = atom({ plugin: 'spec-manager', key: 'help' } as const, '' as '' | HelpTab)

/** Starts the polling again for a pane drawn with none running, unless the pane was
 *  closed since the drawing began, or the engine no longer lists it: a drawing that
 *  finishes after its close must not read the repository again. */
async function rearm($: EngineInterface, session: Session, closes: number) {
  const open = await paneOpen($, true).catch(() => undefined)
  if (!open || session.closes !== closes || session.timers.length > 0) return
  session.hasOpened = true
  await arm($, session)
}

export async function renderPane($: EngineInterface, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const kit = kitOf($, e)
  const { Box, Text } = kit
  const session = await sessionOf($)
  // Counted before the reads below: a close that lands while they wait is seen
  const closes = session.closes
  const { modules, selected, selectedData, error, updatedAt, now } = await read($, view)
  const opened = await read($, expanded)
  const helpTab = await read($, help)
  // Drawn, so open, yet nothing polls for it: after a reload, or a /clear whose state no
  // one took in time. Its drawing starts the polling again rather than freezing it
  if (session.timers.length === 0) void rearm($, session, closes)

  if (helpTab) return helpPage($, kit, helpTab)

  if (error) {
    return (
      <Box flexDirection="column">
        <Text color="error">openspec: {error}</Text>
        {isNotInstalled(error) ? (
          <Text dimColor>Check that `openspec` is on the PATH (~/.local/bin/openspec).</Text>
        ) : (
          <Text dimColor>openspec ran but failed in every module.</Text>
        )}
      </Box>
    )
  }
  if (updatedAt === undefined) return <Text dimColor>Loading…</Text>
  if (modules.length === 0) return <Text dimColor>No openspec/ folder in this repository.</Text>

  const clock = { nextPollAt: session.nextPollAt, updatedAt, now, isCut: session.discovery?.isCut ?? false }
  if (selected === ALL && modules.length > 1) return overviewPage($, kit, { modules, session, clock })
  return modulePage($, kit, { bodyColumns: e.props.bodyColumns, data: selectedData, modules, selected, opened, session, clock })
}
