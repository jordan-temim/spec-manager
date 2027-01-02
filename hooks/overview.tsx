// The overview: every module of the repository. A card per module with changes in
// progress, a line for each of the others.

import type { EngineInterface } from 'claude-code'

import { ago, footer, oneLine } from './format'
import type { PaneClock } from './format'
import type { Kit } from './kit'
import { select } from './refresh'
import type { Session } from './session'
import { DOT, GREEN, MUTED, WASH, dotsSvg, dotsWidth, turnColor } from './svg'
import type { ChangeLine, ModuleSummary } from '../types'

/** The tag column of a card's change lines has a fixed width, so the dots line up
 *  whatever the tag says. */
const TAG_COLUMN = 12

export type OverviewState = {
  modules: ModuleSummary[]
  session: Session
  clock: PaneClock
}

/** Modules waiting on you first, then on the AI, then by latest activity. */
function rankActive(modules: ModuleSummary[]) {
  const rank = (m: ModuleSummary) => (m.youCount > 0 ? 0 : m.aiCount > 0 ? 1 : 2)
  // A date that does not parse goes last
  const activity = (m: ModuleSummary) => {
    const at = Date.parse(m.lastModified ?? '')
    return Number.isFinite(at) ? at : -Infinity
  }
  return modules.filter(m => m.changeCount > 0 || m.unshownChanges).sort((a, b) => rank(a) - rank(b) || activity(b) - activity(a) || 0)
}

export function overviewPage($: EngineInterface, kit: Kit, { modules, session, clock }: OverviewState) {
  const { Box, Text, Button, Svg, air, brand, turnTag, turnCounts, legend, heading, frame, lineOf, more, unshownChanges } = kit
  const active = rankActive(modules)
  const idle = modules.filter(m => m.changeCount === 0 && !m.unshownChanges && !m.error)
  const failing = modules.filter(m => m.error)
  const youCount = modules.reduce((n, m) => n + m.youCount, 0)
  const aiCount = modules.reduce((n, m) => n + m.aiCount, 0)

  const caption = (label: string) => (
    <Box marginTop={1}>
      <Text dimColor bold>
        {label}
      </Text>
    </Box>
  )

  /** A module's name, an optional detail, and its Open button. A real button: a plain
   *  label gave no sign it could be pressed. */
  const moduleHeader = (m: ModuleSummary, { isDim = false, detail = '' }: { isDim?: boolean; detail?: string } = {}) => (
    <Box flexDirection="row" alignItems="center">
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text bold={!isDim} dimColor={isDim} wrap="truncate-end">
          {lineOf(oneLine(m.name))}
        </Text>
      </Box>
      {detail !== '' && (
        <Box flexShrink={0} marginLeft={1}>
          <Text dimColor>{detail}</Text>
        </Box>
      )}
      <Box flexShrink={0} marginLeft={1}>
        <Button key={`open:${m.path}`} label="Open ›" variant="secondary" onPress={() => select($, session, m.path)} />
      </Box>
    </Box>
  )

  /** A change in a card: its name, its steps as dots, its tag. */
  const changeLine = (line: ChangeLine) => (
    <Box key={`change:${line.name}`} flexDirection="row" alignItems="center" paddingLeft={2}>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text wrap="truncate-end">{line.name}</Text>
      </Box>
      <Box flexShrink={0} marginLeft={1}>
        {Svg ? (
          <Svg source={dotsSvg(line.step, line.steps, turnColor(line.turn), line.turn === 'you')} alt={`step ${line.step + 1} of ${line.steps}`} width={dotsWidth(line.steps)} height={DOT} />
        ) : (
          <Text>
            <Text dimColor>{'●'.repeat(Math.max(0, line.step))}</Text>
            <Text bold color={turnColor(line.turn)}>{line.turn === 'you' ? '◎' : '◉'}</Text>
            <Text dimColor>{'○'.repeat(Math.max(0, line.steps - 1 - line.step))}</Text>
          </Text>
        )}
      </Box>
      <Box flexShrink={0} width={TAG_COLUMN} marginLeft={1} overflow="hidden">
        {turnTag(line.turn, line.name)}
      </Box>
    </Box>
  )

  /** A module with changes in progress. Its frame lights up under the pointer. */
  const card = (m: ModuleSummary) => (
    <Box
      key={`card:${m.path}`}
      flexDirection="column"
      borderStyle="round"
      borderColor={MUTED}
      backgroundColor={Svg ? WASH : undefined}
      hover={{ borderColor: GREEN, borderDimColor: false }}
      paddingX={1}
      marginTop={air(1)}
      overflow="hidden"
    >
      {moduleHeader(m, { detail: m.lastModified && clock.now !== undefined ? ago(m.lastModified, clock.now) : '' })}
      {m.changeLines.map(changeLine)}
      {more(m.changeCount - m.changeLines.length)}
      {unshownChanges(m.unshownChanges)}
    </Box>
  )

  /** A module with nothing in progress, or whose openspec failed: one line, still a way in. */
  const row = (m: ModuleSummary) => (
    <Box key={`row:${m.path}`} flexDirection="column" marginTop={1}>
      {moduleHeader(m, { isDim: true })}
      {m.error && (
        <Box paddingLeft={2} minWidth={0}>
          <Text color="error" wrap="truncate-end">openspec: {lineOf(oneLine(m.error))}</Text>
        </Box>
      )}
    </Box>
  )

  return (
    <Box flexDirection="column">
      {brand}
      {frame(
        <Box flexDirection="column">
          {heading('MODULES', modules.length, { badge: (youCount > 0 || aiCount > 0) && turnCounts(youCount, aiCount) })}
          {active.length > 0 && caption('IN PROGRESS')}
          {active.map(card)}
          {idle.length > 0 && caption('NO ACTIVE CHANGE')}
          {idle.map(row)}
          {failing.length > 0 && caption('OPENSPEC FAILED')}
          {failing.map(row)}
        </Box>,
        { isWashed: false },
      )}
      {legend}
      <Text dimColor>{'/spec-manager <module> also opens one'} · {footer(clock)}</Text>
    </Box>
  )
}
