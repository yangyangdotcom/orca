import { UNASSIGNED_BOT_AVATAR, botAvatarLooks, type BotAvatarLook } from './task-stages-bot-avatar'
import {
  botForHerdrSpace,
  type BotDefinition,
  type BotProject,
  type TaskStagesBots
} from './task-stages-bots'
import { parseTaskGroupKey } from './task-stages-roles'
import type { SessionState, TaskFlag, TaskStage } from './task-stages-types'

/**
 * Borca Bots view (docs/borca-bots-view.md): Herdr cards grouped into projects → bot lanes, with
 * each lane's current task. Shared by the desktop board and the phone board. Generic over the
 * card type so each side keeps its own card model.
 */

export type BotLaneState = 'needs-you' | 'working' | 'idle' | 'no-task'

/** What grouping needs to know about one card. */
export type BotCardSignal = {
  /** Permission prompt, stall, or the Needs-you stage. */
  needsYou: boolean
  working: boolean
  /** Newest time-in-state start across the card's tabs; the recency order. */
  lastActiveAt: number | null
  /** The primary tab's state start, for the lane's ticking "working 3m" label. */
  since: number | null
  /** The "hide finished and idle" filter would hide it. */
  hidden: boolean
}

export type BotBoardCardInput = {
  key: string
  game: string
  machine?: string | null
  task: string
  /**
   * Task-store cards (docs/borca-task-store.md) name their lane directly: the owner bot, or its
   * project's lead bot. A bot id not in the registry, or null, puts the card in Unassigned.
   */
  laneBot?: string | null
}

export const UNASSIGNED_LANE_ID = '__unassigned__'

export type BotLane<T> = {
  /** Bot id, or UNASSIGNED_LANE_ID. */
  id: string
  name: string
  /** Project id; null for the Unassigned lane. */
  project: string | null
  /** Initials and colour of the lane's avatar (Unassigned: a neutral "?"). */
  avatar: BotAvatarLook
  state: BotLaneState
  /** Time-in-state start of the current task's primary tab. */
  since: number | null
  /** Shown as full cards: every card that needs Ben, else the most recently active one. */
  current: T[]
  /** The lane's other visible cards, as compact rows. */
  others: T[]
  /** Cards the hide filter is hiding in this lane right now. */
  hiddenCount: number
  needsYouCount: number
  /** All cards in this lane (hidden ones too), in lane order. */
  all: T[]
}

export type BotBoardSection<T> = {
  project: BotProject
  lanes: BotLane<T>[]
  needsYouCount: number
}

export type BotBoard<T> = {
  sections: BotBoardSection<T>[]
  unassigned: BotLane<T>
}

/** Project id, "all" (every project as its own section) or "unassigned" (Ben's tray). */
export type BotBoardSelection = string
export const ALL_PROJECTS = 'all'
export const UNASSIGNED_SELECTION = 'unassigned'

type TabSignalInput = { state: SessionState; stateSince?: number | null }

/** The shared needs-you / working / recency signal, from the fields both card models have. */
export function botCardSignal(
  card: { stage: TaskStage; flag: TaskFlag; tabs: readonly TabSignalInput[] },
  hidden: boolean
): BotCardSignal {
  let lastActiveAt: number | null = null
  for (const tab of card.tabs) {
    const since = typeof tab.stateSince === 'number' ? tab.stateSince : null
    if (since !== null && (lastActiveAt === null || since > lastActiveAt)) {
      lastActiveAt = since
    }
  }
  const primary =
    card.tabs.find((t) => t.state === 'permission') ??
    card.tabs.find((t) => t.state === 'working') ??
    null
  const since =
    typeof primary?.stateSince === 'number'
      ? primary.stateSince
      : primary === null
        ? lastActiveAt
        : null
  return {
    needsYou:
      card.flag?.kind === 'permission' ||
      card.flag?.kind === 'stalled' ||
      card.stage === 'needs-you',
    working: card.tabs.some((t) => t.state === 'working' || t.state === 'permission'),
    lastActiveAt,
    since,
    hidden
  }
}

function rank(s: BotCardSignal): number {
  return s.needsYou ? 0 : s.working ? 1 : 2
}

/** Lane order: needs Ben first, then working, then the rest; newest activity first in each. */
function compareCards<T extends BotBoardCardInput>(
  a: T,
  b: T,
  signals: Map<string, BotCardSignal>
): number {
  const sa = signals.get(a.key)!
  const sb = signals.get(b.key)!
  return (
    rank(sa) - rank(sb) ||
    (sb.lastActiveAt ?? -1) - (sa.lastActiveAt ?? -1) ||
    a.key.localeCompare(b.key)
  )
}

function buildLane<T extends BotBoardCardInput>(
  base: { id: string; name: string; project: string | null; avatar: BotAvatarLook },
  cards: readonly T[],
  signals: Map<string, BotCardSignal>,
  showHidden: boolean
): BotLane<T> {
  const all = [...cards].sort((a, b) => compareCards(a, b, signals))
  const visible = showHidden ? all : all.filter((c) => !signals.get(c.key)!.hidden)
  const needsYou = visible.filter((c) => signals.get(c.key)!.needsYou)
  const current = needsYou.length > 0 ? needsYou : visible.slice(0, 1)
  const others = visible.filter((c) => !current.includes(c))
  const state: BotLaneState = all.some((c) => signals.get(c.key)!.needsYou)
    ? 'needs-you'
    : all.some((c) => signals.get(c.key)!.working)
      ? 'working'
      : all.length > 0
        ? 'idle'
        : 'no-task'
  return {
    ...base,
    state,
    since: current[0] ? signals.get(current[0].key)!.since : null,
    current,
    others,
    hiddenCount: all.length - visible.length,
    needsYouCount: all.filter((c) => signals.get(c.key)!.needsYou).length,
    all
  }
}

