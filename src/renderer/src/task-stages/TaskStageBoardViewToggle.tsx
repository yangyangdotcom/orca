import React from 'react'
import { Bot, Columns3 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { BoardView } from './bots-board-model'
import { useTaskStagesStore } from './task-stages-store'
import { setBoardView } from './use-board-view'
import './workspace-board-full-width.css'

/** Board header Stages | Bots switch (Borca Bots view); absent while task-stages is off. */
export default function TaskStageBoardViewToggle(): React.JSX.Element | null {
  const t = useTranslate()
  const available = useTaskStagesStore((s) => s.snapshot?.enabled === true && !!s.snapshot.bots)
  const view = useTaskStagesStore((s) => s.boardView)
  if (!available) {
    return null
  }
  const options: { id: BoardView; label: string; hint: string; icon: React.ReactNode }[] = [
    {
      id: 'stages',
      label: t('taskStages.board.viewStages', 'Stages'),
      hint: t('taskStages.board.viewStagesHint', 'Cards by stage: Plan, Build, Review, Done'),
      icon: <Columns3 className="size-3.5" />
    },
    {
      id: 'bots',
      label: t('taskStages.board.viewBots', 'Bots'),
      hint: t('taskStages.board.viewBotsHint', 'One lane per bot, grouped by project'),
      icon: <Bot className="size-3.5" />
    }
  ]
  return (
    <div
      role="group"
      aria-label={t('taskStages.board.view', 'Board view')}
      data-task-stages-view-toggle=""
      className="flex shrink-0 items-center rounded-md border border-worktree-sidebar-border p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          title={option.hint}
          aria-pressed={view === option.id}
          data-task-stages-view={option.id}
          onClick={() => setBoardView(option.id)}
          className={`flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] ${
            view === option.id
              ? 'bg-foreground/10 font-medium text-foreground'
              : 'text-muted-foreground hover:bg-foreground/5'
          }`}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  )
}
