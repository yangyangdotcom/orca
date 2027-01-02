import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  agoText,
  type OverviewBot,
  type OverviewTask
} from '#shared/task-stages/task-stages-bot-overview'
import type { StorePrStatusMap } from '#shared/task-stages/task-store/task-store-pr-status'
import { BotAvatar } from './BotAvatar'
import {
  LivenessPill,
  MachineChip,
  MiniStageBar,
  PrChips,
  SessionChips,
  StageBar
} from './BotsOverviewParts'
import { TaskDetail, shownBotName as shown } from './BotsOverviewAttention'
import type { TaskStageCardModel } from './task-stage-card-model'

/**
 * The Overview's bots (borca.16): a big card per active bot (live status, current task with its
 * stage bar, PR chips, machine, session chips, other open tasks) and a compact tile per other bot
 * (one recent task, mini stage bar, open count; the tile opens the bot's full lane).
 */

type Card = TaskStageCardModel

const CARD_TOP: Record<OverviewBot<Card>['liveness'], string> = {
  'needs-you': 'border-t-amber-500',
  blocked: 'border-t-rose-500',
  working: 'border-t-emerald-500',
  idle: 'border-t-sky-500',
  check: 'border-t-slate-400 dark:border-t-slate-500',
  'no-session': 'border-t-worktree-sidebar-border'
}

