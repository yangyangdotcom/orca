import {
  boardHideAfterHours,
  boardHideReason,
  herdrCardPinned,
  type BoardHideReason
} from '../../../shared/task-stages/task-stages-board-hide'
import {
  botColorHash,
  type BotAvatarLook
} from '../../../shared/task-stages/task-stages-bot-avatar'
import {
  botCardSignal,
  buildBotBoard,
  orderLanesByUrgency,
  splitTaskKey,
  type BotLane,
  type BotLaneState
} from '../../../shared/task-stages/task-stages-bot-board'
import type {
  LocalMachineSource,
  TaskStagesBots
} from '../../../shared/task-stages/task-stages-bots'
import {
  DEFAULT_APPROVAL_PATTERNS,
  decideTaskFlag,
  decideTaskStage
} from '../../../shared/task-stages/task-stages-engine'
import {
  cardLiveProgress,
  type StepProgress
} from '../../../shared/task-stages/task-stages-live-progress'
import {
  TASK_STAGES,
  type SessionRole,
  type SessionState,
  type TaskFlag,
  type TaskStage,
  type TaskStagesSnapshot
} from '../../../shared/task-stages/task-stages-types'
import { webStoreCards, type WebStoreInfo } from './web-board-store'
import {
  laneLiveness,
  type BotLiveness
} from '../../../shared/task-stages/task-stages-bot-overview'
import {
  webBoardOverviews,
  webBoardSource,
  webTaskFacts,
  type WebBoardSource,
  type WebOverview
} from './web-board-overview'

/**
 * What the phone board shows: the Herdr cards of the desktop board with their stage, flag,
 * live progress and hide reason. Read-only data; no field here can trigger an action.
 */
export type WebBoardTab = {
  terminal: string
  tab: string
  role: SessionRole
  state: SessionState
  activity?: string
  since?: number
  turns?: number
}

export type WebBoardCard = {
  key: string
  game: string
  task: string
  /** Linear key at the start of the task name ("ZHY-81"), kept for the Bots view. */
  taskKey: string | null
  /** Herdr machine; null = the desktop itself. */
  machine: string | null
  stage: TaskStage
  flag: TaskFlag
  /** Needs Ben: permission prompt, stalled, or in the Needs-you stage. Listed at the top. */
  attention: boolean
  /** The desktop board's "hide finished and idle" reason; the page's toggle shows them. */
  hidden: BoardHideReason | null
  state: SessionState | null
  /** The live line's word when it differs from `state`: `trust` for a session on the trust prompt. */
  stateWord?: string
  activity: string | null
  since: number | null
  turns: number | null
  steps: StepProgress | null
  tabs: WebBoardTab[]
  /** Borca task store card (web-board-store.ts): its task, and the lane it names directly. */
  store?: WebStoreInfo
  laneBot?: string | null
}

/** Card keys of one lane, for the page's current "hide finished" choice. */
export type WebBotLaneCards = { current: string[]; others: string[]; hiddenCount: number }

/** One bot lane of the Bots view; cards are referenced by key into WebBoardView.cards. */
export type WebBotLane = {
  id: string
  name: string
  /**
   * Lane avatar from the shared model: validated initials and #rrggbb colours; image, when the
   * bot has an icon, is its same-origin URL (webBotAvatarUrl), never the data URI itself.
   */
  avatar: BotAvatarLook
  state: BotLaneState
  /** borca.16: what the bot's sessions do ("No open session", never "Idle" without one). */
  liveness: BotLiveness
  since: number | null
  needsYou: number
  total: number
  /** While hiding finished cards, and while showing them. */
  visible: WebBotLaneCards
  all: WebBotLaneCards
}

export type WebBotSection = {
  id: string
  name: string
  /** The project's board comes from the task store: the phone offers its History. */
  store: boolean
  needsYou: number
  /** Needs Ben first, then working, then idle, then no task. */
  lanes: WebBotLane[]
}

