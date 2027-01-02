import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { getIntlLocale } from '@/i18n/i18n'
import { friendlyMachine } from '#shared/task-stages/task-stages-bot-overview'
import type { StoreBoardData } from '../../../shared/task-stages/task-store/task-store-board'

/**
 * Board header note on where the Borca store data comes from (docs/borca-rollout.md), in
 * friendly words (borca.16: no store URL in the header; it stays in the tooltip):
 * - a satellite: "MacBook · mirror synced 19:07" / "Read-only view of the central store", amber
 *   "mirror from 18:40 · central store unreachable" while the central store is away;
 * - the central store: its satellites, "MacBook online · 1 session" or "Mac mini offline since …".
 */

/** Matches the central store's REPORT_FRESH_MS: a satellite silent longer is offline (fallback). */
const MACHINE_FRESH_MS = 30_000

/** "19:07" today, "Jan 2, 19:07" on another day. */
export function boardClock(at: number, now: number): string {
  const date = new Date(at)
  const time = date.toLocaleTimeString(getIntlLocale(), {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  })
  if (new Date(now).toDateString() === date.toDateString()) {
    return time
  }
  return `${date.toLocaleDateString(getIntlLocale(), { month: 'short', day: 'numeric' })}, ${time}`
}

export function BorcaStoreSource({
  data,
  now,
  layout = 'inline'
}: {
  data: StoreBoardData | undefined
  /** The snapshot's time (main publishes a fresh snapshot every poll). */
  now: number
  /** `stacked`: the mirror note as two right-aligned lines (Overview header). */
  layout?: 'inline' | 'stacked'
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!data) {
    return null
  }
  const { mirror, machines } = data
  if (mirror) {
    const stale = mirror.staleSince !== null
    const machine = friendlyMachine(mirror.machine) ?? mirror.machine
    const first = stale
      ? mirror.syncedAt
        ? t(
            'taskStages.store.mirrorStaleFriendly',
            '{{machine}} · mirror from {{at}} · central store unreachable since {{since}}',
            {
              machine,
              at: boardClock(mirror.syncedAt, now),
              since: boardClock(mirror.staleSince ?? now, now)
            }
          )
        : t(
            'taskStages.store.mirrorNeverFriendly',
            '{{machine}} · central store unreachable since {{since}}, no mirror yet',
            { machine, since: boardClock(mirror.staleSince ?? now, now) }
          )
      : mirror.syncedAt
        ? t('taskStages.store.mirrorLiveFriendly', '{{machine}} · mirror synced {{at}}', {
            machine,
            at: boardClock(mirror.syncedAt, now)
          })
        : t('taskStages.store.mirrorWaiting', '{{machine}} · waiting for the first mirror', {
            machine
          })
    const pending =
      mirror.pending > 0
        ? t('taskStages.store.mirrorPendingFriendly', '{{count}} change(s) waiting to send', {
            count: mirror.pending
          })
        : null
    const second = t('taskStages.store.mirrorReadOnly', 'Read-only view of the central store')
    const title = [
      t('taskStages.store.mirrorTitle', 'Central store: {{central}}', { central: mirror.central }),
      mirror.error
    ]
      .filter(Boolean)
      .join('\n')
    return (
      <span
        data-task-stages-store-mirror={stale ? 'stale' : 'live'}
        title={title}
        className={
          layout === 'stacked'
            ? `flex flex-col items-end text-right text-3xs leading-snug ${
                stale ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground'
              }`
            : `rounded px-1.5 py-0.5 text-3xs font-medium ${
                stale
                  ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                  : 'bg-foreground/8 text-muted-foreground'
              }`
        }
      >
        {layout === 'stacked' ? (
          <>
            <span>{[first, pending].filter(Boolean).join(' · ')}</span>
            <span>{second}</span>
          </>
        ) : (
          [first, second.toLowerCase(), pending].filter(Boolean).join(' · ')
        )}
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
        const machine = friendlyMachine(m.machine) ?? m.machine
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
              ? t(
                  'taskStages.store.machineOfflineFriendly',
                  '{{machine}} offline since {{since}}',
                  {
                    machine,
                    since: boardClock(m.lastSeenAt, now)
                  }
                )
              : t(
                  'taskStages.store.machineOnlineFriendly',
                  '{{machine}} online · {{count}} session(s)',
                  {
                    machine,
                    count: m.sessions
                  }
                )}
          </span>
        )
      })}
    </span>
  )
}
