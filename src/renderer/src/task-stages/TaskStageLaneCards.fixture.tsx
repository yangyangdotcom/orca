import { defineFixture } from '../component-fixtures/component-fixture'
import type {
  TaskStageTaskSnapshot,
  TaskStagesSnapshot
} from '#shared/task-stages/task-stages-types'
import { NO_HIDDEN_CARDS } from './board-hide-finished-model'
import { CARDS, emptyStoreSnapshot, now, storeSnapshot } from './bots-board-fixtures'
import { useTaskStagesStore } from './task-stages-store'
import type { TaskStageCardModel } from './task-stage-card-model'
import { useHerdrLaneCards } from './use-herdr-lane-cards'
import { useTaskStageBoardVisibleIds } from './use-board-hide-finished'
import { getWorktreeHostIdentity } from '#shared/worktree/host-qualified-identity'
import type { Worktree } from '#shared/worktree/types'

/**
 * Desktop Stages view with the Borca task store (docs/borca-task-store.md, "Board"). The lanes
 * here are stand-ins with the upstream lane's data attributes (section[data-workspace-status] and
 * its [data-workspace-board-lane-scroll] area); the cards inside are mounted by the real
 * use-herdr-lane-cards hook, exactly as on the Workspace board.
 */

const LANES = [
  { id: 'todo', label: 'Plan' },
  { id: 'in-progress', label: 'Build' },
  { id: 'in-review', label: 'Review' },
  { id: 'needs-you', label: 'Needs you' },
  { id: 'completed', label: 'Done' }
]

const RESOLVED = {
  plan: 'todo',
  build: 'in-progress',
  review: 'in-review',
  'needs-you': 'needs-you',
  done: 'completed'
}

/** The Bots fixture's Herdr cards, placed in the columns the stage engine would pick. */
const STAGED: TaskStageCardModel[] = CARDS.map((card) => ({
  ...card,
  statusId: RESOLVED[card.stage]
}))

function seed(
  snapshot: () => TaskStagesSnapshot,
  cardsByWorktreeId: Record<string, TaskStageCardModel> = {}
): () => void {
  return () => {
    Reflect.set(window.api, 'taskStages', {
      snapshot: async () => snapshot(),
      onChanged: () => () => undefined,
      readHerdrTab: async () => ({ ok: true, output: '● Bash(pnpm test)\n  ⎿  Running…' }),
      focusHerdrTab: async () => ({ ok: true })
    })
    useTaskStagesStore.setState({
      snapshot: snapshot(),
      resolved: RESOLVED,
      herdrOnlyCards: STAGED,
      cardsByWorktreeId,
      hiddenCards: NO_HIDDEN_CARDS,
      showHiddenCards: false,
      boardView: 'stages'
    })
  }
}

/** Stand-in upstream worktree cards, filtered by the real board hook (use-board-hide-finished.ts). */
function WorktreeStandIns({ lane }: { lane: string }): React.JSX.Element {
  const visible = useTaskStageBoardVisibleIds(ALL_IDS, {
    allWorktrees: WORKTREES,
    activeWorktreeId: null,
    activeWorkspaceExecutionHostId: null
  })
  const shown = WORKTREES.filter(
    (w) => STATUS_OF[w.id] === lane && visible.has(getWorktreeHostIdentity(w))
  )
  return (
    <>
      {shown.map((w) => (
        <div
          key={w.id}
          data-fixture-worktree-card={w.id}
          className="mb-2 rounded-lg border border-worktree-sidebar-border bg-background px-2.5 py-1.5 text-[12px] text-foreground"
        >
          {w.displayName}
          <div className="text-3xs text-muted-foreground">Orca worktree card</div>
        </div>
      ))}
    </>
  )
}

