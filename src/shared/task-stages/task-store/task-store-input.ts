import { isPlainRecord } from '../../validation/plain-record'
import { isStoreBotId, isStoreProjectId } from './task-store-registry'
import {
  STORE_LIMITS,
  STORE_TASK_STAGES,
  TaskStoreError,
  type StoreTaskStage
} from './task-store-types'

/**
 * Request bodies of the task API (and the CLI that builds them), checked before anything is
 * written. Every failure is a TaskStoreError with code "invalid" and names the field.
 */

export type CreateTaskInput = {
  key: string
  title: string
  description: string
  ownerBot: string | null
  stage: StoreTaskStage
  pinned: boolean
  /** Optional; a bot passing another project is refused, never redirected. */
  project: string | null
}

export type UpdateTaskInput = {
  ifRevision: number | null
  title?: string
  description?: string
  stage?: StoreTaskStage
  note?: string
  addPrs: string[]
  removePrs: string[]
  needsYou?: string
  clearNeedsYou: boolean
  ownerBot?: string
  pinned?: boolean
}

export type CloseTaskInput = {
  ifRevision: number | null
  outcome: 'done' | 'cancelled'
  summary: string | null
}

export type ReopenTaskInput = { ifRevision: number | null }

export type LinkTabInput = {
  ifRevision: number | null
  machine: string
  space: string
  terminal: string
  tab: string | null
  role: string | null
}

export type UnlinkTabInput = {
  ifRevision: number | null
  machine: string | null
  terminal: string
}

type Body = Record<string, unknown>

const KEY = /^[A-Za-z0-9][A-Za-z0-9._:@-]*$/
const MACHINE = /^[a-z0-9][a-z0-9._-]{0,63}$/
const TERMINAL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const ROLE = /^[a-z][a-z0-9-]{0,31}$/

function invalid(message: string): TaskStoreError {
  return new TaskStoreError('invalid', message)
}

export function asBody(value: unknown): Body {
  if (!isPlainRecord(value)) {
    throw invalid('the request body must be a JSON object')
  }
  return value
}

/** Known fields only: a typo such as "stgae" is an error, not silently ignored. */
function onlyFields(body: Body, allowed: readonly string[]): void {
  const unknown = Object.keys(body).filter((k) => !allowed.includes(k))
  if (unknown.length > 0) {
    throw invalid(`unknown field(s): ${unknown.join(', ')}`)
  }
}

/** Text with control characters other than tab/newline removed; CR LF becomes LF. */
function cleanText(value: string): string {
  // oxlint-disable-next-line no-control-regex -- Why: strip terminal escapes and NULs from bot text.
  return value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
}

function textField(
  body: Body,
  field: string,
  max: number,
  options: { required?: boolean; singleLine?: boolean } = {}
): string | undefined {
  const value = body[field]
  if (value === undefined || value === null) {
    if (options.required) {
      throw invalid(`${field} is required`)
    }
    return undefined
  }
  if (typeof value !== 'string') {
    throw invalid(`${field} must be a string`)
  }
  let out = cleanText(value)
  if (options.singleLine) {
    out = out.replace(/\s*\n\s*/g, ' ')
  }
  out = options.singleLine ? out.trim() : out.replace(/\s+$/, '')
  if (options.required && out.trim() === '') {
    throw invalid(`${field} must not be empty`)
  }
  if (out.length > max) {
    throw new TaskStoreError('too-large', `${field} is longer than ${max} characters`)
  }
  return out
}

function boolField(body: Body, field: string): boolean | undefined {
  const value = body[field]
  if (value === undefined || value === null) {
    return undefined
  }
  if (typeof value !== 'boolean') {
    throw invalid(`${field} must be true or false`)
  }
  return value
}

function revisionField(body: Body): number | null {
  const value = body.ifRevision
  if (value === undefined || value === null) {
    return null
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw invalid('ifRevision must be a positive integer')
  }
  return value
}

