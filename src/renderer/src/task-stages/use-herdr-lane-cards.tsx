import { useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { StageLaneCardList } from './StageLaneCardList'
import type { TaskStageCardModel } from './task-stage-card-model'
import { useTaskStagesStore } from './task-stages-store'
import { stagesViewCards } from './store-board-cards'

const LANE_SELECTOR = 'section[data-workspace-status]'
const LANE_SCROLL_SELECTOR = '[data-workspace-board-lane-scroll]'
const RECHECK_MS = 1_000

/**
 * Cards to mount, after the "hide finished and idle" filter unless the board shows all. With the
 * Borca task store on, open store tasks join their stage's lane (docs/borca-task-store.md).
 */
function laneCards(): readonly TaskStageCardModel[] {
  const state = useTaskStagesStore.getState()
  return stagesViewCards({
    herdrOnlyCards: state.herdrOnlyCards,
    hidden: state.hiddenCards,
    showHidden: state.showHiddenCards,
    store: state.snapshot?.taskStore,
    bots: state.snapshot?.bots,
    resolved: state.resolved,
    // Worktree-linked Herdr tabs a store task took join its card (their worktree card hides).
    linked: { cardsByWorktreeId: state.cardsByWorktreeId, tasks: state.snapshot?.tasks ?? [] }
  })
}

type LaneMount = { container: HTMLElement; root: Root; scroll: HTMLElement }

function unmountLater(mount: LaneMount): void {
  // Unmounting another root synchronously during this root's commit makes React warn.
  setTimeout(() => {
    mount.root.unmount()
    mount.container.remove()
  }, 0)
}

/**
 * Herdr tasks with no Orca worktree, rendered as read-only cards inside the matching lane.
 * Why separate roots: lanes and their card lists are upstream components; mounting into the
 * lane's scroll area keeps this customization out of them, and works in empty lanes too.
 */
export function useHerdrLaneCards(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) {
      return
    }
    const mounts = new Map<string, LaneMount>()

    const sync = (): void => {
      const cards = laneCards()
      const byStatus = new Map<string, TaskStageCardModel[]>()
      for (const card of cards) {
        if (card.statusId) {
          byStatus.set(card.statusId, [...(byStatus.get(card.statusId) ?? []), card])
        }
      }
      const seen = new Set<string>()
      for (const lane of document.querySelectorAll<HTMLElement>(LANE_SELECTOR)) {
        const statusId = lane.dataset.workspaceStatus
        const scroll = lane.querySelector<HTMLElement>(LANE_SCROLL_SELECTOR)
        if (!statusId || !scroll) {
          continue
        }
        seen.add(statusId)
        let mount = mounts.get(statusId)
        const laneCards = byStatus.get(statusId) ?? []
        if (mount && (mount.scroll !== scroll || !mount.container.isConnected)) {
          unmountLater(mount)
          mounts.delete(statusId)
          mount = undefined
        }
        if (laneCards.length === 0) {
          if (mount) {
            unmountLater(mount)
            mounts.delete(statusId)
          }
          continue
        }
        if (!mount) {
          const container = document.createElement('div')
          // After the lane's card list (or Empty placeholder), before its New workspace button.
          scroll.insertBefore(container, scroll.firstElementChild?.nextSibling ?? null)
          mount = { container, root: createRoot(container), scroll }
          mounts.set(statusId, mount)
        }
        mount.root.render(<StageLaneCardList cards={laneCards} />)
      }
      for (const [statusId, mount] of mounts) {
        if (!seen.has(statusId)) {
          unmountLater(mount)
          mounts.delete(statusId)
        }
      }
    }

    sync()
    const unsubscribe = useTaskStagesStore.subscribe((state, previous) => {
      if (
        state.herdrOnlyCards !== previous.herdrOnlyCards ||
        state.hiddenCards !== previous.hiddenCards ||
        state.showHiddenCards !== previous.showHiddenCards ||
        state.resolved !== previous.resolved ||
        state.cardsByWorktreeId !== previous.cardsByWorktreeId ||
        state.snapshot?.taskStore !== previous.snapshot?.taskStore
      ) {
        sync()
      }
    })
    // Lanes remount when the board reopens or columns change; reattach without watching the DOM.
    const timer = window.setInterval(() => {
      const stale = [...mounts.values()].some((m) => !m.container.isConnected)
      const pending = laneCards().some((card) => card.statusId && !mounts.has(card.statusId))
      if (stale || pending) {
        sync()
      }
    }, RECHECK_MS)
    return () => {
      unsubscribe()
      window.clearInterval(timer)
      for (const mount of mounts.values()) {
        unmountLater(mount)
      }
      mounts.clear()
    }
  }, [enabled])
}
