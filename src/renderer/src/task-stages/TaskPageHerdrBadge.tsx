import React, { useState } from 'react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { TaskStage } from '../../../shared/task-stages/task-stages-types'
import type { WorkItemMatchInput } from '../../../shared/task-stages/task-stages-work-item-match'
import { TaskStageFlagBadge } from './TaskStageFlagBadge'
import type { TaskStageCardModel } from './task-stage-card-model'
import { mostActiveHerdrTab } from './task-page-herdr-model'
import { useTaskPageHerdrMatch } from './use-task-page-herdr'

const PILL = 'inline-flex h-4 shrink-0 items-center rounded px-1 text-3xs leading-none'

export const TASK_STAGE_PILL: Record<TaskStage, string> = {
  plan: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  build: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  review: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  'needs-you': 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  done: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
}

export function useTaskStageLabel(): (stage: TaskStage) => string {
  const t = useTranslate()
  return (stage) =>
    stage === 'plan'
      ? t('taskStages.stage.plan', 'Plan')
      : stage === 'build'
        ? t('taskStages.stage.build', 'Build')
        : stage === 'review'
          ? t('taskStages.stage.review', 'Review')
          : stage === 'needs-you'
            ? t('taskStages.stage.needsYou', 'Needs you')
            : t('taskStages.stage.done', 'Done')
}

/** Focuses the card's most active tab in Herdr; returns an error message or null. */
export async function jumpToHerdrCard(card: TaskStageCardModel): Promise<string | null> {
  const tab = mostActiveHerdrTab(card.tabs)
  const api = window.api?.taskStages
  if (!tab || !api) {
    return tab ? 'Herdr is not available' : 'No Herdr tab'
  }
  try {
    const res = await api.focusHerdrTab(tab.terminal)
    return res.ok ? null : (res.error ?? 'Could not jump to Herdr')
  } catch (error) {
    return String(error)
  }
}

export function TaskStagePill({ stage }: { stage: TaskStage }): React.JSX.Element {
  const stageLabel = useTaskStageLabel()
  return (
    <span
      data-task-stages-stage={stage}
      className={cn(PILL, 'font-medium', TASK_STAGE_PILL[stage])}
    >
      {stageLabel(stage)}
    </span>
  )
}

function TaskPageHerdrPills({ card }: { card: TaskStageCardModel }): React.JSX.Element {
  const t = useTranslate()
  const steps = card.steps
  const done = steps?.filter((step) => step.state === 'done').length ?? 0
  return (
    <>
      <TaskStagePill stage={card.stage} />
      <span
        data-task-stages-machine={card.machine ?? ''}
        className={cn(PILL, 'border border-border/60 text-muted-foreground')}
      >
        {card.machine ?? t('taskStages.herdrCard.localMachine', 'local')}
      </span>
      {steps && steps.length > 0 ? (
        <span
          className={cn(PILL, 'bg-foreground/8 tabular-nums text-muted-foreground')}
          title={t('taskStages.strip.toggle', 'Build steps {{progress}}', {
            progress: `${done}/${steps.length}`
          })}
        >
          {t('taskStages.strip.count', '{{done}}/{{total}}', { done, total: steps.length })}
        </span>
      ) : null}
      <TaskStageFlagBadge flag={card.flag} override={null} floating={false} />
    </>
  )
}

/** Inline Herdr status on a Tasks-tab row; renders nothing unless the row matches a live task. */
export function TaskPageHerdrBadge({
  item
}: {
  item: WorkItemMatchInput
}): React.JSX.Element | null {
  const card = useTaskPageHerdrMatch(item)
  return card ? <TaskPageHerdrBadgeView card={card} /> : null
}

export function TaskPageHerdrBadgeView({ card }: { card: TaskStageCardModel }): React.JSX.Element {
  const t = useTranslate()
  const [jumpError, setJumpError] = useState<string | null>(null)
  const tab = mostActiveHerdrTab(card.tabs)
  return (
    <span
      data-task-stages-herdr-badge={card.key}
      className="inline-flex min-w-0 shrink-0 items-center gap-1"
      title={t('taskStages.herdrCard.hint', 'Herdr task {{key}}: {{reason}}', {
        key: card.key,
        reason: card.reason
      })}
    >
      <TaskPageHerdrPills card={card} />
      {tab ? (
        <button
          type="button"
          // Rows are clickable (and board cards draggable); the jump must not select the row.
          onClick={(event) => {
            event.stopPropagation()
            event.preventDefault()
            setJumpError(null)
            void jumpToHerdrCard(card).then(setJumpError)
          }}
          onKeyDown={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          title={
            jumpError
              ? t('taskStages.herdrCard.jumpFailed', 'Jump failed: {{error}}', {
                  error: jumpError
                })
              : t('taskStages.herdrCard.jumpHint', 'Jump to {{tab}} in Herdr', { tab: tab.tab })
          }
          className={cn(
            PILL,
            'cursor-pointer border hover:bg-foreground/8 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
            jumpError
              ? 'border-destructive/50 text-destructive'
              : 'border-border/60 text-foreground'
          )}
        >
          {t('taskStages.herdrCard.jump', 'Jump')}
        </button>
      ) : null}
    </span>
  )
}
