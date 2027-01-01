import React, { useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  ALL_PROJECTS,
  UNASSIGNED_SELECTION,
  normalizeBotSelection,
  selectBotBoard,
  splitTaskKey,
  type BotLane,
  type BotLaneState
} from '../../../shared/task-stages/task-stages-bot-board'
import {
  cardLiveProgress,
  formatElapsed
} from '../../../shared/task-stages/task-stages-live-progress'
import type { TaskStage } from '../../../shared/task-stages/task-stages-types'
import { BotAvatar } from './BotAvatar'
import { buildDesktopBotBoard, herdrBoardCards, hiddenBoardKeys } from './bots-board-model'
import { storeBoardCards } from './store-board-cards'
import { BorcaTaskHistory } from './BorcaTaskHistory'
import { boardHideAfterHours } from '#shared/task-stages/task-stages-board-hide'
import { HerdrTaskCard } from './HerdrTaskCard'
import { TaskStageFlagBadge } from './TaskStageFlagBadge'
import type { TaskStageCardModel } from './task-stage-card-model'
import { useTaskStagesStore } from './task-stages-store'
import { setBotsSelection } from './use-board-view'
import { useSecondClock } from './use-second-clock'

const LANE_STATE_STYLE: Record<BotLaneState, string> = {
  'needs-you': 'bg-amber-500/20 text-amber-700 dark:text-amber-300',
  working: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
  idle: 'bg-foreground/8 text-muted-foreground',
  'no-task': 'bg-foreground/5 text-muted-foreground/80'
}

function useLaneStateLabel(): (state: BotLaneState) => string {
  const t = useTranslate()
  return (state) =>
    state === 'needs-you'
      ? t('taskStages.bots.needsYou', 'Needs you')
      : state === 'working'
        ? t('taskStages.bots.working', 'Working')
        : state === 'idle'
          ? t('taskStages.bots.idle', 'Idle')
          : t('taskStages.bots.noTask', 'No task')
}

function useStageLabel(): (stage: TaskStage) => string {
  const t = useTranslate()
  return (stage) =>
    stage === 'plan'
      ? t('taskStages.bots.stagePlan', 'Plan')
      : stage === 'build'
        ? t('taskStages.bots.stageBuild', 'Build')
        : stage === 'review'
          ? t('taskStages.bots.stageReview', 'Review')
          : stage === 'needs-you'
            ? t('taskStages.bots.stageNeedsYou', 'Needs you')
            : t('taskStages.bots.stageDone', 'Done')
}

function Since({ since }: { since: number | null }): React.JSX.Element | null {
  const now = useSecondClock(since !== null)
  if (since === null) {
    return null
  }
  return <span className="tabular-nums">{formatElapsed(now - since)}</span>
}

