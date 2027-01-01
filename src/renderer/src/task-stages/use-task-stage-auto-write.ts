import { useEffect, useMemo, useRef } from 'react'
import { useAppStore } from '@/store'
import { appStoreActions } from '@/store/actions'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { getWorkspaceStatus } from '../../../shared/workspace/status/workspace-statuses'
import type { Worktree } from '../../../shared/worktree/types'
import type {
  TaskStage,
  TaskStageTaskSnapshot,
  TaskStagesWorktreeRef
} from '../../../shared/task-stages/task-stages-types'
import {
  compileApprovalPatterns,
  computeTaskStageCard,
  resolveStageStatusIds,
  stageOfStatusId,
  type TaskStageCardModel
} from './task-stage-card-model'
import {
  effectiveTaskStageOverride,
  followTaskStages,
  setTaskStageOverride,
  useTaskStagesStore
} from './task-stages-store'
import { readOrcaSessions, readPrMerged } from './use-task-stage-cards'
import { herdrPrsByTaskKey, withTaskPr } from './task-stage-pr-links'
import { useHerdrLaneCards } from './use-herdr-lane-cards'
import {
  boardHideAfterHours,
  boardHideReason,
  herdrCardPinned,
  sameHiddenCards
} from './board-hide-finished-model'
import { useShowHiddenCardsPreference } from './use-board-hide-finished'
import { useBoardViewPreference } from './use-board-view'
import { useBotsBoardOverlay } from './use-bots-board-overlay'

const TICK_MS = 5_000

type PendingWrite = { target: string; settled: boolean }

function orcaOnlyTask(worktree: Worktree): TaskStageTaskSnapshot {
  return {
    key: worktree.id,
    game: '',
    task: worktree.displayName,
    worktreePath: worktree.path,
    worktreeId: worktree.id,
    source: 'orca',
    sessions: [],
    checklist: null,
    checklistSource: null,
    openDecisionForBen: false,
    prMerged: false,
    hostOnline: true
  }
}

function sameModel(a: TaskStageCardModel | undefined, b: TaskStageCardModel): boolean {
  return a !== undefined && JSON.stringify(a) === JSON.stringify(b)
}

