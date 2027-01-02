import { defineFixture } from '../component-fixtures/component-fixture'
import { TaskStageBotsBoard } from './TaskStageBotsBoard'
import { useTaskStagesStore } from './task-stages-store'
import { NO_HIDDEN_CARDS } from './board-hide-finished-model'
import {
  CARDS,
  baseSnapshot,
  emptyStoreSnapshot,
  sessionsSnapshot,
  storeSnapshot
} from './bots-board-fixtures'
import { storeBoardCards } from './store-board-cards'
import { HerdrTaskCard } from './HerdrTaskCard'
import { BorcaNewTaskButton } from './BorcaTaskActions'
import {
  ditloTrustSnapshot,
  mirrorSnapshot,
  paratantSnapshot,
  trustSnapshot
} from './bots-board-remote-fixtures'

const BORCA_OUTPUT = [
  '⏺ Update(src/brade/results.ts)',
  '  ⎿  Updated src/brade/results.ts with 12 additions',
  '⏺ Bash(pnpm test brade)',
  '  ⎿  ✓ 14 passed'
].join('\n')

function seed(selection: string, withStore: boolean | 'sessions' = false): () => void {
  const snapshot =
    withStore === 'sessions' ? sessionsSnapshot : withStore ? storeSnapshot : baseSnapshot
  return () => {
    Reflect.set(window.api, 'taskStages', {
      snapshot: async () => snapshot(),
      onChanged: () => () => undefined,
      readHerdrTab: async () => ({ ok: true, output: '● Bash(pnpm test)\n  ⎿  Running…' }),
      focusHerdrTab: async () => ({ ok: true }),
      borcaReadSession: async () => ({ ok: true, output: BORCA_OUTPUT }),
      borcaFocusSession: async () => ({ ok: true }),
      borcaSendSession: async () => ({
        ok: false,
        error: 'refused (working): Claude is working on a turn'
      }),
      storeCreateTask: async () => ({ ok: true, id: 'ZHY-243' }),
      storeCloseTask: async () => ({ ok: true, id: 'ZHY-241' }),
      storeAssignTask: async () => ({ ok: true, id: 'ZHY-241' })
    })
    useTaskStagesStore.setState({
      snapshot: snapshot(),
      herdrOnlyCards: CARDS,
      cardsByWorktreeId: {},
      hiddenCards: NO_HIDDEN_CARDS,
      showHiddenCards: false,
      boardView: 'bots',
      botsSelection: selection
    })
  }
}

const frame = (height: number) => () => (
  <div className="bg-background p-3" style={{ height }}>
    <TaskStageBotsBoard />
  </div>
)

export const zhyProject = defineFixture({ width: 1500, setup: seed('zhy'), render: frame(560) })

export const allProjects = defineFixture({ width: 1500, setup: seed('all'), render: frame(1250) })

export const duricorProject = defineFixture({
  width: 900,
  setup: seed('duricor'),
  render: frame(420)
})

export const unassignedTray = defineFixture({
  width: 700,
  setup: seed('unassigned'),
  render: frame(320)
})

/** Borca task store on (docs/borca-task-store.md): store cards in zhy, Herdr cards elsewhere. */
export const zhyTaskStore = defineFixture({
  width: 1500,
  setup: seed('zhy', true),
  render: frame(600)
})

export const zhyEmptyStoreFallback = defineFixture({
  width: 1500,
  setup: () => {
    seed('zhy')()
    useTaskStagesStore.setState({ snapshot: emptyStoreSnapshot() })
  },
  render: frame(560)
})

export const zhyTaskStoreHistory = defineFixture({
  width: 900,
  setup: seed('zhy', true),
  render: () => (
    <div className="bg-background p-3" style={{ height: 360 }}>
      <TaskStageBotsBoard defaultHistory />
    </div>
  )
})

/** The whole zhy project at once (all eight lanes), zoomed out for a screenshot. */
export const zhyTaskStoreOverview = defineFixture({
  width: 1280,
  setup: seed('zhy', true),
  render: () => (
    <div style={{ zoom: 0.55 }}>
      <div className="bg-background p-3" style={{ height: 620, width: 2330 }}>
        <TaskStageBotsBoard />
      </div>
    </div>
  )
})

/** Phase 3: a Borca-terminal session beside a Herdr tab, and one waiting on a prompt. */
export const zhyBorcaSessions = defineFixture({
  width: 1280,
  setup: () => {
    seed('zhy', 'sessions')()
    // Three lanes only, so the pilot bot's lane fits the screenshot.
    const snapshot = sessionsSnapshot()
    const keep = new Set(['zhy', 'mayou', 'lele'])
    useTaskStagesStore.setState({
      snapshot: {
        ...snapshot,
        bots: { ...snapshot.bots!, bots: snapshot.bots!.bots.filter((b) => keep.has(b.id)) }
      }
    })
  },
  render: () => (
    <div className="bg-background p-3" style={{ height: 600 }}>
      <TaskStageBotsBoard />
    </div>
  )
})

