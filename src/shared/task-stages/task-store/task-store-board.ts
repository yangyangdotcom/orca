import { normalizeMachineName, type TaskStagesBots } from '../task-stages-bots'
import { splitTaskKey } from '../task-stages-bot-board'
import { parseTaskGroupKey } from '../task-stages-roles'
import type { SessionState, TaskFlag } from '../task-stages-types'
import { DEFAULT_LEAD_BOTS } from './task-store-registry'
import type {
  ProjectTaskFile,
  StoreRegistry,
  StoreRegistryBot,
  StoreSession,
  StoreTask,
  StoreTaskStage,
  StoreTaskState
} from './task-store-types'
import type { BorcaSessionLiveState } from '../sessions/borca-session-gate'
import type { BorcaStartBoard } from '../sessions/borca-desktop-start'
import type { StorePrStatusMap } from './task-store-pr-status'

/**
 * What the boards show from the task store (docs/borca-task-store.md, "Board"). Main builds a
 * compact copy of each project's tasks for the snapshot; the desktop and phone boards then match
 * store tasks to the live Herdr tabs they already have, so a tab's state still comes from Herdr.
 * A project with no store tasks (or whose store is unavailable) keeps today's Herdr cards.
 */

export type StoreBoardLink = {
  machine: string
  space: string
  terminal: string
  tab: string | null
  role: string | null
}

/** One bot of a project's registry.json, for the board's lanes. */
export type StoreRosterBot = Pick<
  StoreRegistryBot,
  'id' | 'name' | 'spaces' | 'herdrPrefix' | 'avatar' | 'grokBotId'
>

/** Live facts of one Borca-managed session, kept in memory by the session runtime. */
export type StoreSessionLive = {
  state: BorcaSessionLiveState
  /** What Claude is doing now ("Edit src/app.ts"), when a hook said so. */
  activity: string | null
  /** When the session entered its current state (epoch ms). */
  stateSince: number | null
  lastMessage: string | null
}

/** A Borca-managed session as the boards show it, beside the task's Herdr tabs. */
export type StoreBoardSession = {
  id: string
  backend: 'borca'
  title: string
  role: string
  machine: string
  bot: string
  status: StoreSession['status']
  terminal: string | null
  startedAt: number
  live: StoreSessionLive
}

export type StoreBoardTask = {
  id: string
  project: string
  ownerBot: string
  unassigned: boolean
  title: string
  description: string
  state: StoreTaskState
  stage: StoreTaskStage
  pinned: boolean
  needsYou: { question: string; raisedAt: number; by: string } | null
  notesCount: number
  lastNote: { at: number; by: string; text: string } | null
  prs: string[]
  aliases: string[]
  links: StoreBoardLink[]
  /** Open (starting or running) Borca-managed sessions; absent when there are none. */
  sessions?: StoreBoardSession[]
  createdAt: number
  updatedAt: number
  closedAt: number | null
  closingSummary: string | null
  revision: number
  /** The Linear key this task was imported from, if any. */
  importedFrom: string | null
}

/** Live state of a session by id; null while the runtime has not seen it (e.g. just restarted). */
export type SessionLiveLookup = (sessionId: string) => StoreSessionLive | null

const UNKNOWN_LIVE: StoreSessionLive = {
  state: 'unknown',
  activity: null,
  stateSince: null,
  lastMessage: null
}

function boardSessions(
  task: StoreTask,
  live: SessionLiveLookup | undefined
): StoreBoardSession[] | undefined {
  const open = (task.sessions ?? []).filter(
    (s) => s.status === 'starting' || s.status === 'running'
  )
  if (open.length === 0) {
    return undefined
  }
  return open.map((s) => ({
    id: s.id,
    backend: 'borca',
    title: s.title,
    role: s.role,
    machine: s.machine,
    bot: s.bot,
    status: s.status,
    terminal: s.terminal,
    startedAt: ms(s.startedAt) ?? 0,
    live:
      live?.(s.id) ??
      (s.status === 'starting' ? { ...UNKNOWN_LIVE, state: 'starting' } : UNKNOWN_LIVE)
  }))
}

export type StoreHistoryEntry = {
  id: string
  ownerBot: string
  title: string
  state: 'done' | 'cancelled'
  createdAt: number
  closedAt: number | null
  aliases: string[]
  summary: string | null
  prs: string[]
  importedFrom: string | null
}

