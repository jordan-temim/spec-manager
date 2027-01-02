// Fixed settings of the pane: its id, its timings and the limits of what it reads.

export const PANE = 'spec-manager'
export const TITLE = 'Spec Manager'
/** The plugin's version, shown in the footer. Written here as well as in plugin.json, so
 *  the pane reads no file of its own to know it; the CI fails when the two differ. */
export const VERSION = '1.2.2'

/** The files are checked this often; openspec only runs in a module whose files moved. */
export const POLL_MS = 30000
/** A session handed over by /clear and taken by no other in this time is let go: its
 *  timers stop. The pane, while shown, takes it within a second; hidden longer, its next
 *  drawing starts a new one, at the cost of a fresh read. */
export const HANDOVER_MS = 60000
/** A module where openspec failed is tried again when its files change, else this
 *  often: a failure retried at every check would run openspec every 30 seconds. */
export const RETRY_FAILED_MS = 300000
/** Walking the tree for modules is the costly part: it is redone this often. */
export const DISCOVER_EVERY_MS = 300000

/** How deep below the repository top a module is looked for. */
export const SCAN_DEPTH = 5
/** How many levels of capability folders a change's specs/ is read down: OpenSpec names a
 *  capability by a path (specs/identity/user-auth/spec.md). */
export const SPEC_DEPTH = 3
/** How deep below openspec/ a module's fingerprint looks: openspec/changes/<change>/specs/,
 *  three levels, then as many capability levels as a change's specs are read down. */
export const SIGNATURE_DEPTH = 3 + SPEC_DEPTH
/** How many folders one search may list before it stops, on a very large repository. Also
 *  how many spec folders one read of a module may list, all its changes together: they
 *  spend it in their order, and none is cut by it while the module holds no more. */
export const SCAN_MAX_DIRS = 2000
/** How many modules a repository may have read: each costs openspec runs, and the
 *  repository's author chooses how many there are. Few enough that reading them all, every
 *  run stopped at its timeout, ends before the failed ones are tried again. */
export const MAX_MODULES = 50
/** How many spec folders of one change are listed, nested ones included: each spec found is
 *  read, then drawn again every second. */
export const SPEC_MAX_DIRS = 100
/** Never searched for modules: hidden folders are skipped too. */
export const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'build', 'target', 'vendor', 'openspec'])

/** At most this many modules read at once, and as many changes within each: a monorepo
 *  would otherwise start hundreds of processes in one go. */
export const AT_ONCE = 4

/** How many archived changes the ARCHIVED block names. */
export const ARCHIVED_SHOWN = 3

// The lists below come from the repository's documents, and the whole state is written and
// drawn again every second: without limits, a repository made for it would keep the hooks'
// worker busy for good. What is left out is counted, and said as "+ N more".

/** How many of a module's changes are read and shown, the latest edited first as openspec
 *  lists them. The others count by openspec's answer alone, their documents unread. */
export const CHANGES_KEPT = 50
/** How many items are kept of each list of a change: its specs, decisions, questions and
 *  sections, and the tasks of a section. */
export const LIST_KEPT = 100
/** How many main specs are kept, apart from the changes: these never push them out. */
export const SPECS_KEPT = 600
/** How many characters are kept of each text. */
export const TEXT_KEPT = 600
/** How many digits are kept of a section's number, which its elements are keyed by. */
export const NUM_KEPT = 20
/** How many characters, written as JSON, the changes of a module take at most together.
 *  The engine refuses a state over 4 Mi characters, and slows down well before. */
export const KEPT_CHARS = 1_250_000
/** How many rows one drawing gives to the lists of a module: SPECS first when it is open,
 *  then the changes share the others. The engine refuses a drawing of more than 20,000
 *  elements and texts: a row takes up to ten of them, a change of the default schema some
 *  hundred on its own. */
export const ROWS_DRAWN = 1250
/** How many of them a section's line counts for, with its bar and its chevron. */
export const SECTION_ROWS = 2
/** The documents of the default schema. On the terminal, a change's steps past these take a
 *  row each: a schema made of many more would fill the drawing by itself. */
export const USUAL_DOCUMENTS = 4
/** How many change lines the overview draws, over all its cards. */
export const LINES_DRAWN = 600
