import { asPlainRecord } from '../../validation/plain-record'
import { findStoreTask, foldEvents, isoTime, type ProjectState } from './task-store-mutations'
import { formatTaskId, parseTaskId, registryBotForSpace } from './task-store-registry'
import {
  STORE_LIMITS,
  TaskStoreError,
  type StoreEvent,
  type StoreRegistry,
  type StoreTask,
  type StoreTaskStage,
  type StoreTaskState
} from './task-store-types'

/**
 * Read-only Linear import (docs/borca-task-store.md, "Linear import"). Input is an export file;
 * nothing here talks to Linear. Open issues become open tasks, completed and cancelled ones go to
 * History. The Linear key stays the task id, and a re-run is idempotent by workspace + issue id.
 */

export const LINEAR_EXPORT_FORMAT = 'borca-linear-export'

export type LinearExportComment = { body: string; createdAt: string | null; user: string | null }

export type LinearExportIssue = {
  id: string
  identifier: string
  title: string
  description: string
  stateName: string
  stateType: string
  labels: string[]
  createdAt: string | null
  updatedAt: string | null
  completedAt: string | null
  canceledAt: string | null
  url: string | null
  projectName: string | null
  comments: LinearExportComment[]
  /** Attachment / PR URLs. */
  links: string[]
  /** Owner bot decided by whoever made the export, when known. */
  bot: string | null
}

export type LinearExport = {
  project: string
  workspace: string
  exportedAt: string | null
  /** What the export could not include (for example archived issues), copied into the report. */
  gaps: string[]
  issues: LinearExportIssue[]
  invalid: { index: number; reason: string }[]
}

export type LinearImportOptions = {
  /** task-stages.json herdr.workItemLinks: "ZHY-81" → "mayou/81" (a Herdr task key). */
  workItemLinks?: Record<string, string>
  /** Current Herdr tabs, so a tab named "ZHY-81-…" gives its space's bot. */
  tabs?: { machine: string | null; space: string; tab: string }[]
  /** Explicit label → bot mapping. */
  labelBots?: Record<string, string>
  /** This computer's Herdr machine, for tabs and work-item links without one. */
  localMachine?: string | null
  /** Status comments kept per issue (newest first); default 3. */
  comments?: number
}

export type LinearImportAction = 'create' | 'update' | 'unchanged' | 'skip'

export type LinearImportItem = {
  key: string
  id: string
  action: LinearImportAction
  state: StoreTaskState
  ownerBot: string
  unassigned: boolean
  /** The id differs from the Linear key (prefix mismatch or the id was already taken). */
  renamed: boolean
  reason?: string
}

export type LinearImportReport = {
  project: string
  workspace: string
  dryRun: boolean
  total: number
  open: number
  done: number
  cancelled: number
  unassigned: number
  highestKey: string | null
  /** Next task number after the import. */
  nextNumber: number
  create: number
  update: number
  unchanged: number
  skipped: number
  renamed: { key: string; id: string }[]
  byBot: Record<string, number>
  invalid: { index: number; reason: string }[]
  gaps: string[]
  items: LinearImportItem[]
}

type Raw = Record<string, unknown>
const rec = (v: unknown): Raw | null => asPlainRecord(v)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)
/** A list, or a GraphQL connection { nodes: [...] }. */
function list(v: unknown): unknown[] {
  if (Array.isArray(v)) {
    return v
  }
  const nodes = rec(v)?.nodes
  return Array.isArray(nodes) ? nodes : []
}
const nameOf = (v: unknown): string | null =>
  typeof v === 'string' ? str(v) : (str(rec(v)?.name) ?? str(rec(v)?.displayName))

