import React from 'react'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { TaskFlag, TaskStage } from '../../../shared/task-stages/task-stages-types'

type TaskStageFlagBadgeProps = {
  flag: TaskFlag
  override: TaskStage | null
  onFollowAutomatic?: () => void
  /** Board cards float it over the top edge; inline lists keep it in flow. */
  floating?: boolean
}

export function TaskStageFlagBadge({
  flag,
  override,
  onFollowAutomatic,
  floating = true
}: TaskStageFlagBadgeProps): React.JSX.Element | null {
  const t = useTranslate()
  if (!flag && !override) {
    return null
  }
  const flagLabel =
    flag?.kind === 'permission'
      ? flag.trust
        ? t('taskStages.flag.trust', 'Trust folder?')
        : t('taskStages.flag.permission', 'Needs permission')
      : flag?.kind === 'stalled'
        ? t('taskStages.flag.stalled', 'Stalled {{minutes}}m', { minutes: flag.minutes ?? 0 })
        : flag?.kind === 'offline'
          ? t('taskStages.flag.offline', 'Desktop offline')
          : null
  const followLabel = t(
    'taskStages.override.follow',
    'Stage set by hand. Click to follow the automatic stage.'
  )
  return (
    <div
      className={cn(
        'flex items-center gap-1',
        floating && 'pointer-events-none absolute -top-2 right-7 z-10'
      )}
    >
      {override && onFollowAutomatic ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={followLabel}
              className="pointer-events-auto h-4 rounded-full border border-border bg-background px-1.5 text-3xs leading-none text-muted-foreground hover:text-foreground focus-visible:outline-1 focus-visible:outline-ring"
              onClick={(event) => {
                event.stopPropagation()
                onFollowAutomatic()
              }}
            >
              {t('taskStages.override.manual', 'Manual')}
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={6}>
            {followLabel}
          </TooltipContent>
        </Tooltip>
      ) : null}
      {flagLabel ? (
        <Badge
          variant="outline"
          role="status"
          className={cn(
            'h-4 px-1.5 py-0 text-3xs leading-none',
            flag?.kind === 'offline'
              ? 'border-border bg-muted text-muted-foreground'
              : 'border-destructive/40 bg-background text-destructive'
          )}
        >
          {flagLabel}
        </Badge>
      ) : null}
    </div>
  )
}