function sessionCard(id: string) {
  const snapshot = sessionsSnapshot()
  return storeBoardCards({
    cards: CARDS,
    store: snapshot.taskStore,
    bots: snapshot.bots!
  }).cards.find((c) => c.storeTask?.id === id)!
}

/** Desktop buttons: + New task on a lane, and an open store card with Mark done / Assign to bot. */
export const borcaDesktopButtons = defineFixture({
  width: 760,
  setup: seed('zhy', 'sessions'),
  render: () => (
    <div className="flex items-start gap-3 bg-background p-3">
      <section className="w-[288px] shrink-0 rounded-lg border border-worktree-sidebar-border bg-worktree-sidebar/40 p-2">
        <div className="mb-2 text-[12px] font-semibold text-foreground">@zhy Lele 乐乐</div>
        <BorcaNewTaskButton project="zhy" bot="lele" defaultOpen />
        <BorcaNewTaskButton project="zhy" bot="lele" />
      </section>
      <section className="w-[420px] shrink-0 rounded-lg border border-worktree-sidebar-border bg-worktree-sidebar/40 p-2">
        <HerdrTaskCard card={sessionCard('ZHY-241')} defaultExpanded />
      </section>
    </div>
  )
})

/** Phase 4 (docs/borca-rollout.md): zhy lanes for Mayou and Vision only. */
function seedRemote(snapshot: () => ReturnType<typeof trustSnapshot>): () => void {
  return () => {
    seed('zhy', 'sessions')()
    const keep = new Set(['mayou', 'vision'])
    const trimmed = () => {
      const s = snapshot()
      return { ...s, bots: { ...s.bots!, bots: s.bots!.bots.filter((b) => keep.has(b.id)) } }
    }
    // The board re-reads the snapshot from main on mount: answer with the same data.
    Reflect.set(window.api, 'taskStages', {
      ...(Reflect.get(window.api, 'taskStages') as object),
      snapshot: async () => trimmed()
    })
    useTaskStagesStore.setState({ snapshot: trimmed() })
  }
}

/** The central store's board: a session on the trust prompt, a mac-mini session, machines strip. */
export const centralTrustAndMachines = defineFixture({
  width: 1100,
  setup: seedRemote(trustSnapshot),
  render: () => (
    <div className="bg-background p-3" style={{ height: 640 }}>
      <TaskStageBotsBoard />
    </div>
  )
})

/**
 * The 2 Jan rollout case (docs/borca-rollout.md): DIT-56-s1 on the MacBook waits on the trust
 * prompt. The macbook pill counts it, the @Ditlo lane needs Ben and the card is on top.
 */
export const centralDitloSatelliteTrust = defineFixture({
  width: 1100,
  setup: () => {
    seed('ditlo', 'sessions')()
    Reflect.set(window.api, 'taskStages', {
      ...(Reflect.get(window.api, 'taskStages') as object),
      snapshot: async () => ditloTrustSnapshot()
    })
    useTaskStagesStore.setState({ snapshot: ditloTrustSnapshot() })
  },
  render: () => (
    <div className="bg-background p-3" style={{ height: 560 }}>
      <TaskStageBotsBoard />
    </div>
  )
})

function seedSnapshot(selection: string, snapshot: () => ReturnType<typeof trustSnapshot>) {
  return (): void => {
    seed(selection, 'sessions')()
    Reflect.set(window.api, 'taskStages', {
      ...(Reflect.get(window.api, 'taskStages') as object),
      snapshot: async () => snapshot()
    })
    useTaskStagesStore.setState({ snapshot: snapshot() })
  }
}

/** Paratant, added with `admin add-bot` only: its project button, lane and PA badge. */
export const configOnlyParatant = defineFixture({
  width: 1100,
  setup: seedSnapshot('paratant', paratantSnapshot),
  render: () => (
    <div className="bg-background p-3" style={{ height: 480 }}>
      <TaskStageBotsBoard />
    </div>
  )
})

/** The trust-blocked session's card, expanded. */
export const trustBlockedCard = defineFixture({
  width: 520,
  setup: seedRemote(trustSnapshot),
  render: () => {
    const snapshot = trustSnapshot()
    const card = storeBoardCards({
      cards: CARDS,
      store: snapshot.taskStore,
      bots: snapshot.bots!
    }).cards.find((c) => c.storeTask?.id === 'ZHY-242')!
    return (
      <div className="bg-background p-3">
        <HerdrTaskCard card={card} defaultExpanded />
      </div>
    )
  }
})

/** A satellite (mac-mini) showing its mirror of the central store; no write buttons. */
export const satelliteMirror = defineFixture({
  width: 1100,
  setup: seedRemote(() => mirrorSnapshot(false)),
  render: () => (
    <div className="bg-background p-3" style={{ height: 640 }}>
      <TaskStageBotsBoard />
    </div>
  )
})

export const satelliteMirrorStale = defineFixture({
  width: 1100,
  setup: seedRemote(() => mirrorSnapshot(true)),
  render: () => (
    <div className="bg-background p-3" style={{ height: 640 }}>
      <TaskStageBotsBoard />
    </div>
  )
})
