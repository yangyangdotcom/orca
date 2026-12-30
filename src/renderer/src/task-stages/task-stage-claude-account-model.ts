import {
  matchingClaudeAccountKeys,
  resolveClaudeAccount,
  type ClaudeAccountTarget,
  type ResolvedClaudeAccount
} from '../../../shared/task-stages/task-stages-claude-account'
import type { TaskStagesSnapshot } from '../../../shared/task-stages/task-stages-types'
import type { TaskStageCardModel } from './task-stage-card-model'

export type ClaudeAccountPickerModel = {
  options: { key: string; label: string; configDir: string }[]
  /** The account Borca-spawned terminals for this card's project get; null = Default. */
  current: ResolvedClaudeAccount | null
  /** A mapping applies but names an account missing from claudeAccounts (routing is off for it). */
  brokenKey: string | null
  /** Where a pick is saved: the card's repo path, else its Herdr space. */
  writeKey: string
  /** Every mapping that applies here; Default removes them all so the pick really is Default. */
  matchingKeys: string[]
}

export function claudeAccountTargetOfCard(
  card: Pick<TaskStageCardModel, 'game' | 'repo'>
): ClaudeAccountTarget {
  return { repoPath: card.repo?.path ?? null, space: card.game || null }
}

/** Null when no Claude accounts are configured: the picker stays hidden. */
export function claudeAccountPickerModel(
  card: Pick<TaskStageCardModel, 'game' | 'repo'>,
  snapshot: Pick<TaskStagesSnapshot, 'claudeAccounts' | 'projectClaudeAccount'> | null
): ClaudeAccountPickerModel | null {
  const claudeAccounts = snapshot?.claudeAccounts ?? {}
  const projectClaudeAccount = snapshot?.projectClaudeAccount ?? {}
  const options = Object.entries(claudeAccounts).map(([key, account]) => ({ key, ...account }))
  const writeKey = card.repo?.path || card.game
  if (options.length === 0 || !writeKey) {
    return null
  }
  const target = claudeAccountTargetOfCard(card)
  const matches = matchingClaudeAccountKeys(target, projectClaudeAccount)
  const current = resolveClaudeAccount(target, { claudeAccounts, projectClaudeAccount })
  return {
    options,
    current,
    brokenKey: !current && matches[0] ? matches[0].key : null,
    writeKey,
    matchingKeys: matches.map((m) => m.key)
  }
}
