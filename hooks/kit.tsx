// The pieces the pane's pages share: the surface's elements, the logo and the help
// button, the YOU / AI tags, headings and frames.

import { atom, update } from 'claude-code'
import type { EngineInterface, RenderChildren, RenderInput } from 'claude-code'

import { cutText, plural, rowsOf } from './format'
import { TURN_D, turnSvg } from './loader'
import { BLUE, BRAND_H, BRAND_SVG, BRAND_W, CLAY, GREEN, MUTED, WASH, turnColor } from './svg'
import type { HelpTab, Turn } from '../types'

// Every file that reads or writes a piece of state declares its atom itself: the
// validator only follows atoms declared in the file's own consts
const help = atom({ plugin: 'spec-manager', key: 'help' } as const, '' as '' | HelpTab)

/** A frame's padding on each side; its border and padding on both sides together. */
export const FRAME_PAD = 1
export const FRAME_INSET = 2 * (1 + FRAME_PAD)

/** What stands before each further row of `quoted`, and the least columns its rows are
 *  cut to. */
const QUOTE_MARK = '│ '
const QUOTE_MIN = 4

export type Kit = ReturnType<typeof kitOf>

export type HeadingOptions = {
  /** Drawn at the right end of the heading: tag counts, a chevron. */
  badge?: RenderChildren
  /** A closed block has nothing under its heading, so no space below it. */
  isClosed?: boolean
}

/**
 * The pieces, made once per drawing for the surface it is drawn on.
 *
 * The desktop draws SVG and Markdown; the terminal draws text only, so there the counts
 * stand in for the bars and symbols for the stepper. Both are asked by surface, since
 * newer terminals carry an Svg element that draws nothing.
 *
 * Groups are column Boxes rather than `<>…</>`: a fragment builds the same Box, but types
 * its children more narrowly (no `cond && …`, no mapped list).
 */
