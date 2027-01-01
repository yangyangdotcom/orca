import { asPlainRecord } from '../../validation/plain-record'
import { parseTaskId } from './task-store-registry'
import { STORE_LIMITS, TaskStoreError } from './task-store-types'

/**
 * The Linear export file (docs/borca-task-store.md, "Export file format"), parsed leniently:
 * plain lists or GraphQL connections, state objects or names. Bad issues are listed, not fatal.
 * Nothing here talks to Linear.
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
  // "state": {name, type} or a name (GraphQL-style); "status" + "statusType" (flat exports).
  const state = raw.state ?? raw.status
  const stateName = nameOf(state) ?? 'unknown'
  const stateType = (
    str(rec(state)?.type) ??
    str(raw.stateType) ??
    str(raw.statusType) ??
    ''
  ).toLowerCase()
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

const LINEAR_URL = /^https:\/\/linear\.app\/([A-Za-z0-9_-]+)\//

/** The workspace url key shared by every issue URL ("https://linear.app/<key>/issue/…"), if one. */
function workspaceFromUrls(issues: readonly unknown[]): string | null {
  const keys = new Set(
    issues.flatMap((i) => {
      const match = LINEAR_URL.exec(str(rec(i)?.url) ?? '')
      return match ? [match[1]!] : []
    })
  )
  return keys.size === 1 ? [...keys][0]! : null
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
    (typeof raw.workspace === 'string'
      ? str(raw.workspace)
      : (str(rec(raw.workspace)?.id) ?? str(rec(raw.workspace)?.urlKey))) ??
    workspaceFromUrls(list(raw.issues))
  if (!workspace) {
    throw new TaskStoreError(
      'invalid',
      'the export needs "workspace" (the Linear workspace id), or issue URLs of one workspace'
    )
  }
  const trashed = list(raw.trashed).length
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
    gaps: [
      ...list(raw.gaps).flatMap((g) => (str(g) ? [str(g)!] : [])),
      ...(trashed > 0 ? [`${trashed} trashed issue(s) in the export were not imported`] : [])
    ],
    issues,
    invalid
  }
}
