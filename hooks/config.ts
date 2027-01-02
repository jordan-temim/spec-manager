// Fixed settings of the pane: its id, its timings and the limits of what it reads.

export const PANE = 'spec-manager'
export const TITLE = 'Spec Manager'
/** The plugin's version, shown in the footer. Written here as well as in plugin.json, so
 *  the pane reads no file of its own to know it; the CI fails when the two differ. */
export const VERSION = '1.2.0'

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
/** How many folders one search may list before it stops, on a very large repository. */
export const SCAN_MAX_DIRS = 2000
/** Never searched for modules: hidden folders are skipped too. */
export const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'build', 'target', 'vendor', 'openspec'])

/** At most this many modules read at once, and as many changes within each: a monorepo
 *  would otherwise start hundreds of processes in one go. */
export const AT_ONCE = 4

/** How many archived changes the ARCHIVED block names. */
export const ARCHIVED_SHOWN = 3
