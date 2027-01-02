import type { BotAvatarLook } from './task-stages-bot-avatar'
import {
  selectBotBoard,
  UNASSIGNED_LANE_ID,
  type BotBoard,
  type BotBoardSelection,
  type BotLane
} from './task-stages-bot-board'
import type { TaskStage } from './task-stages-types'

/**
 * Borca board "Overview" (borca.16, docs/borca-bots-view.md "Overview"): attention first. From the
 * same bot board the detailed lanes use, it answers at a glance, for the selected project(s):
 * what needs Ben, which bots are working, which sessions to check, and which bots have no open
 * session. Shared by the desktop board and the phone board; generic over each side's card type.
 *
 * Liveness comes from a bot's open sessions (Borca sessions that are starting or running, and
 * live Herdr tabs), never from whether it has tasks: a bot with tasks but no open session is
 * "No open session", not "Idle".
 */

/** What one open session means for Ben. `closed` sessions (shell, exited) are left out. */
export type SessionKind = 'needs-you' | 'blocked' | 'working' | 'idle' | 'unknown' | 'closed'

/** A bot's live state, from its open sessions and its tasks' questions. */
export type BotLiveness = 'needs-you' | 'blocked' | 'working' | 'idle' | 'check' | 'no-session'

export const LIVENESS_LABEL: Record<BotLiveness, string> = {
  'needs-you': 'Needs you',
  blocked: 'Blocked',
  working: 'Working',
  idle: 'Idle',
  check: 'Check session',
  'no-session': 'No open session'
}

/**
 * The exact state word of a session (Borca: working, idle, question, permission, trust,
 * usage-limit, account, error, shell, exited, unknown, offline, starting; Herdr: working,
 * permission, idle, done, exited, unknown) → what it means on the overview.
 */
export function sessionKindOf(state: string): SessionKind {
  switch (state) {
    case 'question':
    case 'permission':
    case 'trust':
      return 'needs-you'
    case 'usage-limit':
    case 'account':
    case 'error':
      return 'blocked'
    case 'working':
    case 'starting':
      return 'working'
    case 'idle':
      return 'idle'
    case 'shell':
    case 'exited':
    case 'done':
      return 'closed'
    default:
      return 'unknown'
  }
}

/** Herdr machine names as Ben calls the computers (docs/borca-bots-view.md). */
export function friendlyMachine(machine: string | null | undefined): string | null {
  if (!machine) {
    return null
  }
  switch (machine.toLowerCase()) {
    case 'desktop':
      return 'DR4BFHS'
    case 'macbook':
      return 'MacBook'
    case 'mac-mini':
      return 'Mac mini'
    case 'laptop':
      return 'work PC'
    default:
      return machine
  }
}

export type OverviewSession = {
  /** Borca session id ("ZHY-97-s1") or Herdr terminal. */
  id: string
  /** Short name for a chip: "s1" for a Borca session, else the tab name. */
  label: string
  role: string
  /** Herdr machine name (raw); null = unknown. */
  machine: string | null
  /** Exact state word. */
  state: string
  kind: SessionKind
  /** When it entered this state (epoch ms). */
  since: number | null
  /** Borca-managed (true) or a Herdr tab. */
  borca: boolean
}

/** What the overview needs to know about one card (each side adapts its own card model). */
export type OverviewTaskFacts = {
  key: string
  /** Task id ("ZHY-97") or the Linear key of a Herdr task; null when it has none. */
  id: string | null
  title: string
  /** The stage the bot recorded (the stage bar); `needs-you` when that is all that is known. */
  stage: TaskStage
  /** A question for Ben, the Needs-you stage, or a stalled tab. */
  needsYou: boolean
  question: string | null
  needsYouAt: number | null
  /** Open sessions only (closed ones are dropped by the builder). */
  sessions: OverviewSession[]
  prs: string[]
  /** Last change of the task or its sessions (epoch ms). */
  updatedAt: number | null
  pinned: boolean
  unassigned: boolean
  /** Other keys search should find (old Linear key, aliases). */
  aliases: string[]
}

export type OverviewTask<T> = { card: T; facts: OverviewTaskFacts }

export type OverviewBotRef = {
  id: string
  name: string
  /** Project id; null for the Unassigned lane. */
  project: string | null
  projectName: string | null
  avatar: BotAvatarLook
}

export type AttentionKind = 'needs-you' | 'blocked' | 'check'

/** One line of the "Needs you right now" box. */
export type OverviewAttention<T> = {
  kind: AttentionKind
  bot: OverviewBotRef
  task: OverviewTask<T>
  /** The question, or what the sessions are waiting on ("Permission prompt", "Usage limit"…). */
  text: string
  /** Friendly machine names of the sessions involved. */
  machines: string[]
  /** Waiting since (epoch ms). */
  since: number | null
  sessions: OverviewSession[]
}

