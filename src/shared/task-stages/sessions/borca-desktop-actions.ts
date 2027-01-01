/**
 * Arguments of the desktop store buttons (+ New task, Mark done, Assign to bot), checked in main
 * before the store sees them. The store then applies its own rules (known bot, open task, limits).
 */

export type BorcaStoreActionResult = { ok: true; id: string } | { ok: false; error: string }

export type StoreCreateArgs = {
  project: string
  ownerBot: string
  title: string
  description: string
}

export type StoreCloseArgs = { id: string; summary: string | null; ifRevision: number | null }

export type StoreAssignArgs = { id: string; ownerBot: string; ifRevision: number | null }

const PROJECT = /^[a-z0-9][a-z0-9_-]{0,31}$/
const BOT = /^[a-z0-9][a-z0-9_.-]{0,63}$/
const TASK = /^[A-Za-z][A-Za-z0-9]{1,9}-\d{1,7}$/

function rec(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function revision(value: unknown): number | null | 'bad' {
  if (value === undefined || value === null) {
    return null
  }
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : 'bad'
}

export function parseStoreCreateArgs(value: unknown): StoreCreateArgs | { error: string } {
  const raw = rec(value)
  const title = typeof raw?.title === 'string' ? raw.title.trim() : ''
  const description = typeof raw?.description === 'string' ? raw.description : ''
  if (!raw || typeof raw.project !== 'string' || !PROJECT.test(raw.project)) {
    return { error: 'invalid project' }
  }
  if (typeof raw.ownerBot !== 'string' || !BOT.test(raw.ownerBot)) {
    return { error: 'invalid bot' }
  }
  if (title === '' || title.length > 300 || /[\r\n]/.test(title)) {
    return { error: 'give the task a one-line title (at most 300 characters)' }
  }
  if (description.length > 50_000) {
    return { error: 'the description is too long' }
  }
  return { project: raw.project, ownerBot: raw.ownerBot, title, description }
}

export function parseStoreCloseArgs(value: unknown): StoreCloseArgs | { error: string } {
  const raw = rec(value)
  if (!raw || typeof raw.id !== 'string' || !TASK.test(raw.id)) {
    return { error: 'invalid task id' }
  }
  const summary = typeof raw.summary === 'string' && raw.summary.trim() !== '' ? raw.summary : null
  if (summary && summary.length > 20_000) {
    return { error: 'the summary is too long' }
  }
  const ifRevision = revision(raw.ifRevision)
  if (ifRevision === 'bad') {
    return { error: 'invalid revision' }
  }
  return { id: raw.id, summary, ifRevision }
}

export function parseStoreAssignArgs(value: unknown): StoreAssignArgs | { error: string } {
  const raw = rec(value)
  if (!raw || typeof raw.id !== 'string' || !TASK.test(raw.id)) {
    return { error: 'invalid task id' }
  }
  if (typeof raw.ownerBot !== 'string' || !BOT.test(raw.ownerBot)) {
    return { error: 'invalid bot' }
  }
  const ifRevision = revision(raw.ifRevision)
  if (ifRevision === 'bad') {
    return { error: 'invalid revision' }
  }
  return { id: raw.id, ownerBot: raw.ownerBot, ifRevision }
}
