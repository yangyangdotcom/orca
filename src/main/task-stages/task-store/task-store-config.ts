import { isAbsolute } from 'node:path'
import { asPlainRecord } from '#shared/validation/plain-record'

/**
 * task-stages.json "taskStore" (docs/borca-task-store.md). Off by default: until it is turned on
 * nothing is created, no port is opened and the board shows exactly today's Herdr cards.
 */
export type TaskStoreApiConfig = {
  /** On by default once the store is on: bots need it to create and update tasks. */
  enabled: boolean
  port: number
  /** Also listen on this machine's Tailscale IPv4, for bots on other machines. Off by default. */
  tailscale: boolean
}

export type TaskStoreConfig = {
  enabled: boolean
  /** Absolute folder for the store; null = <profile>/borca-tasks. */
  dir: string | null
  api: TaskStoreApiConfig
}

export const DEFAULT_TASK_STORE_API_PORT = 6791

export const DEFAULT_TASK_STORE_CONFIG: TaskStoreConfig = {
  enabled: false,
  dir: null,
  api: { enabled: true, port: DEFAULT_TASK_STORE_API_PORT, tailscale: false }
}

function record(value: unknown): Record<string, unknown> {
  return asPlainRecord(value) ?? {}
}

export function normalizeTaskStoreConfig(value: unknown): TaskStoreConfig {
  const raw = record(value)
  const api = record(raw.api)
  const port = api.port
  const dir = typeof raw.dir === 'string' ? raw.dir.trim() : ''
  return {
    enabled: raw.enabled === true,
    dir: dir !== '' && isAbsolute(dir) ? dir : null,
    api: {
      enabled: api.enabled !== false,
      port:
        typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65535
          ? port
          : DEFAULT_TASK_STORE_API_PORT,
      tailscale: api.tailscale === true
    }
  }
}