export type OverviewBot<T> = OverviewBotRef & {
  liveness: BotLiveness
  /** Has an open session, or a needs-you / blocked item: a big card. */
  active: boolean
  /** The headline task: what needs Ben, else what runs, else pinned, else newest. */
  current: OverviewTask<T> | null
  /** The bot's other open tasks, same order. */
  others: OverviewTask<T>[]
  openCount: number
  unassignedCount: number
  /** Open sessions across all its tasks. */
  sessions: OverviewSession[]
  /** Friendly machine names its open sessions run on. */
  machines: string[]
  updatedAt: number | null
}

export type OverviewSummary = {
  /** Needs-you items (questions, prompts, trust) plus blocked items. */
  needsYou: number
  blocked: number
  /** Tasks with a working session. */
  working: number
  workingFirst: { id: string | null; machines: string[] } | null
  /** Tasks whose open sessions all report no live state. */
  check: number
  checkFirst: { id: string | null; machines: string[] } | null
  /** Bots with no open session (and nothing waiting on Ben). */
  noSession: number
  noSessionOpen: number
  noSessionStale: number
}

export type BotOverview<T> = {
  summary: OverviewSummary
  /** Needs-you items first, then blocked ones; across every selected project. */
  attention: OverviewAttention<T>[]
  /** Sessions to check (all unknown), listed apart from needs-you. */
  check: OverviewAttention<T>[]
  active: OverviewBot<T>[]
  others: OverviewBot<T>[]
}

export const STALE_MS = 24 * 3_600_000

const SESSION_RANK: Record<SessionKind, number> = {
  'needs-you': 0,
  blocked: 1,
  working: 2,
  idle: 3,
  unknown: 4,
  closed: 5
}

function taskRank(facts: OverviewTaskFacts): number {
  if (facts.needsYou) {
    return 0
  }
  let best = 5
  for (const s of facts.sessions) {
    best = Math.min(best, SESSION_RANK[s.kind])
  }
  // needs-you 0, blocked 1, working 2, idle 3, unknown 4; no session: pinned 5, rest 6.
  return best < 5 ? best : facts.pinned ? 5 : 6
}

function compareTasks<T>(a: OverviewTask<T>, b: OverviewTask<T>): number {
  return (
    taskRank(a.facts) - taskRank(b.facts) ||
    (b.facts.updatedAt ?? -1) - (a.facts.updatedAt ?? -1) ||
    (a.facts.id ?? a.facts.key).localeCompare(b.facts.id ?? b.facts.key)
  )
}

function uniqueMachines(sessions: readonly OverviewSession[]): string[] {
  const out: string[] = []
  for (const s of sessions) {
    const name = friendlyMachine(s.machine)
    if (name && !out.includes(name)) {
      out.push(name)
    }
  }
  return out
}

const NEEDS_TEXT: Record<string, string> = {
  question: 'Claude asks a question',
  permission: 'Permission prompt',
  trust: 'Trust folder?',
  'usage-limit': 'Usage limit reached',
  account: 'Login or account screen',
  error: 'Claude stopped with an error'
}

function attentionOf<T>(bot: OverviewBotRef, task: OverviewTask<T>): OverviewAttention<T> | null {
  const f = task.facts
  const waiting = f.sessions.filter((s) => s.kind === 'needs-you')
  const blocked = f.sessions.filter((s) => s.kind === 'blocked')
  if (f.needsYou || waiting.length > 0) {
    const sessions = waiting
    const first = sessions[0]
    const text =
      f.question ??
      (first ? (NEEDS_TEXT[first.state] ?? 'Waiting for you') : 'Needs you (stage set by the bot)')
    const since = f.needsYouAt ?? minSince(sessions)
    return {
      kind: 'needs-you',
      bot,
      task,
      text,
      machines: uniqueMachines(sessions.length > 0 ? sessions : f.sessions),
      since,
      sessions
    }
  }
  if (blocked.length > 0) {
    return {
      kind: 'blocked',
      bot,
      task,
      text: NEEDS_TEXT[blocked[0]!.state] ?? 'Blocked',
      machines: uniqueMachines(blocked),
      since: minSince(blocked),
      sessions: blocked
    }
  }
  if (f.sessions.length > 0 && f.sessions.every((s) => s.kind === 'unknown')) {
    const n = f.sessions.length
    return {
      kind: 'check',
      bot,
      task,
      text:
        n === 1
          ? '1 open session, it reports no live state'
          : `${n} open sessions, ${n === 2 ? 'neither reports' : 'none report'} a live state`,
      machines: uniqueMachines(f.sessions),
      since: minSince(f.sessions),
      sessions: f.sessions
    }
  }
  return null
}

