export type Progress = { done: number; total: number }

/** A planning document of a change. A document the change skips (`skip_specs: true`)
 *  counts as done. */
export type Artifact = { name: string; isDone: boolean; isSkipped?: boolean }

/** A task line of tasks.md. `id` is empty when the line carries no number. */
export type Task = { id: string; text: string }

/** A task as listed under its section, with its checkbox. */
export type SectionTask = Task & { isDone: boolean }

/** A numbered `## N. Title` section of tasks.md, with its checkbox counts. */
export type Section = { num: string; title: string; tasks: SectionTask[] } & Progress

/** The tabs of the help page. */
export type HelpTab = 'cycle' | 'marks' | 'commands'

/** Who takes the next step of a change. */
export type Turn = 'you' | 'ai'

/**
 * - planning: a planning document is still missing
 * - review: every document written, no task checked yet
 * - implementing: at least one task checked
 * - ready: every task checked, the change can be archived
 */
export type Phase = 'planning' | 'review' | 'implementing' | 'ready'

/** A spec the change touches. `file` is the absolute path of its spec.md. */
export type ChangeSpec = { name: string; file: string; requirements: number; scenarios: number }

/** What OpenSpec may take for a change's specs and the pane does not list. */
export type UnshownSpecs = {
  /** Folders and links under specs/ not gone into: archiving may find a spec in them. */
  folders: number
  /** Files that are no capability's spec.md, which the AI may be given all the same. */
  files: number
  /** The change's folder is not read at all: `files` is what openspec lists of its specs,
   *  0 when it does not say. */
  isUnread?: boolean
}

/** The plan of a change in a few lines, read from the headings of its documents. */
export type Digest = {
  /** First sentence of the proposal's `## Why`. */
  why?: string
  specs: ChangeSpec[]
  /** What `specs` leaves out, so the list never passes for the whole. Absent from a light
   *  read, which lists no spec. */
  unshownSpecs?: UnshownSpecs
  /** Decision titles of design.md (`### D1. Title`). */
  decisions: string[]
  /** Bullets under `## Open Questions` in design.md. */
  openQuestions: string[]
  /** Absolute path of each document the digest was read from, when it has content. */
  files?: { proposal?: string; design?: string; tasks?: string }
  /** The documents whose lists may be missing something, as drawn: too long to be read
   *  whole, or not readable. */
  partial?: string[]
}

export type Change = {
  name: string
  /** Task counts as `openspec list` gives them. */
  tasks: Progress
  artifacts: Artifact[]
  sections: Section[]
  digest: Digest
  phase: Phase
  turn: Turn
  /** What the AI does next: the first unchecked task, or while planning the document
   *  to write (`write <name>`, with no id). */
  aiNext?: Task
  /** ISO date of the last edit to the change's files. */
  lastModified?: string
  /** Tasks openspec counts that are in no numbered section read: `sections` lacks them. */
  unlistedTasks?: number
  /** Documents of the schema that `artifacts` lacks. */
  unshownDocuments?: number
  /** `openspec status` gave no answer: what its folder does not tell is not known. */
  isStatusMissing?: boolean
  /** How many items of each list were left out, when any was. For a section's tasks, its
   *  `total` says it. */
  leftOut?: { sections: number; specs: number; decisions: number; openQuestions: number }
}

/** A main spec of the module (`openspec/specs/`). */
export type Spec = { id: string; requirements: number }

/** What was read of one module: its changes, and in a full read its specs and archive. */
export type ModuleData = {
  path: string
  changes: Change[]
  /** The changes left out of `changes`, when any was, by who takes their next step. */
  changesLeftOut?: { youCount: number; aiCount: number }
  /** Changes openspec lists under a name the pane does not draw, when any is. */
  unshownChanges?: number
  specs: Spec[]
  /** How many main specs were left out of `specs`, when any was. */
  specsLeftOut?: number
  /** The most recent archived change names, at most a few. */
  archived: string[]
  archivedTotal: number
  /** A light read, for the overview: no digest, specs or archive. */
  isLight?: boolean
  /** Set when openspec failed in this module: nothing else of it could be read. */
  error?: string
}

/** One active change as the overview's module card shows it. */
export type ChangeLine = {
  name: string
  /** Index of the current step among `steps` (six with the default spec-driven schema). */
  step: number
  steps: number
  turn: Turn
}

/** A module as the overview shows it. */
export type ModuleSummary = {
  /** Path relative to the repository top, or the top folder's own name, made safe to draw. */
  name: string
  path: string
  changeCount: number
  /** How many of its changes wait on you, and on the AI. */
  youCount: number
  aiCount: number
  /** Fewer than `changeCount` when there are too many to draw. */
  changeLines: ChangeLine[]
  /** As in ModuleData. */
  unshownChanges?: number
  /** The most recent `lastModified` among its active changes. */
  lastModified?: string
  error?: string
}

/** A folder, and the top of the repository it is in. */
export type Place = { cwd: string; base: string }

/** Where `/spec-manager` was typed: the session's folder then, and its repository top,
 *  absent while every look for it has failed. */
export type TypedPlace = { cwd: string; base?: string }

/** Everything the pane is drawn from. */
export type View = {
  /** The place the pane was opened on, kept here too: a reload loses the session's own. */
  place?: TypedPlace
  /** With no `place`: the command was typed while the session's folder could not be read,
   *  and this is where the session started. Taken for the place only once the folder read
   *  next turns out to be in that same repository. */
  presumed?: TypedPlace
  /** The folder the session started in, '' once it was seen in another one: nothing is
   *  presumed from it any more. */
  startedIn?: string
  modules: ModuleSummary[]
  /** A module's path, or 'all' for the overview. */
  selected?: string
  /** The selected module, read in full; absent in the overview and while loading. */
  selectedData?: ModuleData
  /** Set when openspec failed in every module, or, with no `place`, when the session's
   *  folder could not be read. */
  error?: string
  /** When the files were last checked. */
  updatedAt?: number
  /** Moves every second while the pane is shown, for the countdown and relative times. */
  now?: number
}

declare module 'claude-code' {
  interface PluginState {
    'spec-manager': {
      view: View
      /** Blocks the reader opened or closed, by id: a task section
       *  (`<module>:<change>:<num>`), `block:specs`, `block:archived`. */
      expanded: Record<string, boolean>
      /** The help page's open tab, or '' when the pane shows the modules. */
      help: '' | HelpTab
    }
  }
}