function parseIssue(value: unknown): LinearExportIssue | string {
  const raw = rec(value)
  if (!raw) {
    return 'not an object'
  }
  const id = str(raw.id)
  const identifier = str(raw.identifier) ?? str(raw.key)
  const title = str(raw.title)
  if (!id || !identifier || !title) {
    return 'id, identifier and title are required'
  }
  if (!parseTaskId(identifier)) {
    return `identifier ${identifier.slice(0, 40)} is not a key like ZHY-81`
  }
  const state = raw.state
  const stateName = nameOf(state) ?? 'unknown'
  const stateType = (str(rec(state)?.type) ?? str(raw.stateType) ?? '').toLowerCase()
  return {
    id,
    identifier: identifier.toUpperCase(),
    title: title.slice(0, STORE_LIMITS.title),
    description: (str(raw.description) ?? '').slice(0, STORE_LIMITS.description),
    stateName,
    stateType,
    labels: list(raw.labels).flatMap((l) => (nameOf(l) ? [nameOf(l)!] : [])),
    createdAt: str(raw.createdAt),
    updatedAt: str(raw.updatedAt),
    completedAt: str(raw.completedAt),
    canceledAt: str(raw.canceledAt) ?? str(raw.cancelledAt),
    url: str(raw.url),
    projectName: nameOf(raw.project),
    comments: list(raw.comments).flatMap((c) => {
      const body = str(rec(c)?.body)
      return body ? [{ body, createdAt: str(rec(c)?.createdAt), user: nameOf(rec(c)?.user) }] : []
    }),
    links: list(raw.attachments).flatMap((a) => {
      const url = typeof a === 'string' ? str(a) : str(rec(a)?.url)
      return url && /^https?:\/\//i.test(url) ? [url] : []
    }),
    bot: str(raw.bot)?.toLowerCase() ?? null
  }
}

/** Parses an export file's JSON. Bad issues are listed in `invalid`, not fatal. */
export function parseLinearExport(value: unknown, expectedProject?: string): LinearExport {
  const raw = rec(value)
  if (!raw) {
    throw new TaskStoreError('invalid', 'the export must be a JSON object')
  }
  if (raw.format !== undefined && raw.format !== LINEAR_EXPORT_FORMAT) {
    throw new TaskStoreError('invalid', `format must be "${LINEAR_EXPORT_FORMAT}"`)
  }
  const project = str(raw.project)
  if (!project) {
    throw new TaskStoreError(
      'invalid',
      'the export needs "project" (zhy, duricor, ditlo, whippets)'
    )
  }
  if (expectedProject && project !== expectedProject) {
    throw new TaskStoreError(
      'forbidden',
      `the export is for project ${project}, not ${expectedProject}`
    )
  }
  const workspace =
    typeof raw.workspace === 'string'
      ? str(raw.workspace)
      : (str(rec(raw.workspace)?.id) ?? str(rec(raw.workspace)?.urlKey))
  if (!workspace) {
    throw new TaskStoreError('invalid', 'the export needs "workspace" (the Linear workspace id)')
  }
  const issues: LinearExportIssue[] = []
  const invalid: { index: number; reason: string }[] = []
  const seen = new Set<string>()
  list(raw.issues).forEach((entry, index) => {
    const parsed = parseIssue(entry)
    if (typeof parsed === 'string') {
      invalid.push({ index, reason: parsed })
    } else if (seen.has(parsed.id)) {
      invalid.push({ index, reason: `duplicate issue id ${parsed.id}` })
    } else {
      seen.add(parsed.id)
      issues.push(parsed)
    }
  })
  return {
    project,
    workspace,
    exportedAt: str(raw.exportedAt),
    gaps: list(raw.gaps).flatMap((g) => (str(g) ? [str(g)!] : [])),
    issues,
    invalid
  }
}

export function linearIssueState(issue: LinearExportIssue): StoreTaskState {
  const type = issue.stateType
  if (type === 'completed') {
    return 'done'
  }
  if (type === 'canceled' || type === 'cancelled' || type === 'duplicate') {
    return 'cancelled'
  }
  if (['backlog', 'unstarted', 'started', 'triage'].includes(type)) {
    return 'open'
  }
  const name = issue.stateName.toLowerCase()
  if (/\b(done|complete|completed|merged)\b/.test(name)) {
    return 'done'
  }
  if (/cancel|duplicate|won.?t/.test(name)) {
    return 'cancelled'
  }
  return 'open'
}

