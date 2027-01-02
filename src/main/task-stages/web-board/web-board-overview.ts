import {
  ALL_PROJECTS,
  splitTaskKey,
  type BotBoard
} from '#shared/task-stages/task-stages-bot-board'
import {
  buildBotOverview,
  friendlyMachine,
  sessionKindOf,
  sessionShortLabel,
  sessionSummaryText,
  type AttentionKind,
  type BotLiveness,
  type OverviewAttention,
  type OverviewBot,
  type OverviewSession,
  type OverviewSummary,
  type OverviewTaskFacts
} from '#shared/task-stages/task-stages-bot-overview'
import type { BotAvatarLook } from '#shared/task-stages/task-stages-bot-avatar'
import {
  projectUsesStore,
  type StoreBoardData
} from '#shared/task-stages/task-store/task-store-board'
import type { WebBoardCard } from './web-board-model'

/**
 * The phone board's Overview (borca.16, docs/borca-bots-view.md "Overview"): the same shared
 * model as the desktop, computed here so the page only renders. Cards are referenced by key into
 * WebBoardView.cards; everything here is ids, numbers and plain text (rendered with textContent).
 */

export type WebOverviewSession = {
  id: string
  /** "s1" or the tab name. */
  label: string
  role: string
  /** Friendly machine name ("MacBook"); null when unknown. */
  machine: string | null
  state: string
  kind: OverviewSession['kind']
}

export type WebOverviewBot = {
  id: string
  name: string
  projectName: string | null
  avatar: BotAvatarLook
  liveness: BotLiveness
  active: boolean
  /** Headline task (card key), then the others (collapsed on the phone). */
  current: string | null
  others: string[]
  openCount: number
  unassignedCount: number
  sessions: WebOverviewSession[]
  /** "5 idle, 1 working". */
  sessionSummary: string
  machines: string[]
  updatedAt: number | null
  /** The headline task's recorded stage and whether it needs Ben (stage bar). */
  stage: string | null
  needsYou: boolean
}

export type WebAttention = {
  kind: AttentionKind
  bot: string
  botName: string
  avatar: BotAvatarLook
  projectName: string | null
  card: string
  taskId: string | null
  title: string
  text: string
  machines: string[]
  since: number | null
  sessionCount: number
}

export type WebOverview = {
  summary: OverviewSummary
  attention: WebAttention[]
  check: WebAttention[]
  active: WebOverviewBot[]
  others: WebOverviewBot[]
}

/** Where the board's data comes from, for the header's "MacBook · synced 19:07". */
export type WebBoardSource =
  | {
      kind: 'mirror'
      machine: string
      syncedAt: number | null
      staleSince: number | null
      pending: number
    }
  | { kind: 'central'; machine: string | null }
  | { kind: 'local'; machine: string | null }

/** One phone card → overview facts (the same rules as the desktop adapter). */
export function webTaskFacts(card: WebBoardCard, localMachine: string | null): OverviewTaskFacts {
  const store = card.store
  const sessions: OverviewSession[] = []
  let latest: number | null = store ? store.updatedAt : null
  const seen = (at: number | null | undefined): void => {
    if (typeof at === 'number' && (latest === null || at > latest)) {
      latest = at
    }
  }
  for (const s of store?.sessions ?? []) {
    sessions.push({
      id: s.id,
      label: sessionShortLabel(s.id),
      role: s.role,
      machine: s.machine || null,
      state: s.state,
      kind: sessionKindOf(s.state),
      since: s.since,
      borca: true
    })
    seen(s.since)
  }
  for (const tab of card.tabs) {
    sessions.push({
      id: tab.terminal,
      label: tab.tab,
      role: tab.role,
      machine: card.machine ?? localMachine,
      state: tab.state,
      kind: sessionKindOf(tab.state),
      since: tab.since ?? null,
      borca: false
    })
    seen(tab.since)
  }
  if (store) {
    return {
      key: card.key,
      id: store.id,
      title: card.task,
      stage: store.recordedStage,
      needsYou: store.needsYou !== null || store.recordedStage === 'needs-you',
      question: store.needsYou,
      needsYouAt: store.needsYouAt,
      sessions,
      prs: store.prChips.map((c) => c.url),
      updatedAt: latest,
      pinned: store.pinned,
      unassigned: store.unassigned,
      aliases: [...store.aliases, ...(store.importedFrom ? [store.importedFrom] : [])]
    }
  }
  const stalled = card.flag?.kind === 'stalled'
  return {
    key: card.key,
    id: card.taskKey,
    title: splitTaskKey(card.task).title,
    stage: card.stage,
    needsYou: stalled || card.stage === 'needs-you',
    question: stalled ? `Stalled ${card.flag?.minutes ?? 0}m` : null,
    needsYouAt: null,
    sessions,
    prs: [],
    updatedAt: latest,
    pinned: false,
    unassigned: false,
    aliases: [card.task, card.game]
  }
}

