import { useEffect, useMemo } from 'react'
import type { TaskProvider } from '../../../shared/work-items/task-providers'
import { followTaskStages, useTaskStagesStore } from './task-stages-store'

/**
 * Tasks tab (spec 5.3, docs/borca-rollout.md "Linear"): while the Borca task store is on, the
 * Linear source (its Issues, Projects and Views) is left out of the Tasks tab. Nothing is deleted
 * and no setting is written: turning the store off (taskStore.enabled false) brings it back as it
 * was. Borca tasks and their history are on the Workspace board (Bots view, Live | History).
 */
export function withoutLinearWhileStoreOn(
  providers: readonly TaskProvider[],
  storeOn: boolean
): TaskProvider[] {
  if (!storeOn || !providers.includes('linear')) {
    return [...providers]
  }
  const kept = providers.filter((p) => p !== 'linear')
  return kept.length > 0 ? kept : ['github']
}

/** True while Borca's task store (or a satellite's mirror of it) feeds the board. */
export function useBorcaTaskStoreOn(): boolean {
  useEffect(() => followTaskStages(), [])
  return useTaskStagesStore((s) => Boolean(s.snapshot?.enabled && s.snapshot.taskStore))
}

export function useBorcaVisibleTaskProviders(providers: TaskProvider[]): TaskProvider[] {
  const storeOn = useBorcaTaskStoreOn()
  return useMemo(() => withoutLinearWhileStoreOn(providers, storeOn), [providers, storeOn])
}
