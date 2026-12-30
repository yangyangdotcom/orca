import { cardLinkAliases, tokenize, type WorkItemMatchCard } from './task-stages-work-item-match'
import type {
  CreateLinearIssueForTaskArgs,
  TaskStagesLinearTarget,
  TaskStagesLinearTeam
} from './task-stages-types'

const MAX_TEAM_KEY_LENGTH = 32
const MAX_ID_LENGTH = 128
const MAX_TASK_KEY_LENGTH = 512
const MAX_SPACE_LENGTH = 256
export const MAX_LINEAR_TITLE_LENGTH = 256
export const MAX_LINEAR_DESCRIPTION_LENGTH = 10_000
const LINEAR_KEY = /^[a-z][a-z0-9]*-\d+$/i
const TEAM_KEY = /^[a-z][a-z0-9]*$/i

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function shortString(value: unknown, max: number): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed !== '' && trimmed.length <= max ? trimmed : null
}

/** herdr.linearTargets: drops entries without a valid teamKey; missing or invalid reads as {}. */
export function parseLinearTargets(value: unknown): Record<string, TaskStagesLinearTarget> {
  const raw = asRecord(value)
  if (!raw) {
    return {}
  }
  const out: Record<string, TaskStagesLinearTarget> = {}
  for (const [space, entry] of Object.entries(raw)) {
    const target = asRecord(entry)
    const teamKey = shortString(target?.teamKey, MAX_TEAM_KEY_LENGTH)
    if (!target || !teamKey || !TEAM_KEY.test(teamKey) || space.trim() === '') {
      continue
    }
    const workspaceId = shortString(target.workspaceId, MAX_ID_LENGTH)
    out[space] = { ...(workspaceId ? { workspaceId } : {}), teamKey }
  }
  return out
}

function targetForSpace(
  targets: Readonly<Record<string, TaskStagesLinearTarget>>,
  space: string
): TaskStagesLinearTarget | null {
  if (targets[space]) {
    return targets[space]
  }
  const lower = space.toLowerCase()
  const hit = Object.entries(targets).find(([key]) => key.toLowerCase() === lower)
  return hit?.[1] ?? null
}

/** The team the picker starts on: the space's configured team if connected, else the first team. */
export function resolveDefaultLinearTeam(
  teams: readonly TaskStagesLinearTeam[],
  targets: Readonly<Record<string, TaskStagesLinearTarget>> | undefined,
  space: string
): { team: TaskStagesLinearTeam; fromConfig: boolean } | null {
  const target = targets ? targetForSpace(targets, space) : null
  if (target) {
    const key = target.teamKey.toLowerCase()
    const team = teams.find(
      (t) =>
        t.teamKey.toLowerCase() === key &&
        (!target.workspaceId || t.workspaceId === target.workspaceId)
    )
    if (team) {
      return { team, fromConfig: true }
    }
  }
  return teams[0] ? { team: teams[0], fromConfig: false } : null
}

/** Linear keys ("ZHY-93") that herdr.workItemLinks points at this card. */
export function linkedLinearKeysForCard(
  card: WorkItemMatchCard,
  workItemLinks: Readonly<Record<string, string>> | undefined
): string[] {
  if (!workItemLinks) {
    return []
  }
  const aliases = new Set(cardLinkAliases(card))
  return Object.entries(workItemLinks)
    .filter(
      ([key, value]) => LINEAR_KEY.test(key.trim()) && aliases.has(value.trim().toLowerCase())
    )
    .map(([key]) => key.trim().toUpperCase())
}

/**
 * Linear keys named by the card's task or tab names ("zhy-93-plan"), counted only for team keys
 * Borca knows (linearTargets), so a task such as "mayou-144" is not mistaken for an issue key.
 */
export function linearKeysInCardNames(
  card: Pick<WorkItemMatchCard, 'task' | 'tabNames'>,
  teamKeys: readonly string[]
): string[] {
  const known = new Set(teamKeys.map((key) => key.toLowerCase()))
  if (known.size === 0) {
    return []
  }
  const found = new Set<string>()
  for (const name of [card.task, ...card.tabNames]) {
    const tokens = tokenize(name)
    for (let i = 0; i + 1 < tokens.length; i += 1) {
      if (known.has(tokens[i]!) && /^\d+$/.test(tokens[i + 1]!)) {
        found.add(`${tokens[i]!.toUpperCase()}-${Number(tokens[i + 1])}`)
      }
    }
  }
  return [...found]
}

export function linearTargetTeamKeys(
  targets: Readonly<Record<string, TaskStagesLinearTarget>> | undefined
): string[] {
  return targets ? [...new Set(Object.values(targets).map((t) => t.teamKey))] : []
}

/** Prefilled title for a new issue: "[mayou] brade". */
export function defaultLinearIssueTitle(card: { game: string; task: string }): string {
  return `[${card.game}] ${card.task}`.slice(0, MAX_LINEAR_TITLE_LENGTH)
}

/** Validates the renderer's create request; trims strings and caps their lengths. */
export function parseCreateLinearIssueArgs(
  value: unknown
): CreateLinearIssueForTaskArgs | { error: string } {
  const raw = asRecord(value)
  if (!raw) {
    return { error: 'invalid request' }
  }
  const taskKey = shortString(raw.taskKey, MAX_TASK_KEY_LENGTH)
  const space = shortString(raw.space, MAX_SPACE_LENGTH)
  const title = shortString(raw.title, MAX_LINEAR_TITLE_LENGTH)
  const workspaceId = shortString(raw.workspaceId, MAX_ID_LENGTH)
  const teamId = shortString(raw.teamId, MAX_ID_LENGTH)
  if (!taskKey || !space) {
    return { error: 'invalid Herdr task' }
  }
  if (!title) {
    return { error: `title must be 1-${MAX_LINEAR_TITLE_LENGTH} characters` }
  }
  if (!workspaceId || !teamId) {
    return { error: 'pick a Linear team' }
  }
  let description: string | undefined
  if (raw.description !== undefined && raw.description !== null) {
    if (
      typeof raw.description !== 'string' ||
      raw.description.length > MAX_LINEAR_DESCRIPTION_LENGTH
    ) {
      return { error: 'invalid description' }
    }
    description = raw.description.trim() || undefined
  }
  return {
    taskKey,
    space,
    title,
    workspaceId,
    teamId,
    ...(description ? { description } : {})
  }
}