export type StoreBoardProject = {
  project: string
  name: string
  status: 'ok' | 'unavailable'
  /** Why the project's store could not be read; its board falls back to Herdr cards. */
  error?: string
  leadBot: string | null
  /** Bot ids of the project's registry.json (for "Assign to bot"); absent when unavailable. */
  bots?: string[]
  /** The project's task id prefix ("PAR"); absent when unavailable. */
  prefix?: string
  /**
   * The registry's bots as the board needs them (name, Herdr spaces, avatar), so a project or bot
   * added with `orca borca-task admin add-bot` gets its lane without a task-stages.json entry
   * (task-store-roster.ts). Absent when unavailable.
   */
  roster?: StoreRosterBot[]
  open: StoreBoardTask[]
  history: StoreHistoryEntry[]
}

/**
 * A satellite's board shows a read-only mirror of the central store (docs/borca-rollout.md):
 * where it comes from and how fresh it is. Desktop buttons that write are off on a mirror.
 */
export type StoreMirrorInfo = {
  central: string
  machine: string
  /** Last successful refresh (epoch ms); null = never (the board shows the saved copy, if any). */
  syncedAt: number | null
  /** Set while the central store is unreachable: the data is as of `syncedAt`. */
  staleSince: number | null
  error: string | null
  /** Session changes waiting to be sent to the central store. */
  pending: number
}

/** The central store: when each satellite machine last reported (docs/borca-rollout.md). */
export type StoreMachineSeen = {
  machine: string
  lastSeenAt: number
  /** Open sessions of that machine in its last report. */
  sessions: number
  /**
   * Reported within the last 30 s when the central store built this data. Optional for boards
   * built before borca.14; the desktop then compares lastSeenAt with the snapshot time.
   */
  online?: boolean
}

export type StoreBoardData = {
  projects: StoreBoardProject[]
  /** Present on a satellite: the projects are a read-only mirror of the central store. */
  mirror?: StoreMirrorInfo
  /** Present on the central store with satellites: their last reports. */
  machines?: StoreMachineSeen[]
  /**
   * Desktop only, present while sessions are on: where each project's sessions can start, for
   * the "▶ Start session" button (borca-desktop-start.ts). Machine names and models only.
   */
  sessionStart?: BorcaStartBoard
  /**
   * Status of the PRs linked on store tasks, keyed by PR URL (task-store-pr-status.ts). Fetched
   * only by the central store (read-only, its own gh CLI) and carried to satellites in the mirror.
   * Absent while PR status is off, and on boards and mirrors made before it existed.
   */
  prStatus?: StorePrStatusMap
}

const clip = (value: string | null | undefined, max: number): string | null =>
  value ? (value.length > max ? `${value.slice(0, max - 1)}…` : value) : null

const ms = (iso: string | null): number | null => {
  if (!iso) {
    return null
  }
  const value = Date.parse(iso)
  return Number.isFinite(value) ? value : null
}

export function storeBoardTask(task: StoreTask): StoreBoardTask {
  return storeBoardTaskLive(task, undefined)
}

/** The board copy of a task with the live state of its Borca sessions. */
export function storeBoardTaskLive(
  task: StoreTask,
  live: SessionLiveLookup | undefined
): StoreBoardTask {
  const last = task.notes.at(-1) ?? null
  const sessions = boardSessions(task, live)
  return {
    id: task.id,
    project: task.project,
    ownerBot: task.ownerBot,
    unassigned: task.unassigned,
    title: task.title,
    description: clip(task.description, 600) ?? '',
    state: task.state,
    stage: task.stage,
    pinned: task.pinned,
    needsYou: task.needsYou
      ? {
          question: clip(task.needsYou.question, 1_000)!,
          raisedAt: ms(task.needsYou.raisedAt) ?? 0,
          by: task.needsYou.by
        }
      : null,
    notesCount: task.notes.length,
    lastNote: last ? { at: ms(last.at) ?? 0, by: last.by, text: clip(last.text, 500)! } : null,
    prs: task.prs.map((p) => p.url),
    aliases: task.aliases,
    links: task.links.map((l) => ({
      machine: l.machine,
      space: l.space,
      terminal: l.terminal,
      tab: l.tab,
      role: l.role
    })),
    ...(sessions ? { sessions } : {}),
    createdAt: ms(task.createdAt) ?? 0,
    updatedAt: ms(task.updatedAt) ?? 0,
    closedAt: ms(task.closedAt),
    closingSummary: clip(task.closingSummary, 500),
    revision: task.revision,
    importedFrom: task.import?.key ?? null
  }
}

