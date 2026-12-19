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

/** The plan of a change in a few lines, read from the headings of its documents. */
export type Digest = {
  /** First sentence of the proposal's `## Why`. */
  why?: string
  specs: ChangeSpec[]
  /** Decision titles of design.md (`### D1. Title`). */
  decisions: string[]
  /** Bullets under `## Open Questions` in design.md. */
  openQuestions: string[]
  /** Absolute path of each document the digest was read from, when it has content. */
  files?: { proposal?: string; design?: string; tasks?: string }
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
}

/** A main spec of the module (`openspec/specs/`). */
export type Spec = { id: string; requirements: number }

/** What was read of one module: its changes, and in a full read its specs and archive. */
export type ModuleData = {
  path: string
  changes: Change[]
  specs: Spec[]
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
  /** Path relative to the repository top, or the top folder's own name. */
  name: string
  path: string
  changeCount: number
  /** How many of its changes wait on you, and on the AI. */
  youCount: number
  aiCount: number
  changeLines: ChangeLine[]
  /** The most recent `lastModified` among its active changes. */
  lastModified?: string
  error?: string
}

/** Everything the pane is drawn from. */
export type View = {
  modules: ModuleSummary[]
  /** A module's path, or 'all' for the overview. */
  selected?: string
  /** The selected module, read in full; absent in the overview and while loading. */
  selectedData?: ModuleData
  /** Set when openspec failed in every module. */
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