function stageField(body: Body): StoreTaskStage | undefined {
  const value = body.stage
  if (value === undefined || value === null) {
    return undefined
  }
  const stage = STORE_TASK_STAGES.find((s) => s === value)
  if (!stage) {
    throw invalid(`stage must be one of ${STORE_TASK_STAGES.join(', ')}`)
  }
  return stage
}

function botField(body: Body, field: string): string | undefined {
  const value = body[field]
  if (value === undefined || value === null) {
    return undefined
  }
  if (typeof value !== 'string' || !isStoreBotId(value.trim().toLowerCase())) {
    throw invalid(`${field} must be a bot id`)
  }
  return value.trim().toLowerCase()
}

/** An http(s) URL, at most STORE_LIMITS.url characters. */
export function parsePrUrl(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > STORE_LIMITS.url) {
    throw invalid('a PR link must be an http(s) URL')
  }
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw invalid(`not a URL: ${value.slice(0, 80)}`)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw invalid('a PR link must be an http(s) URL')
  }
  return url.toString()
}

function urlList(body: Body, field: string): string[] {
  const value = body[field]
  if (value === undefined || value === null) {
    return []
  }
  const list = typeof value === 'string' ? [value] : value
  if (!Array.isArray(list) || list.length > STORE_LIMITS.prsPerTask) {
    throw invalid(`${field} must be a URL or a list of at most ${STORE_LIMITS.prsPerTask} URLs`)
  }
  return [...new Set(list.map(parsePrUrl))]
}

export function parseIdempotencyKey(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > STORE_LIMITS.key ||
    !KEY.test(value)
  ) {
    throw invalid(
      `key is required: 1-${STORE_LIMITS.key} characters of letters, digits and . _ : @ -`
    )
  }
  return value
}

export function parseCreateTaskInput(value: unknown): CreateTaskInput {
  const body = asBody(value)
  onlyFields(body, ['key', 'title', 'description', 'ownerBot', 'stage', 'pinned', 'project'])
  const project = body.project
  if (project !== undefined && project !== null && !isStoreProjectId(project)) {
    throw invalid('project must be a project id')
  }
  return {
    key: parseIdempotencyKey(body.key),
    title: textField(body, 'title', STORE_LIMITS.title, { required: true, singleLine: true })!,
    description: textField(body, 'description', STORE_LIMITS.description) ?? '',
    ownerBot: botField(body, 'ownerBot') ?? null,
    stage: stageField(body) ?? 'plan',
    pinned: boolField(body, 'pinned') ?? false,
    project: typeof project === 'string' ? project : null
  }
}

export function parseUpdateTaskInput(value: unknown): UpdateTaskInput {
  const body = asBody(value)
  onlyFields(body, [
    'ifRevision',
    'title',
    'description',
    'stage',
    'note',
    'addPrs',
    'removePrs',
    'needsYou',
    'clearNeedsYou',
    'ownerBot',
    'pinned'
  ])
  const input: UpdateTaskInput = {
    ifRevision: revisionField(body),
    addPrs: urlList(body, 'addPrs'),
    removePrs: urlList(body, 'removePrs'),
    clearNeedsYou: boolField(body, 'clearNeedsYou') ?? false
  }
  const title = textField(body, 'title', STORE_LIMITS.title, { singleLine: true })
  if (title !== undefined) {
    if (title === '') {
      throw invalid('title must not be empty')
    }
    input.title = title
  }
  const description = textField(body, 'description', STORE_LIMITS.description)
  if (description !== undefined) {
    input.description = description
  }
  const stage = stageField(body)
  if (stage) {
    input.stage = stage
  }
  const note = textField(body, 'note', STORE_LIMITS.note)
  if (note !== undefined && note.trim() !== '') {
    input.note = note
  }
  const needsYou = textField(body, 'needsYou', STORE_LIMITS.needsYou)
  if (needsYou !== undefined) {
    if (needsYou.trim() === '') {
      throw invalid('needsYou must not be empty; use clearNeedsYou to clear it')
    }
    input.needsYou = needsYou
  }
  if (input.needsYou !== undefined && input.clearNeedsYou) {
    throw invalid('needsYou and clearNeedsYou cannot be combined')
  }
  const owner = botField(body, 'ownerBot')
  if (owner) {
    input.ownerBot = owner
  }
  const pinned = boolField(body, 'pinned')
  if (pinned !== undefined) {
    input.pinned = pinned
  }
  const changes =
    input.title !== undefined ||
    input.description !== undefined ||
    input.stage !== undefined ||
    input.note !== undefined ||
    input.addPrs.length > 0 ||
    input.removePrs.length > 0 ||
    input.needsYou !== undefined ||
    input.clearNeedsYou ||
    input.ownerBot !== undefined ||
    input.pinned !== undefined
  if (!changes) {
    throw invalid('nothing to update')
  }
  return input
}