function Lanes({ worktrees = false }: { worktrees?: boolean }): React.JSX.Element {
  useHerdrLaneCards(true)
  return (
    <div className="flex h-full gap-3 bg-background p-3">
      {LANES.map((lane) => (
        <section
          key={lane.id}
          data-workspace-status={lane.id}
          className="flex h-full w-[236px] shrink-0 flex-col rounded-lg border border-border/70 bg-muted/20"
        >
          <div className="flex h-9 shrink-0 items-center border-b border-border/70 px-3 text-[12px] font-semibold text-foreground">
            {lane.label}
          </div>
          <div
            data-workspace-board-lane-scroll=""
            className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-1.5 py-2"
          >
            {worktrees ? (
              <WorktreeStandIns lane={lane.id} />
            ) : (
              <div className="text-[11px] text-muted-foreground">(upstream worktree cards)</div>
            )}
          </div>
        </section>
      ))}
    </div>
  )
}

const frame = () => (
  <div style={{ height: 620 }}>
    <Lanes />
  </div>
)

export const stagesWithTaskStore = defineFixture({
  width: 1290,
  setup: seed(storeSnapshot),
  render: frame
})

export const stagesEmptyStoreFallback = defineFixture({
  width: 1290,
  setup: seed(emptyStoreSnapshot),
  render: frame
})

// ─── Stages view: a worktree-linked Herdr tab taken by a store task shows once ──────────────

/** Made-up worktrees: "brade-review" runs Herdr tab t5, which store task ZHY-241 links. */
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fixture stand-ins; the hook reads only id and hostId.
const WORKTREES = [
  { id: 'wt-brade-review', displayName: 'mayou-brade-review (worktree)' },
  { id: 'wt-club-export', displayName: 'mayou-club-export (worktree)' }
] as unknown as Worktree[]
const STATUS_OF: Record<string, string> = {
  'wt-brade-review': 'in-review',
  'wt-club-export': 'in-progress'
}
const ALL_IDS: ReadonlySet<string> = new Set(WORKTREES.map(getWorktreeHostIdentity))

const LINKED_CARD: TaskStageCardModel = {
  key: 'mayou/brade-review',
  worktreeId: 'wt-brade-review',
  game: 'mayou',
  machine: null,
  task: 'brade-review',
  tabNames: ['mayou-brade-review'],
  tabs: [
    {
      terminal: 't5',
      tab: 'mayou-brade-review',
      role: 'review',
      state: 'idle',
      stateSince: now - 600_000
    }
  ],
  stage: 'review',
  reason: 'review tab',
  statusId: 'in-review',
  writable: false,
  flag: null,
  steps: null,
  override: null
}

function dedupeSnapshot(): TaskStagesSnapshot {
  const base = storeSnapshot()
  const zhy = base.taskStore!.projects[0]!
  const herdrTask: TaskStageTaskSnapshot = {
    key: 'mayou/brade-review',
    game: 'mayou',
    machine: null,
    task: 'brade-review',
    worktreePath: null,
    source: 'herdr',
    worktreeId: 'wt-brade-review',
    sessions: [
      { id: 't5', name: 'mayou-brade-review', role: 'review', state: 'idle', lastActivityAt: now }
    ],
    checklist: null,
    checklistSource: null,
    openDecisionForBen: false,
    prMerged: false,
    hostOnline: true
  }
  return {
    ...base,
    tasks: [herdrTask],
    taskStore: {
      projects: [
        {
          ...zhy,
          open: zhy.open.map((t) =>
            t.id === 'ZHY-241'
              ? {
                  ...t,
                  links: [
                    ...t.links,
                    {
                      machine: 'desktop',
                      space: 'mayou',
                      terminal: 't5',
                      tab: 'mayou-brade-review',
                      role: 'review'
                    }
                  ]
                }
              : t
          )
        },
        ...base.taskStore!.projects.slice(1)
      ]
    }
  }
}

export const stagesNoDuplicateWorktree = defineFixture({
  width: 1290,
  setup: seed(dedupeSnapshot, { 'wt-brade-review': LINKED_CARD }),
  render: () => (
    <div style={{ height: 620 }}>
      <Lanes worktrees />
    </div>
  )
})

/** Same board with the store off: both worktree cards, no store card (unchanged behaviour). */
export const stagesWorktreeStoreOff = defineFixture({
  width: 1290,
  setup: seed(() => ({ ...dedupeSnapshot(), taskStore: undefined }), {
    'wt-brade-review': LINKED_CARD
  }),
  render: () => (
    <div style={{ height: 620 }}>
      <Lanes worktrees />
    </div>
  )
})
