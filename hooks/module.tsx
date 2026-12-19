// One module: its changes, each with its step, its tasks and what waits on whom; its
// specs and its archive

import { atom, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import { FRAME_INSET, ago, footer } from './kit'
import type { Kit } from './kit'
import { select } from './load'
import type { Session } from './load'
import { ALL, clip, fileUrl, mdHref, mdText, steps } from './model'
import { BAR_H, BAR_W, BLUE, CLAY, MUTED, RULE_SVG, TAB_H, actorColor, barSvg, stepperSvg, stepperWidth } from './svg'
import type { Change, Module, Progress, Root, Task } from '../types'

// The same state as pane.tsx's: the state scan reads the atoms a file writes in its own consts
// Sections the reader opened or closed; any other one is open only while it is the current one
const expanded = atom({ plugin: 'spec-manager', key: 'expanded' } as const, {} as Record<string, boolean>)

// The module view's insets, in columns: shared by the boxes that make them and by the
// width a spec's name is left on its line
const CHANGE_INDENT = 1 // a change's block within its frame
const FIELD_INDENT = 2 // a field within its change
const LABEL_W = 11 // a field's label column
const ARROW = ' ↗' // what a document link adds after its words

export const PHASE_LABEL = {
  planning: 'Planning',
  review: 'Plan to review',
  implementing: 'Implementing',
  ready: 'Ready to archive',
} as const

// What the page is drawn from: the view's roots and modules, the module picked, the
// sections the reader opened, the session, and the clock
export type ModuleState = {
  roots: Root[]
  modules: Module[]
  selected: string | undefined
  opened: Record<string, boolean>
  session: Session
  updatedAt: number
  now: number | undefined
}

// In one module (of one or several): its changes, specs and archive
export function modulePage($: EngineInterface, kit: Kit, e: RenderInput<'Pane'>, state: ModuleState) {
  const { Box, Text, Button, Svg, Markdown, air, brand, turnTag, turnCounts, legend, heading, frame } = kit
  const { roots, modules, selected, opened, session, updatedAt, now } = state
  // SPECS and ARCHIVED start closed, heading and count only: a long list took the pane
  const areSpecsOpen = opened['block:specs'] ?? false
  const isArchiveOpen = opened['block:archived'] ?? false
  const changes = roots.flatMap(root => root.changes)
  const specs = roots.flatMap(root => root.specs)
  const archived = roots.flatMap(root => root.archived)
  const archivedTotal = roots.reduce((sum, root) => sum + root.archivedTotal, 0)
  // A module just opened from the overview's light read: what only the full read
  // brings (digest, specs, archives) says it is coming, never "none" or 0
  const isLight = roots.some(root => root.isLight)
  const moduleError = roots.find(root => root.error)?.error

  const tagOf = (change: Change) => turnTag(change.turn, change.name)
  const turnSummary = (list: Change[]) => {
    const yours = list.filter(c => c.turn === 'you').length
    return turnCounts(yours, list.length - yours)
  }

  const bar = (p: Progress) =>
    Svg && (
      <Box flexShrink={0} marginLeft={1}>
        <Svg source={barSvg(p)} alt={`${p.done} of ${p.total}`} width={BAR_W} height={BAR_H} />
      </Box>
    )

  const stepper = (change: Change) => {
    const list = steps(change)
    return (
      <Box paddingLeft={2} marginTop={air(2)} marginBottom={1}>
        {Svg ? (
          <Svg source={stepperSvg(list, actorColor(change))} alt={PHASE_LABEL[change.phase]} width={stepperWidth(list.length)} height={TAB_H} isInteractive />
        ) : (
          <Text>
            {list.map((s, i) => (
              <Text bold={s.state === 'current'} color={s.state === 'current' ? actorColor(change) : undefined} dimColor={s.state === 'todo'}>
                {i > 0 ? ' › ' : ''}
                {s.state === 'done' ? (s.isSkipped ? '–' : '✓') : s.state === 'current' ? '◐' : '○'} {s.name}
              </Text>
            ))}
          </Text>
        )}
      </Box>
    )
  }
  const none = <Text dimColor italic>  (none)</Text>
  const rule = (
    <Box marginY={1}>
      {Svg ? (
        <Svg source={RULE_SVG} alt="separator" height={1} />
      ) : (
        // As wide as the frame's inside (the pane less its border and padding): the
        // terminal's own width overran the pane and wrapped onto a second line
        <Text dimColor>{'─'.repeat(Math.max(10, e.props.bodyColumns - FRAME_INSET))}</Text>
      )}
    </Box>
  )

  // A document to open from the pane: the words as the pane draws them, then a ↗ that
  // opens it. The link alone takes Markdown's colour, the app's own dark link blue, which
  // read heavy on a whole label. Opening it is the reader's move
  // One Markdown for the words and their ↗, set straight in its column: a Markdown in a
  // row of boxes beside a Text stood apart from it and widened the card past the pane
  // A Markdown wraps a long name onto a second line where a Text ends it in "…": the words
  // are cut first, to `max` characters, the ↗ kept
  const docLink = (file: string | undefined, text: string, isBold = false, max = Infinity) =>
    Markdown && file ? (
      <Markdown text={`${isBold ? `**${mdText(clip(text, max))}**` : mdText(clip(text, max))} [↗](${mdHref(fileUrl(file))})`} dimColor={isBold} />
    ) : (
      <Text bold={isBold} dimColor={isBold} wrap="truncate-end">
        {text}
      </Text>
    )

  // A label column, then its content; a label read from a document links to it
  const field = (label: string, content: any, color?: string, file?: string) => (
    <Box flexDirection="row" paddingLeft={FIELD_INDENT}>
      <Box width={LABEL_W} flexShrink={0}>
        {file && !color ? docLink(file, label, true) : <Text bold dimColor={!color} color={color}>{label}</Text>}
      </Box>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>{content}</Box>
    </Box>
  )

  // One task per line: the id in its own fixed box, the text truncated beside it
  // minWidth 0 on shrinking boxes: a flex item otherwise keeps its content's width,
  // and a long task line ran past the frame instead of ending in "…"
  const taskRow = (task: Task, color: string) => (
    <Box flexDirection="row" paddingLeft={2}>
      <Box flexShrink={0}>
        <Text color={color}>{task.id ? `${task.id} ` : ''}</Text>
      </Box>
      <Box flexGrow={1} flexShrink={1} minWidth={0}>
        <Text wrap="truncate-end">{task.text}</Text>
      </Box>
    </Box>
  )

  const waitingOn = (change: Change, content: any) => (
    <Box flexDirection="column" marginTop={1} paddingLeft={2}>
      <Box flexDirection="row">
        <Text bold color={BLUE}>
          ● Waiting on you
        </Text>
      </Box>
      {content}
    </Box>
  )
  const hint = (text: string) => (
    <Box paddingLeft={2}>
      <Text>{text}</Text>
    </Box>
  )

  // The chevron alone, no frame: dim at rest, full under the pointer. A press keeps
  // the block open or closed for the rest of the session
  // The press flips what the state holds at that moment, not what was drawn: two presses
  // before a redraw close what the first opened
  const chevron = (key: string, id: string, isOpen: boolean, isOpenByDefault: boolean) => (
    <Box flexShrink={0} marginLeft={1}>
      <Button
        key={key}
        label={isOpen ? '⌄' : '›'}
        plain
        dimColor
        onPress={() => update($, expanded, old => ({ ...old, [id]: !(old[id] ?? isOpenByDefault) }))}
      />
    </Box>
  )

  // Each section opens on its tasks: the current one by itself, the others on a press.
  // ✓ done, ◦ to do: every task the AI's, as OpenSpec says nothing of who does one
  // `isCurrentOpen` false, as while the plan is reviewed: every section closed, a line each
  const sectionBars = (change: Change, isCurrentOpen = true) => {
    const current = isCurrentOpen ? change.sections.find(s => s.done < s.total)?.num : undefined
    return (
      <Box flexDirection="column" marginTop={1} paddingLeft={2}>
        {change.sections.map(s => {
          const isComplete = s.done === s.total
          // The module's path too: two modules may each have a change of the same name
          const id = `${selected}:${change.name}:${s.num}`
          const isOpen = opened[id] ?? s.num === current
          return (
            <Box flexDirection="column">
              <Box flexDirection="row" alignItems="center">
                <Box flexGrow={1} flexShrink={1} minWidth={0}>
                  <Text dimColor={isComplete} wrap="truncate-end">{s.num} {s.title}</Text>
                </Box>
                {bar(s)}
                <Box width={5} flexShrink={0} justifyContent="flex-end">
                  <Text dimColor={isComplete}>
                    {isComplete ? '✓' : `${s.done}/${s.total}`}
                  </Text>
                </Box>
                {chevron(`section:${id}`, id, isOpen, s.num === current)}
              </Box>
              {isOpen &&
                s.tasks.map(t => (
                  <Box flexDirection="row" paddingLeft={2}>
                    <Box flexShrink={0}>
                      <Text color={t.isDone ? MUTED : CLAY}>
                        {t.isDone ? '✓' : '◦'}{' '}
                        {t.id ? `${t.id} ` : ''}
                      </Text>
                    </Box>
                    <Box flexGrow={1} flexShrink={1} minWidth={0}>
                      <Text dimColor={t.isDone} wrap="truncate-end">{t.text}</Text>
                    </Box>
                  </Box>
                ))}
            </Box>
          )
        })}
      </Box>
    )
  }

  // The plan in a few lines, for the review between /openspec-propose and /openspec-apply-change
  const planDigest = (change: Change) => {
    const { why, specs, decisions, openQuestions, files = {} } = change.digest
    return (
      <Box flexDirection="column" marginTop={1} rowGap={1}>
        {why && field('Why', <Text>{why}</Text>, undefined, files.proposal)}
        {field(
          'Specs',
          <Box flexDirection="column">
            {specs.length === 0 && <Text dimColor>none</Text>}
            {specs.map(s => {
              const counts = ` ${s.requirements} req · ${s.scenarios} scen`
              // What the line leaves the name: the frame, the indents, the label column,
              // the counts and the ↗ taken off the pane's width
              const room = e.props.bodyColumns - FRAME_INSET - CHANGE_INDENT - FIELD_INDENT - LABEL_W - counts.length - ARROW.length
              return (
                <Box flexDirection="row">
                  <Box flexGrow={1} flexShrink={1} minWidth={0}>
                    {docLink(s.file, s.name, false, Math.max(8, room))}
                  </Box>
                  <Text dimColor>{counts}</Text>
                </Box>
              )
            })}
          </Box>,
        )}
        {decisions.length > 0 &&
          field(
            `Decisions`,
            <Box flexDirection="column">
              {decisions.map(d => (
                <Text wrap="truncate-end">{d}</Text>
              ))}
            </Box>,
            undefined,
            files.design,
          )}
        {/* The questions themselves, in your colour: they wait on you before /openspec-apply-change */}
        {openQuestions.length > 0 && (
          <Box flexDirection="column" paddingLeft={2}>
            <Text bold color={BLUE}>
              ⚠ {openQuestions.length} open question{openQuestions.length === 1 ? '' : 's'} to settle
            </Text>
            {openQuestions.map(q => (
              <Box flexDirection="row" paddingLeft={2}>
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
        {field(
          'Tasks',
          <Text>
            {change.sections.length} sections · {change.tasks.total} tasks
          </Text>,
          undefined,
          files.tasks,
        )}
      </Box>
    )
  }

  const changeBlock = (change: Change) => (
    <Box flexDirection="column" paddingLeft={CHANGE_INDENT}>
      <Box flexDirection="row" alignItems="center">
        <Box flexShrink={0} marginRight={1}>
          {tagOf(change)}
        </Box>
        <Box flexShrink={1} minWidth={0}>
          <Text bold wrap="truncate-end">{change.name}</Text>
        </Box>
        <Box flexGrow={1} flexShrink={1} minWidth={0} marginLeft={2}>
          <Text dimColor wrap="truncate-end">
            {change.lastModified && now !== undefined ? ago(change.lastModified, now) : ''}
          </Text>
        </Box>
        {bar(change.tasks)}
        <Text>
          {' '}{change.tasks.done}/{change.tasks.total}
        </Text>
        <Text dimColor>
          {' '}{/* Down: 100% only once every task is checked */}
            {change.tasks.total > 0 ? Math.floor((change.tasks.done / change.tasks.total) * 100) : 0}%
        </Text>
      </Box>
      {stepper(change)}

      {change.phase === 'review' && (
        <Box flexDirection="column">
          {!isLight && planDigest(change)}
          {/* The tasks to review, every section closed under the plan: they are also what
              an apply, its agents working in parallel, works on before any box is checked */}
          {sectionBars(change, false)}
          {/* /openspec-apply-change writes no file until a task is checked: say so, for a long first task */}
          {waitingOn(
            change,
            <Box flexDirection="column">
              {hint('Review the plan, then /openspec-apply-change')}
              {hint(
                change.tasks.total === 0
                  ? 'tasks.md lists no task yet: nothing to apply until it does.'
                  : 'Already applying? This moves on once the first task is checked.',
              )}
            </Box>,
          )}
        </Box>
      )}

      {/* While the AI builds, tasks.md is the document that moves: its line, as in the
          review, opens it above the sections */}
      {change.phase === 'implementing' && (
        <Box flexDirection="column">
          {!isLight && (
            <Box marginTop={1}>
              {field(
                'Tasks',
                <Text>
                  {change.sections.length} sections · {change.tasks.total} tasks
                </Text>,
                undefined,
                change.digest.files?.tasks,
              )}
            </Box>
          )}
          {sectionBars(change)}
        </Box>
      )}

      {change.phase === 'ready' &&
        waitingOn(
          change,
          <Box flexDirection="column">
            {!isLight &&
              change.digest.specs.length > 0 &&
              hint(
                `Archiving will merge ${change.digest.specs.length} spec${change.digest.specs.length === 1 ? '' : 's'}: ` +
                  change.digest.specs.map(s => s.name).join(' · '),
              )}
            {hint('/openspec-archive-change')}
          </Box>,
        )}

      {change.aiNext && (
        <Box flexDirection="column" marginTop={1} paddingLeft={2}>
          <Text bold color={CLAY}>▶ AI next</Text>
          {taskRow(change.aiNext, CLAY)}
        </Box>
      )}
    </Box>
  )

  // In one module of several: where we are, and the way back to the overview. Back
  // there even from a module not (or no longer) among those listed: never a dead end
  const current = modules.find(m => m.path === selected)
  const otherCount = current ? modules.length - 1 : modules.length
  const nav =
    modules.length > 1 ? (
      <Box flexDirection="row" alignItems="center" marginBottom={1}>
        <Button key="modules:all" label="‹ All modules" variant="secondary" onPress={() => select($, session, ALL)} />
        <Box flexShrink={1} minWidth={0} marginLeft={2}>
          <Text wrap="truncate-end">
            <Text bold>{current?.name ?? selected?.split('/').pop() ?? 'module'}</Text>
            <Text dimColor> · {otherCount} other module{otherCount === 1 ? '' : 's'}</Text>
          </Text>
        </Box>
      </Box>
    ) : null

  if (roots.length === 0) {
    return (
      <Box flexDirection="column">
        {brand}
        {nav}
        <Text dimColor>Loading {current?.name ?? 'module'}…</Text>
      </Box>
    )
  }

  return (
    <Box flexDirection="column">
      {brand}
      {nav}
      {frame(
        <Box flexDirection="column">
          {heading('CHANGES', changes.length, changes.length > 0 && turnSummary(changes))}
          {moduleError && <Text color="error">openspec: {moduleError}</Text>}
          {changes.length === 0 && !moduleError && none}
          {/* Keyed by module and change: a change archived or moved between two looks
              takes nothing of another's place */}
          {changes.map((change, i) => (
            <Box key={`change:${selected}:${change.name}`} flexDirection="column">
              {i > 0 && rule}
              {changeBlock(change)}
            </Box>
          ))}
        </Box>,
      )}

      {frame(
        <Box flexDirection="column">
          {/* Not read (yet, or at all when openspec failed): no count, no "(none)" */}
          {isLight || moduleError
            ? heading('SPECS', isLight ? '…' : '?', undefined, true)
            : heading('SPECS', specs.length, specs.length > 0 && chevron('block:specs', 'block:specs', areSpecsOpen, false), specs.length > 0 && !areSpecsOpen)}
          {!isLight && !moduleError && specs.length === 0 && none}
          {areSpecsOpen && specs.map(spec => (
            <Box flexDirection="row" paddingLeft={1}>
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                <Text wrap="truncate-end">
                  <Text dimColor>▪ </Text>{spec.id}
                </Text>
              </Box>
              <Text dimColor> {spec.requirements} req</Text>
            </Box>
          ))}
        </Box>,
      )}

      {frame(
        <Box flexDirection="column">
          {isLight || moduleError
            ? heading('ARCHIVED', isLight ? '…' : '?', undefined, true)
            : heading('ARCHIVED', archivedTotal, archivedTotal > 0 && chevron('block:archived', 'block:archived', isArchiveOpen, false), archivedTotal > 0 && !isArchiveOpen)}
          {!isLight && !moduleError && archivedTotal === 0 && none}
          {isArchiveOpen && archived.map(name => (
            <Box paddingLeft={1}>
              <Text dimColor wrap="truncate-end">✓ {name}</Text>
            </Box>
          ))}
          {isArchiveOpen && archivedTotal > archived.length && (
            <Box paddingLeft={1}>
              <Text dimColor italic>+ {archivedTotal - archived.length} more</Text>
            </Box>
          )}
        </Box>,
      )}

      {legend}
      <Text dimColor>{footer(session.nextPollAt, updatedAt, now, session.found?.isCut)}</Text>
    </Box>
  )
}
