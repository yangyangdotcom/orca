import { defineFixture } from '../component-fixtures/component-fixture'
import type { TaskStagesSnapshot } from '#shared/task-stages/task-stages-types'
import { TaskStageBotsView } from './TaskStageBotsView'
import { useTaskStagesStore } from './task-stages-store'
import { NO_HIDDEN_CARDS } from './board-hide-finished-model'
import { overviewMirrorSnapshot, overviewSnapshot } from './bots-overview-fixtures'
import type { BotsMode } from './bots-overview-model'

/** The Bots view's Overview (borca.16) on made-up data: needs-you, blocked, check, PR status. */

function seed(snapshot: () => TaskStagesSnapshot, selection: string, mode: BotsMode = 'overview') {
  return () => {
    const s = snapshot()
    Reflect.set(window.api, 'taskStages', {
      snapshot: async () => s,
      onChanged: () => () => undefined,
      readHerdrTab: async () => ({ ok: true, output: '● Bash(pnpm test)\n  ⎿  Running…' }),
      focusHerdrTab: async () => ({ ok: true }),
      borcaReadSession: async () => ({ ok: true, output: '⏺ Which PR should I merge first?' }),
      borcaFocusSession: async () => ({ ok: true }),
      borcaSendSession: async () => ({ ok: true })
    })
    useTaskStagesStore.setState({
      snapshot: s,
      herdrOnlyCards: [],
      cardsByWorktreeId: {},
      hiddenCards: NO_HIDDEN_CARDS,
      showHiddenCards: false,
      boardView: 'bots',
      botsSelection: selection,
      botsMode: mode
    })
  }
}

const render = () => (
  <div className="bg-background p-4">
    <TaskStageBotsView />
  </div>
)

export const overviewNeedsYou = defineFixture({
  width: 1280,
  setup: seed(overviewSnapshot, 'all'),
  render
})
export const overviewZhy = defineFixture({
  width: 1280,
  setup: seed(overviewSnapshot, 'zhy'),
  render
})
export const overviewMirror = defineFixture({
  width: 1280,
  setup: seed(() => overviewMirrorSnapshot(false), 'all'),
  render
})
export const overviewMirrorStale = defineFixture({
  width: 1280,
  setup: seed(() => overviewMirrorSnapshot(true), 'all'),
  render
})
export const detailedNeedsYou = defineFixture({
  width: 1280,
  setup: seed(overviewSnapshot, 'zhy', 'detailed'),
  render: () => (
    <div className="bg-background p-4" style={{ height: 700 }}>
      <TaskStageBotsView />
    </div>
  )
})
