import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { StoreBoardTask } from '#shared/task-stages/task-store/task-store-board'

/**
 * Task-store details on a Bots view card (docs/borca-task-store.md, "Board"). Display only: the
 * store is changed by bots through the task API, never from these components.
 */

function shortDate(ms: number | null): string {
  if (!ms) {
    return ''
  }
  return new Date(ms).toISOString().slice(0, 10)
}

/** Collapsed card: the needs-you question and the unassigned marker. */
export function BorcaTaskSummary({ task }: { task: StoreBoardTask }): React.JSX.Element | null {
  const t = useTranslate()
  if (!task.needsYou && !task.unassigned) {
    return null
  }
  return (
    <span className="block px-2.5 pb-1.5 text-3xs">
      {task.needsYou ? (
        <span
          data-task-store-needs-you=""
          className="line-clamp-2 rounded border border-status-warning-border bg-status-warning-background px-1 py-0.5 text-status-warning-text"
        >
          {t('taskStages.store.needsYou', 'Needs you: {{question}}', {
            question: task.needsYou.question
          })}
        </span>
      ) : null}
      {task.unassigned ? (
        <span data-task-store-unassigned="" className="mt-0.5 block text-muted-foreground">
          {t('taskStages.store.unassigned', 'Unassigned: imported without a bot')}
        </span>
      ) : null}
    </span>
  )
}

/** Expanded card: description, last note, PR links and where the task came from. */
export function BorcaTaskDetails({ task }: { task: StoreBoardTask }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div data-task-store-details={task.id} className="mb-1.5 space-y-1 text-3xs">
      <div className="flex flex-wrap gap-x-2 text-muted-foreground">
        <span>@{task.ownerBot}</span>
        <span>
          {t('taskStages.store.revision', 'rev {{revision}}', { revision: task.revision })}
        </span>
        <span>
          {t('taskStages.store.created', 'since {{date}}', { date: shortDate(task.createdAt) })}
        </span>
        {task.importedFrom && task.importedFrom !== task.id ? (
          <span>{t('taskStages.store.was', 'was {{key}}', { key: task.importedFrom })}</span>
        ) : null}
        {task.pinned ? <span>{t('taskStages.store.pinned', 'pinned')}</span> : null}
      </div>
      {task.description ? (
        <p className="line-clamp-4 whitespace-pre-wrap text-foreground/85">{task.description}</p>
      ) : null}
      {task.lastNote ? (
        <p className="whitespace-pre-wrap rounded bg-foreground/5 px-1 py-0.5 text-foreground/85">
          <span className="text-muted-foreground">
            {t('taskStages.store.lastNote', 'Note {{date}}:', {
              date: shortDate(task.lastNote.at)
            })}{' '}
          </span>
          {task.lastNote.text}
        </p>
      ) : null}
      {task.prs.length > 0 ? (
        <ul className="space-y-0.5">
          {task.prs.map((url) => (
            <li key={url} className="truncate text-foreground/85" title={url}>
              {url}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
