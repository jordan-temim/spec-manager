// One change on the module page: its tag, progress and steps, then what its phase calls
// for (the plan to review, the sections being built, what archiving will merge).

import { atom, update } from 'claude-code'
import type { EngineInterface, RenderChildren } from 'claude-code'

import { ago, clip, fileUrl, keysOf, mdHref, mdText, plural } from './format'
import { FRAME_INSET } from './kit'
import type { Kit } from './kit'
import { percentDone, steps } from './model'
import { BAR_H, BAR_W, BLUE, CLAY, MUTED, TAB_H, barSvg, stepperSvg, stepperWidth, turnColor } from './svg'
import type { Change, Progress, SectionTask, Task } from '../types'

// Every file that reads or writes a piece of state declares its atom itself: the
// validator only follows atoms declared in the file's own consts
const expanded = atom({ plugin: 'spec-manager', key: 'expanded' } as const, {} as Record<string, boolean>)

// Insets of the change block, in columns. Also used to work out how much of a line a
// spec's name is left.
const CHANGE_INDENT = 1 // the change's block within its frame
const FIELD_INDENT = 2 // a field within the change
const LABEL_W = 11 // a field's label column
const SECTION_COUNT_W = 5 // "12/14" or "✓" after a section's bar
const LINK_ARROW = ' ↗' // what a document link adds after its words
const SPEC_NAME_MIN = 8 // a spec's name keeps at least this many characters

export const PHASE_LABEL = {
  planning: 'Planning',
  review: 'Plan to review',
  implementing: 'Implementing',
  ready: 'Ready to archive',
} as const

/** What a change block is drawn with. */
export type ChangeContext = {
  kit: Kit
  /** Blocks the reader opened or closed, by id. */
  opened: Record<string, boolean>
  /** The module's path. Part of each section's id: two modules may each hold a change of
   *  the same name. */
  modulePath: string
  /** The pane's width in columns. */
  bodyColumns: number
  /** Only the overview's light read is at hand: no digest yet. */
  isLight: boolean
  now?: number
}

/**
 * The chevron that opens or closes a block for the rest of the session. A press flips
 * what the state holds at that moment, not what was drawn, so two quick presses cancel
 * out.
 */
export function chevron($: EngineInterface, kit: Kit, { key, id, isOpen, isOpenByDefault }: { key: string; id: string; isOpen: boolean; isOpenByDefault: boolean }) {
  const { Box, Button } = kit
  return (
    <Box flexShrink={0} marginLeft={1}>
      <Button key={key} label={isOpen ? '⌄' : '›'} plain dimColor onPress={() => update($, expanded, old => ({ ...old, [id]: !(old[id] ?? isOpenByDefault) }))} />
    </Box>
  )
}

/** A progress bar, on the desktop only: the terminal shows the counts alone. */
const bar = ({ kit: { Box, Svg } }: ChangeContext, progress: Progress) =>
  Svg && (
    <Box flexShrink={0} marginLeft={1}>
      <Svg source={barSvg(progress)} alt={`${progress.done} of ${progress.total}`} width={BAR_W} height={BAR_H} />
    </Box>
  )

