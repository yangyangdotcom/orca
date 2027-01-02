import React, { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { splitTaskKey } from '#shared/task-stages/task-stages-bot-board'
import { cardLiveProgress, formatElapsed } from '#shared/task-stages/task-stages-live-progress'
import { liveStateWord } from '#shared/task-stages/sessions/borca-session-tabs'
import type { TaskStage } from '#shared/task-stages/task-stages-types'
import { HerdrTaskCard } from './HerdrTaskCard'
import { TaskStageFlagBadge } from './TaskStageFlagBadge'
import type { TaskStageCardModel } from './task-stage-card-model'
import { useSecondClock } from './use-second-clock'

/**
 * A compact one-line task row (Bots view "other tasks", and tab-less store tasks in the Stages
 * view): key chip, title, stage, live state. Click opens the full card in place.
 */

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

export function Since({ since }: { since: number | null }): React.JSX.Element | null {
  const now = useSecondClock(since !== null)
  if (since === null) {
    return null
  }
  return <span className="tabular-nums">{formatElapsed(now - since)}</span>
}

/** A lane's non-current task: one line; click to open the full Herdr card in place. */
export function BotTaskRow({ card }: { card: TaskStageCardModel }): React.JSX.Element {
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
          {liveStateWord(card.tabs, progress)} <Since since={progress.since} />
        </span>
      ) : null}
      {card.flag ? <TaskStageFlagBadge flag={card.flag} override={null} floating={false} /> : null}
    </button>
  )
}