function minSince(sessions: readonly OverviewSession[]): number | null {
  let out: number | null = null
  for (const s of sessions) {
    if (s.since !== null && (out === null || s.since < out)) {
      out = s.since
    }
  }
  return out
}

function livenessOf(tasks: readonly OverviewTask<unknown>[]): BotLiveness {
  const sessions = tasks.flatMap((t) => t.facts.sessions)
  if (tasks.some((t) => t.facts.needsYou) || sessions.some((s) => s.kind === 'needs-you')) {
    return 'needs-you'
  }
  if (sessions.some((s) => s.kind === 'blocked')) {
    return 'blocked'
  }
  if (sessions.some((s) => s.kind === 'working')) {
    return 'working'
  }
  if (sessions.length === 0) {
    return 'no-session'
  }
  return sessions.every((s) => s.kind === 'unknown') ? 'check' : 'idle'
}

/** Open sessions only: closed ones (shell, exited, done) never count. */
function openFacts(facts: OverviewTaskFacts): OverviewTaskFacts {
  const sessions = facts.sessions.filter((s) => s.kind !== 'closed')
  return sessions.length === facts.sessions.length ? facts : { ...facts, sessions }
}

const LIVENESS_RANK: Record<BotLiveness, number> = {
  'needs-you': 0,
  blocked: 1,
  working: 2,
  check: 3,
  idle: 4,
  'no-session': 5
}

const ATTENTION_RANK: Record<AttentionKind, number> = { 'needs-you': 0, blocked: 1, check: 2 }

function compareAttention<T>(
  a: OverviewAttention<T>,
  b: OverviewAttention<T>,
  order: Map<string, number>
): number {
  return (
    ATTENTION_RANK[a.kind] - ATTENTION_RANK[b.kind] ||
    (a.since ?? Number.MAX_SAFE_INTEGER) - (b.since ?? Number.MAX_SAFE_INTEGER) ||
    (order.get(a.bot.id) ?? 0) - (order.get(b.bot.id) ?? 0) ||
    (a.task.facts.id ?? '').localeCompare(b.task.facts.id ?? '')
  )
}

/** A lane's tasks for the overview (hidden Herdr cards follow the board's "show hidden" choice). */
function laneTasks<T>(
  lane: BotLane<T>,
  factsOf: (card: T) => OverviewTaskFacts
): OverviewTask<T>[] {
  return [...lane.current, ...lane.others]
    .map((card) => ({ card, facts: openFacts(factsOf(card)) }))
    .sort(compareTasks)
}

/** One bot's overview entry from its lane (also used for the detailed lane's liveness pill). */
export function overviewBot<T>(
  ref: OverviewBotRef,
  lane: BotLane<T>,
  factsOf: (card: T) => OverviewTaskFacts
): OverviewBot<T> {
  const tasks = laneTasks(lane, factsOf)
  const liveness = livenessOf(tasks)
  const sessions = tasks.flatMap((t) => t.facts.sessions)
  const updated = tasks.reduce<number | null>(
    (n, t) =>
      t.facts.updatedAt !== null && (n === null || t.facts.updatedAt > n) ? t.facts.updatedAt : n,
    null
  )
  return {
    ...ref,
    liveness,
    active: sessions.length > 0 || liveness === 'needs-you' || liveness === 'blocked',
    current: tasks[0] ?? null,
    others: tasks.slice(1),
    openCount: tasks.length,
    unassignedCount: tasks.filter((t) => t.facts.unassigned).length,
    sessions,
    machines: uniqueMachines(sessions),
    updatedAt: updated
  }
}

/** The liveness pill of one detailed lane (same rule as the overview). */
export function laneLiveness<T>(
  lane: BotLane<T>,
  factsOf: (card: T) => OverviewTaskFacts
): BotLiveness {
  return livenessOf(laneTasks(lane, factsOf))
}

/**
 * The overview of one selection ("all", "unassigned" or a project id), from the board the
 * detailed view uses. Unassigned (Herdr spaces no bot owns) joins "all" as one more bot entry.
 */
