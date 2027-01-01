import { isPlainRecord } from '../../validation/plain-record'
import { STORE_LIMITS, TaskStoreError } from '../task-store/task-store-types'

/**
 * Request bodies of the session routes of the bots' task API (docs/borca-terminals-pilot.md).
 * Unknown fields are refused, like the task routes, so a typo never silently does nothing.
 */

export type StartSessionBody = {
  key: string
  role: string
  cwd: string
  model: string | null
  prompt: string | null
  slug: string | null
  machine: string | null
  backend: string | null
  trustFolder: boolean
}

function invalid(message: string): TaskStoreError {
  return new TaskStoreError('invalid', message)
}

function body(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!isPlainRecord(value)) {
    throw invalid('the request body must be a JSON object')
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw invalid(`unknown field ${key.slice(0, 40)}`)
    }
  }
  return value
}

function str(raw: Record<string, unknown>, name: string, max: number, required: true): string
function str(
  raw: Record<string, unknown>,
  name: string,
  max: number,
  required?: false
): string | null
function str(
  raw: Record<string, unknown>,
  name: string,
  max: number,
  required = false
): string | null {
  const v = raw[name]
  if (v === undefined || v === null) {
    if (required) {
      throw invalid(`${name} is required`)
    }
    return null
  }
  if (typeof v !== 'string') {
    throw invalid(`${name} must be a string`)
  }
  if (v.length > max) {
    throw new TaskStoreError('too-large', `${name} is longer than ${max} characters`)
  }
  const trimmed = name === 'prompt' ? v : v.trim()
  if (required && trimmed.trim() === '') {
    throw invalid(`${name} is required`)
  }
  return trimmed.trim() === '' ? null : trimmed
}

export function parseStartSessionBody(value: unknown): StartSessionBody {
  const raw = body(value, [
    'key',
    'role',
    'cwd',
    'model',
    'prompt',
    'slug',
    'machine',
    'backend',
    'trustFolder'
  ])
  if (raw.trustFolder !== undefined && typeof raw.trustFolder !== 'boolean') {
    throw invalid('trustFolder must be true or false')
  }
  return {
    key: str(raw, 'key', STORE_LIMITS.key, true),
    role: str(raw, 'role', 32, true).toLowerCase(),
    cwd: str(raw, 'cwd', 1024, true),
    model: str(raw, 'model', 64),
    prompt: str(raw, 'prompt', STORE_LIMITS.sendText),
    slug: str(raw, 'slug', 60),
    machine: str(raw, 'machine', 64),
    backend: str(raw, 'backend', 16),
    trustFolder: raw.trustFolder === true
  }
}

export function parseSendBody(value: unknown): { text: string } {
  const raw = body(value, ['text', 'if'])
  if (raw.if !== undefined && raw.if !== 'idle') {
    throw invalid('if must be "idle" (the only mode; there is no force)')
  }
  const text = raw.text
  if (typeof text !== 'string' || text.trim() === '') {
    throw invalid('text is required')
  }
  if (text.length > STORE_LIMITS.sendText) {
    throw new TaskStoreError('too-large', `text is longer than ${STORE_LIMITS.sendText} characters`)
  }
  return { text }
}

export function parseWaitBody(value: unknown): { timeoutMs: number } {
  const raw = body(value, ['until', 'timeoutMs'])
  if (raw.until !== undefined && raw.until !== 'idle-or-blocked') {
    throw invalid('until must be "idle-or-blocked"')
  }
  const t = raw.timeoutMs
  if (t !== undefined && (typeof t !== 'number' || !Number.isFinite(t) || t < 0)) {
    throw invalid('timeoutMs must be a non-negative number')
  }
  return { timeoutMs: typeof t === 'number' ? Math.min(t, 50_000) : 30_000 }
}

export function parseEmptyBody(value: unknown): void {
  body(value, [])
}
