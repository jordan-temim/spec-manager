// The help page: the OpenSpec cycle, each step numbered in the colour of who takes it;
// what each mark of the pane means; the commands.

import { atom, update } from 'claude-code'
import type { EngineInterface, RenderChildren } from 'claude-code'

import { POLL_MS } from './config'
import type { Kit } from './kit'
import { BAR_H, BAR_W, BLUE, CLAY, DOT, MUTED, NUMBER_D, WASH, barSvg, dotsSvg, numberSvg, turnColor } from './svg'
import type { HelpTab, Turn } from '../types'

// Every file that reads or writes a piece of state declares its atom itself: the
// validator only follows atoms declared in the file's own consts
const help = atom({ plugin: 'spec-manager', key: 'help' } as const, '' as '' | HelpTab)

const MARK_W = 7 // the column a mark is drawn in, before its meaning
const COMMAND_W = 23 // the column a command is written in, before what it does

const HELP_TABS: readonly { tab: HelpTab; label: string }[] = [
  { tab: 'cycle', label: 'The cycle' },
  { tab: 'marks', label: 'Marks' },
  { tab: 'commands', label: 'Commands' },
]

/** Every step of the OpenSpec cycle, in order. Reviewing runs no command: the pane tells
 *  it from the files, all written and no task checked. */
const HELP_CYCLE: readonly { turn: Turn; title: string; text: string; isOptional: boolean }[] = [
  { turn: 'you', title: '/openspec-explore', text: 'Think it through with the AI first: nothing is written.', isOptional: true },
  { turn: 'ai', title: '/openspec-propose', text: 'The AI writes the proposal, the specs, the design and the tasks.', isOptional: false },
  { turn: 'you', title: 'You review the plan', text: 'Open questions first; the pane shows it all.', isOptional: false },
  { turn: 'ai', title: '/openspec-update-change', text: 'The AI revises the plan as your review asks, and keeps it coherent.', isOptional: true },
  { turn: 'ai', title: '/openspec-apply-change', text: 'The AI builds and checks the tasks off; the green bar moves.', isOptional: false },
  { turn: 'ai', title: '/openspec-sync-specs', text: "The change's specs merged into the module's, without archiving.", isOptional: true },
  { turn: 'you', title: '/openspec-archive-change', text: "Every task checked: you close the change, its specs join the module's.", isOptional: false },
]

const HELP_COMMANDS: readonly { command: string; text: string }[] = [
  { command: '/spec-manager', text: 'Opens the pane, or brings it back' },
  { command: '/spec-manager <module>', text: 'Opens one module, by its name or the end of its path' },
  { command: '/spec-manager all', text: 'Back to every module' },
]

/** The help page, in place of the pane's own: a way back, the tabs, the open tab. */
export function helpPage($: EngineInterface, kit: Kit, tab: HelpTab) {
  const { Box, Text, Button, Svg, Markdown, air, logo, turnTag } = kit
  // Each piece is its own child of the row: grouped in one element, they would stack
  const card = (key: string, ...content: RenderChildren[]) => (
    <Box key={key} flexDirection="row" columnGap={1} borderStyle={Svg ? 'round' : undefined} borderColor={MUTED} backgroundColor={Svg ? WASH : undefined} paddingX={Svg ? 1 : 0}>
      {content}
    </Box>
  )
  /** A mark as the pane draws it, then what it means. */
  const mark = (key: string, drawn: RenderChildren, meaning: string) => (
    <Box key={`help-mark:${key}`} flexDirection="row" columnGap={1}>
      <Box width={MARK_W} flexShrink={0}>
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
        {HELP_CYCLE.map(({ turn, title, text, isOptional }, i) =>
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
        <Text dimColor>On OpenSpec 1.x, they may be /opsx:explore, /opsx:propose, /opsx:update, /opsx:apply, /opsx:sync and /opsx:archive.</Text>
      </Box>
    ),
    marks: (
      <Box flexDirection="column" gap={air(1)}>
        <Box flexDirection="column">
          {mark('you', turnTag('you', 'help'), 'Your move, on a change of yours')}
          {mark('ai', turnTag('ai', 'help'), "The AI's move")}
        </Box>
        <Box flexDirection="column">
          {mark('filled', Svg ? <Svg source={dotsSvg(0, 1, CLAY)} alt="filled" width={DOT} height={DOT} /> : <Text color={CLAY}>◐ ◉</Text>, 'A step the AI holds')}
          {mark('outlined', Svg ? <Svg source={dotsSvg(0, 1, BLUE, true)} alt="outlined" width={DOT} height={DOT} /> : <Text color={BLUE}>◎</Text>, 'A step waiting on you')}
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
          {HELP_COMMANDS.map(({ command, text }) => (
            <Box key={`help-command:${command}`} flexDirection="row" columnGap={1}>
              <Box width={COMMAND_W} flexShrink={0}>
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
        <Text bold>How spec manager works</Text>
        {logo}
      </Box>
      {/* The open tab at full strength, the others dimmed */}
      <Box flexDirection="row" columnGap={2} flexWrap="wrap">
        {HELP_TABS.map(({ tab: name, label }) => (
          <Button key={`help-tab:${name}`} label={label} plain dimColor={name !== tab} onPress={() => update($, help, () => name)} />
        ))}
      </Box>
      {body[tab]}
    </Box>
  )
}