function historyEntry(task: StoreTask): StoreHistoryEntry {
  return {
    id: task.id,
    ownerBot: task.ownerBot,
    title: task.title,
    state: task.state === 'cancelled' ? 'cancelled' : 'done',
    createdAt: ms(task.createdAt) ?? 0,
    closedAt: ms(task.closedAt),
    aliases: task.aliases,
    summary: clip(task.closingSummary, 300),
    prs: task.prs.map((p) => p.url).slice(0, 10),
    importedFrom: task.import?.key ?? null
  }
}

/** Newest closed first, then by id. */
function byClosedDesc(a: StoreHistoryEntry, b: StoreHistoryEntry): number {
  return (b.closedAt ?? 0) - (a.closedAt ?? 0) || b.id.localeCompare(a.id)
}

export function storeBoardProject(
  registry: StoreRegistry,
  file: ProjectTaskFile,
  live?: SessionLiveLookup
): StoreBoardProject {
  return {
    project: registry.project.id,
    name: registry.project.name,
    status: 'ok',
    leadBot: registry.project.leadBot,
    bots: registry.bots.map((b) => b.id),
    prefix: registry.project.prefix,
    roster: registry.bots.map((b) => ({
      id: b.id,
      name: b.name,
      spaces: b.spaces.map((x) => ({ machine: x.machine, space: x.space })),
      ...(b.herdrPrefix ? { herdrPrefix: b.herdrPrefix } : {}),
      ...(b.avatar ? { avatar: { ...b.avatar } } : {}),
      ...(b.grokBotId ? { grokBotId: b.grokBotId } : {})
    })),
    open: file.tasks.filter((t) => t.state === 'open').map((t) => storeBoardTaskLive(t, live)),
    history: file.tasks
      .filter((t) => t.state !== 'open')
      .map(historyEntry)
      .sort(byClosedDesc)
  }
}

export function unavailableStoreProject(
  project: string,
  name: string,
  error: string
): StoreBoardProject {
  return { project, name, status: 'unavailable', error, leadBot: null, open: [], history: [] }
}

/** The store drives a project's board only when it is readable and holds at least one task. */
export function projectUsesStore(project: StoreBoardProject | undefined): boolean {
  return !!project && project.status === 'ok' && project.open.length + project.history.length > 0
}

/** History search: id, old Linear key, aliases, title, summary and bot, case-insensitive. */
export function searchStoreHistory(
  entries: readonly StoreHistoryEntry[],
  query: string
): StoreHistoryEntry[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) {
    return [...entries]
  }
  return entries.filter((e) => {
    const hay = [e.id, e.importedFrom ?? '', ...e.aliases, e.title, e.summary ?? '', e.ownerBot]
      .join('\n')
      .toLowerCase()
    return words.every((w) => hay.includes(w))
  })
}

/** Lane of a store task: its owner when that bot is on the board in the same project, else the lead. */
export function storeTaskLaneBot(
  task: Pick<StoreBoardTask, 'ownerBot' | 'project'>,
  bots: Pick<TaskStagesBots, 'bots'>,
  leadBot: string | null
): string | null {
  const owner = bots.bots.find((b) => b.id === task.ownerBot && b.project === task.project)
  if (owner) {
    return owner.id
  }
  const lead = leadBot ?? DEFAULT_LEAD_BOTS[task.project]
  const leadDef = bots.bots.find((b) => b.id === lead && b.project === task.project)
  return leadDef?.id ?? bots.bots.find((b) => b.project === task.project)?.id ?? null
}

/** What matching needs from a board card: the fields both card models share. */
export type StoreMatchCard = {
  key: string
  game: string
  machine?: string | null
  task: string
  tabs: readonly { terminal: string; tab: string }[]
}

export type StoreTaskTabs<C extends StoreMatchCard> = {
  task: StoreBoardTask
  project: StoreBoardProject
  /** Live Herdr tabs of this task, with the card each came from. */
  tabs: { card: C; tab: C['tabs'][number] }[]
}

export type StoreMatch<C extends StoreMatchCard> = {
  /** Projects whose board comes from the store. */
  storeProjects: Set<string>
  tasks: StoreTaskTabs<C>[]
  /** Herdr cards left over: untouched, or with the tabs a store task took removed. */
  remaining: C[]
}

const claimKey = (cardKey: string, terminal: string): string => `${cardKey}\u0000${terminal}`

