// The overview: every module of the repository, a card for each with changes in progress

import type { EngineInterface } from 'claude-code'

import { ago, footer } from './kit'
import type { Kit } from './kit'
import { select } from './load'
import type { Session } from './load'
import { DOT, GREEN, MUTED, WASH, dotsSvg, dotsWidth, turnColor } from './svg'
import type { Module } from '../types'

// Several modules and none picked: those with changes in progress, the ones waiting on
// you on top; then those with nothing in progress, then those openspec failed in
export function overviewPage($: EngineInterface, kit: Kit, modules: Module[], session: Session, updatedAt: number, now: number | undefined) {
  const { Box, Text, Button, Svg, air, brand, turnTag, turnCounts, legend, heading, frame } = kit
  const rank = (m: Module) => (m.you > 0 ? 0 : m.ai > 0 ? 1 : 2)
  // Latest activity first, by the dates themselves; one that does not parse goes last
  const activity = (m: Module) => {
    const at = Date.parse(m.lastModified ?? '')
    return Number.isFinite(at) ? at : -Infinity
  }
  const byActivity = (a: Module, b: Module) => activity(b) - activity(a) || 0
  const active = modules.filter(m => m.changes > 0).sort((a, b) => rank(a) - rank(b) || byActivity(a, b))
  const idle = modules.filter(m => m.changes === 0 && !m.error)
  const failing = modules.filter(m => m.error)
  const yours = modules.reduce((n, m) => n + m.you, 0)
  const ais = modules.reduce((n, m) => n + m.ai, 0)
  const caption = (label: string) => (
    <Box marginTop={1}>
      <Text dimColor bold>
        {label}
      </Text>
    </Box>
  )
  // One card per module, one line per change: name | dots | tag. The two right
  // columns have fixed widths, so the dots line up whatever the tag says
  const TAG_COLUMN = 12
  const changeLine = (line: Module['items'][number]) => (
    <Box flexDirection="row" alignItems="center" paddingLeft={2}>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text wrap="truncate-end">
          {line.name}
        </Text>
      </Box>
      <Box flexShrink={0} marginLeft={1}>
        {Svg ? (
          <Svg
            source={dotsSvg(line.step, line.steps, turnColor(line.turn))}
            alt={`step ${line.step + 1} of ${line.steps}`}
            width={dotsWidth(line.steps)}
            height={DOT}
          />
        ) : (
          // One per step: done, current in the actor's colour, to come
          <Text>
            <Text dimColor>{'●'.repeat(Math.max(0, line.step))}</Text>
            <Text bold color={turnColor(line.turn)}>◉</Text>
            <Text dimColor>{'○'.repeat(Math.max(0, line.steps - 1 - line.step))}</Text>
          </Text>
        )}
      </Box>
      <Box flexShrink={0} width={TAG_COLUMN} marginLeft={1} overflow="hidden">
        {turnTag(line.turn, line.name)}
      </Box>
    </Box>
  )
  // The card lights its frame under the pointer, and carries a real button: a
  // plain label alone gave no sign it could be clicked
  const card = (m: Module) => (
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
      <Box flexDirection="row" alignItems="center">
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          {/* Plain text: on the desktop a plain Button took two clicks; Open is the action */}
          <Text bold wrap="truncate-end">
            {m.name}
          </Text>
        </Box>
        <Box flexShrink={0} marginLeft={1}>
          <Text dimColor>{m.lastModified && now !== undefined ? ago(m.lastModified, now) : ''}</Text>
        </Box>
        <Box flexShrink={0} marginLeft={1}>
          <Button key={`open:${m.path}`} label="Open ›" variant="secondary" onPress={() => select($, session, m.path)} />
        </Box>
      </Box>
      {m.items.map(changeLine)}
    </Box>
  )
  // A module with nothing in progress needs no card: one line, still a way in
  const row = (m: Module) => (
    <Box flexDirection="column" marginTop={1}>
      <Box flexDirection="row" alignItems="center">
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Text dimColor wrap="truncate-end">
            {m.name}
          </Text>
        </Box>
        <Box flexShrink={0} marginLeft={1}>
          <Button key={`open:${m.path}`} label="Open ›" variant="secondary" onPress={() => select($, session, m.path)} />
        </Box>
      </Box>
      {m.error && (
        <Box paddingLeft={2} minWidth={0}>
          <Text color="error" wrap="truncate-end">openspec: {m.error}</Text>
        </Box>
      )}
    </Box>
  )
  return (
    <Box flexDirection="column">
      {brand}
      {frame(
        <Box flexDirection="column">
          {heading('MODULES', modules.length, (yours > 0 || ais > 0) && turnCounts(yours, ais))}
          {active.length > 0 && caption('IN PROGRESS')}
          {active.map(m => card(m))}
          {idle.length > 0 && caption('NO ACTIVE CHANGE')}
          {idle.map(row)}
          {failing.length > 0 && caption('OPENSPEC FAILED')}
          {failing.map(row)}
        </Box>,
        false,
      )}
      {legend}
      <Text dimColor>{'/spec-manager <module> also opens one'} · {footer(session.nextPollAt, updatedAt, now, session.found?.isCut)}</Text>
    </Box>
  )
}
