import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  cardLiveProgress,
  formatElapsed,
  hasLiveProgress
} from '../../../shared/task-stages/task-stages-live-progress'
import type { ChecklistStep, HerdrTabSummary } from '../../../shared/task-stages/task-stages-types'
import { liveStateWord } from '../../../shared/task-stages/sessions/borca-session-tabs'
import { useSecondClock } from './use-second-clock'

/**
 * Borca live board: one compact line under a Herdr card's title, e.g.
 * "Editing src/app.ts · working 3m 05s · turn 12 · 3/7 steps". Steps show here only when the
 * card has no step strip (which already shows them).
 */
export function HerdrCardLiveLine({
  tabs,
  steps,
  showSteps
}: {
  tabs: HerdrTabSummary[]
  steps: ChecklistStep[] | null
  showSteps: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const progress = cardLiveProgress(tabs, steps)
  const now = useSecondClock(progress.since !== null)
  if (!hasLiveProgress(progress, showSteps)) {
    return null
  }
  const stats: { key: string; text: string; title?: string }[] = []
  const state = liveStateWord(tabs, progress)
  if (progress.since !== null) {
    stats.push({
      key: 'data-task-stages-live-elapsed',
      text: `${state ?? ''} ${formatElapsed(now - progress.since)}`.trim(),
      title: t('taskStages.live.sinceHint', '{{tab}} has been {{state}} this long', {
        tab: progress.tab ?? '',
        state: state ?? ''
      })
    })
  }
  if (progress.turns !== null) {
    stats.push({
      key: 'data-task-stages-live-turns',
      text: t('taskStages.live.turn', 'turn {{turns}}', { turns: progress.turns })
    })
  }
  if (showSteps && progress.steps) {
    stats.push({
      key: 'data-task-stages-live-steps',
      text: t('taskStages.live.steps', '{{done}}/{{total}} steps', {
        done: progress.steps.done,
        total: progress.steps.total
      })
    })
  }
  return (
    <span
      data-task-stages-live-line=""
      className="-mt-1 flex min-w-0 items-center gap-1 px-2.5 pb-1.5 text-3xs text-muted-foreground"
    >
      {progress.activity ? (
        <span
          data-task-stages-live-activity=""
          title={progress.activity}
          className="min-w-0 flex-1 truncate text-foreground/80"
        >
          {progress.activity}
        </span>
      ) : (
        <span className="min-w-0 flex-1" />
      )}
      {stats.map((stat, index) => (
        <span
          key={stat.key}
          {...{ [stat.key]: '' }}
          title={stat.title}
          className="shrink-0 tabular-nums"
        >
          {index > 0 ? '· ' : ''}
          {stat.text}
        </span>
      ))}
    </span>
  )
}
