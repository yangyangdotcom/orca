/** task-stages.json "webBoard": the read-only phone board (docs/borca-live-board.md). */
export type TaskStagesWebBoardConfig = {
  /** Off by default; nothing listens until this is true. */
  enabled: boolean
  port: number
  /**
   * "tailscale" = this machine's Tailscale IPv4 (100.64.0.0/10), else an explicit IPv4 that must
   * itself be a Tailscale address; "127.0.0.1" is accepted for local testing only.
   */
  bind: string
}

export const DEFAULT_WEB_BOARD_PORT = 6790

export const DEFAULT_WEB_BOARD_CONFIG: TaskStagesWebBoardConfig = {
  enabled: false,
  port: DEFAULT_WEB_BOARD_PORT,
  bind: 'tailscale'
}

export function normalizeWebBoardConfig(value: unknown): TaskStagesWebBoardConfig {
  const raw =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  const port = raw.port
  return {
    enabled: raw.enabled === true,
    port:
      typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65535
        ? port
        : DEFAULT_WEB_BOARD_PORT,
    // Not validated here: the bind resolver refuses and logs anything that is not allowed.
    bind:
      typeof raw.bind === 'string' && raw.bind.trim() !== ''
        ? raw.bind.trim()
        : DEFAULT_WEB_BOARD_CONFIG.bind
  }
}
