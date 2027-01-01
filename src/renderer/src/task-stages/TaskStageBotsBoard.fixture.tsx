import { defineFixture } from '../component-fixtures/component-fixture'
import {
  DEFAULT_BOTS_CONFIG,
  resolveTaskStagesBots
} from '../../../shared/task-stages/task-stages-bots'
import type { TaskStagesSnapshot } from '../../../shared/task-stages/task-stages-types'
import type { TaskStageCardModel } from './task-stage-card-model'
import { TaskStageBotsBoard } from './TaskStageBotsBoard'
import { useTaskStagesStore } from './task-stages-store'
import { NO_HIDDEN_CARDS } from './board-hide-finished-model'

const now = Date.now()

const card = (over: Partial<TaskStageCardModel>): TaskStageCardModel => ({
  key: 'mayou/brade',
  worktreeId: null,
  game: 'mayou',
  machine: null,
  task: 'brade',
  tabNames: ['mayou-brade-client'],
  tabs: [{ terminal: 't1', tab: 'mayou-brade-client', role: 'build', state: 'working' }],
  stage: 'build',
  reason: 'build started',
  statusId: 'in-progress',
  writable: false,
  flag: null,
  steps: null,
  override: null,
  ...over
})

const CARDS: TaskStageCardModel[] = [
  card({
    key: 'mayou/mjstats-sx-parity',
    task: 'mjstats-sx-parity',
    tabNames: ['mayou-mjstats-sx-parity', 'mayou-mjstats-sx-review'],
    tabs: [
      {
        terminal: 't3w',
        tab: 'mayou-mjstats-sx-parity',
        role: 'build',
        state: 'permission',
        activity: 'Bash: pnpm test',
        stateSince: now - 4 * 60_000,
        turns: 31
      },
      {
        terminal: 't3z',
        tab: 'mayou-mjstats-sx-review',
        role: 'review',
        state: 'idle',
        stateSince: now - 50 * 60_000
      }
    ],
    flag: { kind: 'permission' }
  }),
  card({
    key: 'mayou/brade',
    tabs: [
      {
        terminal: 't40',
        tab: 'mayou-brade-client',
        role: 'build',
        state: 'idle',
        stateSince: now - 3 * 3_600_000
      }
    ]
  }),
  card({
    key: 'lele/ZHY-81-longyan01-rules',
    game: 'lele',
    task: 'ZHY-81-longyan01-rules',
    tabNames: ['ZHY-81-longyan01-rules', 'lele-plan'],
    tabs: [
      {
        terminal: 't41',
        tab: 'ZHY-81-longyan01-rules',
        role: 'build',
        state: 'working',
        activity: 'Editing server/rules/longyan.ts',
        stateSince: now - 185_000,
        turns: 12
      },
      { terminal: 't42', tab: 'lele-plan', role: 'plan', state: 'idle', stateSince: now - 900_000 }
    ],
    steps: [
      { label: 'Rules table', state: 'done' },
      { label: 'Server handler', state: 'in-progress' },
      { label: 'Client UI', state: 'todo' }
    ]
  }),
  card({
    key: 'xiaoyao/shared-cost-flat',
    game: 'xiaoyao',
    task: 'shared-cost-flat',
    stage: 'review',
    tabNames: ['xiaoyao-shared-cost-flat-review'],
    tabs: [
      {
        terminal: 't43',
        tab: 'xiaoyao-shared-cost-flat-review',
        role: 'review',
        state: 'working',
        activity: 'Reading diff',
        stateSince: now - 62_000,
        turns: 4
      }
    ]
  }),
  card({
    key: 'jinbaolai/client',
    game: 'jinbaolai',
    task: 'client',
    tabNames: ['jinbaolai-client'],
    tabs: [
      {
        terminal: 't44',
        tab: 'jinbaolai-client',
        role: 'build',
        state: 'idle',
        stateSince: now - 20 * 60_000
      }
    ]
  }),
  card({
    key: 'mac-mini:majsoul/ocr-fix',
    game: 'majsoul',
    machine: 'mac-mini',
    task: 'ocr-fix',
    tabNames: ['majsoul-ocr-fix'],
    tabs: [
      {
        terminal: 'mac-mini/t16',
        tab: 'majsoul-ocr-fix',
        role: 'build',
        state: 'working',
        activity: 'Running vision eval',
        stateSince: now - 11 * 60_000,
        turns: 7
      }
    ]
  }),
  card({
    key: 'macbook:duricor/emc-tool',
    game: 'duricor',
    machine: 'macbook',
    task: 'emc-tool',
    tabNames: ['duricor-emc-tool'],
    tabs: [
      {
        terminal: 'macbook/t2',
        tab: 'duricor-emc-tool',
        role: 'build',
        state: 'idle',
        stateSince: now - 2 * 3_600_000
      }
    ]
  }),
  card({
    key: 'laptop:aibotplatform/old-sync',
    game: 'aibotplatform',
    machine: 'laptop',
    task: 'old-sync',
    tabNames: ['aibotplatform-old-sync'],
    tabs: [
      { terminal: 'laptop/t9', tab: 'aibotplatform-old-sync', role: 'build', state: 'unknown' }
    ],
    flag: { kind: 'offline' }
  })
]

function snapshot(): TaskStagesSnapshot {
  return {
    enabled: true,
    generatedAt: now,
    stallMinutes: 10,
    stageIds: {
      plan: 'todo',
      build: 'in-progress',
      review: 'in-review',
      'needs-you': 'needs-you',
      done: 'completed'
    },
    tasks: [],
    overrides: {},
    bots: resolveTaskStagesBots({ ...DEFAULT_BOTS_CONFIG, localMachine: 'desktop' }, null)
  }
}

function seed(selection: string): () => void {
  return () => {
    Reflect.set(window.api, 'taskStages', {
      snapshot: async () => snapshot(),
      onChanged: () => () => undefined,
      readHerdrTab: async () => ({ ok: true, output: '● Bash(pnpm test)\n  ⎿  Running…' }),
      focusHerdrTab: async () => ({ ok: true })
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