function webSession(s: OverviewSession): WebOverviewSession {
  return {
    id: s.id,
    label: s.label.slice(0, 80),
    role: s.role,
    machine: friendlyMachine(s.machine),
    state: s.state,
    kind: s.kind
  }
}

function webBot(bot: OverviewBot<WebBoardCard>, avatar: BotAvatarLook): WebOverviewBot {
  const current = bot.current?.facts ?? null
  return {
    id: bot.id,
    name: bot.name.replace(/^@/, ''),
    projectName: bot.projectName,
    avatar,
    liveness: bot.liveness,
    active: bot.active,
    current: bot.current?.card.key ?? null,
    others: bot.others.map((t) => t.card.key),
    openCount: bot.openCount,
    unassignedCount: bot.unassignedCount,
    sessions: bot.sessions.slice(0, 30).map(webSession),
    sessionSummary: sessionSummaryText(bot.sessions),
    machines: bot.machines,
    updatedAt: bot.updatedAt,
    stage: current?.stage ?? null,
    needsYou: (current?.needsYou ?? false) || bot.liveness === 'needs-you'
  }
}

function webAttention(item: OverviewAttention<WebBoardCard>, avatar: BotAvatarLook): WebAttention {
  const f = item.task.facts
  return {
    kind: item.kind,
    bot: item.bot.id,
    botName: item.bot.name.replace(/^@/, ''),
    avatar,
    projectName: item.bot.projectName,
    card: item.task.card.key,
    taskId: f.id,
    title: f.title,
    text: item.text.slice(0, 1_000),
    machines: item.machines,
    since: item.since,
    sessionCount: item.task.facts.sessions.length
  }
}

/**
 * The overview for "all" and for each project, so switching projects on the phone needs no
 * round trip. `avatarOf` gives each bot's phone avatar (same-origin icon URL).
 */
export function webBoardOverviews(
  board: BotBoard<WebBoardCard>,
  localMachine: string | null,
  avatarOf: (botId: string, look: BotAvatarLook) => BotAvatarLook,
  now: number
): Record<string, WebOverview> {
  const out: Record<string, WebOverview> = {}
  const selections = [ALL_PROJECTS, ...board.sections.map((s) => s.project.id)]
  for (const selection of selections) {
    const o = buildBotOverview(board, selection, (c) => webTaskFacts(c, localMachine), now)
    out[selection] = {
      summary: o.summary,
      attention: o.attention.map((a) => webAttention(a, avatarOf(a.bot.id, a.bot.avatar))),
      check: o.check.map((a) => webAttention(a, avatarOf(a.bot.id, a.bot.avatar))),
      active: o.active.map((b) => webBot(b, avatarOf(b.id, b.avatar))),
      others: o.others.map((b) => webBot(b, avatarOf(b.id, b.avatar)))
    }
  }
  return out
}

/** The header's source line: a satellite's mirror, the central store, or just this computer. */
export function webBoardSource(
  store: StoreBoardData | undefined,
  localMachine: string | null
): WebBoardSource {
  if (store?.mirror) {
    return {
      kind: 'mirror',
      machine: friendlyMachine(store.mirror.machine) ?? store.mirror.machine,
      syncedAt: store.mirror.syncedAt,
      staleSince: store.mirror.staleSince,
      pending: store.mirror.pending
    }
  }
  // An empty or unused store changes nothing on the board (the Herdr fallback), header included.
  const central =
    !!store && (store.projects.some(projectUsesStore) || (store.machines?.length ?? 0) > 0)
  return { kind: central ? 'central' : 'local', machine: friendlyMachine(localMachine) }
}
