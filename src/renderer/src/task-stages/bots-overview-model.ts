import { splitTaskKey } from '#shared/task-stages/task-stages-bot-board'
import {
  sessionKindOf,
  sessionShortLabel,
  type OverviewSession,
  type OverviewTaskFacts
} from '#shared/task-stages/task-stages-bot-overview'
import { parseTaskGroupKey } from '#shared/task-stages/task-stages-roles'
import type { TaskStageCardModel } from './task-stage-card-model'

/**
 * Desktop adapter for the board Overview (task-stages-bot-overview.ts): what the overview needs
 * from one card of the Bots view. Store cards carry their task; Herdr cards their live tabs.
 */

/** The Bots view shows the attention-first Overview or the detailed lanes (borca.16). */
export type BotsMode = 'overview' | 'detailed'
export const DEFAULT_BOTS_MODE: BotsMode = 'overview'

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>

export function botsModeStorageKey(profileId: string | null): string {
  return `borca.taskStages.board.botsMode:${profileId ?? 'default'}`
}

export function readBotsMode(storage: KeyValueStorage | null, profileId: string | null): BotsMode {
  try {
    const value = storage?.getItem(botsModeStorageKey(profileId)) ?? null
    return value === 'overview' || value === 'detailed' ? value : DEFAULT_BOTS_MODE
  } catch {
    return DEFAULT_BOTS_MODE
  }
}

export function writeBotsMode(
  storage: KeyValueStorage | null,
  profileId: string | null,
  mode: BotsMode
): void {
  try {
    storage?.setItem(botsModeStorageKey(profileId), mode)
  } catch {
    // Storage full or blocked: the choice still holds for this session.
  }
}

function herdrMachine(card: TaskStageCardModel, localMachine: string | null): string | null {
  const machine = card.machine !== undefined ? card.machine : parseTaskGroupKey(card.key).machine
  return machine ?? localMachine
}

/** One card → overview facts. `localMachine` names "this computer" for local Herdr tabs. */
export function desktopTaskFacts(
  card: TaskStageCardModel,
  localMachine: string | null
): OverviewTaskFacts {
  const task = card.storeTask
  const sessions: OverviewSession[] = []
  let latest: number | null = task ? task.updatedAt : null
  const seen = (at: number | null | undefined): void => {
    if (typeof at === 'number' && (latest === null || at > latest)) {
      latest = at
    }
  }
  for (const s of task?.sessions ?? []) {
    sessions.push({
      id: s.id,
      label: sessionShortLabel(s.id),
      role: s.role,
      machine: s.machine || null,
      state: s.live.state,
      kind: sessionKindOf(s.live.state),
      since: s.live.stateSince,
      borca: true
    })
    seen(s.live.stateSince)
  }
  for (const tab of card.tabs) {
    if (tab.borca) {
      continue
    }
    sessions.push({
      id: tab.terminal,
      label: tab.tab,
      role: tab.role,
      machine: herdrMachine(card, localMachine),
      state: tab.state,
      kind: sessionKindOf(tab.state),
      since: tab.stateSince ?? null,
      borca: false
    })
    seen(tab.stateSince)
  }
  if (task) {
    const needsYou = task.needsYou !== null || task.stage === 'needs-you'
    return {
      key: card.key,
      id: task.id,
      title: task.title,
      stage: task.stage,
      needsYou,
      question: task.needsYou?.question ?? null,
      needsYouAt: task.needsYou?.raisedAt ?? null,
      sessions,
      prs: task.prs,
      updatedAt: latest,
      pinned: task.pinned,
      unassigned: task.unassigned,
      aliases: [...task.aliases, ...(task.importedFrom ? [task.importedFrom] : [])]
    }
  }
  const { key, title } = splitTaskKey(card.task)
  const stalled = card.flag?.kind === 'stalled'
  return {
    key: card.key,
    id: key,
    title,
    stage: card.stage,
    needsYou: stalled || card.stage === 'needs-you',
    question: stalled ? `Stalled ${card.flag?.minutes ?? 0}m` : null,
    needsYouAt: null,
    sessions,
    prs: card.pr ? [card.pr.url] : [],
    updatedAt: latest,
    pinned: card.override !== null,
    unassigned: false,
    aliases: [card.task, card.game]
  }
}
