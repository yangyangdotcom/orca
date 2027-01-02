import React, { useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  ALL_PROJECTS,
  UNASSIGNED_LANE_ID,
  normalizeBotSelection,
  selectBotBoard,
  type BotLane
} from '#shared/task-stages/task-stages-bot-board'
import {
  buildBotOverview,
  friendlyMachine,
  searchOverview,
  type BotOverview
} from '#shared/task-stages/task-stages-bot-overview'
import { BotAvatar } from './BotAvatar'
import { BorcaStoreSource } from './BorcaStoreSource'
import { BotTaskRow } from './BotTaskRow'
import { NeedsYouBox, SummaryStrip, shownBotName as shown } from './BotsOverviewAttention'
import { ActiveBotCard, BotTile } from './BotsOverviewCards'
import { BotLaneColumn, BotsModeToggle, ProjectButtons } from './TaskStageBotsBoard'
import { desktopTaskFacts } from './bots-overview-model'
import type { TaskStageCardModel } from './task-stage-card-model'
import { useTaskStagesStore } from './task-stages-store'
import { useDesktopBotBoard } from './use-desktop-bot-board'

/**
 * Borca Bots view, Overview mode (borca.16, "Attention first"): a summary strip, everything that
 * needs Ben across the selected projects, the bots with an open session as big cards, and every
 * other bot as a compact tile with one recent task. Nothing is lost: a tile opens that bot's full
 * lane, a task opens its usual card (Reply, Jump, Mark done, Assign, Start session), search finds
 * every open task, and the Detailed switch brings back the lanes.
 */

type Card = TaskStageCardModel
type Overview = BotOverview<Card>

function LaneFocus({
  lane,
  canCreate,
  onBack
}: {
  lane: BotLane<Card>
  canCreate: boolean
  onBack: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div data-task-stages-lane-focus={lane.id} className="flex flex-col gap-2">
      <button
        type="button"
        data-task-stages-lane-back=""
        onClick={onBack}
        className="w-fit cursor-pointer rounded border border-worktree-sidebar-border px-2 py-0.5 text-3xs text-foreground hover:bg-foreground/5"
      >
        {t('taskStages.overview.back', '← Back to overview')}
      </button>
      <BotLaneColumn lane={lane} fill={false} canCreate={canCreate} wide />
    </div>
  )
}

