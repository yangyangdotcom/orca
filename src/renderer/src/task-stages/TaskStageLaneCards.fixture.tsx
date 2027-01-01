import { defineFixture } from '../component-fixtures/component-fixture'
import type { TaskStagesSnapshot } from '#shared/task-stages/task-stages-types'
import { NO_HIDDEN_CARDS } from './board-hide-finished-model'
import { CARDS, emptyStoreSnapshot, storeSnapshot } from './bots-board-fixtures'
import { useTaskStagesStore } from './task-stages-store'
import type { TaskStageCardModel } from './task-stage-card-model'
import { useHerdrLaneCards } from './use-herdr-lane-cards'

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

function seed(snapshot: () => TaskStagesSnapshot): () => void {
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
      cardsByWorktreeId: {},
      hiddenCards: NO_HIDDEN_CARDS,
      showHiddenCards: false,
      boardView: 'stages'
    })
  }
}

function Lanes(): React.JSX.Element {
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
            <div className="text-[11px] text-muted-foreground">(upstream worktree cards)</div>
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