export function buildBotOverview<T>(
  board: BotBoard<T>,
  selection: BotBoardSelection,
  factsOf: (card: T) => OverviewTaskFacts,
  now: number
): BotOverview<T> {
  const view = selectBotBoard(board, selection)
  const bots: OverviewBot<T>[] = []
  for (const section of view.sections) {
    for (const lane of section.lanes) {
      bots.push(
        overviewBot(
          {
            id: lane.id,
            name: lane.name,
            project: section.project.id,
            projectName: section.project.name,
            avatar: lane.avatar
          },
          lane,
          factsOf
        )
      )
    }
  }
  if (view.unassigned && view.unassigned.all.length > 0) {
    bots.push(
      overviewBot(
        {
          id: UNASSIGNED_LANE_ID,
          name: view.unassigned.name,
          project: null,
          projectName: null,
          avatar: view.unassigned.avatar
        },
        view.unassigned,
        factsOf
      )
    )
  }
  const order = new Map(bots.map((b, i) => [b.id, i]))
  const attention: OverviewAttention<T>[] = []
  const check: OverviewAttention<T>[] = []
  let working = 0
  let workingFirst: OverviewSummary['workingFirst'] = null
  for (const bot of bots) {
    const ref: OverviewBotRef = {
      id: bot.id,
      name: bot.name,
      project: bot.project,
      projectName: bot.projectName,
      avatar: bot.avatar
    }
    for (const task of [bot.current, ...bot.others]) {
      if (!task) {
        continue
      }
      const item = attentionOf(ref, task)
      if (item?.kind === 'check') {
        check.push(item)
      } else if (item) {
        attention.push(item)
      }
      const runs = task.facts.sessions.filter((s) => s.kind === 'working')
      if (runs.length > 0) {
        working += 1
        workingFirst ??= { id: task.facts.id, machines: uniqueMachines(runs) }
      }
    }
  }
  attention.sort((a, b) => compareAttention(a, b, order))
  check.sort((a, b) => compareAttention(a, b, order))
  const quiet = bots.filter((b) => b.liveness === 'no-session' && b.id !== UNASSIGNED_LANE_ID)
  const quietTasks = quiet.flatMap((b) => [b.current, ...b.others]).filter((t) => t !== null)
  return {
    summary: {
      needsYou: attention.length,
      blocked: attention.filter((a) => a.kind === 'blocked').length,
      working,
      workingFirst,
      check: check.length,
      checkFirst: check[0] ? { id: check[0].task.facts.id, machines: check[0].machines } : null,
      noSession: quiet.length,
      noSessionOpen: quietTasks.length,
      noSessionStale: quietTasks.filter(
        (t) => t.facts.updatedAt === null || now - t.facts.updatedAt > STALE_MS
      ).length
    },
    attention,
    check,
    // Most urgent first (needs you, blocked, working, check, idle); registry order within.
    active: bots
      .filter((b) => b.active)
      .map((bot, index) => ({ bot, index }))
      .sort(
        (a, b) => LIVENESS_RANK[a.bot.liveness] - LIVENESS_RANK[b.bot.liveness] || a.index - b.index
      )
      .map((x) => x.bot),
    others: bots.filter((b) => !b.active)
  }
}

/** The stage bar: which of Plan / Build / Review / Done is current, and its tone. */
export const STAGE_BAR_STEPS = ['plan', 'build', 'review', 'done'] as const

export function stageBarStep(stage: TaskStage): number | null {
  const index = (STAGE_BAR_STEPS as readonly string[]).indexOf(stage)
  return index === -1 ? null : index
}

/** Search across every open task of the selection (collapsed ones too) and bot names. */
export function searchOverview<T>(
  overview: BotOverview<T>,
  query: string
): { bot: OverviewBotRef; task: OverviewTask<T> }[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) {
    return []
  }
  const out: { bot: OverviewBotRef; task: OverviewTask<T> }[] = []
  for (const bot of [...overview.active, ...overview.others]) {
    for (const task of [bot.current, ...bot.others]) {
      if (!task) {
        continue
      }
      const f = task.facts
      const hay = [f.id ?? '', ...f.aliases, f.title, bot.name, bot.id, bot.projectName ?? '']
        .join('\n')
        .toLowerCase()
      if (words.every((w) => hay.includes(w))) {
        out.push({ bot, task })
      }
    }
  }
  return out
}

/** "s1" from "ZHY-97-s1"; the id itself when it does not end in -s<n>. */
export function sessionShortLabel(id: string): string {
  const match = /-(s\d+)$/i.exec(id)
  return match ? match[1]!.toLowerCase() : id
}

/** "5 idle, 1 working" for a compact session summary (phone). */
export function sessionSummaryText(sessions: readonly OverviewSession[]): string {
  const counts = new Map<string, number>()
  for (const s of sessions) {
    const word = s.kind === 'unknown' ? 'unknown' : s.state
    counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  return [...counts.entries()].map(([word, n]) => `${n} ${word}`).join(', ')
}

/** "<1m ago", "5m ago", "3h ago", "12d ago". */
export function agoText(now: number, at: number | null): string {
  if (at === null) {
    return ''
  }
  const ms = Math.max(0, now - at)
  const m = Math.floor(ms / 60_000)
  if (m < 1) {
    return '<1m ago'
  }
  if (m < 60) {
    return `${m}m ago`
  }
  const h = Math.floor(m / 60)
  if (h < 24) {
    return `${h}h ago`
  }
  return `${Math.floor(h / 24)}d ago`
}