/** A lane's non-current task: one line; click to open the full Herdr card in place. */
function BotTaskRow({ card }: { card: TaskStageCardModel }): React.JSX.Element {
  const t = useTranslate()
  const stageLabel = useStageLabel()
  const [open, setOpen] = useState(false)
  const { key, title } = card.storeTask
    ? { key: card.storeTask.id, title: card.storeTask.title }
    : splitTaskKey(card.task)
  const progress = cardLiveProgress(card.tabs, card.steps)
  if (open) {
    return (
      <div data-task-stages-bot-row-open={card.key}>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="mb-0.5 cursor-pointer rounded px-1 text-3xs text-muted-foreground hover:bg-foreground/8"
        >
          {t('taskStages.bots.collapseRow', 'Collapse')}
        </button>
        <HerdrTaskCard card={card} defaultExpanded />
      </div>
    )
  }
  return (
    <button
      type="button"
      data-task-stages-bot-row={card.key}
      title={t('taskStages.bots.rowHint', '{{key}}: open the full card', { key: card.key })}
      onClick={() => setOpen(true)}
      className="mb-1 flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md border border-dashed border-worktree-sidebar-border px-2 py-1 text-left text-3xs hover:bg-foreground/5"
    >
      {key ? (
        <span className="shrink-0 rounded bg-foreground/8 px-1 font-medium text-foreground/75">
          {key}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate text-[11px] text-foreground">{title}</span>
      <span className="shrink-0 text-muted-foreground">{stageLabel(card.stage)}</span>
      {progress.state ? (
        <span className="shrink-0 text-muted-foreground">
          {progress.state} <Since since={progress.since} />
        </span>
      ) : null}
      {card.flag ? <TaskStageFlagBadge flag={card.flag} override={null} floating={false} /> : null}
    </button>
  )
}

function BotLaneColumn({
  lane,
  fill
}: {
  lane: BotLane<TaskStageCardModel>
  /** Single-project view: lanes fill the board height and scroll on their own. */
  fill: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const stateLabel = useLaneStateLabel()
  const shown = lane.current.length + lane.others.length
  const narrow = lane.state === 'no-task'
  return (
    <section
      data-task-stages-bot-lane={lane.id}
      data-state={lane.state}
      aria-label={lane.name}
      className={`flex shrink-0 flex-col rounded-lg border bg-worktree-sidebar/40 ${
        narrow ? 'w-[168px]' : 'w-[288px]'
      } ${fill ? 'h-full min-h-0' : ''} ${
        lane.state === 'needs-you' ? 'border-amber-500/60' : 'border-worktree-sidebar-border'
      }`}
    >
      <header className="flex min-w-0 flex-wrap items-center gap-1.5 border-b border-worktree-sidebar-border px-2.5 py-1.5">
        <BotAvatar look={lane.avatar} />
        <span className="min-w-0 truncate text-[12px] font-semibold text-foreground">
          {lane.name}
        </span>
        <span
          data-task-stages-bot-state={lane.state}
          className={`shrink-0 rounded px-1 text-3xs font-medium ${LANE_STATE_STYLE[lane.state]}`}
        >
          {stateLabel(lane.state)}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-1 text-3xs text-muted-foreground">
          {lane.state !== 'no-task' ? <Since since={lane.since} /> : null}
          {shown > 0 ? (
            <span>
              {t('taskStages.bots.taskCount', '{{count}} tasks', {
                count: shown,
                defaultValue_one: '{{count}} task'
              })}
            </span>
          ) : null}
        </span>
      </header>
      <div
        className={`min-h-0 px-2 pb-1 pt-2 ${fill ? 'scrollbar-sleek flex-1 overflow-y-auto' : ''}`}
      >
        {lane.current.map((card) => (
          <HerdrTaskCard key={card.key} card={card} />
        ))}
        {lane.others.length > 0 ? (
          <div data-task-stages-bot-others="" className="mt-1">
            {lane.others.map((card) => (
              <BotTaskRow key={card.key} card={card} />
            ))}
          </div>
        ) : null}
        {shown === 0 ? (
          <p className="px-0.5 pb-1.5 text-3xs text-muted-foreground">
            {lane.hiddenCount > 0
              ? t('taskStages.bots.onlyHidden', 'Only finished or idle tasks (hidden)')
              : t('taskStages.bots.noOpenTask', 'No task right now')}
          </p>
        ) : lane.hiddenCount > 0 ? (
          <p className="px-0.5 pb-1 text-3xs text-muted-foreground">
            {t('taskStages.bots.laneHidden', '+{{count}} hidden', { count: lane.hiddenCount })}
          </p>
        ) : null}
      </div>
    </section>
  )
}

function SelectorButton({
  pressed,
  onClick,
  children,
  badge,
  value
}: {
  pressed: boolean
  onClick: () => void
  children: React.ReactNode
  badge?: number
  value: string
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      data-task-stages-bots-project={value}
      onClick={onClick}
      className={`flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 text-[11px] ${
        pressed
          ? 'bg-foreground/10 font-medium text-foreground'
          : 'text-muted-foreground hover:bg-foreground/5'
      }`}
    >
      {children}
      {badge ? (
        <span className="rounded-full bg-amber-500/25 px-1.5 text-3xs font-semibold text-amber-700 dark:text-amber-300">
          {badge}
        </span>
      ) : null}
    </button>
  )
}

/**
 * Borca Bots view of the Workspace board: projects → one lane per bot → current task card plus
 * compact rows. Mounted over the stage lanes by use-bots-board-overlay.tsx; read-only grouping of
 * the same cards, so hiding, expanding and the Herdr card's actions behave as in the Stages view.
 */
export function TaskStageBotsBoard({
  defaultHistory = false
}: {
  /** Open on History (component fixture); the board itself starts on Live. */
  defaultHistory?: boolean
} = {}): React.JSX.Element | null {
  const t = useTranslate()
  const bots = useTaskStagesStore((s) => s.snapshot?.bots ?? null)
  const tasks = useTaskStagesStore((s) => s.snapshot?.tasks)
  const herdrOnlyCards = useTaskStagesStore((s) => s.herdrOnlyCards)
  const cardsByWorktreeId = useTaskStagesStore((s) => s.cardsByWorktreeId)
  const hiddenCards = useTaskStagesStore((s) => s.hiddenCards)
  const showHidden = useTaskStagesStore((s) => s.showHiddenCards)
  const remembered = useTaskStagesStore((s) => s.botsSelection)
  const taskStore = useTaskStagesStore((s) => s.snapshot?.taskStore)
  const generatedAt = useTaskStagesStore((s) => s.snapshot?.generatedAt ?? 0)
  const hideAfter = useTaskStagesStore((s) => s.snapshot?.board?.hideFinishedAfterHours)
  const [history, setHistory] = useState(defaultHistory)

  const merged = useMemo(() => {
    if (!bots) {
      return null
    }
    const herdr = herdrBoardCards({ herdrOnlyCards, cardsByWorktreeId, tasks: tasks ?? [] })
    // Borca task store: projects with store tasks take their cards from it (fallback otherwise).
    const store = storeBoardCards({
      cards: herdr,
      store: taskStore,
      bots,
      now: generatedAt,
      hideFinishedAfterHours: boardHideAfterHours(hideAfter)
    })
    const hiddenKeys = new Set([...hiddenBoardKeys(herdr, hiddenCards), ...store.hiddenKeys])
    return {
      storeProjects: store.storeProjects,
      board: buildDesktopBotBoard({ cards: store.cards, bots, hiddenKeys, showHidden })
    }
  }, [
    bots,
    tasks,
    herdrOnlyCards,
    cardsByWorktreeId,
    hiddenCards,
    showHidden,
    taskStore,
    generatedAt,
    hideAfter
  ])

  if (!bots || !merged) {
    return null
  }
  const board = merged.board
  const selection = normalizeBotSelection(remembered, bots.projects)
  const view = selectBotBoard(board, selection)
  const single = selection !== ALL_PROJECTS && selection !== UNASSIGNED_SELECTION
  const storeProject =
    single && merged.storeProjects.has(selection)
      ? (taskStore?.projects.find((p) => p.project === selection) ?? null)
      : null
  const showHistory = history && storeProject !== null
  const unassignedCount = board.unassigned.all.length
  const needsYou =
    view.sections.reduce((n, s) => n + s.needsYouCount, 0) + (view.unassigned?.needsYouCount ?? 0)
  const local =
    bots.localMachineSource === 'unknown'
      ? t('taskStages.bots.localUnknown', 'This computer: unknown (set bots.localMachine)')
      : t('taskStages.bots.localKnown', 'This computer: {{machine}}', {
          machine: bots.localMachine ?? ''
        })

  return (
    <div data-task-stages-bots-board={selection} className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label={t('taskStages.bots.projects', 'Project')}
          className="flex items-center rounded-md border border-worktree-sidebar-border p-0.5"
        >
          {board.sections.map((section) => (
            <SelectorButton
              key={section.project.id}
              value={section.project.id}
              pressed={selection === section.project.id}
              badge={section.needsYouCount}
              onClick={() => setBotsSelection(section.project.id)}
            >
              {section.project.name}
            </SelectorButton>
          ))}
          <SelectorButton
            value={ALL_PROJECTS}
            pressed={selection === ALL_PROJECTS}
            onClick={() => setBotsSelection(ALL_PROJECTS)}
          >
            {t('taskStages.bots.allProjects', 'All projects')}
          </SelectorButton>
        </div>
        {unassignedCount > 0 || selection === UNASSIGNED_SELECTION ? (
          <SelectorButton
            value={UNASSIGNED_SELECTION}
            pressed={selection === UNASSIGNED_SELECTION}
            onClick={() => setBotsSelection(UNASSIGNED_SELECTION)}
          >
            {t('taskStages.bots.unassignedCount', 'Unassigned {{count}}', {
              count: unassignedCount
            })}
          </SelectorButton>
        ) : null}
        {needsYou > 0 ? (
          <span
            data-task-stages-bots-needs-you={needsYou}
            className="rounded bg-amber-500/20 px-1.5 py-0.5 text-3xs font-medium text-amber-700 dark:text-amber-300"
          >
            {t('taskStages.bots.needYouCount', '{{count}} need you', { count: needsYou })}
          </span>
        ) : null}
        {storeProject ? (
          <div
            role="group"
            aria-label={t('taskStages.store.liveHistory', 'Live or History')}
            className="flex items-center rounded-md border border-worktree-sidebar-border p-0.5"
          >
            <SelectorButton value="live" pressed={!showHistory} onClick={() => setHistory(false)}>
              {t('taskStages.store.live', 'Live')}
            </SelectorButton>
            <SelectorButton value="history" pressed={showHistory} onClick={() => setHistory(true)}>
              {t('taskStages.store.history', 'History')}
            </SelectorButton>
          </div>
        ) : null}
        <span className="ml-auto text-3xs text-muted-foreground" title={bots.localMachineSource}>
          {local}
        </span>
      </div>
      {showHistory && storeProject ? (
        <div className="min-h-0 flex-1">
          <BorcaTaskHistory entries={storeProject.history} projectName={storeProject.name} />
        </div>
      ) : (
        <div
          className={`min-h-0 flex-1 ${single ? 'scrollbar-sleek overflow-x-auto overflow-y-hidden' : 'scrollbar-sleek overflow-auto'}`}
        >
          {view.sections.map((section) => (
            <div
              key={section.project.id}
              data-task-stages-bots-section={section.project.id}
              className={single ? 'h-full' : 'mb-4'}
            >
              {single ? null : (
                <h3 className="mb-1.5 text-[12px] font-semibold text-foreground">
                  {section.project.name}
                  {section.needsYouCount > 0 ? (
                    <span className="ml-2 text-3xs font-medium text-amber-700 dark:text-amber-300">
                      {t('taskStages.bots.needYouCount', '{{count}} need you', {
                        count: section.needsYouCount
                      })}
                    </span>
                  ) : null}
                </h3>
              )}
              <div
                className={`flex items-start gap-3 ${single ? 'h-full' : 'overflow-x-auto pb-1'}`}
              >
                {section.lanes.map((lane) => (
                  <BotLaneColumn key={lane.id} lane={lane} fill={single} />
                ))}
              </div>
            </div>
          ))}
          {view.unassigned &&
          (view.unassigned.all.length > 0 || selection === UNASSIGNED_SELECTION) ? (
            <div data-task-stages-bots-section="unassigned" className="mb-4">
              <h3 className="mb-1.5 text-[12px] font-semibold text-foreground">
                {t('taskStages.bots.unassignedTitle', 'Unassigned')}
                <span className="ml-2 text-3xs font-normal text-muted-foreground">
                  {t(
                    'taskStages.bots.unassignedHint',
                    'Herdr spaces no bot owns (for example the work PC or desktop User). Not part of any project.'
                  )}
                </span>
              </h3>
              <BotLaneColumn lane={view.unassigned} fill={false} />
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}