export function linearIssueStage(issue: LinearExportIssue): StoreTaskStage {
  if (/review/i.test(issue.stateName)) {
    return 'review'
  }
  return issue.stateType === 'started' || /progress/i.test(issue.stateName) ? 'build' : 'plan'
}

function normalizeLabel(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/^zhy\s+/, '')
}

/** Owner bot: explicit, work-item link, current tab name, label, title prefix; else null. */
export function assignLinearIssueBot(
  registry: StoreRegistry,
  issue: LinearExportIssue,
  options: LinearImportOptions
): string | null {
  const bots = registry.bots
  const has = (id: string | null | undefined): id is string => !!id && bots.some((b) => b.id === id)
  if (has(issue.bot)) {
    return issue.bot
  }
  const bySpace = (machine: string | null, space: string): string | null => {
    const m = machine ?? options.localMachine ?? null
    if (m) {
      return registryBotForSpace(registry, m, space)?.id ?? null
    }
    const named = bots.filter((b) =>
      b.spaces.some((s) => s.space.toLowerCase() === space.toLowerCase())
    )
    return named.length === 1 ? named[0]!.id : null
  }
  const linked = options.workItemLinks?.[issue.identifier]
  if (linked) {
    const slash = linked.indexOf('/')
    const head = slash === -1 ? linked : linked.slice(0, slash)
    const colon = head.indexOf(':')
    const bot = bySpace(
      colon > 0 ? head.slice(0, colon) : null,
      colon > 0 ? head.slice(colon + 1) : head
    )
    if (bot) {
      return bot
    }
  }
  const key = issue.identifier.toLowerCase()
  for (const tab of options.tabs ?? []) {
    const name = tab.tab.toLowerCase()
    if (name === key || name.startsWith(`${key}-`) || name.startsWith(`${key}_`)) {
      const bot = bySpace(tab.machine, tab.space)
      if (bot) {
        return bot
      }
    }
  }
  const aliases = (b: StoreRegistry['bots'][number]): string[] => [
    b.id,
    normalizeLabel(b.name),
    ...(b.herdrPrefix ? [b.herdrPrefix.toLowerCase()] : []),
    ...b.spaces.map((s) => s.space.toLowerCase())
  ]
  for (const label of issue.labels) {
    const explicit = options.labelBots?.[label] ?? options.labelBots?.[label.toLowerCase()]
    if (has(explicit)) {
      return explicit
    }
    const wanted = normalizeLabel(label)
    const hit = bots.find((b) => aliases(b).includes(wanted))
    if (hit) {
      return hit.id
    }
  }
  const title = issue.title.toLowerCase()
  const byTitle = bots.find((b) =>
    aliases(b).some(
      (a) => a.length >= 3 && new RegExp(`^[\\[(]?${escapeRegex(a)}[\\])]?\\s*[:：\\-]`).test(title)
    )
  )
  return byTitle?.id ?? null
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function timeOr(value: string | null, fallback: string): string {
  if (!value) {
    return fallback
  }
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? isoTime(ms) : fallback
}

const PR_URL = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/i

/** The task an issue becomes (fresh import) or turns an imported task into (update). */
function importedTask(
  state: ProjectState,
  issue: LinearExportIssue,
  exp: LinearExport,
  target: { id: string; previous: StoreTask | null; ownerBot: string; unassigned: boolean },
  options: LinearImportOptions,
  at: string
): StoreTask {
  const taskState = linearIssueState(issue)
  const createdAt = timeOr(issue.createdAt, at)
  const closedAt =
    taskState === 'done'
      ? timeOr(issue.completedAt ?? issue.updatedAt, at)
      : taskState === 'cancelled'
        ? timeOr(issue.canceledAt ?? issue.updatedAt, at)
        : null
  const keep = Math.max(0, Math.min(options.comments ?? 3, 20))
  const comments = [...issue.comments]
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
    .slice(0, keep)
    .toReversed()
  const importNotes = comments.map((c) => ({
    at: timeOr(c.createdAt, createdAt),
    by: `linear:${(c.user ?? 'unknown').slice(0, 60)}`,
    text: c.body.slice(0, STORE_LIMITS.note)
  }))
  const prev = target.previous
  const borcaNotes = prev ? prev.notes.filter((n) => !n.by.startsWith('linear:')) : []
  const prUrls = issue.links.filter((u) => PR_URL.test(u)).slice(0, STORE_LIMITS.prsPerTask)
  const prs = [
    ...(prev?.prs ?? []),
    ...prUrls
      .filter((url) => !(prev?.prs ?? []).some((p) => p.url === url))
      .map((url) => ({ url, addedAt: at, by: 'import:linear' }))
  ].slice(0, STORE_LIMITS.prsPerTask)
  const aliases = target.id === issue.identifier ? [] : [issue.identifier]
  const revision = (prev?.revision ?? 0) + 1
  return {
    id: target.id,
    project: state.registry.project.id,
    ownerBot: target.ownerBot,
    unassigned: target.unassigned,
    title: issue.title,
    description: issue.description,
    state: taskState,
    stage:
      prev && prev.state === 'open' && taskState === 'open' ? prev.stage : linearIssueStage(issue),
    pinned: prev?.pinned ?? false,
    needsYou: taskState === 'open' ? (prev?.needsYou ?? null) : null,
    notes: [...importNotes, ...borcaNotes],
    prs,
    aliases: [...new Set([...(prev?.aliases ?? []), ...aliases])],
    links: prev?.links ?? [],
    createdAt,
    updatedAt: timeOr(issue.updatedAt, at),
    closedAt,
    closingSummary: prev?.closingSummary ?? null,
    createdBy: prev?.createdBy ?? 'import:linear',
    revision,
    import: {
      source: 'linear',
      workspace: exp.workspace,
      issueId: issue.id,
      key: issue.identifier,
      url: issue.url,
      linearState: `${issue.stateName}${issue.stateType ? ` (${issue.stateType})` : ''}`,
      importedAt: at,
      importedRevision: revision,
      labels: issue.labels.slice(0, 20)
    }
  }
}

/** What changed between two imports of the same issue, ignoring bookkeeping fields. */
function sameContent(a: StoreTask, b: StoreTask): boolean {
  const strip = (t: StoreTask) =>
    JSON.stringify({
      ...t,
      revision: 0,
      updatedAt: '',
      import: { ...t.import, importedAt: '', importedRevision: 0 }
    })
  return strip(a) === strip(b)
}

/**
 * Plans (dryRun) or applies one project's import. Applying returns the events to append; the
 * caller writes them like any other change. The counter ends one above the highest imported
 * number with this project's prefix, closed issues included, and never goes down.
 */
export function planLinearImport(
  state: ProjectState,
  exp: LinearExport,
  options: LinearImportOptions,
  now: number,
  dryRun: boolean
): { report: LinearImportReport; events: StoreEvent[]; file: ProjectState['file'] } {
  const registry = state.registry
  if (exp.project !== registry.project.id) {
    throw new TaskStoreError(
      'forbidden',
      `the export is for ${exp.project}, not ${registry.project.id}`
    )
  }
  const at = isoTime(now)
  const prefix = registry.project.prefix
  let highest = 0
  for (const issue of exp.issues) {
    const parsed = parseTaskId(issue.identifier)!
    if (parsed.prefix === prefix) {
      highest = Math.max(highest, parsed.number)
    }
  }
  let file = { ...state.file, nextNumber: Math.max(state.file.nextNumber, highest + 1) }
  const events: StoreEvent[] = []
  const items: LinearImportItem[] = []
  const taken = new Set(file.tasks.flatMap((t) => [t.id, ...t.aliases.map((a) => a.toUpperCase())]))
  // Issues whose own key is free keep it; the rest get new numbers after every kept key is known.
  const ordered = [...exp.issues].sort(
    (a, b) => parseTaskId(a.identifier)!.number - parseTaskId(b.identifier)!.number
  )
  const claim = new Map<string, string>()
  for (const issue of ordered) {
    const importKey = `${exp.workspace}:${issue.id}`
    if (file.imports[importKey]) {
      continue
    }
    if (parseTaskId(issue.identifier)!.prefix === prefix && !taken.has(issue.identifier)) {
      claim.set(issue.id, issue.identifier)
      taken.add(issue.identifier)
    }
  }
  for (const issue of ordered) {
    const importKey = `${exp.workspace}:${issue.id}`
    const previous = file.imports[importKey] ? findStoreTask(file, file.imports[importKey]!) : null
    const bot = assignLinearIssueBot(registry, issue, options)
    let id = previous?.id ?? claim.get(issue.id)
    if (!id) {
      let n = file.nextNumber
      while (taken.has(formatTaskId(prefix, n))) {
        n += 1
      }
      id = formatTaskId(prefix, n)
      taken.add(id)
      file = { ...file, nextNumber: n + 1 }
    }
    const keepOwner = previous && !previous.unassigned
    const ownerBot = keepOwner ? previous.ownerBot : (bot ?? registry.project.leadBot)
    const unassigned = keepOwner ? false : bot === null
    const task = importedTask(
      state,
      issue,
      exp,
      { id, previous, ownerBot, unassigned },
      options,
      at
    )
    let action: LinearImportAction = 'create'
    let reason: string | undefined
    if (previous) {
      const untouched = previous.import && previous.revision === previous.import.importedRevision
      if (!untouched) {
        action = 'skip'
        reason = 'changed in Borca since the last import'
      } else {
        action = sameContent(previous, task) ? 'unchanged' : 'update'
      }
    }
    items.push({
      key: issue.identifier,
      id,
      action,
      state: action === 'skip' ? previous!.state : task.state,
      ownerBot: action === 'skip' ? previous!.ownerBot : ownerBot,
      unassigned: action === 'skip' ? previous!.unassigned : unassigned,
      renamed: id !== issue.identifier,
      ...(reason ? { reason } : {})
    })
    if (action === 'create' || action === 'update') {
      const e: StoreEvent = {
        seq: file.lastEventSeq + 1,
        at,
        actor: 'import:linear',
        project: registry.project.id,
        task: id,
        type: action === 'create' ? 'imported' : 'import-updated',
        revision: task.revision,
        detail: { key: issue.identifier, linearState: task.import!.linearState },
        after: task,
        nextNumber: file.nextNumber,
        importKey
      }
      events.push(e)
      file = foldEvents(file, [e])
    }
  }
  const count = (s: StoreTaskState) => items.filter((i) => i.state === s).length
  const byBot: Record<string, number> = {}
  for (const item of items) {
    byBot[item.ownerBot] = (byBot[item.ownerBot] ?? 0) + 1
  }
  const report: LinearImportReport = {
    project: registry.project.id,
    workspace: exp.workspace,
    dryRun,
    total: items.length,
    open: count('open'),
    done: count('done'),
    cancelled: count('cancelled'),
    unassigned: items.filter((i) => i.unassigned).length,
    highestKey: highest > 0 ? formatTaskId(prefix, highest) : null,
    nextNumber: file.nextNumber,
    create: items.filter((i) => i.action === 'create').length,
    update: items.filter((i) => i.action === 'update').length,
    unchanged: items.filter((i) => i.action === 'unchanged').length,
    skipped: items.filter((i) => i.action === 'skip').length,
    renamed: items.filter((i) => i.renamed).map((i) => ({ key: i.key, id: i.id })),
    byBot,
    invalid: exp.invalid,
    gaps: exp.gaps,
    items
  }
  return dryRun ? { report, events: [], file: state.file } : { report, events, file }
}
