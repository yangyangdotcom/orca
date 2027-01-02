import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  STAGE_BAR_STEPS,
  friendlyMachine,
  stageBarStep,
  type BotLiveness,
  type OverviewSession
} from '#shared/task-stages/task-stages-bot-overview'
import {
  prChip,
  type PrChipKind,
  type StorePrStatusMap
} from '#shared/task-stages/task-store/task-store-pr-status'
import type { TaskStage } from '#shared/task-stages/task-stages-types'

/**
 * Pieces of the Bots Overview (borca.16), also used by the detailed lanes: the liveness pill,
 * the Plan / Build / Review / Done bar, PR chips with status, and session chips.
 */

const LIVENESS_STYLE: Record<BotLiveness, { pill: string; dot: string }> = {
  'needs-you': {
    pill: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
    dot: 'bg-amber-500'
  },
  blocked: { pill: 'bg-rose-500/15 text-rose-700 dark:text-rose-300', dot: 'bg-rose-500' },
  working: {
    pill: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    dot: 'bg-emerald-500'
  },
  idle: { pill: 'bg-sky-500/12 text-sky-700 dark:text-sky-300', dot: 'bg-sky-500' },
  check: { pill: 'bg-foreground/8 text-foreground/75', dot: 'bg-slate-500' },
  'no-session': {
    pill: 'bg-foreground/6 text-muted-foreground',
    dot: 'border border-current bg-transparent'
  }
}

export function useLivenessLabel(): (liveness: BotLiveness) => string {
  const t = useTranslate()
  return (liveness) => {
    switch (liveness) {
      case 'needs-you':
        return t('taskStages.bots.needsYou', 'Needs you')
      case 'blocked':
        return t('taskStages.overview.blocked', 'Blocked')
      case 'working':
        return t('taskStages.bots.working', 'Working')
      case 'idle':
        return t('taskStages.bots.idle', 'Idle')
      case 'check':
        return t('taskStages.overview.check', 'Check session')
      case 'no-session':
        return t('taskStages.overview.noSession', 'No open session')
    }
  }
}