function SearchResults({
  overview,
  query
}: {
  overview: Overview
  query: string
}): React.JSX.Element {
  const t = useTranslate()
  const results = searchOverview(overview, query)
  return (
    <section data-task-stages-search-results={results.length}>
      <h3 className="mb-2 text-[13px] font-semibold text-foreground">
        {t('taskStages.overview.searchCount', '{{count}} open tasks match “{{query}}”', {
          count: results.length,
          query: query.trim()
        })}
      </h3>
      {results.length === 0 ? (
        <p className="text-3xs text-muted-foreground">
          {t(
            'taskStages.overview.searchNone',
            'No open task matches. Finished tasks are in History (Detailed view).'
          )}
        </p>
      ) : (
        <div className="flex max-w-[900px] flex-col">
          {results.slice(0, 200).map(({ bot, task }) => (
            <div key={task.card.key} className="flex min-w-0 items-start gap-2">
              <span className="mt-1 flex w-[160px] shrink-0 items-center gap-1.5 truncate text-3xs text-muted-foreground">
                <BotAvatar look={bot.avatar} />
                <span className="truncate">{shown(bot.name)}</span>
              </span>
              <div className="min-w-0 flex-1">
                <BotTaskRow card={task.card} />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function Legend(): React.JSX.Element {
  const t = useTranslate()
  const dot = (cls: string) => (
    <span aria-hidden className={`mr-1 inline-block size-1.5 rounded-full ${cls}`} />
  )
  return (
    <span className="flex flex-wrap items-center gap-3 text-3xs text-muted-foreground">
      <span>
        {dot('bg-emerald-500')}
        {t('taskStages.bots.working', 'Working')}
      </span>
      <span>
        {dot('bg-amber-500')}
        {t('taskStages.bots.needsYou', 'Needs you')}
      </span>
      <span>
        {dot('bg-rose-500')}
        {t('taskStages.overview.blocked', 'Blocked')}
      </span>
      <span>
        {dot('bg-slate-500')}
        {t('taskStages.overview.unknownState', 'Unknown')}
      </span>
      <span>
        {dot('border border-current')}
        {t('taskStages.overview.hollow', 'no open session')}
      </span>
    </span>
  )
}

export function TaskStageBotsOverview(): React.JSX.Element | null {
  const t = useTranslate()
  const merged = useDesktopBotBoard()
  const remembered = useTaskStagesStore((s) => s.botsSelection)
  const taskStore = useTaskStagesStore((s) => s.snapshot?.taskStore)
  const generatedAt = useTaskStagesStore((s) => s.snapshot?.generatedAt ?? 0)
  const [query, setQuery] = useState('')
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [lane, setLane] = useState<string | null>(null)
  const bots = merged?.bots ?? null
  const selection = bots ? normalizeBotSelection(remembered, bots.projects) : ALL_PROJECTS
  const localMachine = bots?.localMachine ?? null
  // The snapshot's time: main publishes a fresh snapshot every poll ("updated 3m ago" follows it).
  const now = generatedAt
  const overview = useMemo(
    () =>
      merged
        ? buildBotOverview(
            merged.board,
            selection,
            (card) => desktopTaskFacts(card, localMachine),
            now
          )
        : null,
    [merged, selection, localMachine, now]
  )
  if (!merged || !bots || !overview) {
    return null
  }
  const toggle = (key: string): void => setOpenKey((k) => (k === key ? null : key))
  const view = selectBotBoard(merged.board, selection)
  const focused =
    lane === null
      ? null
      : lane === UNASSIGNED_LANE_ID
        ? merged.board.unassigned
        : (merged.board.sections.flatMap((s) => s.lanes).find((l) => l.id === lane) ?? null)
  const canCreate = (project: string | null): boolean =>
    !!project &&
    !taskStore?.mirror &&
    taskStore?.projects.some((p) => p.project === project && p.status === 'ok') === true
  const sections = merged.board.sections
  return (
    <div
      data-task-stages-bots-board={selection}
      data-task-stages-bots-overview=""
      className="scrollbar-sleek flex h-full min-h-0 flex-col gap-3 overflow-y-auto pr-1"
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label={t('taskStages.bots.projects', 'Project')}
          className="flex items-center rounded-md border border-worktree-sidebar-border p-0.5"
        >
          <ProjectButtons sections={sections} selection={selection} />
        </div>
        <BotsModeToggle mode="overview" />
        <input
          type="search"
          data-task-stages-overview-search=""
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setLane(null)
          }}
          placeholder={t('taskStages.overview.search', 'Search tasks or bots…')}
          className="h-6 w-[220px] rounded-md border border-worktree-sidebar-border bg-background px-2 text-[11px] text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
        {taskStore && !taskStore.mirror ? <BorcaStoreSource data={taskStore} now={now} /> : null}
        <span className="ml-auto">
          {taskStore?.mirror ? (
            <BorcaStoreSource data={taskStore} now={now} layout="stacked" />
          ) : (
            <span className="text-3xs text-muted-foreground" title={bots.localMachineSource}>
              {bots.localMachineSource === 'unknown'
                ? t(
                    'taskStages.bots.localUnknown',
                    'This computer: unknown (set bots.localMachine)'
                  )
                : t('taskStages.overview.thisComputer', 'This computer: {{machine}}', {
                    machine: friendlyMachine(bots.localMachine) ?? ''
                  })}
            </span>
          )}
        </span>
      </div>
      <div className="flex justify-end">
        <Legend />
      </div>
      <SummaryStrip overview={overview} />
      <NeedsYouBox overview={overview} now={now} openKey={openKey} toggle={toggle} />
      {query.trim() ? (
        <SearchResults overview={overview} query={query} />
      ) : focused ? (
        <LaneFocus
          lane={focused}
          canCreate={canCreate(focused.project)}
          onBack={() => setLane(null)}
        />
      ) : (
        <>
          {overview.active.length > 0 ? (
            <section data-task-stages-active-bots={overview.active.length}>
              <h3 className="mb-2 flex items-center gap-2 text-[14px] font-semibold text-foreground">
                {t('taskStages.overview.activeBots', 'Active bots')}
                <span className="rounded bg-foreground/8 px-1.5 text-3xs font-medium text-muted-foreground">
                  {overview.active.length}
                </span>
              </h3>
              <div className="grid grid-cols-2 gap-3">
                {overview.active.map((bot) => (
                  <ActiveBotCard
                    key={bot.id}
                    bot={bot}
                    now={now}
                    prStatus={taskStore?.prStatus}
                    openKey={openKey}
                    toggle={toggle}
                    openLane={setLane}
                  />
                ))}
              </div>
            </section>
          ) : null}
          {overview.others.length > 0 ? (
            <section data-task-stages-other-bots={overview.others.length}>
              <h3 className="mb-2 flex items-center gap-2 text-[14px] font-semibold text-foreground">
                {overview.active.length > 0
                  ? t('taskStages.overview.otherBots', 'Other bots')
                  : t('taskStages.overview.bots', 'Bots')}
                <span className="rounded bg-foreground/8 px-1.5 text-3xs font-medium text-muted-foreground">
                  {overview.others.length}
                </span>
                <span className="text-3xs font-normal text-muted-foreground">
                  {t(
                    'taskStages.overview.otherHint',
                    'One recent task per bot; older tasks stay collapsed'
                  )}
                </span>
              </h3>
              <div className="grid grid-cols-3 gap-2.5">
                {overview.others.map((bot) => (
                  <BotTile key={bot.id} bot={bot} now={now} onOpen={() => setLane(bot.id)} />
                ))}
              </div>
            </section>
          ) : null}
          {view.sections.length === 0 && !view.unassigned ? (
            <p className="text-3xs text-muted-foreground">
              {t('taskStages.overview.noBots', 'No bots in this project.')}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-between gap-2 pb-2 text-3xs text-muted-foreground">
            <span>
              {t(
                'taskStages.overview.footBar',
                'The bar shows the recorded stage, not completion percentage. A bot with no open Borca session may still be active in its own Herdr tab.'
              )}
            </span>
            <span>
              {t(
                'taskStages.overview.footSearch',
                'Search finds every open task, including collapsed ones.'
              )}
            </span>
          </div>
        </>
      )}
    </div>
  )
}
