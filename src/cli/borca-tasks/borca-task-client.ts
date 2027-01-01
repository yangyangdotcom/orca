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
  timeout: 9,
  /**
   * session start/send/close: the request may have taken effect (timeout, dropped connection,
   * unreadable success reply, or a terminal that failed mid-start). Never fall back to Herdr.
   */
  outcomeUnknown: 10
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
    case 'outcome-unknown':
      return EXIT.outcomeUnknown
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

/**
 * Errors that prove the request never reached Borca: no connection was made. Anything else
 * (timeout, reset, socket closed) may come after Borca received and acted on the request.
 */
const NEVER_CONNECTED = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EADDRNOTAVAIL',
  'UND_ERR_CONNECT_TIMEOUT',
  'ERR_INVALID_URL'
])

function errorCodes(error: unknown, depth = 0): string[] {
  if (depth > 3 || !error || typeof error !== 'object') {
    return []
  }
  const out: string[] = []
  const code = 'code' in error ? error.code : undefined
  if (typeof code === 'string') {
    out.push(code)
  }
  if (error instanceof Error) {
    out.push(...(error.message.match(/\b(?:E[A-Z]{3,}|UND_ERR_[A-Z_]+|ERR_[A-Z_]+)\b/g) ?? []))
  }
  if ('cause' in error) {
    out.push(...errorCodes(error.cause, depth + 1))
  }
  if ('errors' in error && Array.isArray(error.errors)) {
    for (const inner of error.errors) {
      out.push(...errorCodes(inner, depth + 1))
    }
  }
  return out
}

/** True only when the fetch failed before any connection to Borca existed. */
export function neverReachedBorca(error: unknown): boolean {
  const name = error && typeof error === 'object' && 'name' in error ? error.name : ''
  if (name === 'TimeoutError' || name === 'AbortError') {
    return false
  }
  // Every code found must be a "never connected" one; an unknown or missing code counts as maybe sent.
  const codes = errorCodes(error)
  return codes.length > 0 && codes.every((code) => NEVER_CONNECTED.has(code))
}

/** A session request that changes something, so an unknown outcome must not mean "use Herdr". */
export type SessionWrite =
  | { kind: 'start'; task: string; key: string | null }
  | { kind: 'send' | 'close'; session: string }

export function sessionWriteOf(method: string, path: string, body?: unknown): SessionWrite | null {
  if (method !== 'POST') {
    return null
  }
  const bare = path.split('?')[0] ?? ''
  const start = /^\/v1\/tasks\/([^/]+)\/sessions$/.exec(bare)
  if (start) {
    const key = asPlainRecord(body)?.key
    return {
      kind: 'start',
      task: decodeURIComponent(start[1]!),
      key: typeof key === 'string' ? key : null
    }
  }
  const other = /^\/v1\/sessions\/([^/]+)\/(send|close)$/.exec(bare)
  if (other) {
    return { kind: other[2] as 'send' | 'close', session: decodeURIComponent(other[1]!) }
  }
  return null
}

function outcomeUnknown(write: SessionWrite, why: string): TaskCliError {
  const head = `Borca did not give a usable answer (${why}), so it is unknown whether`
  const message =
    write.kind === 'start'
      ? `${head} the session was started. Do NOT open a Herdr tab for it. Run the same ` +
        `\`orca borca-task session start ${write.task} …${write.key ? ` --key ${write.key}` : ''}\` ` +
        'again (same --key: it returns the session if one was started, never a second one), or ' +
        `check \`orca borca-task session list --task ${write.task} --all\`.`
      : write.kind === 'send'
        ? `${head} the text was typed into ${write.session}. Do not send it again and do not fall ` +
          `back to Herdr: run \`orca borca-task session read ${write.session}\` first to see whether it arrived.`
        : `${head} ${write.session} was closed. Do not fall back to Herdr: run ` +
          `\`orca borca-task session get ${write.session}\` before trying again.`
  return new TaskCliError(EXIT.outcomeUnknown, message, 'outcome-unknown', {
    outcome: 'unknown',
    operation: write.kind
  })
}

/**
 * One API call, never retried. A connection that was never made is exit 6 with a Herdr fallback
 * hint. For session start/send/close, a failure after the request may have reached Borca (timeout,
 * reset, unreadable success reply) is exit 10 instead: falling back could duplicate a session.
 */
export async function callTaskApi(
  target: TaskApiTarget,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: unknown,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 30_000
): Promise<Record<string, unknown>> {
  const write = sessionWriteOf(method, path, body)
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
    if (write && !neverReachedBorca(error)) {
      throw outcomeUnknown(write, errorMessage(error))
    }
    throw new TaskCliError(
      EXIT.unavailable,
      `Borca's task API is not reachable at ${target.url} (${errorMessage(error)}). ` +
        'Is Borca running with taskStore.enabled? Nothing was recorded: keep using Herdr directly and do not invent a task id.',
      'unavailable'
    )
  }
  let parsed: unknown = null
  let readError: unknown = null
  try {
    parsed = await response.json()
  } catch (error) {
    parsed = null
    readError = error
  }
  const record = asPlainRecord(parsed) ?? {}
  if (write && response.ok && record.ok !== true) {
    throw outcomeUnknown(
      write,
      `HTTP ${response.status} with an unreadable reply${readError ? `: ${errorMessage(readError)}` : ''}`
    )
  }
  if (!response.ok || record.ok !== true) {
    const error = asPlainRecord(record.error) ?? {}
    const code = typeof error.code === 'string' ? error.code : `http-${response.status}`
    const message = typeof error.message === 'string' ? error.message : `HTTP ${response.status}`
    const { code: _code, message: _message, ...extra } = error
    throw new TaskCliError(exitCodeOfApiError(code), message, code, extra)
  }
  return record
}