export function LivenessPill({
  liveness,
  size = 'sm'
}: {
  liveness: BotLiveness
  size?: 'sm' | 'md'
}): React.JSX.Element {
  const label = useLivenessLabel()
  const style = LIVENESS_STYLE[liveness]
  return (
    <span
      data-task-stages-liveness={liveness}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full font-medium ${style.pill} ${
        size === 'md' ? 'px-2 py-0.5 text-[11px]' : 'px-1.5 text-3xs'
      }`}
    >
      <span aria-hidden className={`inline-block size-1.5 rounded-full ${style.dot}`} />
      {label(liveness)}
    </span>
  )
}

function useStepLabel(): (step: (typeof STAGE_BAR_STEPS)[number] | 'needs-you') => string {
  const t = useTranslate()
  return (step) =>
    step === 'plan'
      ? t('taskStages.bots.stagePlan', 'Plan')
      : step === 'build'
        ? t('taskStages.bots.stageBuild', 'Build')
        : step === 'review'
          ? t('taskStages.bots.stageReview', 'Review')
          : step === 'done'
            ? t('taskStages.bots.stageDone', 'Done')
            : t('taskStages.bots.stageNeedsYou', 'Needs you')
}

function segmentClass(index: number, current: number | null, needsYou: boolean): string {
  if (current === null) {
    return needsYou ? 'bg-amber-500/45' : 'bg-foreground/10'
  }
  if (index === current) {
    return needsYou ? 'bg-amber-500' : 'bg-blue-600 dark:bg-blue-400'
  }
  if (index < current) {
    return needsYou ? 'bg-amber-500/40' : 'bg-blue-500/40 dark:bg-blue-400/45'
  }
  return 'bg-foreground/10'
}

/**
 * The recorded stage as four segments (not a completion percentage). A task that needs Ben
 * draws the bar in the needs-you colour; the Needs-you stage alone tints the whole bar.
 */
export function StageBar({
  stage,
  needsYou
}: {
  stage: TaskStage
  needsYou: boolean
}): React.JSX.Element {
  const label = useStepLabel()
  const current = stageBarStep(stage)
  return (
    <div data-task-stages-stage-bar={stage} data-needs-you={needsYou ? 'true' : 'false'}>
      <div className="grid grid-cols-4 gap-1.5">
        {STAGE_BAR_STEPS.map((step, i) => (
          <span key={step} className={`h-1 rounded-full ${segmentClass(i, current, needsYou)}`} />
        ))}
      </div>
      <div className="mt-1 grid grid-cols-4 gap-1.5 text-3xs">
        {STAGE_BAR_STEPS.map((step, i) => (
          <span
            key={step}
            className={
              i === current
                ? `font-semibold ${needsYou ? 'text-amber-800 dark:text-amber-300' : 'text-foreground'}`
                : 'text-muted-foreground'
            }
          >
            {label(step)}
          </span>
        ))}
      </div>
      {current === null ? (
        <div className="mt-0.5 text-3xs font-semibold text-amber-800 dark:text-amber-300">
          {label('needs-you')}
        </div>
      ) : null}
    </div>
  )
}

/** The tiles' small bar: four short segments and the stage word. */
export function MiniStageBar({
  stage,
  needsYou
}: {
  stage: TaskStage
  needsYou: boolean
}): React.JSX.Element {
  const label = useStepLabel()
  const current = stageBarStep(stage)
  return (
    <span data-task-stages-mini-stage={stage} className="inline-flex shrink-0 items-center gap-1.5">
      <span className="inline-flex gap-0.5">
        {STAGE_BAR_STEPS.map((step, i) => (
          <span
            key={step}
            className={`h-1 w-3 rounded-full ${segmentClass(i, current, needsYou)}`}
          />
        ))}
      </span>
      <span className="text-muted-foreground">
        {current === null ? label('needs-you') : label(STAGE_BAR_STEPS[current]!)}
      </span>
    </span>
  )
}

const PR_CHIP_STYLE: Record<PrChipKind, string> = {
  merged: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  open: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  failing: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  pending: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  draft: 'bg-foreground/8 text-muted-foreground',
  closed: 'bg-rose-500/8 text-rose-700/80 line-through dark:text-rose-300/80',
  unknown: 'bg-violet-500/10 text-violet-700 dark:text-violet-300'
}

/** PR chips of a task: "PR #11 · merged" etc., linking to the PR; "#11" without status. */
export function PrChips({
  urls,
  statuses,
  empty = false
}: {
  urls: readonly string[]
  statuses: StorePrStatusMap | undefined
  /** Say "No PR linked" when there is none. */
  empty?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  if (urls.length === 0) {
    return empty ? (
      <span className="text-3xs text-muted-foreground">
        {t('taskStages.overview.noPr', 'No PR linked')}
      </span>
    ) : null
  }
  return (
    <>
      {urls.slice(0, 4).map((url) => {
        const chip = prChip(url, statuses?.[url])
        return (
          <a
            key={url}
            href={url}
            target="_blank"
            rel="noreferrer"
            title={chip.title}
            data-task-stages-pr-chip={chip.kind}
            onClick={(event) => event.stopPropagation()}
            className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-px text-3xs font-semibold no-underline hover:opacity-80 ${PR_CHIP_STYLE[chip.kind]}`}
          >
            {chip.label}
            <span aria-hidden>↗</span>
          </a>
        )
      })}
      {urls.length > 4 ? (
        <span className="text-3xs text-muted-foreground">+{urls.length - 4}</span>
      ) : null}
    </>
  )
}

export function MachineChip({ machine }: { machine: string }): React.JSX.Element {
  return (
    <span
      data-task-stages-overview-machine={machine}
      className="inline-flex shrink-0 items-center rounded border border-worktree-sidebar-border px-1.5 text-3xs text-muted-foreground"
    >
      {friendlyMachine(machine) ?? machine}
    </span>
  )
}

const SESSION_CHIP: Record<OverviewSession['kind'], string> = {
  'needs-you': 'bg-amber-500/15 font-semibold text-amber-800 dark:text-amber-300',
  blocked: 'bg-rose-500/15 font-semibold text-rose-700 dark:text-rose-300',
  working: 'bg-emerald-500/15 font-semibold text-emerald-700 dark:text-emerald-300',
  idle: 'bg-foreground/6 text-muted-foreground',
  unknown: 'bg-foreground/6 text-muted-foreground',
  closed: 'bg-foreground/6 text-muted-foreground'
}

/** "s1 · build · idle" per open session. */
export function SessionChips({
  sessions
}: {
  sessions: readonly OverviewSession[]
}): React.JSX.Element | null {
  if (sessions.length === 0) {
    return null
  }
  return (
    <div data-task-stages-session-chips="" className="flex flex-wrap gap-1">
      {sessions.map((s) => (
        <span
          key={s.id}
          data-task-stages-session-chip={s.state}
          title={s.id}
          className={`rounded border border-worktree-sidebar-border px-1.5 py-px text-3xs ${SESSION_CHIP[s.kind]}`}
        >
          {[s.label, s.role, s.state].filter(Boolean).join(' · ')}
        </span>
      ))}
    </div>
  )
}