export function kitOf($: EngineInterface, e: RenderInput<'Pane'>) {
  const elements = $.ui.resolve(e)
  const { Box, Text, Button } = elements
  const Svg = e.surface !== 'terminal' && 'Svg' in elements ? elements.Svg : undefined
  // Only the desktop's Markdown opens a file link (in the Files tab). Its Link element
  // draws one as plain text, and the terminal has nothing to open it with.
  const Markdown = e.surface !== 'terminal' && 'Markdown' in elements ? elements.Markdown : undefined
  /** Blank rows: a terminal row is far taller than a pixel, so it gets one fewer. */
  const air = (rows: number) => (Svg ? rows : rows - 1)

  const logo = (
    <Box flexDirection="row" justifyContent="flex-end" flexGrow={1}>
      {Svg ? (
        <Svg source={BRAND_SVG} alt="Spec Manager" width={BRAND_W} height={BRAND_H} />
      ) : (
        <Text>
          <Text color={MUTED}>●</Text>
          <Text dimColor>─</Text>
          <Text color={CLAY}>●</Text>
          <Text dimColor>─</Text>
          <Text color={BLUE}>○ </Text>
          <Text bold color={GREEN}>spec</Text>
          <Text> manager</Text>
        </Text>
      )}
    </Box>
  )

  /** The help button on the left, the logo on the right. */
  const brand = (
    <Box marginBottom={1} flexDirection="row" alignItems="center">
      <Button key="help:open" label="? Help" variant="secondary" onPress={() => update($, help, () => 'cycle')} />
      {logo}
    </Box>
  )

  /**
   * Who takes the next step. On the desktop a bead with a loader running round it; on the
   * terminal the word in reverse video. `seed` (a change's name) gives each loader its own
   * rhythm, so tags never move in step.
   */
  const turnTag = (turn: Turn, seed: string) =>
    Svg ? (
      <Svg source={turnSvg(turn, seed)} alt={turn === 'you' ? 'YOU' : 'AI'} width={TURN_D} height={TURN_D} isInteractive />
    ) : (
      <Text bold inverse color={turnColor(turn)}>
        {turn === 'you' ? ' YOU ' : ' AI '}
      </Text>
    )

  /** "1 [YOU]  2 [AI]": the count before the tag, which inside it read like a score. A
   *  count at zero draws nothing. */
  const turnCounts = (youCount: number, aiCount: number) => (
    <Box flexDirection="row" alignItems="center" flexShrink={0}>
      {youCount > 0 && <Text>{youCount} </Text>}
      {youCount > 0 && turnTag('you', 'count')}
      {youCount > 0 && aiCount > 0 && <Text>{'  '}</Text>}
      {aiCount > 0 && <Text>{aiCount} </Text>}
      {aiCount > 0 && turnTag('ai', 'count')}
    </Box>
  )

  /** What the tags mean: the kind of the next step, not who is acting right now. */
  const legend = (
    <Text dimColor>
      <Text bold color={CLAY}>AI</Text> builds · <Text bold color={BLUE}>YOU</Text> act
    </Text>
  )

  /** A block's heading: its label in bold, a count, and an optional badge on the right. */
  const heading = (label: string, count: number | string, { badge, isClosed = false }: HeadingOptions = {}) => (
    <Box flexDirection="row" alignItems="center" marginBottom={isClosed ? 0 : 1}>
      <Text bold>{label}</Text>
      <Box flexGrow={1}>
        <Text dimColor> {count}</Text>
      </Box>
      {badge}
    </Box>
  )

  /**
   * A block in a thin rounded frame. The border is a fixed mid grey: the theme's dimmed
   * border all but vanishes on the dark theme. On the desktop a light wash fills it,
   * unless `isWashed` is false because the cards inside carry their own.
   */
  const frame = (content: RenderChildren, { isWashed = true }: { isWashed?: boolean } = {}) => (
    <Box flexDirection="column" borderStyle="round" borderColor={MUTED} backgroundColor={Svg && isWashed ? WASH : undefined} paddingX={FRAME_PAD} paddingY={air(1)} marginBottom={1} overflow="hidden">
      {content}
    </Box>
  )

  /** The part of a one-line text that can show: twice the pane's columns, as the desktop
   *  draws narrow letters on less than one. */
  const lineOf = (text: string) => cutText(text, 2 * e.props.bodyColumns)

  /** What a list leaves out, under its last item; nothing when it is whole. */
  const more = (count: number, what = 'more') =>
    count > 0 && (
      <Box paddingLeft={1}>
        <Text dimColor italic>
          + {count} {what}
        </Text>
      </Box>
    )

  /** The changes openspec lists under a name the pane does not draw: how many, never the
   *  name, which could pass for another one. */
  const unshownChanges = (count = 0) => count > 0 && <Text color={BLUE}>⚠ Not shown here: {plural(count, 'change')}. Review openspec/changes/</Text>

  /**
   * openspec's error, in `columns`: it repeats the repository's words, and may take several
   * rows. The pane cuts the rows itself, so none wraps whatever its font, and puts "│"
   * before each one after the first. No line of the pane's own starts with it: wherever the
   * words fall, they never read as one. The mark has a box of its own: words read from
   * right to left leave it on the left.
   */
  const quoted = (text: string, columns: number) => (
    <Box flexDirection="column" minWidth={0}>
      {rowsOf(text, Math.max(QUOTE_MIN, columns - QUOTE_MARK.length)).map((row, i) => (
        <Box flexDirection="row">
          {i > 0 && (
            <Box flexShrink={0}>
              <Text color="error">{QUOTE_MARK}</Text>
            </Box>
          )}
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            <Text color="error" wrap="truncate-end">
              {row}
            </Text>
          </Box>
        </Box>
      ))}
    </Box>
  )

  return { Box, Text, Button, Svg, Markdown, air, logo, brand, turnTag, turnCounts, legend, heading, frame, lineOf, more, quoted, unshownChanges }
}
