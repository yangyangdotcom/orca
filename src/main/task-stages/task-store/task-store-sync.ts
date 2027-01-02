import type { StoreBoardData } from '#shared/task-stages/task-store/task-store-board'
import { withStoreRoster } from '#shared/task-stages/task-store/task-store-roster'
import type { LinearImportOptions } from '#shared/task-stages/task-store/task-store-linear-import'
import type { TaskStagesSnapshot } from '#shared/task-stages/task-stages-types'
import { snapshotBots, type TaskStagesConfig } from '../task-stages-config'
import type { TaskStoreSyncInput } from './task-store-controller'

/**
 * The controller's input after a config reload. null (task-stages off or the service stopping)
 * closes the store. Import options come from the same config and the latest board snapshot, so
 * an import can give imported issues the bot whose Herdr tab already carries their key.
 */
export function taskStoreSyncInput(
  config: TaskStagesConfig | null,
  latest: () => TaskStagesSnapshot | null,
  hostname?: () => string
): TaskStoreSyncInput | null {
  if (!config?.enabled) {
    return null
  }
  const bots = snapshotBots(config, hostname)
  const importOptions = (): LinearImportOptions => {
    const snapshot = latest()
    return {
      workItemLinks: config.herdr.workItemLinks,
      localMachine: bots.localMachine,
      tabs: (snapshot?.tasks ?? [])
        .filter((t) => t.source === 'herdr')
        .flatMap((t) =>
          t.sessions.map((s) => ({ machine: t.machine ?? null, space: t.game, tab: s.name }))
        )
    }
  }
  return {
    config: config.taskStore,
    bots,
    importOptions,
    machine: config.sessions.machine ?? bots.localMachine
  }
}

/**
 * The snapshot with the store's board data (or without it while the store is off). Projects and
 * bots that only the store's registries know (added with `orca borca-task admin add-bot`) join
 * the snapshot's bots, so both boards give them lanes (task-store-roster.ts).
 */
export function withTaskStore(
  snapshot: TaskStagesSnapshot,
  data: StoreBoardData | undefined
): TaskStagesSnapshot {
  const { taskStore: _previous, ...rest } = snapshot
  if (!snapshot.enabled || !data) {
    return rest
  }
  return {
    ...rest,
    ...(rest.bots ? { bots: withStoreRoster(rest.bots, data) } : {}),
    taskStore: data
  }
}
