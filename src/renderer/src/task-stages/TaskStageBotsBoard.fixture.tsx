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
import { storeBoardTask } from '#shared/task-stages/task-store/task-store-board'
import type { StoreTask } from '#shared/task-stages/task-store/task-store-types'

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

function baseSnapshot(): TaskStagesSnapshot {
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

const iso = (ms: number) => new Date(ms).toISOString()

/** Made-up store tasks (docs/borca-task-store.md): one linked to a live tab, one imported. */
function storeSnapshot(): TaskStagesSnapshot {
  const base = baseSnapshot()
  const task = (over: Partial<StoreTask>): StoreTask => ({
    id: 'ZHY-241',
    project: 'zhy',
    ownerBot: 'mayou',
    unassigned: false,
    title: 'Align brade results',
    description: 'Compare brade totals between client and server.',
    state: 'open',
    stage: 'review',
    pinned: false,
    needsYou: { question: 'Merge PR #12 now?', raisedAt: iso(now - 5 * 60_000), by: 'bot:mayou' },
    notes: [{ at: iso(now - 20 * 60_000), by: 'bot:mayou', text: 'Server side done.' }],
    prs: [{ url: 'https://github.com/example/mayou/pull/12', addedAt: iso(now), by: 'bot:mayou' }],
    aliases: [],
    links: [
      {
        backend: 'herdr',
        machine: 'desktop',
        space: 'mayou',
        terminal: 't3w',
        tab: 'mayou-mjstats-sx-parity',
        role: 'client',
        linkedAt: iso(now),
        by: 'bot:mayou'
      }
    ],
    createdAt: iso(now - 3 * 3_600_000),
    updatedAt: iso(now - 60_000),
    closedAt: null,
    closingSummary: null,
    createdBy: 'bot:mayou',
    revision: 4,
    import: null,
    ...over
  })
  const open = [
    task({}),
    task({
      id: 'ZHY-81',
      ownerBot: 'zhy',
      unassigned: true,
      title: 'Imported backlog item',
      stage: 'plan',
      needsYou: null,
      notes: [],
      prs: [],
      links: []
    })
  ].map(storeBoardTask)
  return {
    ...base,
    generatedAt: now,
    taskStore: {
      projects: [
        {
          project: 'zhy',
          name: 'zhy',
          status: 'ok',
          leadBot: 'zhy',
          open,
          history: [
            {
              id: 'ZHY-77',
              ownerBot: 'lele',
              title: 'Old client fix',
              state: 'done',
              createdAt: now - 9 * 86_400_000,
              closedAt: now - 2 * 86_400_000,
              aliases: [],
              summary: 'Shipped in 1.15.',
              prs: ['https://github.com/example/lele/pull/3'],
              importedFrom: 'ZHY-77'
            },
            {
              id: 'ZHY-52',
              ownerBot: 'mayou',
              title: 'Dropped idea',
              state: 'cancelled',
              createdAt: now - 30 * 86_400_000,
              closedAt: now - 20 * 86_400_000,
              aliases: [],
              summary: null,
              prs: [],
              importedFrom: 'ZHY-52'
            }
          ]
        }
      ]
    }
  }
}

function seed(selection: string, withStore = false): () => void {
  const snapshot = withStore ? storeSnapshot : baseSnapshot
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

/** Borca task store on (docs/borca-task-store.md): store cards in zhy, Herdr cards elsewhere. */
export const zhyTaskStore = defineFixture({
  width: 1500,
  setup: seed('zhy', true),
  render: frame(600)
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
