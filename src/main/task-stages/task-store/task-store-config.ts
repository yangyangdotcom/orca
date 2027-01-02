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

/** A machine whose Borca is a satellite of this store (docs/borca-rollout.md). */
export type TaskStoreSatellite = {
  /** Projects that machine serves: its mirror, session records and live reports. */
  projects: string[]
}

/**
 * This Borca is a satellite: it keeps no store of its own and sends every task write and session
 * record to the central store over Tailscale, with its machine token. Sessions run here.
 */
export type TaskStoreCentral = {
  /** http://<central Tailscale IPv4>:<port> */
  url: string
  /** The machine token the central Borca wrote to tokens/machines/<machine>.token (path only). */
  tokenFile: string
  /** How often the mirror is refreshed and live states reported (seconds). */
  pollSeconds: number
}

/**
 * Status of the PRs linked on tasks, read-only through this machine's own gh (central store only;
 * docs/borca-task-store.md, "PR status"). On by default.
 */
export type TaskStorePrStatusConfig = {
  enabled: boolean
  /** Seconds between rounds, 60–3600 (default 150). */
  intervalSeconds: number
}

export type TaskStoreConfig = {
  enabled: boolean
  /** Absolute folder for the store; null = <profile>/borca-tasks. */
  dir: string | null
  api: TaskStoreApiConfig
  /** Central only: machine → the projects its satellite Borca serves. Empty = no satellites. */
  satellites: Record<string, TaskStoreSatellite>
  /** Satellite only: where the central store is. null = this Borca is the store. */
  central: TaskStoreCentral | null
  /**
   * Set when "central" is present (not null) but invalid. The controller then fails closed: it
   * opens neither a store of its own nor a satellite link, because running as a standalone central
   * store by mistake would hand out ids the real central store never sees.
   */
  centralError: string | null
  prStatus: TaskStorePrStatusConfig
}

export const DEFAULT_TASK_STORE_API_PORT = 6791
export const DEFAULT_PR_STATUS_INTERVAL_SECONDS = 150

export const DEFAULT_TASK_STORE_CONFIG: TaskStoreConfig = {
  enabled: false,
  dir: null,
  api: { enabled: true, port: DEFAULT_TASK_STORE_API_PORT, tailscale: false },
  satellites: {},
  central: null,
  centralError: null,
  prStatus: { enabled: true, intervalSeconds: DEFAULT_PR_STATUS_INTERVAL_SECONDS }
}

const MACHINE = /^[a-z0-9][a-z0-9_.-]{0,63}$/
const PROJECT = /^[a-z0-9][a-z0-9_-]{0,31}$/

function parseSatellites(value: unknown): Record<string, TaskStoreSatellite> {
  const out: Record<string, TaskStoreSatellite> = {}
  for (const [name, entry] of Object.entries(record(value))) {
    const machine = name.trim().toLowerCase()
    const list = record(entry).projects
    const projects = Array.isArray(list)
      ? [...new Set(list.filter((p): p is string => typeof p === 'string' && PROJECT.test(p)))]
      : []
    if (MACHINE.test(machine) && projects.length > 0) {
      out[machine] = { projects }
    }
  }
  return out
}

type ParsedCentral = { central: TaskStoreCentral | null; error: string | null }

/**
 * Only plain http(s) to an IP or host name with a port; the token file must be absolute.
 * Missing or null = standalone (no error); anything else that does not parse is an error.
 */
function parseCentral(value: unknown): ParsedCentral {
  if (value === undefined || value === null) {
    return { central: null, error: null }
  }
  const raw = asPlainRecord(value)
  if (!raw) {
    return {
      central: null,
      error: 'taskStore.central must be an object { url, tokenFile }'
    }
  }
  const url = typeof raw.url === 'string' ? raw.url.trim().replace(/\/+$/, '') : ''
  const tokenFile = typeof raw.tokenFile === 'string' ? raw.tokenFile.trim() : ''
  if (!/^https?:\/\/[A-Za-z0-9.-]+:\d{2,5}$/.test(url)) {
    return {
      central: null,
      error: `taskStore.central.url must be http://<central Tailscale IPv4>:<port> with the placeholder filled in (got ${JSON.stringify(raw.url ?? null)})`
    }
  }
  if (!isAbsolute(tokenFile)) {
    return {
      central: null,
      error: `taskStore.central.tokenFile must be an absolute path (got ${JSON.stringify(raw.tokenFile ?? null)})`
    }
  }
  const poll = raw.pollSeconds
  return {
    central: {
      url,
      tokenFile,
      pollSeconds:
        typeof poll === 'number' && Number.isFinite(poll) && poll >= 2 && poll <= 300
          ? Math.round(poll)
          : 5
    },
    error: null
  }
}

/** A number outside 60–3600 is clamped; anything that is not a number gives the default. */
function parsePrStatus(value: unknown): TaskStorePrStatusConfig {
  const raw = record(value)
  const seconds = raw.intervalSeconds
  return {
    enabled: raw.enabled !== false,
    intervalSeconds:
      typeof seconds === 'number' && Number.isFinite(seconds)
        ? Math.min(3600, Math.max(60, Math.round(seconds)))
        : DEFAULT_PR_STATUS_INTERVAL_SECONDS
  }
}

function record(value: unknown): Record<string, unknown> {
  return asPlainRecord(value) ?? {}
}

export function normalizeTaskStoreConfig(value: unknown): TaskStoreConfig {
  const raw = record(value)
  const api = record(raw.api)
  const port = api.port
  const dir = typeof raw.dir === 'string' ? raw.dir.trim() : ''
  const central = parseCentral(raw.central)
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
    },
    satellites: parseSatellites(raw.satellites),
    central: central.central,
    centralError: central.error,
    prStatus: parsePrStatus(raw.prStatus)
  }
}
