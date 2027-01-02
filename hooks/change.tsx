// One change on the module page: its tag, progress and steps, then what its phase calls
// for (the plan to review, the sections being built, what archiving will merge).

import { atom, update } from 'claude-code'
import type { EngineInterface, RenderChildren } from 'claude-code'

import { SECTION_ROWS } from './config'
import { ago, clip, columnsOf, cutText, fileUrl, keysOf, mdHref, mdText, oneLine, plural } from './format'
import { FRAME_INSET } from './kit'
import type { Kit } from './kit'
import { percentDone, steps } from './model'
import { BAR_H, BAR_W, BLUE, CLAY, MUTED, TAB_H, barSvg, stepperSvg, stepperWidth, turnColor } from './svg'
import type { Change, Progress, Section, SectionTask, Task, UnshownSpecs } from '../types'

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
  /** How many rows the change's lists may still draw: each list takes its own from it. */
  rows: { left: number }
}

/** The first items of a list the change has rows left for, and how many that leaves out,
 *  added to those its read left out. `rowsOf`: the rows an item counts for. */
function take<T>({ rows }: ChangeContext, items: T[], leftOut = 0, rowsOf: (item: T) => number = () => 1): { shown: T[]; hidden: number } {
  let count = 0
  while (count < items.length && rowsOf(items[count]!) <= rows.left) rows.left -= rowsOf(items[count++]!)
  return { shown: items.slice(0, count), hidden: items.length - count + leftOut }
}

/** A task longer than the pane is wide counts for two rows, as it weighs in a drawing. */
const taskRows = ({ bodyColumns }: Pick<ChangeContext, 'bodyColumns'>) => (task: Task) => (task.text.length > bodyColumns ? 2 : 1)

// The engine draws 100,000 characters of a pane, its boxes' keys included, and nothing of
// what comes after: the keys of long lists are kept short

/** A path as a key: past `max` characters only its end, which tells it from its neighbours. */
const keyEnd = (path: string, max: number) => (path.length > max ? path.slice(-max / 2) : path)
/** A list's keys: the first words of each item tell it from the others. */
const shortKeys = (prefix: string, texts: string[]) => keysOf(prefix, texts.map(text => cutText(text, 40)))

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
            // Cut, not wrapped: the schema names its documents, and the end of a long name
            // would read as a line of the pane
            <Box key={`step:${s.name}`} flexShrink={1} minWidth={0}>
              <Text wrap="truncate-end" bold={s.state === 'current'} color={s.state === 'current' ? color : undefined} dimColor={s.state === 'todo'}>
                {i > 0 ? ' › ' : ''}
                {s.state === 'done' ? (s.isSkipped ? '–' : '✓') : s.state === 'current' ? (isWaiting ? '◎' : '◐') : '○'} {oneLine(s.name)}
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
const taskRow = ({ kit: { Box, Text, lineOf } }: ChangeContext, task: Task | SectionTask, color: string, key?: string) => {
  const isDone = 'isDone' in task ? task.isDone : undefined
  return (
    <Box key={key} flexDirection="row" paddingLeft={2}>
      <Box flexShrink={0}>
        <Text color={color}>
          {isDone === undefined ? '' : isDone ? '✓ ' : '◦ '}
          {task.id ? `${lineOf(task.id)} ` : ''}
        </Text>
      </Box>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text dimColor={isDone === true} wrap="truncate-end">
          {lineOf(task.text)}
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
      {change.sections.length + (change.leftOut?.sections ?? 0)} sections · {change.tasks.total} tasks
    </Text>
  )
  return field(ctx, 'Tasks', summary, { file: change.digest.files?.tasks })
}

const hint = ({ kit: { Box, Text } }: ChangeContext, text: string) => (
  <Box paddingLeft={2}>
    <Text>{text}</Text>
  </Box>
)

/** What the plan drawn leaves out beside its specs, a line each, in your colour: the plan
 *  is approved from what is drawn. False when nothing. */
const planNotices = ({ isLight, kit: { Box, Text } }: ChangeContext, { unlistedTasks = 0, unshownDocuments = 0, isStatusMissing = false, digest, phase }: Change) => {
  if (isLight) return false
  const notices = [
    // Once every one is checked, none is left to review
    unlistedTasks > 0 && phase !== 'ready' && `⚠ ${plural(unlistedTasks, 'task')} not listed here: in no numbered section read. Review tasks.md`,
    digest.partial && `⚠ Read in part: ${digest.partial.join(', ')}. Review the change's folder`,
    unshownDocuments > 0 && `⚠ Not shown here: ${plural(unshownDocuments, 'document')} of the schema. Review the change's folder`,
    isStatusMissing && "⚠ openspec status failed: documents may be missing here. Review the change's folder",
  ].filter(one => one !== false && one !== undefined)
  return (
    notices.length > 0 && (
      <Box flexDirection="column" marginTop={1} paddingLeft={2}>
        {notices.map(notice => (
          <Text color={BLUE}>{notice}</Text>
        ))}
      </Box>
    )
  )
}

