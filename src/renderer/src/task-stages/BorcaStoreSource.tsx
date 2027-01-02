import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { getIntlLocale } from '@/i18n/i18n'
import type { StoreBoardData } from '../../../shared/task-stages/task-store/task-store-board'

/**
 * Board header note on where the Borca store data comes from (docs/borca-rollout.md):
 * - a satellite shows a read-only mirror of the central store, marked "stale since <time>" while
 *   the central store is unreachable; its write buttons are off;
 * - the central store lists its satellites and when each last reported.
 */

/** Matches the central store's REPORT_FRESH_MS: a satellite silent longer is offline (fallback). */
const MACHINE_FRESH_MS = 30_000

function clock(at: number): string {
  return new Date(at).toLocaleString(getIntlLocale(), {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

export function BorcaStoreSource({
  data,
  now
}: {
  data: StoreBoardData | undefined
  /** The snapshot's time (main publishes a fresh snapshot every poll). */
  now: number
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!data) {
    return null
  }
  const { mirror, machines } = data
  if (mirror) {
    const stale = mirror.staleSince !== null
    return (
      <span
        data-task-stages-store-mirror={stale ? 'stale' : 'live'}
        title={mirror.error ?? undefined}
        className={`rounded px-1.5 py-0.5 text-3xs font-medium ${
          stale
            ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
            : 'bg-foreground/8 text-muted-foreground'
        }`}
      >
        {stale
          ? t(
              'taskStages.store.mirrorStale',
              'Mirror of the central store ({{central}}), read-only · stale since {{since}}',
              { central: mirror.central, since: clock(mirror.staleSince ?? now) }
            )
          : t(
              'taskStages.store.mirrorLive',
              'Mirror of the central store ({{central}}), read-only · synced {{at}}',
              { central: mirror.central, at: mirror.syncedAt ? clock(mirror.syncedAt) : '—' }
            )}
        {mirror.pending > 0
          ? t('taskStages.store.mirrorPending', ' · {{count}} change(s) waiting to send', {
              count: mirror.pending
            })
          : null}
      </span>
    )
  }
  if (!machines || machines.length === 0) {
    return null
  }
  return (
    <span data-task-stages-store-machines="" className="flex flex-wrap items-center gap-1">
      {machines.map((m) => {
        // The central store decides (it republishes when a machine goes silent); the time check
        // only covers data without that field.
        const offline = m.online !== undefined ? !m.online : now - m.lastSeenAt > MACHINE_FRESH_MS
        return (
          <span
            key={m.machine}
            data-task-stages-store-machine={m.machine}
            data-task-stages-store-machine-state={offline ? 'offline' : 'online'}
            className={`rounded px-1.5 py-0.5 text-3xs font-medium ${
              offline
                ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                : 'bg-foreground/8 text-muted-foreground'
            }`}
          >
            {offline
              ? t('taskStages.store.machineOffline', '{{machine}} offline since {{since}}', {
                  machine: m.machine,
                  since: clock(m.lastSeenAt)
                })
              : t('taskStages.store.machineOnline', '{{machine}} ● {{count}} session(s)', {
                  machine: m.machine,
                  count: m.sessions
                })}
          </span>
        )
      })}
    </span>
  )
}
