import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import { useAppStore } from '@/store'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { getWorkspaceStatus } from '../../../shared/workspace/status/workspace-statuses'
import type { Worktree } from '../../../shared/worktree/types'
import type { TaskStage } from '../../../shared/task-stages/task-stages-types'
import {
  matchWorkItemToHerdrCard,
  type WorkItemMatchInput
} from '../../../shared/task-stages/task-stages-work-item-match'
import {
  resolveStageStatusIds,
  stageOfStatusId,
  type TaskStageCardModel
} from './task-stage-card-model'
import { followTaskStages, useTaskStagesStore } from './task-stages-store'
import { deriveTaskPageHerdrCards } from './task-page-herdr-model'
import { readPrMerged } from './use-task-stage-cards'
import { herdrPrsByTaskKey, withTaskPr } from './task-stage-pr-links'

const TICK_MS = 5_000

type TaskPageHerdrState = {
  cards: TaskStageCardModel[]
  links: Record<string, string>
}

const EMPTY: TaskPageHerdrState = { cards: [], links: {} }

/** Live Herdr cards for the Tasks tab; separate from the board's store so neither resets the other. */
export const useTaskPageHerdrStore = create<TaskPageHerdrState>(() => EMPTY)

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Mounted once by the Tasks tab: follows main's snapshot (ref-counted with the board) and derives
 * read-only Herdr card models. Never writes workspace statuses; that stays with the board.
 */
export function useTaskPageHerdr(): void {
  const worktrees = useAllWorktrees()
  const worktreesRef = useRef<readonly Worktree[]>(worktrees)
  useEffect(() => {
    worktreesRef.current = worktrees
  }, [worktrees])

  useEffect(() => {
    const stopFollowing = followTaskStages()
    const lastStage = new Map<string, TaskStage>()

    const run = (): void => {
      const { snapshot, localOverrides } = useTaskStagesStore.getState()
      if (!snapshot?.enabled) {
        if (useTaskPageHerdrStore.getState() !== EMPTY) {
          useTaskPageHerdrStore.setState(EMPTY, true)
        }
        return
      }
      const app = useAppStore.getState()
      const statuses = app.workspaceStatuses
      const resolved = resolveStageStatusIds(snapshot.stageIds, statuses)
      const byId = new Map(worktreesRef.current.map((w) => [w.id, w]))
      const prs = herdrPrsByTaskKey(app, snapshot)
      const cards = deriveTaskPageHerdrCards({
        snapshot,
        localOverrides,
        resolved,
        now: Date.now(),
        // Same PR inputs as the board's writer, so the stage badge agrees with the board.
        enrichTask: (task) => {
          const worktree = task.worktreeId ? byId.get(task.worktreeId) : undefined
          const withPr = withTaskPr(task, app, prs, worktree)
          return worktree && !withPr.prMerged && readPrMerged(app, worktree)
            ? { ...withPr, prMerged: true }
            : withPr
        },
        currentStageOf: (task) => {
          const worktree = task.worktreeId ? byId.get(task.worktreeId) : undefined
          return worktree
            ? stageOfStatusId(getWorkspaceStatus(worktree, statuses), resolved)
            : (lastStage.get(task.key) ?? null)
        }
      })
      for (const card of cards) {
        lastStage.set(card.key, card.stage)
      }
      const previous = useTaskPageHerdrStore.getState()
      const kept = cards.map((card) => {
        const old = previous.cards.find((c) => c.key === card.key)
        return old && sameJson(old, card) ? old : card
      })
      const links = snapshot.workItemLinks ?? {}
      const cardsChanged =
        kept.length !== previous.cards.length || kept.some((card, i) => card !== previous.cards[i])
      const linksChanged = !sameJson(links, previous.links)
      if (cardsChanged || linksChanged) {
        useTaskPageHerdrStore.setState({
          cards: cardsChanged ? kept : previous.cards,
          links: linksChanged ? links : previous.links
        })
      }
    }

    run()
    // Stall minutes grow without a new snapshot.
    const timer = window.setInterval(run, TICK_MS)
    const unsubscribe = useTaskStagesStore.subscribe((state, prev) => {
      if (state.snapshot !== prev.snapshot || state.localOverrides !== prev.localOverrides) {
        run()
      }
    })
    return () => {
      window.clearInterval(timer)
      unsubscribe()
      stopFollowing()
      useTaskPageHerdrStore.setState(EMPTY, true)
    }
  }, [])
}

/** The live Herdr card for a Tasks-tab item, or null (also when task-stages is off). */
export function useTaskPageHerdrMatch(item: WorkItemMatchInput | null): TaskStageCardModel | null {
  // Returns a card held by the store, so rows re-render only when their match changes.
  return useTaskPageHerdrStore((state) =>
    item && state.cards.length > 0
      ? (matchWorkItemToHerdrCard(item, state.cards, state.links)?.card ?? null)
      : null
  )
}
