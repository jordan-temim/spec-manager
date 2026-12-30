// One module: its changes, its main specs and its archive.

import type { EngineInterface, RenderChildren } from 'claude-code'

import { changeBlock, chevron } from './change'
import type { ChangeContext } from './change'
import { footer, plural, printable } from './format'
import type { PaneClock } from './format'
import { FRAME_INSET } from './kit'
import type { Kit } from './kit'
import { ALL, countTurns } from './model'
import { select } from './refresh'
import type { Session } from './session'
import { RULE_SVG } from './svg'
import type { ModuleData, ModuleSummary } from '../types'

/** The rule between two changes on the terminal never gets narrower than this. */
const RULE_MIN = 10

export type ModuleState = {
  /** The pane's width in columns. */
  bodyColumns: number
  /** The selected module as read; absent while it loads. */
  data?: ModuleData
  modules: ModuleSummary[]
  selected?: string
  /** Blocks the reader opened or closed, by id. */
  opened: Record<string, boolean>
  session: Session
  clock: PaneClock
}

type CollapsibleBlock = {
  label: string
  /** The block's id in the `expanded` state; also its chevron's key. */
  id: string
  count: number
  /** Not read yet (light read) or not readable (openspec failed): no count, no "(none)". */
  unread?: 'loading' | 'failed'
  items: RenderChildren
}

export function modulePage($: EngineInterface, kit: Kit, state: ModuleState) {
  const { Box, Text, Button, Svg, brand, turnCounts, legend, heading, frame } = kit
  const { data, modules, selected, opened, session, clock } = state
  const current = modules.find(m => m.path === selected)
  const none = (
    <Text dimColor italic>
      {'  '}(none)
    </Text>
  )

  // With several modules: where we are, and the way back to the overview. Shown even for
  // a module no longer listed, so the page is never a dead end
  const otherCount = current ? modules.length - 1 : modules.length
  const nav =
    modules.length > 1 ? (
      <Box flexDirection="row" alignItems="center" marginBottom={1}>
        <Button key="modules:all" label="‹ All modules" variant="secondary" onPress={() => select($, session, ALL)} />
        <Box flexShrink={1} minWidth={0} marginLeft={2}>
          <Text wrap="truncate-end">
            <Text bold>{current?.name ?? selected?.split('/').pop() ?? 'module'}</Text>
            <Text dimColor> · {plural(otherCount, 'other module')}</Text>
          </Text>
        </Box>
      </Box>
    ) : null

  if (!data) {
    return (
      <Box flexDirection="column">
        {brand}
        {nav}
        <Text dimColor>Loading {current?.name ?? 'module'}…</Text>
      </Box>
    )
  }

  const { changes, specs, archived, archivedTotal, error } = data
  const isLight = data.isLight === true
  const unread = isLight ? 'loading' : error ? 'failed' : undefined
  const ctx: ChangeContext = { kit, opened, modulePath: data.path, bodyColumns: state.bodyColumns, isLight, now: clock.now }

  const rule = (
    <Box marginY={1}>
      {Svg ? (
        <Svg source={RULE_SVG} alt="separator" height={1} />
      ) : (
        // As wide as the frame's inside: the terminal's full width would wrap
        <Text dimColor>{'─'.repeat(Math.max(RULE_MIN, state.bodyColumns - FRAME_INSET))}</Text>
      )}
    </Box>
  )

  /** A block that starts closed, its heading and count only: a long list would fill the pane. */
  const collapsible = ({ label, id, count, unread, items }: CollapsibleBlock) => {
    const isOpen = opened[id] ?? false
    return frame(
      <Box flexDirection="column">
        {unread
          ? heading(label, unread === 'loading' ? '…' : '?', { isClosed: true })
          : heading(label, count, {
              badge: count > 0 && chevron($, kit, { key: id, id, isOpen, isOpenByDefault: false }),
              isClosed: count > 0 && !isOpen,
            })}
        {!unread && count === 0 && none}
        {isOpen && items}
      </Box>,
    )
  }

  const { youCount, aiCount } = countTurns(changes)
  return (
    <Box flexDirection="column">
      {brand}
      {nav}
      {frame(
        <Box flexDirection="column">
          {heading('CHANGES', changes.length, { badge: changes.length > 0 && turnCounts(youCount, aiCount) })}
          {error && <Text color="error">openspec: {error}</Text>}
          {changes.length === 0 && !error && none}
          {/* Keyed by module and change: a change archived between two looks takes no
              other change's place */}
          {changes.map((change, i) => (
            <Box key={`change:${data.path}:${change.name}`} flexDirection="column">
              {i > 0 && rule}
              {changeBlock($, ctx, change)}
            </Box>
          ))}
        </Box>,
      )}

      {collapsible({
        label: 'SPECS',
        id: 'block:specs',
        count: specs.length,
        unread,
        items: specs.map(spec => (
          <Box flexDirection="row" paddingLeft={1}>
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              <Text wrap="truncate-end">
                <Text dimColor>▪ </Text>
                {printable(spec.id)}
              </Text>
            </Box>
            <Text dimColor> {spec.requirements} req</Text>
          </Box>
        )),
      })}

      {collapsible({
        label: 'ARCHIVED',
        id: 'block:archived',
        count: archivedTotal,
        unread,
        items: (
          <Box flexDirection="column">
            {archived.map(name => (
              <Box paddingLeft={1}>
                <Text dimColor wrap="truncate-end">
                  ✓ {printable(name)}
                </Text>
              </Box>
            ))}
            {archivedTotal > archived.length && (
              <Box paddingLeft={1}>
                <Text dimColor italic>
                  + {archivedTotal - archived.length} more
                </Text>
              </Box>
            )}
          </Box>
        ),
      })}

      {legend}
      <Text dimColor>{footer(clock)}</Text>
    </Box>
  )
}
