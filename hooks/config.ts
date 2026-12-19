// Fixed settings of the pane: its id, its timings and the limits of what it reads.

export const PANE = 'spec-manager'
export const TITLE = 'Spec Manager'

/** The files are checked this often; openspec only runs in a module whose files moved. */
export const POLL_MS = 15000
/** Walking the tree for modules is the costly part: it is redone this often. */
export const DISCOVER_EVERY_MS = 300000

/** How deep below the repository top a module is looked for. */
export const SCAN_DEPTH = 5
/** How many folders one search may list before it stops, on a very large repository. */
export const SCAN_MAX_DIRS = 2000
/** Never searched for modules: hidden folders are skipped too. */
export const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'build', 'target', 'vendor', 'openspec'])

/** At most this many modules read at once, and as many changes within each: a monorepo
 *  would otherwise start hundreds of processes in one go. */
export const AT_ONCE = 4

/** How many archived changes the ARCHIVED block names. */
export const ARCHIVED_SHOWN = 3
