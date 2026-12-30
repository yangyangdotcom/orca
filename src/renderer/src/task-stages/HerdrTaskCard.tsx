import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { TaskStageCardModel } from './task-stage-card-model'
import { TaskStageFlagBadge } from './TaskStageFlagBadge'
import { TaskStageStepStrip } from './TaskStageStepStrip'

/** Read-only board card for a Herdr task with no Orca worktree: no drag, selection or menu. */
export function HerdrTaskCard({ card }: { card: TaskStageCardModel }): React.JSX.Element {
  const t = useTranslate()
  const showStrip = card.steps !== null && (card.stage === 'build' || card.stage === 'review')
  return (
    <div
      data-task-stages-herdr-card={card.key}
      className="mb-2 rounded-lg border border-dashed border-worktree-sidebar-border bg-background/60"
      title={t('taskStages.herdrCard.hint', 'Herdr task {{key}}: {{reason}}', {
        key: card.key,
        reason: card.reason
      })}
    >
      <div className="flex min-w-0 items-center gap-1.5 px-2.5 pt-1.5">
        <span className="shrink-0 rounded bg-foreground/8 px-1 text-3xs font-medium text-foreground/75">
          {card.game}
        </span>
        <span className="min-w-0 truncate text-[12px] font-medium text-foreground">
          {card.task}
        </span>
        {card.machine !== undefined ? (
          <span
            data-task-stages-machine={card.machine ?? ''}
            className="shrink-0 rounded border border-worktree-sidebar-border px-1 text-3xs text-muted-foreground"
          >
            {card.machine ?? t('taskStages.herdrCard.localMachine', 'local')}
          </span>
        ) : null}
        <span className="ml-auto shrink-0">
          <TaskStageFlagBadge flag={card.flag} override={null} floating={false} />
        </span>
      </div>
      <div className="truncate px-2.5 pb-1.5 pt-0.5 text-3xs text-muted-foreground">
        {t('taskStages.herdrCard.tabs', 'Herdr · {{tabs}}', { tabs: card.tabNames.join(', ') })}
      </div>
      {showStrip ? (
        <div className="-mt-1">
          <TaskStageStepStrip steps={card.steps!} countOnly={card.stage !== 'build'} />
        </div>
      ) : null}
    </div>
  )
}

export function HerdrTaskCardList({ cards }: { cards: TaskStageCardModel[] }): React.JSX.Element {
  return (
    <div data-task-stages-herdr-cards="" className="mt-2">
      {cards.map((card) => (
        <HerdrTaskCard key={card.key} card={card} />
      ))}
    </div>
  )
}
