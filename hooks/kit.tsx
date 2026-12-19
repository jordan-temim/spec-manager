// What the pane's three pages share: the surface's elements, the logo and the way to the
// help, the YOU / AI tags, frames and headings, and the words of time

import { atom, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import { SCAN_MAX_DIRS } from './load'
import { TURN_D, turnSvg } from './loader'
import { BLUE, BRAND_H, BRAND_SVG, BRAND_W, CLAY, GREEN, MUTED, WASH, turnColor } from './svg'
import type { HelpTab, Turn } from '../types'

// The same state as pane.tsx's: the state scan reads the atoms a file writes in its own consts
const help = atom({ plugin: 'spec-manager', key: 'help' } as const, '' as '' | HelpTab)

// A frame's padding, each side; its border and padding, both sides
export const FRAME_PAD = 1
export const FRAME_INSET = 2 * (1 + FRAME_PAD)

export const clock = (ms: number) => {
  const d = new Date(ms)
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':')
}

// "updated at 20:35:37 · refresh in 2s"
export const footer = (nextPollAt: number, updatedAt: number, now: number | undefined, isCut = false) => {
  const left = now === undefined ? undefined : Math.max(0, Math.ceil((nextPollAt - now) / 1000))
  // A repository too large to search whole: modules further down may be missing
  const cut = isCut ? ` · search stopped after ${SCAN_MAX_DIRS} folders` : ''
  return `updated at ${clock(updatedAt)}${left === undefined ? '' : ` · refresh in ${left}s`}${cut}`
}

// "5m ago"; nothing for a date openspec wrote in a form that does not parse
export const ago = (iso: string, now: number) => {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return ''
  const minutes = Math.max(0, Math.floor((now - at) / 60000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h ago`
  return `${Math.floor(minutes / (60 * 24))}d ago`
}

export type Kit = ReturnType<typeof kitOf>

// The pieces, made once per drawing for the surface it is drawn on
export function kitOf($: EngineInterface, e: RenderInput<'Pane'>) {
  const elements = $.ui.resolve(e)
  const { Box, Text, Button } = elements
  // Groups are written as column Boxes rather than `<>…</>`: a fragment builds the very
  // same Box, but its children are typed narrower (no `cond && …`, no mapped list)
  // The terminal draws text: there the counts stand in for the bars, symbols for the
  // stepper. Asked by surface, since newer terminals carry an Svg that draws nothing
  const Svg = e.surface !== 'terminal' && 'Svg' in elements ? elements.Svg : undefined
  // A document's link, on the desktop alone: its Link draws a file link as plain text, but
  // its Markdown, the renderer of Claude's own replies, opens one in the Files tab. The
  // terminal has none to offer: a Link there opened nothing and wrote out the whole URL
  const Markdown = e.surface !== 'terminal' && 'Markdown' in elements ? elements.Markdown : undefined
  // A terminal row is far taller than a pixel: there the frames and cards drop the
  // blank rows that only give the desktop some air
  const air = (rows: number) => (Svg ? rows : rows - 1)
  // On the terminal, which has no SVG, the wordmark is text: the three steps, then the words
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
  // The way to the help page on the left, the logo on the right
  const brand = (
    <Box marginBottom={1} flexDirection="row" alignItems="center">
      <Button key="help:open" label="? Help" variant="secondary" onPress={() => update($, help, () => 'cycle')} />
      {logo}
    </Box>
  )
  // The same tag on each change and, counted, on the headings. On the desktop a loader
  // turns round it: the move waits on that side. A drawn frame, so the tag keeps its
  // exact size; the terminal keeps the word in reverse video
  // `seed`: what the tag stands for (a change's name), so each tag's loader keeps its own pace
  const turnTag = (turn: Turn, seed: string) =>
    Svg ? (
      <Svg source={turnSvg(turn, seed)} alt={turn === 'you' ? 'YOU' : 'AI'} width={TURN_D} height={TURN_D} isInteractive />
    ) : (
      <Text bold inverse color={turnColor(turn)}>
        {turn === 'you' ? ' YOU ' : ' AI '}
      </Text>
    )
  // The count first, then the usual tag ("1 [YOU]  2 [AI]"): a count inside the tag
  // read like a name or a score
  const turnCounts = (yours: number, ais: number) => (
    <Box flexDirection="row" alignItems="center" flexShrink={0}>
      {yours > 0 && <Text>{yours} </Text>}
      {yours > 0 && turnTag('you', 'count')}
      {yours > 0 && ais > 0 && <Text>{'  '}</Text>}
      {ais > 0 && <Text>{ais} </Text>}
      {ais > 0 && turnTag('ai', 'count')}
    </Box>
  )
  // What the two tags mean: the kind of the next step, not who is acting right now
  const legend = (
    <Text dimColor>
      <Text bold color={CLAY}>AI</Text> builds · <Text bold color={BLUE}>YOU</Text> act
    </Text>
  )
  // Accent-colored caps so the blocks stand apart from their content
  const heading = (label: string, count: number | string, badge?: any, isClosed = false) => (
    <Box flexDirection="row" alignItems="center" marginBottom={isClosed ? 0 : 1}>
      <Text bold>{label}</Text>
      <Box flexGrow={1}>
        <Text dimColor> {count}</Text>
      </Box>
      {badge}
    </Box>
  )
  // Each block sits in its own thin rounded frame, its heading at the top. A fixed
  // mid grey: the theme's dimmed border all but vanished on the dark theme. On the
  // desktop a light wash fills it, unless cards inside carry their own
  const frame = (content: any, isWashed = true) => (
    <Box flexDirection="column" borderStyle="round" borderColor={MUTED} backgroundColor={Svg && isWashed ? WASH : undefined} paddingX={FRAME_PAD} paddingY={air(1)} marginBottom={1} overflow="hidden">
      {content}
    </Box>
  )
  return { Box, Text, Button, Svg, Markdown, air, logo, brand, turnTag, turnCounts, legend, heading, frame }
}