/** What the specs listed leave out, for you to go and see; false when nothing. How many,
 *  never their names: one may be left out because its name would disguise the pane. */
const unshownNotice = ({ kit: { Text } }: ChangeContext, unshown: UnshownSpecs | undefined) => {
  if (!unshown) return false
  const { folders, files, isUnread = false } = unshown
  const what = [
    folders > 0 && (folders === 1 ? '1 folder or link' : `${folders} folders or links`),
    files > 0 && plural(files, isUnread ? 'spec file' : 'other file'),
  ].filter(Boolean)
  if (what.length === 0 && !isUnread) return false
  return (
    <Text color={BLUE}>
      ⚠ Not {isUnread ? 'read' : 'shown'} here: {what.join(', ') || 'its specs'}. Review the change's folder
    </Text>
  )
}

/** The step is yours: what to do, in your colour. */
const waitingOnYou = ({ kit: { Box, Text } }: ChangeContext, content: RenderChildren) => (
  <Box flexDirection="column" marginTop={1} paddingLeft={2}>
    <Text bold color={BLUE}>
      ● Waiting on you
    </Text>
    {content}
  </Box>
)

type SectionState = { section: Section; id: string; isOpen: boolean; isOpenByDefault: boolean }

/** The change's sections, and whether each is open: as the reader left it, else only the
 *  section under way (during the review, every section starts closed). */
function sectionStates({ modulePath, opened }: Pick<ChangeContext, 'modulePath' | 'opened'>, change: Change): SectionState[] {
  const current = change.phase === 'review' ? undefined : change.sections.find(s => s.done < s.total)?.num
  return change.sections.map(section => {
    const id = `${modulePath}:${change.name}:${section.num}`
    const isOpenByDefault = section.num === current
    return { section, id, isOpen: opened[id] ?? isOpenByDefault, isOpenByDefault }
  })
}

/** How many rows the change's lists ask for, drawn whole. */
export function rowsWanted(ctx: Omit<ChangeContext, 'rows'>, change: Change): number {
  const { specs, decisions, openQuestions } = change.digest
  if (change.phase === 'planning') return 0
  if (change.phase === 'ready') return specs.length
  const plan = change.phase === 'review' ? specs.length + decisions.length + openQuestions.length : 0
  const rowsOf = taskRows(ctx)
  return sectionStates(ctx, change).reduce((rows, { section, isOpen }) => rows + SECTION_ROWS + (isOpen ? section.tasks.reduce((sum, task) => sum + rowsOf(task), 0) : 0), plan)
}

/**
 * The sections of tasks.md, each with its bar and count. A section opens on its tasks
 * when pressed.
 */
function sectionList($: EngineInterface, ctx: ChangeContext, change: Change) {
  const { Box, Text, lineOf, more } = ctx.kit
  // Every section's line before any task: one long section does not hide the next ones
  const { shown, hidden } = take(ctx, sectionStates(ctx, change), change.leftOut?.sections, () => SECTION_ROWS)
  return (
    <Box flexDirection="column" marginTop={1} paddingLeft={2}>
      {shown.map(({ section, id, isOpen, isOpenByDefault }) => {
        const isComplete = section.done === section.total
        const tasks = isOpen ? take(ctx, section.tasks, 0, taskRows(ctx)).shown : []
        const taskKeys = shortKeys('task', tasks.map(task => `${task.id}:${task.text}`))
        return (
          <Box key={`block:${keyEnd(id, 40)}`} flexDirection="column">
            <Box flexDirection="row" alignItems="center">
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text dimColor={isComplete} wrap="truncate-end">
                  {lineOf(`${section.num} ${section.title}`)}
                </Text>
              </Box>
              {bar(ctx, section)}
              <Box width={SECTION_COUNT_W} flexShrink={0} justifyContent="flex-end">
                <Text dimColor={isComplete}>{isComplete ? '✓' : `${section.done}/${section.total}`}</Text>
              </Box>
              {chevron($, ctx.kit, { key: `section:${id}`, id, isOpen, isOpenByDefault })}
            </Box>
            {/* OpenSpec says nothing of who does a task: every task to do is the AI's */}
            {tasks.map((task, i) => taskRow(ctx, task, task.isDone ? MUTED : CLAY, taskKeys[i]))}
            {isOpen && more(section.total - tasks.length)}
          </Box>
        )
      })}
      {more(hidden, 'more sections')}
    </Box>
  )
}

/** The plan in a few lines, for the review between /openspec-propose and
 *  /openspec-apply-change. */
