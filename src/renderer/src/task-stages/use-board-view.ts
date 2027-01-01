import { useEffect } from 'react'
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  readBoardView,
  readBotsProject,
  writeBoardView,
  writeBotsProject,
  type BoardView
} from './bots-board-model'
import { useTaskStagesStore } from './task-stages-store'

function profileStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** Loads the Stages | Bots choice and the Bots project filter for the active Orca profile. */
export function useBoardViewPreference(): void {
  const profileId = useAppStoreKey('activeOrcaProfileId')
  useEffect(() => {
    const storage = profileStorage()
    useTaskStagesStore.setState({
      boardView: readBoardView(storage, profileId),
      botsSelection: readBotsProject(storage, profileId)
    })
  }, [profileId])
}

export function setBoardView(view: BoardView): void {
  useTaskStagesStore.setState({ boardView: view })
  writeBoardView(profileStorage(), useAppStore.getState().activeOrcaProfileId, view)
}

export function setBotsSelection(selection: string): void {
  useTaskStagesStore.setState({ botsSelection: selection })
  writeBotsProject(profileStorage(), useAppStore.getState().activeOrcaProfileId, selection)
}

/** True when the Bots view replaces the stage lanes: task-stages on, a registry, Bots chosen. */
export function botsViewActive(state: ReturnType<typeof useTaskStagesStore.getState>): boolean {
  return state.snapshot?.enabled === true && !!state.snapshot.bots && state.boardView === 'bots'
}
