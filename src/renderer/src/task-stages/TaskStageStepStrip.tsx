import React, { useState } from 'react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { ChecklistStep } from '../../../shared/task-stages/task-stages-types'

const MARK: Record<ChecklistStep['state'], string> = { done: '✓', 'in-progress': '◐', todo: '○' }

type TaskStageStepStripProps = {
  steps: ChecklistStep[]
  /** Review cards show only "3/7". */
  countOnly?: boolean
  defaultExpanded?: boolean
}

export function TaskStageStepStrip({
  steps,
  countOnly = false,
  defaultExpanded = false
}: TaskStageStepStripProps): React.JSX.Element {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(defaultExpanded)
  const done = steps.filter((step) => step.state === 'done').length
  const count = t('taskStages.strip.count', '{{done}}/{{total}}', { done, total: steps.length })
  if (countOnly) {
    return (
      <div className="px-2.5 pb-1 pt-0.5 text-3xs tabular-nums text-muted-foreground">
        {t('taskStages.strip.steps', '{{progress}} steps', { progress: count })}
      </div>
    )
  }
  const summary = steps.map((step) => `${MARK[step.state]} ${step.label}`).join('\n')
  return (
    <div className="px-2.5 pb-1.5 pt-1">
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={t('taskStages.strip.toggle', 'Build steps {{progress}}', { progress: count })}
        title={summary}
        className="flex w-full items-center gap-1.5 rounded-sm focus-visible:outline-1 focus-visible:outline-ring"
        onClick={(event) => {
          event.stopPropagation()
          setExpanded((value) => !value)
        }}
      >
        <span className="flex h-1.5 min-w-0 flex-1 gap-0.5">
          {steps.map((step, index) => (
            <span
              // Steps have no ids; a label can repeat, the position cannot.
              key={index}
              className={cn(
                'h-full min-w-0 flex-1 rounded-full',
                step.state === 'done' && 'bg-foreground/70',
                step.state === 'in-progress' &&
                  'bg-[repeating-linear-gradient(135deg,var(--foreground)_0_2px,transparent_2px_4px)] opacity-60',
                step.state === 'todo' && 'bg-foreground/12'
              )}
            />
          ))}
        </span>
        <span className="shrink-0 text-3xs tabular-nums text-muted-foreground">{count}</span>
      </button>
      {expanded ? (
        <ul className="mt-1 space-y-0.5">
          {steps.map((step, index) => (
            <li
              key={index}
              className={cn(
                'flex min-w-0 items-baseline gap-1 text-3xs',
                step.state === 'done' ? 'text-muted-foreground' : 'text-foreground'
              )}
            >
              <span aria-hidden="true" className="shrink-0">
                {MARK[step.state]}
              </span>
              <span className="truncate">{step.label}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