export function parseCloseTaskInput(value: unknown, outcome: 'done' | 'cancelled'): CloseTaskInput {
  const body = asBody(value ?? {})
  onlyFields(body, ['ifRevision', 'summary'])
  const summary = textField(body, 'summary', STORE_LIMITS.summary)
  return {
    ifRevision: revisionField(body),
    outcome,
    summary: summary && summary.trim() !== '' ? summary : null
  }
}

export function parseReopenTaskInput(value: unknown): ReopenTaskInput {
  const body = asBody(value ?? {})
  onlyFields(body, ['ifRevision'])
  return { ifRevision: revisionField(body) }
}

/** "desktop/t3v" or ("desktop", "t3v"): the machine part must agree with --machine when both are given. */
function splitTerminal(
  machineValue: unknown,
  terminalValue: unknown,
  machineRequired: boolean
): { machine: string | null; terminal: string } {
  if (typeof terminalValue !== 'string' || terminalValue.trim() === '') {
    throw invalid('terminal is required (a Herdr terminal id such as t3v)')
  }
  let terminal = terminalValue.trim()
  let machine =
    typeof machineValue === 'string' && machineValue.trim() !== ''
      ? machineValue.trim().toLowerCase()
      : null
  const slash = terminal.indexOf('/')
  if (slash !== -1) {
    const fromTerminal = terminal.slice(0, slash).toLowerCase()
    if (machine && machine !== fromTerminal) {
      throw invalid(`terminal ${terminal} is on ${fromTerminal}, not ${machine}`)
    }
    machine = fromTerminal
    terminal = terminal.slice(slash + 1)
  }
  if (!TERMINAL.test(terminal)) {
    throw invalid('terminal must be a Herdr terminal id (letters, digits, . _ -)')
  }
  if (machine !== null && !MACHINE.test(machine)) {
    throw invalid('machine must be a Herdr machine name such as desktop')
  }
  if (machineRequired && machine === null) {
    throw invalid('machine is required (the Herdr machine name, for example desktop)')
  }
  return { machine, terminal }
}

export function parseLinkTabInput(value: unknown): LinkTabInput {
  const body = asBody(value)
  onlyFields(body, ['ifRevision', 'machine', 'space', 'terminal', 'tab', 'role'])
  const { machine, terminal } = splitTerminal(body.machine, body.terminal, true)
  const space = textField(body, 'space', 128, { required: true, singleLine: true })!
  const tab = textField(body, 'tab', 200, { singleLine: true })
  const role = body.role
  if (role !== undefined && role !== null && (typeof role !== 'string' || !ROLE.test(role))) {
    throw invalid('role must be a lower-case word such as client, server, plan, review or shell')
  }
  return {
    ifRevision: revisionField(body),
    machine: machine!,
    space,
    terminal,
    tab: tab && tab !== '' ? tab : null,
    role: typeof role === 'string' ? role : null
  }
}

export function parseUnlinkTabInput(value: unknown): UnlinkTabInput {
  const body = asBody(value)
  onlyFields(body, ['ifRevision', 'machine', 'terminal'])
  const { machine, terminal } = splitTerminal(body.machine, body.terminal, false)
  return { ifRevision: revisionField(body), machine, terminal }
}
