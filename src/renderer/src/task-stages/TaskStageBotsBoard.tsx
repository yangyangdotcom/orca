import React, { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  ALL_PROJECTS,
  UNASSIGNED_SELECTION,
  normalizeBotSelection,
  selectBotBoard,
  type BotLane
} from '../../../shared/task-stages/task-stages-bot-board'
import { laneLiveness } from '../../../shared/task-stages/task-stages-bot-overview'
import { BotAvatar } from './BotAvatar'
import { BorcaTaskHistory } from './BorcaTaskHistory'
import { HerdrTaskCard } from './HerdrTaskCard'
import type { TaskStageCardModel } from './task-stage-card-model'
import { useTaskStagesStore } from './task-stages-store'
import { setBotsMode, setBotsSelection } from './use-board-view'
import { BotTaskRow, Since } from './BotTaskRow'
import { BorcaLaneActions } from './BorcaStartSession'
import { BorcaStoreSource } from './BorcaStoreSource'
import { LivenessPill } from './BotsOverviewParts'
import { desktopTaskFacts } from './bots-overview-model'
import { useDesktopBotBoard } from './use-desktop-bot-board'

export function BotLaneColumn({
  lane,
  fill,
  canCreate = false,
  wide = false
}: {
  lane: BotLane<TaskStageCardModel>
  /** Single-project view: lanes fill the board height and scroll on their own. */
  fill: boolean
  /** The task store is on and this lane's project store is readable: offer "+ New task". */
  canCreate?: boolean
  /** One lane opened from an Overview tile: wider, not narrowed when it has no task. */
  wide?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const localMachine = useTaskStagesStore((s) => s.snapshot?.bots?.localMachine ?? null)
  // borca.16: the pill says what the bot's sessions do ("No open session", never "Idle" for a
  // bot without one), the same word as the Overview and the phone board.
  const liveness = laneLiveness(lane, (card) => desktopTaskFacts(card, localMachine))
  const shown = lane.current.length + lane.others.length
  const narrow = lane.state === 'no-task' && !wide
  return (
    <section
      data-task-stages-bot-lane={lane.id}
      data-state={lane.state}
      data-liveness={liveness}
      aria-label={lane.name}
      className={`flex shrink-0 flex-col rounded-lg border bg-worktree-sidebar/40 ${
        wide ? 'w-full max-w-[720px]' : narrow ? 'w-[168px]' : 'w-[288px]'
      } ${fill ? 'h-full min-h-0' : ''} ${
        lane.state === 'needs-you' ? 'border-amber-500/60' : 'border-worktree-sidebar-border'
      }`}
    >
      <header className="flex min-w-0 flex-wrap items-center gap-1.5 border-b border-worktree-sidebar-border px-2.5 py-1.5">
        <BotAvatar look={lane.avatar} />
        <span className="min-w-0 truncate text-[12px] font-semibold text-foreground">
          {lane.name}
        </span>
        <span data-task-stages-bot-state={lane.state} className="shrink-0">
          <LivenessPill liveness={liveness} />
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
        {lane.project ? (
          <BorcaLaneActions project={lane.project} bot={lane.id} canCreate={canCreate} />
        ) : null}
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

export function SelectorButton({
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
  const merged = useDesktopBotBoard()
  const bots = merged?.bots ?? null
  const remembered = useTaskStagesStore((s) => s.botsSelection)
  const taskStore = useTaskStagesStore((s) => s.snapshot?.taskStore)
  const generatedAt = useTaskStagesStore((s) => s.snapshot?.generatedAt)
  const [history, setHistory] = useState(defaultHistory)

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
          <ProjectButtons sections={board.sections} selection={selection} />
        </div>
        <BotsModeToggle mode="detailed" />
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
        {taskStore?.mirror ? null : <BorcaStoreSource data={taskStore} now={generatedAt ?? 0} />}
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
        <span className="ml-auto">
          {taskStore?.mirror ? (
            <BorcaStoreSource data={taskStore} now={generatedAt ?? 0} layout="stacked" />
          ) : (
            <span className="text-3xs text-muted-foreground" title={bots.localMachineSource}>
              {local}
            </span>
          )}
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
                  <BotLaneColumn
                    key={lane.id}
                    lane={lane}
                    fill={single}
                    canCreate={
                      !taskStore?.mirror &&
                      taskStore?.projects.some(
                        (p) => p.project === section.project.id && p.status === 'ok'
                      ) === true
                    }
                  />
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

/** "All projects" first, then one button per project (registry order), with needs-you counts. */
export function ProjectButtons({
  sections,
  selection
}: {
  sections: readonly { project: { id: string; name: string }; needsYouCount: number }[]
  selection: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <SelectorButton
        value={ALL_PROJECTS}
        pressed={selection === ALL_PROJECTS}
        onClick={() => setBotsSelection(ALL_PROJECTS)}
      >
        {t('taskStages.bots.allProjects', 'All projects')}
      </SelectorButton>
      {sections.map((section) => (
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
    </>
  )
}

/** Overview | Detailed switch of the Bots view (remembered per profile). */
export function BotsModeToggle({ mode }: { mode: 'overview' | 'detailed' }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="group"
      data-task-stages-bots-mode={mode}
      aria-label={t('taskStages.overview.mode', 'Overview or detailed lanes')}
      className="flex items-center rounded-md border border-worktree-sidebar-border p-0.5"
    >
      <SelectorButton
        value="overview"
        pressed={mode === 'overview'}
        onClick={() => setBotsMode('overview')}
      >
        {t('taskStages.overview.overview', 'Overview')}
      </SelectorButton>
      <SelectorButton
        value="detailed"
        pressed={mode === 'detailed'}
        onClick={() => setBotsMode('detailed')}
      >
        {t('taskStages.overview.detailed', 'Detailed')}
      </SelectorButton>
    </div>
  )
}
