// The help page, as in live-review: the OpenSpec cycle, each step numbered in the colour
// of who takes it; what each mark of the pane means; the commands

import { atom, update } from 'claude-code'
import type { EngineInterface, RenderChildren } from 'claude-code'

import type { Kit } from './kit'
import { POLL_MS } from './load'
import { BAR_H, BAR_W, CLAY, MUTED, NUMBER_D, WASH, barSvg, numberSvg, turnColor } from './svg'
import type { HelpTab, Turn } from '../types'

// The same state as pane.tsx's: the state scan reads the atoms a file writes in its own consts
const help = atom({ plugin: 'spec-manager', key: 'help' } as const, '' as '' | HelpTab)

const HELP_TABS: readonly (readonly [HelpTab, string])[] = [
  ['cycle', 'The cycle'],
  ['marks', 'Marks'],
  ['commands', 'Commands'],
]
// Every OpenSpec step, in order: who takes it, its name, what it does, whether it may be
// skipped. Reviewing is no command: the pane reads it from the files, all written and
// no task checked
const HELP_CYCLE: readonly (readonly [Turn, string, string, boolean])[] = [
  ['you', '/openspec-explore', 'Think it through with the AI first: nothing is written.', true],
  ['ai', '/openspec-propose', 'The AI writes the proposal, the specs, the design and the tasks.', false],
  ['you', 'You review the plan', 'Open questions first; the pane shows it all.', false],
  ['ai', '/openspec-update-change', 'The AI revises the plan as your review asks, and keeps it coherent.', true],
  ['ai', '/openspec-apply-change', 'The AI builds and checks the tasks off; the green bar moves.', false],
  ['ai', '/openspec-sync-specs', "The change's specs merged into the module's, without archiving.", true],
  ['you', '/openspec-archive-change', "Every task checked: you close the change, its specs join the module's.", false],
]
const HELP_COMMANDS: readonly (readonly [string, string])[] = [
  ['/spec-manager', 'Opens the pane, or brings it back'],
  ['/spec-manager <module>', 'Opens one module, by its name or the end of its path'],
  ['/spec-manager all', 'Back to every module'],
]

// The help page in place of the pane's own: a way back, the tabs, the open tab's body
export function helpPage($: EngineInterface, kit: Kit, tab: HelpTab) {
  const { Box, Text, Button, Svg, Markdown, air, logo, turnTag } = kit
  // Its pieces side by side, each a child of the row: grouped in one, they would stack
  const card = (key: string, ...content: RenderChildren[]) => (
    <Box key={key} flexDirection="row" columnGap={1} borderStyle={Svg ? 'round' : undefined} borderColor={MUTED} backgroundColor={Svg ? WASH : undefined} paddingX={Svg ? 1 : 0}>
      {content}
    </Box>
  )
  // A mark as the pane draws it, then what it means
  const mark = (key: string, drawn: any, meaning: string) => (
    <Box key={`help-mark:${key}`} flexDirection="row" columnGap={1}>
      <Box width={7} flexShrink={0}>
        {drawn}
      </Box>
      <Box flexShrink={1} minWidth={0}>
        <Text dimColor>{meaning}</Text>
      </Box>
    </Box>
  )
  const body = {
    cycle: (
      <Box flexDirection="column" gap={air(1)}>
        {HELP_CYCLE.map(([turn, title, text, isOptional], i) =>
          card(
            `help-step:${i}`,
            Svg ? (
              <Svg source={numberSvg(i + 1, turnColor(turn))} alt={`${i + 1}`} width={NUMBER_D} height={NUMBER_D} />
            ) : (
              <Text bold color={turnColor(turn)}>
                {i + 1}.
              </Text>
            ),
            <Box flexDirection="column" flexShrink={1} minWidth={0}>
              <Text>
                <Text bold>{title}</Text>
                {isOptional && <Text dimColor> · optional</Text>}
              </Text>
              <Text dimColor>{text}</Text>
            </Box>,
          ),
        )}
      </Box>
    ),
    marks: (
      <Box flexDirection="column" gap={air(1)}>
        <Box flexDirection="column">
          {mark('you', turnTag('you', 'help'), 'Your move, on a change of yours')}
          {mark('ai', turnTag('ai', 'help'), "The AI's move")}
        </Box>
        <Box flexDirection="column">
          {mark('task', <Text color={CLAY}>◦</Text>, 'A task to do: the AI builds them all')}
          {mark('done', <Text color={MUTED}>✓</Text>, 'Done')}
          {mark(
            'bar',
            Svg ? <Svg source={barSvg({ done: 2, total: 3 })} alt="2 of 3" width={BAR_W} height={BAR_H} /> : <Text dimColor>2/3</Text>,
            'Tasks checked, against the spec',
          )}
          {Markdown && mark('link', <Text>↗</Text>, 'Opens the document the line was read from, in the Files tab')}
        </Box>
      </Box>
    ),
    commands: (
      <Box flexDirection="column" gap={air(1)}>
        <Box flexDirection="column">
          {HELP_COMMANDS.map(([command, text]) => (
            <Box key={`help-command:${command}`} flexDirection="row" columnGap={1}>
              <Box width={23} flexShrink={0}>
                <Text bold>{command}</Text>
              </Box>
              <Box flexShrink={1} minWidth={0}>
                <Text dimColor>{text}</Text>
              </Box>
            </Box>
          ))}
        </Box>
        <Text dimColor>It reads the openspec/ folders every {POLL_MS / 1000} s, never the conversation.</Text>
      </Box>
    ),
  }
  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" alignItems="center" columnGap={1}>
        <Button key="help:back" label="← Back" variant="secondary" onPress={() => update($, help, () => '')} />
        {/* In plain text: terracotta is the AI's, blue yours */}
        <Text bold>How spec manager works</Text>
        {logo}
      </Box>
      {/* The tabs: the one open at full strength, the others dimmed */}
      <Box flexDirection="row" columnGap={2} flexWrap="wrap">
        {HELP_TABS.map(([name, label]) => (
          <Button key={`help-tab:${name}`} label={label} plain dimColor={name !== tab} onPress={() => update($, help, () => name)} />
        ))}
      </Box>
      {body[tab]}
    </Box>
  )
}