export type WebBoardBots = {
  localMachine: string | null
  localMachineSource: LocalMachineSource
  sections: WebBotSection[]
  unassigned: WebBotLane
  /** borca.16 Overview, for "all" and each project id (web-board-overview.ts). */
  overview: Record<string, WebOverview>
  /** Header source line: mirror and sync time, central store, or this computer. */
  source: WebBoardSource
}

export type WebBoardView = {
  enabled: boolean
  /** Bots view grouping (shared with the desktop board); null without a registry. */
  bots: WebBoardBots | null
  /** Server clock when built, so the phone ticks elapsed times without trusting its own clock. */
  now: number
  generatedAt: number
  stages: { id: TaskStage; label: string }[]
  cards: WebBoardCard[]
}

const STAGE_LABELS: Record<TaskStage, string> = {
  plan: 'Plan',
  build: 'Build',
  review: 'Review',
  'needs-you': 'Needs you',
  done: 'Done'
}

function approvalPatterns(sources: readonly string[] | undefined): readonly RegExp[] {
  const out: RegExp[] = []
  for (const source of sources ?? []) {
    try {
      out.push(new RegExp(source, 'i'))
    } catch {
      // Main already drops invalid sources.
    }
  }
  return out.length > 0 ? out : DEFAULT_APPROVAL_PATTERNS
}

const clip = (value: string | undefined, max: number): string | undefined =>
  value ? value.slice(0, max) : undefined

/**
 * Keeps each card's last stage, like the desktop board does for Herdr-only cards, so stages only
 * move the way the engine allows. Worktree-linked cards use the same engine here; the desktop
 * board may differ while a worktree card's stored status disagrees.
 */
export class WebBoardModel {
  private stages = new Map<string, TaskStage>()

  build(snapshot: TaskStagesSnapshot | null, now: number): WebBoardView {
    const stages = TASK_STAGES.map((id) => ({ id, label: STAGE_LABELS[id] }))
    if (!snapshot?.enabled) {
      this.stages.clear()
      return {
        enabled: false,
        bots: null,
        now,
        generatedAt: snapshot?.generatedAt ?? now,
        stages,
        cards: []
      }
    }
    const patterns = approvalPatterns(snapshot.approvalPhrases)
    const hideOptions = {
      now,
      hideFinishedAfterHours: boardHideAfterHours(snapshot.board?.hideFinishedAfterHours)
    }
    const cards: WebBoardCard[] = []
    const seen = new Set<string>()
    for (const task of snapshot.tasks) {
      if (task.source !== 'herdr') {
        continue
      }
      seen.add(task.key)
      const override = snapshot.overrides[task.key] ?? null
      const stage = decideTaskStage({
        task,
        current: this.stages.get(task.key) ?? null,
        override,
        approvalPatterns: patterns
      }).stage
      this.stages.set(task.key, stage)
      const flag = decideTaskFlag({ task, now, stallMinutes: snapshot.stallMinutes })
      const tabs: WebBoardTab[] = task.sessions.map((s) => ({
        terminal: s.id,
        tab: s.name,
        role: s.role,
        state: s.state,
        ...(s.activity ? { activity: clip(s.activity, 200) } : {}),
        ...(s.stateSince !== undefined ? { since: s.stateSince } : {}),
        ...(s.turns !== undefined ? { turns: s.turns } : {})
      }))
      const progress = cardLiveProgress(
        tabs.map((t) => ({ ...t, stateSince: t.since })),
        task.checklist
      )
      cards.push({
        key: task.key,
        game: task.game,
        task: task.task,
        taskKey: splitTaskKey(task.task).key,
        machine: task.machine ?? null,
        stage,
        flag,
        attention: flag?.kind === 'permission' || flag?.kind === 'stalled' || stage === 'needs-you',
        hidden: boardHideReason(
          {
            inDone: stage === 'done',
            pinned: herdrCardPinned(override),
            flag,
            sessions: task.sessions
          },
          hideOptions
        ),
        state: progress.state,
        activity: progress.activity,
        since: progress.since,
        turns: progress.turns,
        steps: progress.steps,
        tabs
      })
    }
    for (const key of this.stages.keys()) {
      if (!seen.has(key)) {
        this.stages.delete(key)
      }
    }
    // Borca task store: projects with store tasks show them; others keep these Herdr cards.
    const merged = webStoreCards(cards, snapshot.taskStore, snapshot.bots)
    return {
      enabled: true,
      bots: snapshot.bots
        ? webBoardBots(merged.cards, snapshot.bots, merged.storeProjects, now, snapshot.taskStore)
        : null,
      now,
      generatedAt: snapshot.generatedAt,
      stages,
      cards: merged.cards
    }
  }
}

