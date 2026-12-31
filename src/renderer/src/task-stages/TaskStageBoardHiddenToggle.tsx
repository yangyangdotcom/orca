import React from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { hiddenCardCount } from './board-hide-finished-model'
import { useTaskStagesStore } from './task-stages-store'
import { setShowHiddenCards } from './use-board-hide-finished'

/** Board header toggle for the "hide finished and idle" filter; absent while task-stages is off. */
export default function TaskStageBoardHiddenToggle(): React.JSX.Element | null {
  const t = useTranslate()
  const enabled = useTaskStagesStore((s) => s.snapshot?.enabled === true)
  const showHidden = useTaskStagesStore((s) => s.showHiddenCards)
  const count = useTaskStagesStore((s) =>
    hiddenCardCount({
      enabled: s.snapshot?.enabled === true,
      hidden: s.hiddenCards,
      hiddenWorktreeCount: s.hiddenWorktreeCount
    })
  )
  // Nothing to reveal and nothing revealed: keep the header quiet.
  if (!enabled || (!showHidden && count === 0)) {
    return null
  }
  const label = showHidden
    ? t('taskStages.board.hideFinished', 'Hide finished')
    : t('taskStages.board.showHidden', 'Show {{count}} hidden', { count })
  const title = showHidden
    ? t(
        'taskStages.board.hideFinishedHint',
        'Hide Done cards and idle Herdr tasks again. Nothing is closed.'
      )
    : t(
        'taskStages.board.showHiddenHint',
        'Done cards and long-idle Herdr tasks are hidden to keep the board tidy. Nothing was closed.'
      )
  return (
    <Button
      variant="ghost"
      size="xs"
      title={title}
      aria-pressed={showHidden}
      data-task-stages-hidden-toggle=""
      onClick={() => setShowHiddenCards(!showHidden)}
    >
      {showHidden ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
      {label}
    </Button>
  )
}
