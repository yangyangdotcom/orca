import { readFile } from 'node:fs/promises'
import { updateProjectClaudeAccount } from '../../shared/task-stages/task-stages-claude-account'
import { invalidateTaskStagesClaudeAccountCache } from './task-stages-claude-account-spawn'
import { loadTaskStagesConfig, taskStagesConfigPath } from './task-stages-config'
import type {
  ProjectClaudeAccountResult,
  ProjectClaudeAccountUpdate
} from '../../shared/task-stages/task-stages-types'

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 300)
}

/**
 * Rewrites only projectClaudeAccount in task-stages.json, keeping every other key. A missing,
 * unreadable or non-object file is never created or overwritten.
 */
export async function writeProjectClaudeAccount(
  path: string,
  update: ProjectClaudeAccountUpdate,
  writeFile: (path: string, contents: string) => void
): Promise<ProjectClaudeAccountResult> {
  let raw: Record<string, unknown>
  try {
    // Editors on Windows may save JSON with a BOM.
    const parsed: unknown = JSON.parse((await readFile(path, 'utf8')).replace(/^﻿/, ''))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'task-stages.json is not a JSON object' }
    }
    raw = parsed as Record<string, unknown>
  } catch (error) {
    return { ok: false, error: `could not read task-stages.json: ${errorMessage(error)}` }
  }
  const current = raw.projectClaudeAccount
  const mapping =
    current && typeof current === 'object' && !Array.isArray(current)
      ? Object.fromEntries(
          Object.entries(current).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string'
          )
        )
      : {}
  const next = updateProjectClaudeAccount(mapping, update)
  const out = { ...raw }
  if (Object.keys(next).length > 0) {
    out.projectClaudeAccount = next
  } else {
    delete out.projectClaudeAccount
  }
  try {
    writeFile(path, `${JSON.stringify(out, null, 2)}\n`)
  } catch (error) {
    return { ok: false, error: `could not write task-stages.json: ${errorMessage(error)}` }
  }
  return { ok: true }
}

/** The Claude account picker's write: only while task-stages is on, only to a configured account. */
export async function setProjectClaudeAccountInProfile(
  profileDir: string,
  update: ProjectClaudeAccountUpdate,
  writeFile: (path: string, contents: string) => void
): Promise<ProjectClaudeAccountResult> {
  const config = await loadTaskStagesConfig(profileDir)
  if (!config.enabled) {
    return { ok: false, error: 'task-stages is not enabled' }
  }
  if (update.account !== null && !(update.account in config.claudeAccounts)) {
    return { ok: false, error: `unknown Claude account "${update.account}"` }
  }
  const result = await writeProjectClaudeAccount(
    taskStagesConfigPath(profileDir),
    update,
    writeFile
  )
  if (result.ok) {
    invalidateTaskStagesClaudeAccountCache()
  }
  return result
}
