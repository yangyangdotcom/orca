import { parseLinearExport } from '#shared/task-stages/task-store/task-store-linear-export'
import { readFileSync } from 'node:fs'
import { errorMessage } from '#shared/errors/error-message'
import { join } from 'node:path'
import {
  planLinearImport,
  type LinearImportReport
} from '#shared/task-stages/task-store/task-store-linear-import'
import {
  emptyProjectFile,
  isProjectTaskFile
} from '#shared/task-stages/task-store/task-store-mutations'
import {
  DEFAULT_LEAD_BOTS,
  DEFAULT_PROJECT_BOT_IDS,
  DEFAULT_PROJECT_PREFIXES,
  parseStoreRegistry
} from '#shared/task-stages/task-store/task-store-registry'
import {
  TASK_STORE_SCHEMA_VERSION,
  type StoreRegistry
} from '#shared/task-stages/task-store/task-store-types'
import { EXIT, TaskCliError } from './borca-task-client'

/**
 * `orca borca-task import --file <f> --dry-run --offline`: the per-project counts without Borca
 * running. Reads the export file and, when the store folder exists, that project's registry.json
 * and tasks.json (read-only). Writes nothing anywhere.
 *
 * Why not the Bots view defaults: task-stages-bots.ts loads the bundled bot icons through Vite
 * `?inline` imports, which the plain Node CLI cannot load. Without a registry.json the seeded bot
 * ids (DEFAULT_PROJECT_BOT_IDS) stand in, with their default game-name aliases but no Herdr
 * spaces; the report says so.
 */

const DEFAULT_ROSTER_GAP =
  "offline without the store's registry.json: the default bots and game names were used; Herdr tabs and work-item links were not"

function defaultRegistry(project: string): StoreRegistry | null {
  const prefix = DEFAULT_PROJECT_PREFIXES[project]
  const lead = DEFAULT_LEAD_BOTS[project]
  const ids = DEFAULT_PROJECT_BOT_IDS[project]
  if (!prefix || !lead || !ids) {
    return null
  }
  return {
    schemaVersion: TASK_STORE_SCHEMA_VERSION,
    project: { id: project, name: project, prefix, leadBot: lead },
    bots: ids.map((id) => ({ id, name: id, spaces: [] }))
  }
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''))
  } catch {
    return null
  }
}

export function dryRunImportOffline(
  exportText: string,
  storeDir: string | null
): LinearImportReport {
  let raw: unknown
  try {
    raw = JSON.parse(exportText)
  } catch {
    throw new TaskCliError(EXIT.usage, 'the export file is not valid JSON')
  }
  let exp
  try {
    exp = parseLinearExport(raw)
  } catch (error) {
    throw new TaskCliError(EXIT.usage, errorMessage(error))
  }
  const dir = storeDir ? join(storeDir, 'projects', exp.project) : null
  const stored = dir ? parseStoreRegistry(readJson(join(dir, 'registry.json')), exp.project) : null
  const registry = stored ?? defaultRegistry(exp.project)
  if (!registry) {
    throw new TaskCliError(EXIT.usage, `unknown project ${exp.project}`)
  }
  const tasks = dir ? readJson(join(dir, 'tasks.json')) : null
  const file = isProjectTaskFile(tasks, exp.project) ? tasks : emptyProjectFile(exp.project)
  const report = planLinearImport({ registry, file }, exp, {}, Date.now(), true).report
  return stored ? report : { ...report, gaps: [...report.gaps, DEFAULT_ROSTER_GAP] }
}