const stepper = ({ kit: { Box, Text, Svg, air } }: ChangeContext, change: Change) => {
  const list = steps(change)
  const color = turnColor(change.turn)
  // Waiting on you: outlined, nothing runs there
  const isWaiting = change.turn === 'you'
  return (
    <Box paddingLeft={2} marginTop={air(2)} marginBottom={1}>
      {Svg ? (
        <Svg source={stepperSvg(list, color, isWaiting)} alt={PHASE_LABEL[change.phase]} width={stepperWidth(list.length)} height={TAB_H} isInteractive />
      ) : (
        // Each step in a box: the key of a bare text is not kept in the tree drawn
        <Box flexDirection="row" flexWrap="wrap">
          {list.map((s, i) => (
            <Box key={`step:${s.name}`} flexShrink={0}>
              <Text bold={s.state === 'current'} color={s.state === 'current' ? color : undefined} dimColor={s.state === 'todo'}>
                {i > 0 ? ' › ' : ''}
                {s.state === 'done' ? (s.isSkipped ? '–' : '✓') : s.state === 'current' ? (isWaiting ? '◎' : '◐') : '○'} {s.name}
              </Text>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  )
}

/**
 * Words naming a document, then a ↗ that opens it in the Files tab (desktop only). The
 * link is the arrow alone: the Markdown link colour read heavy on a whole label.
 * Markdown wraps a long line instead of truncating it, so the words are cut to `max`
 * characters first.
 */
const docLink = ({ kit: { Text, Markdown } }: ChangeContext, file: string | undefined, text: string, { isBold = false, max = Infinity } = {}) => {
  if (!Markdown || !file) {
    return (
      <Text bold={isBold} dimColor={isBold} wrap="truncate-end">
        {text}
      </Text>
    )
  }
  const words = mdText(clip(text, max))
  return <Markdown text={`${isBold ? `**${words}**` : words} [↗](${mdHref(fileUrl(file))})`} dimColor={isBold} />
}

/** A label column, then its content. A label read from a document links to it. */
const field = (ctx: ChangeContext, label: string, content: RenderChildren, { file }: { file?: string } = {}) => {
  const { Box, Text } = ctx.kit
  return (
    <Box flexDirection="row" paddingLeft={FIELD_INDENT}>
      <Box width={LABEL_W} flexShrink={0}>
        {file ? (
          docLink(ctx, file, label, { isBold: true })
        ) : (
          <Text bold dimColor>
            {label}
          </Text>
        )}
      </Box>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        {content}
      </Box>
    </Box>
  )
}

/**
 * One task: its id in the colour given, its text cut to the frame. Listed under its
 * section, it is marked ✓ (done, dimmed) or ◦ (to do).
 * `minWidth={0}` lets a shrinking box go below its content's width, so a long line ends
 * in "…" instead of running past the frame.
 */
const taskRow = ({ kit: { Box, Text } }: ChangeContext, task: Task | SectionTask, color: string) => {
  const isDone = 'isDone' in task ? task.isDone : undefined
  return (
    <Box key={`task:${task.id}:${task.text}`} flexDirection="row" paddingLeft={2}>
      <Box flexShrink={0}>
        <Text color={color}>
          {isDone === undefined ? '' : isDone ? '✓ ' : '◦ '}
          {task.id ? `${task.id} ` : ''}
        </Text>
      </Box>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text dimColor={isDone === true} wrap="truncate-end">
          {task.text}
        </Text>
      </Box>
    </Box>
  )
}

/** How much the plan holds, linked to tasks.md. */
const tasksField = (ctx: ChangeContext, change: Change) => {
  const { Text } = ctx.kit
  const summary = (
    <Text>
      {change.sections.length} sections · {change.tasks.total} tasks
    </Text>
  )
  return field(ctx, 'Tasks', summary, { file: change.digest.files?.tasks })
}

const hint = ({ kit: { Box, Text } }: ChangeContext, text: string) => (
  <Box paddingLeft={2}>
    <Text>{text}</Text>
  </Box>
)

/** The step is yours: what to do, in your colour. */
const waitingOnYou = ({ kit: { Box, Text } }: ChangeContext, content: RenderChildren) => (
  <Box flexDirection="column" marginTop={1} paddingLeft={2}>
    <Text bold color={BLUE}>
      ● Waiting on you
    </Text>
    {content}
  </Box>
)

/**
 * The sections of tasks.md, each with its bar and count. A section opens on its tasks
 * when pressed; the section under way is open by default unless `isCurrentOpen` is false
 * (during the review, every section starts closed).
 */
function sectionList($: EngineInterface, ctx: ChangeContext, change: Change, { isCurrentOpen = true } = {}) {
  const { Box, Text } = ctx.kit
  const current = isCurrentOpen ? change.sections.find(s => s.done < s.total)?.num : undefined
  return (
    <Box flexDirection="column" marginTop={1} paddingLeft={2}>
      {change.sections.map(section => {
        const isComplete = section.done === section.total
        const id = `${ctx.modulePath}:${change.name}:${section.num}`
        const isCurrent = section.num === current
        const isOpen = ctx.opened[id] ?? isCurrent
        return (
          <Box key={`block:${id}`} flexDirection="column">
            <Box flexDirection="row" alignItems="center">
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text dimColor={isComplete} wrap="truncate-end">
                  {section.num} {section.title}
                </Text>
              </Box>
              {bar(ctx, section)}
              <Box width={SECTION_COUNT_W} flexShrink={0} justifyContent="flex-end">
                <Text dimColor={isComplete}>{isComplete ? '✓' : `${section.done}/${section.total}`}</Text>
              </Box>
              {chevron($, ctx.kit, { key: `section:${id}`, id, isOpen, isOpenByDefault: isCurrent })}
            </Box>
            {/* OpenSpec says nothing of who does a task: every task to do is the AI's */}
            {isOpen && section.tasks.map(task => taskRow(ctx, task, task.isDone ? MUTED : CLAY))}
          </Box>
        )
      })}
    </Box>
  )
}

/** The plan in a few lines, for the review between /openspec-propose and
 *  /openspec-apply-change. */
function planDigest(ctx: ChangeContext, change: Change) {
  const { Box, Text } = ctx.kit
  const { why, specs, decisions, openQuestions, files = {} } = change.digest
  // Keyed by what they say: one put before the others leaves their keys as they were
  const decisionKeys = keysOf('decision', decisions)
  const questionKeys = keysOf('question', openQuestions)
  const specLine = (spec: Change['digest']['specs'][number]) => {
    const counts = ` ${spec.requirements} req · ${spec.scenarios} scen`
    // What is left of the line for the name once the frame, the indents, the label
    // column, the counts and the arrow are taken off
    const room = ctx.bodyColumns - FRAME_INSET - CHANGE_INDENT - FIELD_INDENT - LABEL_W - counts.length - LINK_ARROW.length
    return (
      <Box key={`spec:${spec.file}`} flexDirection="row">
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          {docLink(ctx, spec.file, spec.name, { max: Math.max(SPEC_NAME_MIN, room) })}
        </Box>
        <Text dimColor>{counts}</Text>
      </Box>
    )
  }
  return (
    <Box flexDirection="column" marginTop={1} rowGap={1}>
      {why && field(ctx, 'Why', <Text>{why}</Text>, { file: files.proposal })}
      {field(
        ctx,
        'Specs',
        <Box flexDirection="column">
          {specs.length === 0 && <Text dimColor>none</Text>}
          {specs.map(spec => specLine(spec))}
        </Box>,
      )}
      {decisions.length > 0 &&
        field(
          ctx,
          'Decisions',
          <Box flexDirection="column">
            {decisions.map((d, i) => (
              // In a box: the key of a bare text is not kept in the tree drawn
              <Box key={decisionKeys[i]} minWidth={0}>
                <Text wrap="truncate-end">{d}</Text>
              </Box>
            ))}
          </Box>,
          { file: files.design },
        )}
      {/* The open questions wait on you before /openspec-apply-change: in your colour */}
      {openQuestions.length > 0 && (
        <Box flexDirection="column" paddingLeft={2}>
          <Text bold color={BLUE}>
            ⚠ {plural(openQuestions.length, 'open question')} to settle
          </Text>
          {openQuestions.map((q, i) => (
            <Box key={questionKeys[i]} flexDirection="row" paddingLeft={2}>
              <Box flexShrink={0}>
                <Text color={BLUE}>? </Text>
              </Box>
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text>{q}</Text>
              </Box>
            </Box>
          ))}
        </Box>
      )}
      {tasksField(ctx, change)}
    </Box>
  )
}

/** Review: the plan, its sections closed, and what to do next. */
function reviewPart($: EngineInterface, ctx: ChangeContext, change: Change) {
  const { Box } = ctx.kit
  return (
    <Box flexDirection="column">
      {!ctx.isLight && planDigest(ctx, change)}
      {/* The sections are what an apply works on, its agents in parallel, before any box is checked */}
      {sectionList($, ctx, change, { isCurrentOpen: false })}
      {waitingOnYou(
        ctx,
        <Box flexDirection="column">
          {hint(ctx, 'Review the plan, then /openspec-apply-change')}
          {/* An apply writes nothing until its first task is checked, which may take a while */}
          {hint(
            ctx,
            change.tasks.total === 0 ? 'tasks.md lists no task yet: nothing to apply until it does.' : 'Already applying? This moves on once the first task is checked.',
          )}
        </Box>,
      )}
    </Box>
  )
}

/** Implementing: tasks.md, which is the document that moves, then its sections. */
function implementingPart($: EngineInterface, ctx: ChangeContext, change: Change) {
  const { Box } = ctx.kit
  return (
    <Box flexDirection="column">
      {!ctx.isLight && <Box marginTop={1}>{tasksField(ctx, change)}</Box>}
      {sectionList($, ctx, change)}
    </Box>
  )
}

/** Ready: the specs archiving will merge, and the command that archives. */
const readyPart = (ctx: ChangeContext, change: Change) => {
  const { Box } = ctx.kit
  const { specs } = change.digest
  return waitingOnYou(
    ctx,
    <Box flexDirection="column">
      {!ctx.isLight && specs.length > 0 && hint(ctx, `Archiving will merge ${plural(specs.length, 'spec')}: ${specs.map(s => s.name).join(' · ')}`)}
      {hint(ctx, '/openspec-archive-change')}
    </Box>,
  )
}

export function changeBlock($: EngineInterface, ctx: ChangeContext, change: Change) {
  const { Box, Text, turnTag } = ctx.kit
  return (
    <Box flexDirection="column" paddingLeft={CHANGE_INDENT}>
      <Box flexDirection="row" alignItems="center">
        <Box flexShrink={0} marginRight={1}>
          {turnTag(change.turn, change.name)}
        </Box>
        <Box flexShrink={1} minWidth={0}>
          <Text bold wrap="truncate-end">
            {change.name}
          </Text>
        </Box>
        <Box flexGrow={1} flexShrink={1} minWidth={0} marginLeft={2}>
          <Text dimColor wrap="truncate-end">
            {change.lastModified && ctx.now !== undefined ? ago(change.lastModified, ctx.now) : ''}
          </Text>
        </Box>
        {bar(ctx, change.tasks)}
        <Text>
          {' '}
          {change.tasks.done}/{change.tasks.total}
        </Text>
        <Text dimColor> {percentDone(change.tasks)}%</Text>
      </Box>
      {stepper(ctx, change)}
      {change.phase === 'review' && reviewPart($, ctx, change)}
      {change.phase === 'implementing' && implementingPart($, ctx, change)}
      {change.phase === 'ready' && readyPart(ctx, change)}
      {change.aiNext && (
        <Box flexDirection="column" marginTop={1} paddingLeft={2}>
          <Text bold color={CLAY}>
            ▶ AI next
          </Text>
          {taskRow(ctx, change.aiNext, CLAY)}
        </Box>
      )}
    </Box>
  )
}
