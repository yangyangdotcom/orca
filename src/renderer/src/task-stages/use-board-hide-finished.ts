import { useEffect, useMemo } from 'react'
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { Worktree } from '../../../shared/worktree/types'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import {
  composeWorktreeHostIdentity,
  getWorktreeHostIdentity
} from '../../../shared/worktree/host-qualified-identity'
import { filterBoardVisibleIds, readShowHidden, writeShowHidden } from './board-hide-finished-model'
import { useTaskStagesStore } from './task-stages-store'

const NO_IDS: readonly string[] = []

function profileStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** Loads the show-all toggle for the active Orca profile; switching profiles reloads it. */
export function useShowHiddenCardsPreference(): void {
  const profileId = useAppStoreKey('activeOrcaProfileId')
  useEffect(() => {
    useTaskStagesStore.setState({ showHiddenCards: readShowHidden(profileStorage(), profileId) })
  }, [profileId])
}

export function setShowHiddenCards(showHidden: boolean): void {
  useTaskStagesStore.setState({ showHiddenCards: showHidden })
  writeShowHidden(profileStorage(), useAppStore.getState().activeOrcaProfileId, showHidden)
}

/**
 * Board hook-in (use-workspace-kanban-board-projection.ts): removes hidden worktree cards from the
 * upstream visible set, so they leave lanes, drag groups and selection exactly like cards the
 * sidebar filters hide. The active worktree always stays. Inert while task-stages is off.
 */
export function useTaskStageBoardVisibleIds(
  visibleIds: ReadonlySet<string>,
  board: {
    allWorktrees: readonly Worktree[]
    activeWorktreeId: string | null
    activeWorkspaceExecutionHostId: ExecutionHostId | null
  }
): ReadonlySet<string> {
  const hiddenWorktreeIds = useTaskStagesStore((s) =>
    s.snapshot?.enabled ? s.hiddenCards.worktreeIds : NO_IDS
  )
  const showHidden = useTaskStagesStore((s) => s.showHiddenCards)
  const { allWorktrees, activeWorktreeId, activeWorkspaceExecutionHostId } = board
  const hiddenIdentities = useMemo(() => {
    if (hiddenWorktreeIds.length === 0) {
      return new Set<string>()
    }
    const ids = new Set(hiddenWorktreeIds)
    return new Set(allWorktrees.filter((w) => ids.has(w.id)).map(getWorktreeHostIdentity))
  }, [allWorktrees, hiddenWorktreeIds])
  const keepIdentity = activeWorktreeId
    ? composeWorktreeHostIdentity(activeWorkspaceExecutionHostId ?? undefined, activeWorktreeId)
    : null
  const result = useMemo(
    () => filterBoardVisibleIds({ visibleIds, hiddenIdentities, keepIdentity }),
    [hiddenIdentities, keepIdentity, visibleIds]
  )
  useEffect(() => {
    if (useTaskStagesStore.getState().hiddenWorktreeCount !== result.hiddenCount) {
      useTaskStagesStore.setState({ hiddenWorktreeCount: result.hiddenCount })
    }
  }, [result.hiddenCount])
  return showHidden ? visibleIds : result.visibleIds
}