function TaskHeadline({
  task,
  onOpen
}: {
  task: OverviewTask<Card>
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const f = task.facts
  return (
    <button
      type="button"
      data-task-stages-overview-task={f.id ?? f.key}
      onClick={onOpen}
      title={t('taskStages.overview.openTask', 'Open the task')}
      className="block w-full cursor-pointer rounded text-left hover:bg-foreground/[0.03]"
    >
      {f.id ? (
        <span className="mr-1.5 font-mono text-[11px] text-muted-foreground">{f.id}</span>
      ) : null}
      <span className="text-[14px] font-semibold leading-snug text-foreground">{f.title}</span>
    </button>
  )
}

export function ActiveBotCard({
  bot,
  now,
  prStatus,
  openKey,
  toggle,
  openLane
}: {
  bot: OverviewBot<Card>
  now: number
  prStatus: StorePrStatusMap | undefined
  openKey: string | null
  toggle: (key: string) => void
  openLane: (bot: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const task = bot.current
  const f = task?.facts ?? null
  const machines = [...new Set(bot.sessions.map((s) => s.machine).filter((m): m is string => !!m))]
  const other = bot.others[0]
  return (
    <article
      data-task-stages-active-bot={bot.id}
      data-liveness={bot.liveness}
      className={`flex min-w-0 flex-col gap-2.5 rounded-xl border border-t-[3px] border-worktree-sidebar-border bg-background px-4 pb-3.5 pt-3 ${CARD_TOP[bot.liveness]}`}
    >
      <header className="flex min-w-0 items-center gap-2.5">
        <BotAvatar look={bot.avatar} />
        <button
          type="button"
          onClick={() => openLane(bot.id)}
          title={t('taskStages.overview.openLane', 'Open the full lane')}
          className="min-w-0 flex-1 cursor-pointer text-left"
        >
          <span className="block truncate text-[13px] font-semibold text-foreground">
            {shown(bot.name)}
          </span>
          <span className="block truncate text-3xs text-muted-foreground">{bot.projectName}</span>
        </button>
        <LivenessPill liveness={bot.liveness} size="md" />
      </header>
      {task && f ? (
        <>
          <TaskHeadline task={task} onOpen={() => toggle(`c:${task.card.key}`)} />
          {f.question ? (
            <p className="line-clamp-3 whitespace-pre-wrap rounded border border-amber-500/40 bg-amber-500/8 px-2 py-1 text-[11px] text-amber-900 dark:text-amber-100">
              {f.question}
            </p>
          ) : null}
          <StageBar stage={f.stage} needsYou={f.needsYou || bot.liveness === 'needs-you'} />
          <div className="flex flex-wrap items-center gap-1.5 text-3xs text-muted-foreground">
            <PrChips urls={f.prs} statuses={prStatus} empty />
            {machines.map((m) => (
              <MachineChip key={m} machine={m} />
            ))}
            {bot.sessions.length > 0 ? (
              <span>
                {t('taskStages.overview.openSessions', '{{count}} open sessions', {
                  count: bot.sessions.length,
                  defaultValue_one: '{{count}} open session'
                })}
              </span>
            ) : null}
            {bot.updatedAt !== null ? (
              <span>
                ·{' '}
                {t('taskStages.overview.updated', 'updated {{ago}}', {
                  ago: agoText(now, bot.updatedAt)
                })}
              </span>
            ) : null}
          </div>
          <SessionChips
            sessions={f.sessions.length === bot.sessions.length ? f.sessions : bot.sessions}
          />
          {bot.others.length === 1 && other ? (
            <button
              type="button"
              onClick={() => toggle(`c:${other.card.key}`)}
              className="cursor-pointer truncate text-left text-3xs text-muted-foreground hover:text-foreground"
            >
              {t('taskStages.overview.alsoOpen', 'Also open:')}{' '}
              {other.facts.id ? (
                <span className="font-semibold text-foreground/80">{other.facts.id}</span>
              ) : null}{' '}
              {other.facts.title}
            </button>
          ) : bot.others.length > 1 ? (
            <button
              type="button"
              data-task-stages-other-open={bot.others.length}
              onClick={() => openLane(bot.id)}
              className="cursor-pointer text-left text-3xs text-muted-foreground hover:text-foreground"
            >
              {t('taskStages.overview.otherOpen', '+{{count}} other open ›', {
                count: bot.others.length
              })}
            </button>
          ) : null}
          {[task, ...bot.others].map((x) =>
            openKey === `c:${x.card.key}` ? <TaskDetail key={x.card.key} card={x.card} /> : null
          )}
        </>
      ) : (
        <p className="text-3xs text-muted-foreground">
          {t('taskStages.bots.noOpenTask', 'No task right now')}
        </p>
      )}
    </article>
  )
}

export function BotTile({
  bot,
  now,
  onOpen
}: {
  bot: OverviewBot<Card>
  now: number
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const f = bot.current?.facts ?? null
  return (
    <button
      type="button"
      data-task-stages-bot-tile={bot.id}
      data-liveness={bot.liveness}
      onClick={onOpen}
      title={t('taskStages.overview.openLaneOf', "Open {{bot}}'s full lane", {
        bot: shown(bot.name)
      })}
      className="flex min-w-0 cursor-pointer items-start gap-2.5 rounded-xl border border-worktree-sidebar-border bg-background px-3 py-2.5 text-left hover:bg-foreground/[0.03]"
    >
      <span className="mt-1.5">
        <BotAvatar look={bot.avatar} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground">
            {shown(bot.name)}
          </span>
          <LivenessPill liveness={bot.liveness} />
        </span>
        {f ? (
          <span className="mt-0.5 block truncate text-[11px] text-foreground">
            {f.id ? <span className="mr-1 font-mono text-muted-foreground">{f.id}</span> : null}
            {f.title}
          </span>
        ) : (
          <span className="mt-0.5 block text-[11px] text-muted-foreground">
            {t('taskStages.overview.noOpenTask', 'No open task')}
          </span>
        )}
        <span className="mt-1 flex min-w-0 items-center gap-1.5 text-3xs text-muted-foreground">
          {f ? <MiniStageBar stage={f.stage} needsYou={f.needsYou} /> : null}
          {f?.updatedAt ? <span>· {agoText(now, f.updatedAt)}</span> : null}
          <span className="ml-auto shrink-0" data-task-stages-tile-count={bot.openCount}>
            {bot.openCount > 0
              ? t('taskStages.overview.openCount', '{{count}} open', { count: bot.openCount })
              : ''}
            {bot.unassignedCount > 0
              ? t('taskStages.overview.unassignedCount', ' ({{count}} unassigned)', {
                  count: bot.unassignedCount
                })
              : ''}{' '}
            ›
          </span>
        </span>
      </span>
    </button>
  )
}