function planDigest(ctx: ChangeContext, change: Change) {
  const { Box, Text, lineOf, more } = ctx.kit
  const { why, files = {} } = change.digest
  const specs = take(ctx, change.digest.specs, change.leftOut?.specs)
  const decisions = take(ctx, change.digest.decisions, change.leftOut?.decisions)
  const openQuestions = take(ctx, change.digest.openQuestions, change.leftOut?.openQuestions)
  const unshown = unshownNotice(ctx, change.digest.unshownSpecs)
  // Keyed by what they say: one put before the others leaves their keys as they were
  const decisionKeys = shortKeys('decision', decisions.shown)
  const questionKeys = shortKeys('question', openQuestions.shown)
  const specKeys = keysOf('spec', specs.shown.map(spec => keyEnd(spec.file, 80)))
  const specLine = (spec: Change['digest']['specs'][number], i: number) => {
    const counts = ` ${spec.requirements} req · ${spec.scenarios} scen`
    // What is left of the line for the name once the frame, the indents, the label
    // column, the counts and the arrow are taken off
    const room = ctx.bodyColumns - FRAME_INSET - CHANGE_INDENT - FIELD_INDENT - LABEL_W - counts.length - LINK_ARROW.length
    return (
      <Box key={specKeys[i]} flexDirection="row">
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
          {specs.shown.length + specs.hidden === 0 && !unshown && <Text dimColor>{change.isStatusMissing ? 'none in specs/' : 'none'}</Text>}
          {specs.shown.map(specLine)}
          {more(specs.hidden)}
          {unshown}
        </Box>,
      )}
      {decisions.shown.length + decisions.hidden > 0 &&
        field(
          ctx,
          'Decisions',
          <Box flexDirection="column">
            {decisions.shown.map((d, i) => (
              // In a box: the key of a bare text is not kept in the tree drawn
              <Box key={decisionKeys[i]} minWidth={0}>
                <Text wrap="truncate-end">{lineOf(d)}</Text>
              </Box>
            ))}
            {more(decisions.hidden)}
          </Box>,
          { file: files.design },
        )}
      {/* The open questions wait on you before /openspec-apply-change: in your colour */}
      {openQuestions.shown.length + openQuestions.hidden > 0 && (
        <Box flexDirection="column" paddingLeft={2}>
          <Text bold color={BLUE}>
            ⚠ {plural(openQuestions.shown.length + openQuestions.hidden, 'open question')} to settle
          </Text>
          {openQuestions.shown.map((q, i) => (
            <Box key={questionKeys[i]} flexDirection="row" paddingLeft={2}>
              <Box flexShrink={0}>
                <Text color={BLUE}>? </Text>
              </Box>
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text>{q}</Text>
              </Box>
            </Box>
          ))}
          {more(openQuestions.hidden)}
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
      {sectionList($, ctx, change)}
      {planNotices(ctx, change)}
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
      {planNotices(ctx, change)}
    </Box>
  )
}

/** Whether a text takes at most `columns`; no further than that is measured. */
const fits = (text: string, columns: number) => {
  let left = columns
  for (const char of text) if ((left -= columnsOf(char)) < 0) return false
  return true
}

/** Ready: the specs archiving will merge, and the command that archives. */
const readyPart = (ctx: ChangeContext, change: Change) => {
  const { Box, Text, more } = ctx.kit
  const { shown, hidden } = take(ctx, change.digest.specs, change.leftOut?.specs)
  const names = [...shown.map(s => s.name), ...(hidden > 0 ? [`+ ${hidden} more`] : [])]
  const unshown = unshownNotice(ctx, change.digest.unshownSpecs)
  // A folder not gone into may hold one more, and the AI may merge a file OpenSpec lists
  const atLeast = unshown ? 'at least ' : ''
  const merge = `Archiving will merge ${atLeast}${plural(shown.length + hidden, 'spec')}:`
  const line = `${merge} ${names.join(' · ')}`
  // A name goes on to no second row, where it would read as a line of the pane: past the
  // width, each has a row of its own, cut
  const isOneLine = fits(line, ctx.bodyColumns - FRAME_INSET - CHANGE_INDENT - 4)
  const keys = keysOf('merged', shown.map(spec => keyEnd(spec.file, 80)))
  return waitingOnYou(
    ctx,
    <Box flexDirection="column">
      {!ctx.isLight && names.length > 0 && (
        <Box flexDirection="column" paddingLeft={2}>
          <Text wrap="truncate-end">{isOneLine ? line : merge}</Text>
          {!isOneLine &&
            shown.map((spec, i) => (
              <Box key={keys[i]} minWidth={0}>
                <Text wrap="truncate-end">▪ {spec.name}</Text>
              </Box>
            ))}
          {!isOneLine && more(hidden)}
        </Box>
      )}
      {unshown && <Box paddingLeft={2}>{unshown}</Box>}
      {planNotices(ctx, change)}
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