function laneCards(lane: BotLane<WebBoardCard>): WebBotLaneCards {
  return {
    current: lane.current.map((c) => c.key),
    others: lane.others.map((c) => c.key),
    hiddenCount: lane.hiddenCount
  }
}

/**
 * The phone's URL for a bot icon: served by the board's own server behind the token (the page's
 * CSP allows img-src 'self' only, no data: URIs). v changes with the image, so the phone may
 * cache it.
 */
export function webBotAvatarUrl(botId: string, image: string): string {
  return `/bot-avatar/${encodeURIComponent(botId)}.png?v=${botColorHash(image).toString(36)}`
}

function webAvatar(id: string, look: BotAvatarLook): BotAvatarLook {
  const { image, ...rest } = look
  return image ? { ...rest, image: webBotAvatarUrl(id, image) } : rest
}

function webLane(
  hiding: BotLane<WebBoardCard>,
  showing: BotLane<WebBoardCard>,
  localMachine: string | null
): WebBotLane {
  return {
    id: hiding.id,
    name: hiding.name,
    avatar: webAvatar(hiding.id, hiding.avatar),
    state: hiding.state,
    liveness: laneLiveness(hiding, (card) => webTaskFacts(card, localMachine)),
    since: hiding.since,
    needsYou: hiding.needsYouCount,
    total: hiding.all.length,
    visible: laneCards(hiding),
    all: laneCards(showing)
  }
}

/** The Bots view for the phone, from the same shared grouping the desktop board uses. */
export function webBoardBots(
  cards: readonly WebBoardCard[],
  bots: TaskStagesBots,
  storeProjects: ReadonlySet<string> = new Set(),
  now: number = Date.now(),
  store?: TaskStagesSnapshot['taskStore']
): WebBoardBots {
  const signal = (card: WebBoardCard) =>
    botCardSignal(
      {
        stage: card.stage,
        flag: card.flag,
        tabs: [
          ...card.tabs.map((t) => ({ state: t.state, stateSince: t.since })),
          ...(card.store?.sessions ?? []).map((s) => ({
            state: s.coarse,
            stateSince: s.since ?? undefined
          }))
        ]
      },
      card.hidden !== null
    )
  const hiding = buildBotBoard(cards, bots, signal, { showHidden: false })
  const showing = buildBotBoard(cards, bots, signal, { showHidden: true })
  return {
    localMachine: bots.localMachine,
    localMachineSource: bots.localMachineSource,
    sections: hiding.sections.map((section, i) => {
      const lanes = section.lanes.map((lane, j) =>
        webLane(lane, showing.sections[i]!.lanes[j]!, bots.localMachine)
      )
      const order = orderLanesByUrgency(section.lanes).map((lane) => lane.id)
      return {
        id: section.project.id,
        name: section.project.name,
        store: storeProjects.has(section.project.id),
        needsYou: section.needsYouCount,
        lanes: order.map((id) => lanes.find((lane) => lane.id === id)!)
      }
    }),
    unassigned: webLane(hiding.unassigned, showing.unassigned, bots.localMachine),
    overview: webBoardOverviews(hiding, bots.localMachine, webAvatar, now),
    source: webBoardSource(store, bots.localMachine)
  }
}

/** Terminals the phone may read output from: only ones on the board right now. */
export function webBoardTerminals(view: WebBoardView): Set<string> {
  return new Set(view.cards.flatMap((card) => card.tabs.map((tab) => tab.terminal)))
}
