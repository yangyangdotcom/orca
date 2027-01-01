import { useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { TaskStageBotsBoard } from './TaskStageBotsBoard'
import { useTaskStagesStore } from './task-stages-store'
import { botsViewActive } from './use-board-view'

const SURFACE_SELECTOR = '[data-workspace-board-selection-surface]'
const RECHECK_MS = 1_000
/** Pointer and drag events that must not reach the upstream board's selection and drag handlers. */
const ISOLATED_EVENTS = ['pointerdown', 'mousedown', 'dragstart', 'contextmenu'] as const

type OverlayMount = { container: HTMLElement; root: Root; surface: HTMLElement }

function unmountLater(mount: OverlayMount): void {
  // Unmounting another root synchronously during a commit makes React warn.
  setTimeout(() => {
    mount.root.unmount()
    mount.container.remove()
  }, 0)
}

function stopPropagation(event: Event): void {
  event.stopPropagation()
}

/**
 * Borca Bots view: while Bots is chosen, one separate React root covers the board's lane area
 * (the upstream lanes stay mounted underneath, untouched). Why an overlay: the lane grid and its
 * selection, drag and resize hooks are upstream code; covering them keeps this view out of them.
 * Pointer events stop at the overlay so a click here never starts an upstream area selection.
 */
export function useBotsBoardOverlay(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) {
      return
    }
    let mount: OverlayMount | null = null

    const sync = (): void => {
      const surface = botsViewActive(useTaskStagesStore.getState())
        ? document.querySelector<HTMLElement>(SURFACE_SELECTOR)
        : null
      if (mount && (!surface || mount.surface !== surface || !mount.container.isConnected)) {
        unmountLater(mount)
        mount = null
      }
      if (!surface || mount) {
        return
      }
      const container = document.createElement('div')
      container.dataset.taskStagesBotsOverlay = ''
      // Same inset as the surface's p-3 padding; above the lanes, the pin target and the tour dot.
      container.className = 'absolute inset-0 z-20 bg-background p-3'
      for (const type of ISOLATED_EVENTS) {
        container.addEventListener(type, stopPropagation)
      }
      surface.appendChild(container)
      const root = createRoot(container)
      root.render(<TaskStageBotsBoard />)
      mount = { container, root, surface }
    }

    sync()
    const unsubscribe = useTaskStagesStore.subscribe((state, previous) => {
      if (
        state.boardView !== previous.boardView ||
        state.snapshot?.enabled !== previous.snapshot?.enabled ||
        !!state.snapshot?.bots !== !!previous.snapshot?.bots
      ) {
        sync()
      }
    })
    // The board surface remounts when the drawer reopens; reattach without watching the DOM.
    const timer = window.setInterval(() => {
      if (
        (mount && !mount.container.isConnected) ||
        (!mount && botsViewActive(useTaskStagesStore.getState()))
      ) {
        sync()
      }
    }, RECHECK_MS)
    return () => {
      unsubscribe()
      window.clearInterval(timer)
      if (mount) {
        unmountLater(mount)
        mount = null
      }
    }
  }, [enabled])
}
