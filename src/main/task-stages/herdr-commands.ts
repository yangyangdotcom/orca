/**
 * Every assumption about Herdr lives here: binary names, how a remote desktop is reached,
 * terminal addressing and JSON shapes. Listed in docs/task-stages.md under
 * "Herdr assumptions to verify against real data".
 */

/** Bare names resolve on PATH; absolute paths are used as-is (e.g. the Windows install paths). */
export const DEFAULT_HERDR_APP_COMMAND = 'herdr-app'
export const DEFAULT_HC_COMMAND = 'hc'
/** Lines of history above the screen passed to `hc read --lines`; only the tail is matched. */
export const DEFAULT_HC_READ_LINES = 25
export const HERDR_COMMAND_TIMEOUT_MS = 5_000
