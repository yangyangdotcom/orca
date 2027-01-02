import { defineFixture } from '../component-fixtures/component-fixture'
import { TaskStageBotsBoard } from './TaskStageBotsBoard'
import { HerdrTaskCard } from './HerdrTaskCard'
import { useTaskStagesStore } from './task-stages-store'
import { NO_HIDDEN_CARDS } from './board-hide-finished-model'
import { CARDS } from './bots-board-fixtures'
import { storeBoardCards } from './store-board-cards'
import { BorcaLaneActions, BorcaStartSessionButton } from './BorcaStartSession'
import {
  DR4BFHS_ZHY_OPTIONS,
  STARTED,
  centralStartSnapshot,
  ditloCentralStartSnapshot
} from './borca-start-fixtures'
import type { TaskStagesSnapshot } from '#shared/task-stages/task-stages-types'

/** ▶ Start session (docs/borca-terminals-pilot.md, "Desktop buttons") on the DR4BFHS board. */

function seed(snapshot: () => TaskStagesSnapshot, selection: string, keep?: string[]): () => void {
  return () => {
    const trimmed = (): TaskStagesSnapshot => {
      const s = snapshot()
      return keep
        ? { ...s, bots: { ...s.bots!, bots: s.bots!.bots.filter((b) => keep.includes(b.id)) } }
        : s
    }
    Reflect.set(window.api, 'taskStages', {
      snapshot: async () => trimmed(),
      onChanged: () => () => undefined,
      readHerdrTab: async () => ({ ok: true, output: '' }),
      focusHerdrTab: async () => ({ ok: true }),
      borcaReadSession: async () => ({ ok: true, output: '⏺ Fixture output' }),
      borcaFocusSession: async () => ({ ok: true }),
      borcaSendSession: async () => ({ ok: true }),
      storeCreateTask: async () => ({ ok: true, id: 'ZHY-243' }),
      storeCloseTask: async () => ({ ok: true, id: 'ZHY-241' }),
      storeAssignTask: async () => ({ ok: true, id: 'ZHY-241' }),
      borcaStartOptions: async () => DR4BFHS_ZHY_OPTIONS,
      borcaStartSession: async () => STARTED
    })
    useTaskStagesStore.setState({
      snapshot: trimmed(),
      herdrOnlyCards: CARDS,
      cardsByWorktreeId: {},
      hiddenCards: NO_HIDDEN_CARDS,
      showHiddenCards: false,
      boardView: 'bots',
      botsSelection: selection
    })
  }
}

function card(snapshot: TaskStagesSnapshot, id: string) {
  return storeBoardCards({
    cards: CARDS,
    store: snapshot.taskStore,
    bots: snapshot.bots!
  }).cards.find((c) => c.storeTask?.id === id)!
}

/** The zhy lanes on DR4BFHS: + New task and ▶ Start session; @zhy keeps Herdr here. */
export const startSessionLane = defineFixture({
  width: 1000,
  setup: seed(centralStartSnapshot, 'zhy', ['zhy', 'mayou', 'lele']),
  render: () => (
    <div className="bg-background p-3" style={{ height: 520 }}>
      <TaskStageBotsBoard />
    </div>
  )
})

/** The form: from @Mayou's lane (an existing task, or a new one), and the card's own form. */
export const startSessionForm = defineFixture({
  width: 1180,
  setup: seed(centralStartSnapshot, 'zhy'),
  render: () => (
    <div className="flex items-start gap-3 bg-background p-3">
      <section className="w-[288px] shrink-0 rounded-lg border border-worktree-sidebar-border bg-worktree-sidebar/40 p-2">
        <div className="mb-2 text-[12px] font-semibold text-foreground">@zhy Mayou 麻友</div>
        <BorcaLaneActions project="zhy" bot="mayou" canCreate defaultOpen="start" />
      </section>
      <section className="w-[288px] shrink-0 rounded-lg border border-worktree-sidebar-border bg-worktree-sidebar/40 p-2">
        <div className="mb-2 text-[12px] font-semibold text-foreground">@zhy Lele 乐乐</div>
        <BorcaLaneActions project="zhy" bot="lele" canCreate defaultOpen="start" />
      </section>
      <section className="w-[420px] shrink-0 rounded-lg border border-worktree-sidebar-border bg-worktree-sidebar/40 p-2">
        <div className="mb-2 text-[12px] font-semibold text-foreground">ZHY-241 card, expanded</div>
        <BorcaStartSessionButton
          project="zhy"
          bot="mayou"
          task={centralStartSnapshot().taskStore!.projects[0]!.open.find((t) => t.id === 'ZHY-241')}
          defaultOpen
        />
      </section>
    </div>
  )
})

/** The expanded ZHY-241 card with ▶ Start session under Mark done / Assign. */
export const startSessionCard = defineFixture({
  width: 480,
  setup: seed(centralStartSnapshot, 'zhy'),
  render: () => (
    <div className="bg-background p-3">
      <HerdrTaskCard card={card(centralStartSnapshot(), 'ZHY-241')} defaultExpanded />
    </div>
  )
})

/** DR4BFHS on @Ditlo (a MacBook project): the button is off and says where to start it. */
export const startSessionDisabledDr4bfhs = defineFixture({
  width: 900,
  setup: seed(ditloCentralStartSnapshot, 'ditlo'),
  render: () => (
    <div className="flex items-start gap-3 bg-background p-3" style={{ height: 560 }}>
      <div className="min-w-0 flex-1">
        <TaskStageBotsBoard />
      </div>
      <section className="w-[380px] shrink-0 rounded-lg border border-worktree-sidebar-border bg-worktree-sidebar/40 p-2">
        <HerdrTaskCard card={card(ditloCentralStartSnapshot(), 'DIT-44')} defaultExpanded />
      </section>
    </div>
  )
})
