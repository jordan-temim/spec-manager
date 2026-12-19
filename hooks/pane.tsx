// The pane: reads what it is drawn from and picks the page, the help, the overview of the
// modules, or one module with its changes, specs and archive

import { atom, read } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import { helpPage } from './help'
import { kitOf } from './kit'
import { sessionOf } from './load'
import { ALL, isNotInstalled } from './model'
import { modulePage } from './module'
import { overviewPage } from './overview'
import type { HelpTab, View } from '../types'

// What the tests and the other files read of the pane's words
export { ago, clock, footer } from './kit'
export { PHASE_LABEL } from './module'

// The same state as load.ts's: the state scan reads the atoms a file writes in its own consts
const view = atom({ plugin: 'spec-manager', key: 'view' } as const, { roots: [], modules: [] } as View)
// Sections the reader opened or closed; any other one is open only while it is the current one
const expanded = atom({ plugin: 'spec-manager', key: 'expanded' } as const, {} as Record<string, boolean>)
// The help page's tab while it is open; '' while the pane shows the modules
const help = atom({ plugin: 'spec-manager', key: 'help' } as const, '' as '' | HelpTab)

// The pane, drawn from the view and the session
export async function renderPane($: EngineInterface, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const kit = kitOf($, e)
  const { Box, Text } = kit
  const { roots, modules, selected, error, updatedAt, now } = await read($, view)
  const opened = await read($, expanded)
  const helpTab = await read($, help)
  const session = await sessionOf($)

  if (helpTab) return helpPage($, kit, helpTab)

  if (error) {
    return (
      <Box flexDirection="column">
        <Text color="error">openspec: {error}</Text>
        {/* Not found is a PATH matter; anything else is openspec's own answer, said above */}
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

  if (selected === ALL && modules.length > 1) return overviewPage($, kit, modules, session, updatedAt, now)
  return modulePage($, kit, e, { roots, modules, selected, opened, session, updatedAt, now })
}