/** "mac-mini/t6" → ("mac-mini", "t6"); "t6" on a card of machine m (null = this computer). */
function tabAddress(
  terminal: string,
  cardMachine: string | null,
  localMachine: string | null
): { machine: string | null; terminal: string } {
  const slash = terminal.indexOf('/')
  if (slash !== -1) {
    return { machine: terminal.slice(0, slash).toLowerCase(), terminal: terminal.slice(slash + 1) }
  }
  return { machine: normalizeMachineName(cardMachine) ?? localMachine, terminal }
}

/**
 * Pairs open store tasks with the live Herdr tabs on the board:
 *   - explicit links: same machine and terminal id, or same machine, space and tab name;
 *   - old keys: a Herdr card of that project named "<id or alias>-…" joins the task whole.
 * Only cards whose space belongs to the task's project (by the Bots registry) can match, so a
 * tab can never show up under another project's task. A claimed tab leaves its Herdr card.
 */
export function matchStoreTasks<C extends StoreMatchCard>(
  cards: readonly C[],
  store: StoreBoardData | undefined,
  bots: Pick<TaskStagesBots, 'bots' | 'localMachine'>,
  projectOfCard: (card: C) => string | null
): StoreMatch<C> {
  const storeProjects = new Set(
    (store?.projects ?? []).filter(projectUsesStore).map((p) => p.project)
  )
  if (storeProjects.size === 0) {
    return { storeProjects, tasks: [], remaining: [...cards] }
  }
  const claimed = new Set<string>()
  const tasks: StoreTaskTabs<C>[] = []
  const cardProject = new Map(cards.map((c) => [c.key, projectOfCard(c)]))
  for (const project of store!.projects) {
    if (!storeProjects.has(project.project)) {
      continue
    }
    const projectCards = cards.filter((c) => cardProject.get(c.key) === project.project)
    for (const task of project.open) {
      const tabs: StoreTaskTabs<C>['tabs'] = []
      const take = (card: C, tab: C['tabs'][number]): void => {
        const k = claimKey(card.key, tab.terminal)
        if (!claimed.has(k)) {
          claimed.add(k)
          tabs.push({ card, tab })
        }
      }
      for (const link of task.links) {
        for (const card of projectCards) {
          const { game } = parseTaskGroupKey(card.key)
          const space = card.game || game
          for (const tab of card.tabs) {
            const addr = tabAddress(
              tab.terminal,
              card.machine ?? parseTaskGroupKey(card.key).machine,
              bots.localMachine
            )
            const machineOk = addr.machine === null || addr.machine === link.machine
            const byTerminal =
              machineOk && addr.terminal.toLowerCase() === link.terminal.toLowerCase()
            const byName =
              machineOk &&
              link.tab !== null &&
              space.toLowerCase() === link.space.toLowerCase() &&
              tab.tab === link.tab
            if (byTerminal || byName) {
              take(card, tab)
            }
          }
        }
      }
      const keys = new Set([task.id, ...task.aliases].map((k) => k.toUpperCase()))
      for (const card of projectCards) {
        const key = splitTaskKey(card.task).key
        if (key && keys.has(key.toUpperCase())) {
          for (const tab of card.tabs) {
            take(card, tab)
          }
        }
      }
      tasks.push({ task, project, tabs })
    }
  }
  const remaining: C[] = []
  for (const card of cards) {
    const left = card.tabs.filter((t) => !claimed.has(claimKey(card.key, t.terminal)))
    if (left.length === card.tabs.length) {
      remaining.push(card)
    } else if (left.length > 0) {
      remaining.push({ ...card, tabs: left })
    }
  }
  return { storeProjects, tasks, remaining }
}

/**
 * The flag of a Herdr card after a store task took some of its tabs: a permission flag stays only
 * if a remaining tab still waits on permission, a stall only if a remaining tab is still working.
 * Offline stays (it is about the machine).
 */
export function remainingCardFlag(
  flag: TaskFlag,
  tabs: readonly { state: SessionState }[]
): TaskFlag {
  if (flag?.kind === 'permission' && !tabs.some((t) => t.state === 'permission')) {
    return null
  }
  if (flag?.kind === 'stalled' && !tabs.some((t) => t.state === 'working')) {
    return null
  }
  return flag
}

/** Shown stage: Needs you while a question is open, else the stage the bot set. */
export function storeTaskShownStage(
  task: Pick<StoreBoardTask, 'stage' | 'needsYou'>
): StoreTaskStage {
  return task.needsYou ? 'needs-you' : task.stage
}
