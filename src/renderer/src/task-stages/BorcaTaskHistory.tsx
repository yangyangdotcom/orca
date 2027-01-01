import React, { useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  searchStoreHistory,
  type StoreHistoryEntry
} from '#shared/task-stages/task-store/task-store-board'

/** Rows shown at once; the search narrows the rest. */
const MAX_ROWS = 300

function shortDate(ms: number | null): string {
  return ms ? new Date(ms).toISOString().slice(0, 10) : ''
}

/**
 * Bots view History (spec 3.2): the done and cancelled store tasks of one project, newest first.
 * The search matches the id, the old Linear key, aliases, title, summary and bot. Read-only.
 */
export function BorcaTaskHistory({
  entries,
  projectName
}: {
  entries: readonly StoreHistoryEntry[]
  projectName: string
}): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const found = useMemo(() => searchStoreHistory(entries, query), [entries, query])
  const shown = found.slice(0, MAX_ROWS)
  return (
    <div data-task-store-history="" className="flex h-full min-h-0 flex-col gap-2">
      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        aria-label={t('taskStages.store.historySearch', 'Search history')}
        placeholder={t(
          'taskStages.store.historySearchHint',
          'Search id, old Linear key, title, bot or summary'
        )}
        className="w-full max-w-md rounded-md border border-worktree-sidebar-border bg-background px-2 py-1 text-[12px]"
      />
      <p className="text-3xs text-muted-foreground">
        {t(
          'taskStages.store.historyCount',
          '{{shown}} of {{total}} finished tasks in {{project}}',
          {
            shown: found.length,
            total: entries.length,
            project: projectName
          }
        )}
      </p>
      <ul className="scrollbar-sleek min-h-0 flex-1 space-y-1 overflow-y-auto">
        {shown.map((entry) => (
          <li
            key={entry.id}
            data-task-store-history-row={entry.id}
            className="rounded-md border border-dashed border-worktree-sidebar-border px-2 py-1 text-3xs"
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded bg-foreground/8 px-1 font-medium text-foreground/75">
                {entry.id}
              </span>
              <span className="min-w-0 flex-1 truncate text-[11px] text-foreground">
                {entry.title}
              </span>
              <span
                className={`shrink-0 rounded px-1 ${
                  entry.state === 'cancelled'
                    ? 'bg-foreground/8 text-muted-foreground'
                    : 'bg-status-success-background text-status-success'
                }`}
              >
                {entry.state === 'cancelled'
                  ? t('taskStages.store.cancelled', 'Cancelled')
                  : t('taskStages.store.done', 'Done')}
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap gap-x-2 text-muted-foreground">
              <span>@{entry.ownerBot}</span>
              {entry.closedAt ? <span>{shortDate(entry.closedAt)}</span> : null}
              {entry.importedFrom && entry.importedFrom !== entry.id ? (
                <span>{t('taskStages.store.was', 'was {{key}}', { key: entry.importedFrom })}</span>
              ) : entry.importedFrom ? (
                <span>{t('taskStages.store.fromLinear', 'from Linear')}</span>
              ) : null}
              {entry.prs.length > 0 ? (
                <span>
                  {t('taskStages.store.prCount', '{{count}} PR', { count: entry.prs.length })}
                </span>
              ) : null}
            </div>
            {entry.summary ? (
              <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-foreground/85">
                {entry.summary}
              </p>
            ) : null}
          </li>
        ))}
        {found.length === 0 ? (
          <li className="px-0.5 text-3xs text-muted-foreground">
            {query
              ? t('taskStages.store.historyNoMatch', 'No finished task matches.')
              : t('taskStages.store.historyEmpty', 'No finished tasks yet.')}
          </li>
        ) : null}
      </ul>
    </div>
  )
}
