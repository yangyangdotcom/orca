import type { LinearTeam } from '../../shared/linear/workspace-types'
import {
  linearKeysInCardNames,
  linearTargetTeamKeys,
  linkedLinearKeysForCard
} from '../../shared/task-stages/task-stages-linear-targets'
import type {
  CreateLinearIssueForTaskArgs,
  CreateLinearIssueForTaskResult,
  TaskStagesLinearTarget,
  TaskStagesLinearTeam,
  TaskStagesSnapshot,
  TaskStageTaskSnapshot
} from '../../shared/task-stages/task-stages-types'
import type { TaskStagesConfig } from './task-stages-config'
import { writeWorkItemLink } from './task-stages-work-item-link-file'

type CreatedIssue =
  | { ok: true; id: string; identifier: string; title: string; url: string }
  | { ok: false; error: string }

/** Orca's own Linear client (multi-workspace auth and token store); swapped out in tests. */
export type TaskStagesLinearClient = {
  listTeams: () => Promise<LinearTeam[]>
  createIssue: (
    teamId: string,
    title: string,
    description: string | undefined,
    workspaceId: string
  ) => Promise<CreatedIssue>
}

/**
 * Loaded on first use: keeps Linear's SDK out of the lazy task-stages IPC group until someone
 * opens the "+ Linear issue" picker, and out of anything the PTY spawn path imports.
 */
export const orcaLinearClient: TaskStagesLinearClient = {
  listTeams: async () => {
    const { listTeams } = await import('../linear/teams/linear-team-queries')
    return listTeams('all')
  },
  createIssue: async (teamId, title, description, workspaceId) => {
    const { createIssue } = await import('../linear/issues/linear-issue-mutations')
    return createIssue(teamId, title, description, workspaceId)
  }
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 300)
}

/** Every team of every connected Linear workspace; [] when none is connected or Linear fails. */
export async function listLinearTeamsForTaskStages(
  linear: TaskStagesLinearClient,
  warn: (message: string) => void = () => {}
): Promise<TaskStagesLinearTeam[]> {
  try {
    const teams = await linear.listTeams()
    return teams
      .filter((team) => team.workspaceId && team.id && team.key)
      .map((team) => ({
        workspaceId: team.workspaceId!,
        workspaceName: team.workspaceName ?? team.workspaceId!,
        teamId: team.id,
        teamKey: team.key,
        teamName: team.name
      }))
  } catch (error) {
    warn(`[task-stages] listing Linear teams failed: ${errorMessage(error)}`)
    return []
  }
}

export type CreateLinearIssueDeps = {
  linear: TaskStagesLinearClient
  /** The live Herdr task and current config, read just before creating. */
  lookup: (taskKey: string) => Promise<{
    enabled: boolean
    task: TaskStageTaskSnapshot | null
    workItemLinks: Record<string, string>
    linearTargets: Record<string, TaskStagesLinearTarget>
  }>
  configPath: string
  /** Atomic publication (temp file then rename). */
  writeFile: (path: string, contents: string) => void
  /** Reload task-stages.json and publish taskStages:changed. */
  refresh: () => Promise<void>
  warn?: (message: string) => void
}

const inFlight = new Set<string>()

/** The create lookup from the service's current config and snapshot. */
export function herdrTaskLookup(
  current: () => Promise<{ config: TaskStagesConfig; snapshot: TaskStagesSnapshot }>
): CreateLinearIssueDeps['lookup'] {
  return async (taskKey) => {
    const { config, snapshot } = await current()
    return {
      enabled: config.enabled && config.herdr.enabled,
      task: snapshot.tasks.find((t) => t.source === 'herdr' && t.key === taskKey) ?? null,
      workItemLinks: config.herdr.workItemLinks,
      linearTargets: config.herdr.linearTargets
    }
  }
}

/** Linear keys this task already has: a workItemLinks entry, or a configured team key in a name. */
export function existingLinearKeysForTask(
  task: TaskStageTaskSnapshot,
  workItemLinks: Record<string, string>,
  linearTargets: Record<string, TaskStagesLinearTarget>
): string[] {
  const card = {
    key: task.key,
    game: task.game,
    machine: task.machine,
    task: task.task,
    tabNames: task.sessions.map((s) => s.name)
  }
  return [
    ...new Set([
      ...linkedLinearKeysForCard(card, workItemLinks),
      ...linearKeysInCardNames(card, linearTargetTeamKeys(linearTargets))
    ])
  ]
}

/**
 * Creates one ordinary Linear issue for a Herdr task and records herdr.workItemLinks[key] = task.
 * Nothing else is changed in Linear or on disk. A task that is already linked is refused
 * (code "already-linked", with the existing key) and nothing is created.
 */
export async function createLinearIssueForTask(
  deps: CreateLinearIssueDeps,
  args: CreateLinearIssueForTaskArgs
): Promise<CreateLinearIssueForTaskResult> {
  const { enabled, task, workItemLinks, linearTargets } = await deps.lookup(args.taskKey)
  if (!enabled) {
    return { ok: false, code: 'disabled', error: 'Herdr task-stages is not enabled' }
  }
  if (!task) {
    return { ok: false, code: 'invalid', error: `no live Herdr task "${args.taskKey}"` }
  }
  if (task.game.toLowerCase() !== args.space.toLowerCase()) {
    return {
      ok: false,
      code: 'invalid',
      error: `task "${task.key}" is not in space "${args.space}"`
    }
  }
  const existing = existingLinearKeysForTask(task, workItemLinks, linearTargets)
  if (existing.length > 0) {
    return {
      ok: false,
      code: 'already-linked',
      identifier: existing[0],
      error: `already linked to ${existing.join(', ')}`
    }
  }
  if (inFlight.has(task.key)) {
    return {
      ok: false,
      code: 'busy',
      error: 'a Linear issue is already being created for this task'
    }
  }
  inFlight.add(task.key)
  try {
    let created: CreatedIssue
    try {
      created = await deps.linear.createIssue(
        args.teamId,
        args.title,
        args.description,
        args.workspaceId
      )
    } catch (error) {
      created = { ok: false, error: errorMessage(error) }
    }
    if (!created.ok) {
      return { ok: false, code: 'linear-failed', error: created.error || 'Linear create failed' }
    }
    const written = await writeWorkItemLink(
      deps.configPath,
      created.identifier,
      task.key,
      deps.writeFile
    )
    if (!written.ok) {
      deps.warn?.(
        `[task-stages] created ${created.identifier} but linking failed: ${written.error}`
      )
      return {
        ok: false,
        code: 'link-failed',
        identifier: created.identifier,
        url: created.url,
        error:
          `Created ${created.identifier} in Linear but could not link it (${written.error}). ` +
          `Do not create it again; add "${created.identifier}": "${task.key}" to herdr.workItemLinks.`
      }
    }
    try {
      await deps.refresh()
    } catch (error) {
      // The link is on disk; the next poll publishes it.
      deps.warn?.(`[task-stages] refresh after linking failed: ${errorMessage(error)}`)
    }
    return { ok: true, identifier: created.identifier, url: created.url, title: created.title }
  } finally {
    inFlight.delete(task.key)
  }
}