/** Owns the per-session write bookkeeping; one instance per mounted board. */
function createTaskStageWriter() {
  const lastKnown = new Map<string, string>()
  const pending = new Map<string, PendingWrite>()
  /** Targets the store refused (e.g. the host guard drops foreign statuses); not retried. */
  const refused = new Map<string, string>()
  const herdrStages = new Map<string, TaskStage>()

  /** Stored status changes this writer did not make are manual moves: pin them as overrides. */
  function observeStoredStatus(
    worktreeId: string,
    key: string,
    storedId: string,
    stageOfStored: TaskStage | null
  ): boolean {
    const write = pending.get(worktreeId)
    if (write) {
      if (storedId === write.target || write.settled) {
        pending.delete(worktreeId)
        lastKnown.set(worktreeId, storedId)
        if (storedId !== write.target) {
          refused.set(worktreeId, write.target)
        }
        return true
      }
      return false
    }
    const previous = lastKnown.get(worktreeId)
    lastKnown.set(worktreeId, storedId)
    if (previous !== undefined && previous !== storedId && stageOfStored) {
      setTaskStageOverride(key, stageOfStored)
    }
    return true
  }

  let running = false
  let rerun = false

  /** Overrides set mid-tick notify the store synchronously; queue that rerun instead of nesting. */
  function tick(worktrees: readonly Worktree[]): void {
    if (running) {
      rerun = true
      return
    }
    running = true
    try {
      do {
        rerun = false
        tickOnce(worktrees)
      } while (rerun)
    } finally {
      running = false
    }
  }

  function tickOnce(worktrees: readonly Worktree[]): void {
    const { snapshot } = useTaskStagesStore.getState()
    if (!snapshot?.enabled) {
      return
    }
    const app = useAppStore.getState()
    const statuses = app.workspaceStatuses
    const resolved = resolveStageStatusIds(snapshot.stageIds, statuses)
    const approvalPatterns = compileApprovalPatterns(snapshot.approvalPhrases)
    const now = Date.now()
    const prs = herdrPrsByTaskKey(app, snapshot)
    const tasksByWorktreeId = new Map<string, TaskStageTaskSnapshot>()
    const herdrOnly: TaskStageTaskSnapshot[] = []
    for (const task of snapshot.tasks) {
      if (task.worktreeId) {
        tasksByWorktreeId.set(task.worktreeId, task)
      } else {
        herdrOnly.push(task)
      }
    }

    const store = useTaskStagesStore.getState()
    const cards: Record<string, TaskStageCardModel> = {}
    const hideOptions = {
      now,
      hideFinishedAfterHours: boardHideAfterHours(snapshot.board?.hideFinishedAfterHours)
    }
    const hidden: { worktreeIds: string[]; herdrKeys: string[] } = {
      worktreeIds: [],
      herdrKeys: []
    }
    for (const worktree of worktrees) {
      if (worktree.isArchived) {
        continue
      }
      const base = tasksByWorktreeId.get(worktree.id) ?? orcaOnlyTask(worktree)
      const task: TaskStageTaskSnapshot = withTaskPr(
        {
          ...base,
          sessions: [...base.sessions, ...readOrcaSessions(app, worktree.id, snapshot.roles)],
          prMerged: base.prMerged || readPrMerged(app, worktree)
        },
        app,
        prs,
        worktree
      )
      const storedId = getWorkspaceStatus(worktree, statuses)
      const current = stageOfStatusId(storedId, resolved)
      const settled = observeStoredStatus(worktree.id, task.key, storedId, current)
      const model = computeTaskStageCard({
        task,
        current,
        override: effectiveTaskStageOverride(useTaskStagesStore.getState(), task.key),
        resolved,
        now,
        stallMinutes: snapshot.stallMinutes,
        approvalPatterns
      })
      const hideInput = {
        inDone: current === 'done',
        pinned: worktree.isPinned,
        flag: model.flag,
        sessions: task.sessions
      }
      if (boardHideReason(hideInput, hideOptions)) {
        hidden.worktreeIds.push(worktree.id)
      }
      cards[worktree.id] = sameModel(store.cardsByWorktreeId[worktree.id], model)
        ? store.cardsByWorktreeId[worktree.id]!
        : model
      // Cards in a column outside the five stages are Ben's own; never move them.
      if (
        settled &&
        current !== null &&
        model.writable &&
        model.statusId &&
        refused.get(worktree.id) !== model.statusId
      ) {
        const target = model.statusId
        const write: PendingWrite = { target, settled: false }
        pending.set(worktree.id, write)
        void appStoreActions
          .updateWorktreeMeta(worktree.id, { workspaceStatus: target })
          .finally(() => {
            write.settled = true
          })
      }
    }

    const herdrCards = herdrOnly.map((task) => {
      const model = computeTaskStageCard({
        task: withTaskPr(task, app, prs, undefined),
        current: herdrStages.get(task.key) ?? null,
        override: effectiveTaskStageOverride(useTaskStagesStore.getState(), task.key),
        resolved,
        now,
        stallMinutes: snapshot.stallMinutes,
        approvalPatterns
      })
      herdrStages.set(task.key, model.stage)
      // Herdr-only cards have no isPinned; a manual override (other than Done) pins them instead.
      const hideInput = {
        inDone: model.stage === 'done',
        pinned: herdrCardPinned(model.override),
        flag: model.flag,
        sessions: task.sessions
      }
      if (model.statusId && boardHideReason(hideInput, hideOptions)) {
        hidden.herdrKeys.push(model.key)
      }
      const previous = store.herdrOnlyCards.find((c) => c.key === model.key)
      return sameModel(previous, model) ? previous! : model
    })
    const herdrChanged =
      herdrCards.length !== store.herdrOnlyCards.length ||
      herdrCards.some((card, i) => card !== store.herdrOnlyCards[i])
    const cardsChanged =
      Object.keys(cards).length !== Object.keys(store.cardsByWorktreeId).length ||
      Object.entries(cards).some(([id, card]) => store.cardsByWorktreeId[id] !== card)
    const resolvedChanged = JSON.stringify(store.resolved) !== JSON.stringify(resolved)
    const hiddenChanged = !sameHiddenCards(store.hiddenCards, hidden)
    if (herdrChanged || cardsChanged || resolvedChanged || hiddenChanged) {
      useTaskStagesStore.setState({
        ...(cardsChanged ? { cardsByWorktreeId: cards } : {}),
        ...(herdrChanged ? { herdrOnlyCards: herdrCards } : {}),
        ...(resolvedChanged ? { resolved } : {}),
        ...(hiddenChanged ? { hiddenCards: hidden } : {})
      })
    }
  }

  return { tick }
}

/** Runs automatic stage writes while the board is mounted; inert unless task-stages.json enables it. */
export function useTaskStageAutoWrite(): void {
  const worktrees = useAllWorktrees()
  const enabled = useTaskStagesStore((s) => s.snapshot?.enabled === true)
  const worktreesRef = useRef(worktrees)
  useEffect(() => {
    worktreesRef.current = worktrees
  }, [worktrees])

  useEffect(() => followTaskStages(), [])
  useShowHiddenCardsPreference()
  useBoardViewPreference()
  useHerdrLaneCards(enabled)
  useBotsBoardOverlay(enabled)

  const refsKey = useMemo(() => {
    if (!enabled) {
      return ''
    }
    const refs: TaskStagesWorktreeRef[] = worktrees
      .filter((w) => !w.isArchived)
      .map((w) => ({ id: w.id, path: w.path, name: w.displayName }))
    return JSON.stringify(refs)
  }, [enabled, worktrees])

  useEffect(() => {
    if (!refsKey) {
      return
    }
    void window.api?.taskStages
      ?.setWorktrees(JSON.parse(refsKey) as TaskStagesWorktreeRef[])
      .catch(() => {})
  }, [refsKey])

  useEffect(() => {
    if (!enabled) {
      return
    }
    const writer = createTaskStageWriter()
    const run = (): void => writer.tick(worktreesRef.current)
    run()
    const timer = window.setInterval(run, TICK_MS)
    const unsubscribe = useTaskStagesStore.subscribe((state, previous) => {
      if (
        state.snapshot !== previous.snapshot ||
        state.localOverrides !== previous.localOverrides
      ) {
        run()
      }
    })
    return () => {
      window.clearInterval(timer)
      unsubscribe()
    }
  }, [enabled])
}
