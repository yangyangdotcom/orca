import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { errorMessage } from '#shared/errors/error-message'
import { asPlainRecord } from '#shared/validation/plain-record'

/**
 * How `orca borca-task` finds Borca's task API and its token (docs/borca-task-store.md, "CLI").
 * Read-only towards the disk: it reads the store folder's api.json and token files, nothing else.
 */

export const DEFAULT_TASK_API_URL = 'http://127.0.0.1:6791'

export type TaskCliEnv = Readonly<Record<string, string | undefined>>

export type TaskApiTarget = { url: string; token: string; as: string }

export class TaskCliError extends Error {
  constructor(
    readonly exitCode: number,
    message: string,
    readonly code: string = 'error',
    /** Extra fields of an API error (a refusal's reason and state). */
    readonly extra: Record<string, unknown> = {}
  ) {
    super(message)
    this.name = 'TaskCliError'
  }
}

/** Exit codes, documented in docs/borca-task-store.md. */
export const EXIT = {
  ok: 0,
  error: 1,
  usage: 2,
  notFound: 3,
  conflict: 4,
  auth: 5,
  unavailable: 6,
  /** Session commands (docs/borca-terminals-pilot.md): not idle, nothing typed. */
  refused: 7,
  /** Session commands: this bot's new sessions use Herdr. */
  useHerdr: 8,
  /** session wait: still not idle or blocked when the timeout ran out. */
  timeout: 9
} as const

export function exitCodeOfApiError(code: string): number {
  switch (code) {
    case 'invalid':
    case 'too-large':
      return EXIT.usage
    case 'not-found':
      return EXIT.notFound
    case 'revision-conflict':
    case 'invalid-state':
    case 'key-conflict':
      return EXIT.conflict
    case 'unauthorized':
    case 'forbidden':
      return EXIT.auth
    case 'unavailable':
      return EXIT.unavailable
    case 'refused':
      return EXIT.refused
    case 'use-herdr':
      return EXIT.useHerdr
    case 'timeout':
      return EXIT.timeout
    default:
      return EXIT.error
  }
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8').replace(/^﻿/, '')
  } catch {
    return null
  }
}

/** Packaged Borca keeps its data in "borca"; a plain Orca build in "orca". */
function userDataCandidates(env: TaskCliEnv, platform: NodeJS.Platform, home: string): string[] {
  const out: string[] = []
  if (env.ORCA_USER_DATA_PATH) {
    out.push(env.ORCA_USER_DATA_PATH)
  }
  for (const name of ['borca', 'orca']) {
    if (platform === 'darwin') {
      out.push(join(home, 'Library', 'Application Support', name))
    } else if (platform === 'win32') {
      if (env.APPDATA) {
        out.push(join(env.APPDATA, name))
      }
    } else {
      out.push(join(env.XDG_CONFIG_HOME || join(home, '.config'), name))
    }
  }
  return out
}

/** <userData>/profiles/<active profile>/borca-tasks, for the first install that has one. */
export function defaultStoreDir(
  env: TaskCliEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir()
): string | null {
  for (const userData of userDataCandidates(env, platform, home)) {
    const indexText = readText(join(userData, 'orca-profile-index.json'))
    let profile = 'local-default'
    if (indexText) {
      try {
        const parsed: unknown = JSON.parse(indexText)
        const active =
          parsed && typeof parsed === 'object' && 'activeProfileId' in parsed
            ? parsed.activeProfileId
            : null
        if (typeof active === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(active)) {
          profile = active
        }
      } catch {
        // Keep the default profile name.
      }
    }
    const dir = join(userData, 'profiles', profile, 'borca-tasks')
    if (existsSync(dir)) {
      return dir
    }
  }
  return null
}

export type TargetFlags = {
  as: string | null
  tokenFile: string | null
  url: string | null
  storeDir: string | null
}

/** Where to send the request and which token to send; throws a usage error if either is unknown. */
export function resolveTaskApiTarget(
  flags: TargetFlags,
  env: TaskCliEnv = process.env
): TaskApiTarget {
  const as = (flags.as ?? env.BORCA_BOT ?? '').trim().toLowerCase()
  if (!as) {
    throw new TaskCliError(EXIT.usage, 'pass --as <bot id> (or --as admin for Ben)')
  }
  if (!/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(as)) {
    throw new TaskCliError(EXIT.usage, `--as ${as.slice(0, 40)} is not a bot id`)
  }
  const storeDir = flags.storeDir ?? env.BORCA_TASKS_DIR ?? defaultStoreDir(env)
  const explicitFile = flags.tokenFile ?? env.BORCA_TASK_TOKEN_FILE ?? null
  const defaultFile = storeDir
    ? as === 'admin'
      ? join(storeDir, 'tokens', 'admin.token')
      : join(storeDir, 'tokens', 'bots', `${as}.token`)
    : null
  const tokenFile = explicitFile ?? (env.BORCA_TASK_TOKEN ? null : defaultFile)
  const token = (tokenFile ? readText(tokenFile) : (env.BORCA_TASK_TOKEN ?? null))?.trim() ?? ''
  if (!token) {
    throw new TaskCliError(
      EXIT.auth,
      tokenFile
        ? `no token in ${tokenFile}; pass --token-file or set BORCA_TASK_TOKEN_FILE`
        : 'no token found; pass --token-file <path> or set BORCA_TASK_TOKEN_FILE'
    )
  }
  let url = flags.url ?? env.BORCA_TASK_URL ?? null
  if (!url && storeDir) {
    const api = readText(join(storeDir, 'api.json'))
    try {
      const parsed: unknown = api ? JSON.parse(api) : null
      const found = parsed && typeof parsed === 'object' && 'url' in parsed ? parsed.url : null
      url = typeof found === 'string' ? found : null
    } catch {
      url = null
    }
  }
  return { url: (url ?? DEFAULT_TASK_API_URL).replace(/\/+$/, ''), token, as }
}

/** One API call; a refused connection is exit 6 with a Herdr fallback hint, never a retry. */
export async function callTaskApi(
  target: TaskApiTarget,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: unknown,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 30_000
): Promise<Record<string, unknown>> {
  let response: Response
  try {
    response = await fetchImpl(`${target.url}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${target.token}`,
        'X-Borca-As': target.as,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json; charset=utf-8' } : {})
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs)
    })
  } catch (error) {
    throw new TaskCliError(
      EXIT.unavailable,
      `Borca's task API is not reachable at ${target.url} (${errorMessage(error)}). ` +
        'Is Borca running with taskStore.enabled? Nothing was recorded: keep using Herdr directly and do not invent a task id.',
      'unavailable'
    )
  }
  let parsed: unknown = null
  try {
    parsed = await response.json()
  } catch {
    parsed = null
  }
  const record = asPlainRecord(parsed) ?? {}
  if (!response.ok || record.ok !== true) {
    const error = asPlainRecord(record.error) ?? {}
    const code = typeof error.code === 'string' ? error.code : `http-${response.status}`
    const message = typeof error.message === 'string' ? error.message : `HTTP ${response.status}`
    const { code: _code, message: _message, ...extra } = error
    throw new TaskCliError(exitCodeOfApiError(code), message, code, extra)
  }
  return record
}