/** The bot owning a Herdr card by its machine + space (null = Unassigned). */
export function botOfHerdrCard(
  bots: Pick<TaskStagesBots, 'bots' | 'localMachine'>,
  card: BotBoardCardInput
): BotDefinition | null {
  const parsed = parseTaskGroupKey(card.key)
  const machine = card.machine !== undefined ? card.machine : parsed.machine
  return botForHerdrSpace(bots, machine, card.game || parsed.game, parsed.stem || card.task)
}

/**
 * Groups cards into one section per project and one lane per registered bot, in registry order.
 * Every registered bot gets a lane, even with no cards ("No task"). Cards whose machine + space no
 * bot owns go to the Unassigned lane, which belongs to no project.
 */
export function buildBotBoard<T extends BotBoardCardInput>(
  cards: readonly T[],
  bots: TaskStagesBots,
  signalOf: (card: T) => BotCardSignal,
  options: { showHidden: boolean }
): BotBoard<T> {
  const signals = new Map<string, BotCardSignal>()
  const byBot = new Map<string, T[]>()
  const unassigned: T[] = []
  for (const card of cards) {
    if (signals.has(card.key)) {
      continue
    }
    signals.set(card.key, signalOf(card))
    const bot =
      card.laneBot !== undefined
        ? (bots.bots.find((b) => b.id === card.laneBot) ?? null)
        : botOfHerdrCard(bots, card)
    if (bot) {
      byBot.set(bot.id, [...(byBot.get(bot.id) ?? []), card])
    } else {
      unassigned.push(card)
    }
  }
  const looks = botAvatarLooks(bots.bots)
  const sections = bots.projects.map((project) => {
    const lanes = bots.bots
      .filter((b) => b.project === project.id)
      .map((b) =>
        buildLane(
          { id: b.id, name: b.name, project: project.id, avatar: looks.get(b.id)! },
          byBot.get(b.id) ?? [],
          signals,
          options.showHidden
        )
      )
    return { project, lanes, needsYouCount: lanes.reduce((n, l) => n + l.needsYouCount, 0) }
  })
  return {
    sections,
    unassigned: buildLane(
      { id: UNASSIGNED_LANE_ID, name: 'Unassigned', project: null, avatar: UNASSIGNED_BOT_AVATAR },
      unassigned,
      signals,
      options.showHidden
    )
  }
}

/** A remembered or requested selection, falling back to the first project. */
export function normalizeBotSelection(
  value: unknown,
  projects: readonly BotProject[]
): BotBoardSelection {
  if (value === ALL_PROJECTS || value === UNASSIGNED_SELECTION) {
    return value
  }
  if (typeof value === 'string' && projects.some((p) => p.id === value)) {
    return value
  }
  return projects[0]?.id ?? ALL_PROJECTS
}

/**
 * What one selection shows. A project: only its own section, never another project's cards and
 * never Unassigned. "all": every project as a separate section, then Unassigned as its own
 * section. "unassigned": only the Unassigned lane.
 */
export function selectBotBoard<T>(
  board: BotBoard<T>,
  selection: BotBoardSelection
): { sections: BotBoardSection<T>[]; unassigned: BotLane<T> | null } {
  if (selection === UNASSIGNED_SELECTION) {
    return { sections: [], unassigned: board.unassigned }
  }
  if (selection === ALL_PROJECTS) {
    return { sections: board.sections, unassigned: board.unassigned }
  }
  return { sections: board.sections.filter((s) => s.project.id === selection), unassigned: null }
}

const LANE_RANK: Record<BotLaneState, number> = {
  'needs-you': 0,
  working: 1,
  idle: 2,
  'no-task': 3
}

/** Phone order: bots that need Ben, then working, then idle, then no task; stable otherwise. */
export function orderLanesByUrgency<T>(lanes: readonly BotLane<T>[]): BotLane<T>[] {
  return lanes
    .map((lane, index) => ({ lane, index }))
    .sort((a, b) => LANE_RANK[a.lane.state] - LANE_RANK[b.lane.state] || a.index - b.index)
    .map((x) => x.lane)
}

const LINEAR_KEY_PREFIX = /^([a-z][a-z0-9]*-\d+)(?:[-_ ]+(.*))?$/i

/** "ZHY-81-longyan01-rules" → { key: "ZHY-81", title: "longyan01-rules" }; no key → title only. */
export function splitTaskKey(task: string): { key: string | null; title: string } {
  const match = LINEAR_KEY_PREFIX.exec(task.trim())
  // "lele-12" is a game tab, not a Linear key: require an upper-case team prefix as written.
  const prefix = match ? match[1]!.slice(0, match[1]!.lastIndexOf('-')) : ''
  if (!match || prefix !== prefix.toUpperCase()) {
    return { key: null, title: task }
  }
  return { key: match[1]!, title: match[2]?.trim() || match[1]! }
}
