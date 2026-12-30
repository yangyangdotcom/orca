import { readFile } from 'node:fs/promises'

export type WorkItemLinkWriteResult = { ok: true } | { ok: false; error: string }

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 300)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

let queue: Promise<unknown> = Promise.resolve()

/**
 * Adds herdr.workItemLinks[identifier] = taskKey to task-stages.json, keeping every other key and
 * link as written. A missing, unreadable or non-object file (or a non-object herdr /
 * workItemLinks) is never created or overwritten. `writeFile` must publish atomically (temp file
 * then rename); writes are queued so two quick creates cannot drop each other's link.
 */
export function writeWorkItemLink(
  path: string,
  identifier: string,
  taskKey: string,
  writeFile: (path: string, contents: string) => void
): Promise<WorkItemLinkWriteResult> {
  const run = queue.then(() => writeWorkItemLinkNow(path, identifier, taskKey, writeFile))
  queue = run.catch(() => {})
  return run
}

async function writeWorkItemLinkNow(
  path: string,
  identifier: string,
  taskKey: string,
  writeFile: (path: string, contents: string) => void
): Promise<WorkItemLinkWriteResult> {
  let raw: Record<string, unknown>
  try {
    // Editors on Windows may save JSON with a BOM.
    const parsed = asRecord(JSON.parse((await readFile(path, 'utf8')).replace(/^﻿/, '')))
    if (!parsed) {
      return { ok: false, error: 'task-stages.json is not a JSON object' }
    }
    raw = parsed
  } catch (error) {
    return { ok: false, error: `could not read task-stages.json: ${errorMessage(error)}` }
  }
  const herdr = asRecord(raw.herdr)
  if (!herdr) {
    return { ok: false, error: 'task-stages.json has no "herdr" object' }
  }
  const current = herdr.workItemLinks === undefined ? {} : asRecord(herdr.workItemLinks)
  if (!current) {
    return { ok: false, error: 'herdr.workItemLinks in task-stages.json is not an object' }
  }
  const lower = identifier.toLowerCase()
  // The matcher reads keys case-insensitively; keep a single entry per issue key.
  const links = Object.fromEntries(
    Object.entries(current).filter(([key]) => key.trim().toLowerCase() !== lower)
  )
  links[identifier] = taskKey
  const out = { ...raw, herdr: { ...herdr, workItemLinks: links } }
  try {
    writeFile(path, `${JSON.stringify(out, null, 2)}\n`)
  } catch (error) {
    return { ok: false, error: `could not write task-stages.json: ${errorMessage(error)}` }
  }
  return { ok: true }
}
