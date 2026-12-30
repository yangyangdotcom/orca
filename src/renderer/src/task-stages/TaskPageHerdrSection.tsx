import React from 'react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { WorkItemMatchInput } from '../../../shared/task-stages/task-stages-work-item-match'
import { HerdrTaskCard } from './HerdrTaskCard'
import { TaskStagePill } from './TaskPageHerdrBadge'
import { useTaskPageHerdrMatch } from './use-task-page-herdr'

/**
 * Live Herdr task for the selected issue or PR: stage, flags and the expanded Herdr card (every
 * tab's state, recent output, Refresh, Build steps, per-tab Jump). Nothing renders without a match.
 */
export function TaskPageHerdrSection({
  item,
  placement = 'sidebar'
}: {
  item: WorkItemMatchInput | null
  /** "page-top" sits above a full-height detail page (GitHub), bounded so the page keeps room. */
  placement?: 'sidebar' | 'page-top'
}): React.JSX.Element | null {
  const t = useTranslate()
  const card = useTaskPageHerdrMatch(item)
  if (!card) {
    return null
  }
  return (
    <section
      data-task-stages-herdr-section={card.key}
      className={cn(
        'rounded-xl border border-border/60 bg-card text-card-foreground shadow-xs',
        placement === 'page-top' &&
          'mx-(--rail-page-gutter) mb-2 max-h-[40%] shrink-0 overflow-y-auto scrollbar-sleek'
      )}
    >
      <div className="flex h-10 min-w-0 items-center gap-1.5 border-b border-border/50 px-4 text-sm font-medium text-muted-foreground">
        <span className="shrink-0">{t('taskStages.taskPage.section', 'Herdr')}</span>
        <span className="ml-auto flex shrink-0 items-center">
          <TaskStagePill stage={card.stage} />
        </span>
      </div>
      <div className="p-3 pb-1">
        {/* Keyed so a different matched task starts from its own most active tab. */}
        <HerdrTaskCard
          key={card.key}
          card={card}
          defaultExpanded
          linearCreate={item?.kind !== 'linear-issue'}
        />
      </div>
    </section>
  )
}
