import { DEFAULT_BOTS_CONFIG, resolveTaskStagesBots } from '#shared/task-stages/task-stages-bots'
import type { TaskStagesSnapshot } from '#shared/task-stages/task-stages-types'
import {
  storeBoardTask,
  type StoreBoardSession
} from '#shared/task-stages/task-store/task-store-board'
import type { StoreTask } from '#shared/task-stages/task-store/task-store-types'
import type { TaskStageCardModel } from './task-stage-card-model'

/**
 * Made-up board data for the Bots and Stages view component fixtures (dev-only: imported by
 * *.fixture.tsx files only). No real task data.
 */

export const now = Date.now()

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

export const CARDS: TaskStageCardModel[] = [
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

export function baseSnapshot(): TaskStagesSnapshot {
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
export function storeSnapshot(): TaskStagesSnapshot {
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
    }),
    // Imported Linear backlog: no Herdr tab, old update time; stays visible as compact rows.
    ...[
      {
        id: 'ZHY-83',
        ownerBot: 'fanqie',
        title: '贵州番茄 settlement rounding',
        stage: 'plan' as const
      },
      {
        id: 'ZHY-86',
        ownerBot: 'fanqie',
        title: '番茄 replay viewer crash',
        stage: 'build' as const
      },
      {
        id: 'ZHY-90',
        ownerBot: 'vision',
        title: '雀魂 OCR on 2:1 screens',
        stage: 'build' as const
      },
      {
        id: 'ZHY-91',
        ownerBot: 'mayou',
        title: '麻友圈 club ranking export',
        stage: 'plan' as const
      }
    ].map((t) =>
      task({
        ...t,
        needsYou: null,
        notes: [],
        prs: [],
        links: [],
        updatedAt: iso(now - 40 * 86_400_000)
      })
    )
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

/** Store on but empty for every project: exactly the Herdr-card board (fallback). */
export function emptyStoreSnapshot(): TaskStagesSnapshot {
  return {
    ...baseSnapshot(),
    taskStore: {
      projects: ['zhy', 'duricor', 'ditlo', 'whippets'].map((project) => ({
        project,
        name: project,
        status: 'ok' as const,
        leadBot: project,
        open: [],
        history: []
      }))
    }
  }
}

/**
 * Borca-managed sessions (docs/borca-terminals-pilot.md), made up: ZHY-241 has a Borca client
 * session working beside its Herdr tab; ZHY-242 has a Borca review session waiting on a prompt.
 */
export function sessionsSnapshot(): TaskStagesSnapshot {
  const snapshot = storeSnapshot()
  const zhy = snapshot.taskStore!.projects[0]!
  const session = (
    id: string,
    title: string,
    role: string,
    live: StoreBoardSession['live']
  ): StoreBoardSession => ({
    id,
    backend: 'borca',
    title,
    role,
    machine: 'desktop',
    bot: 'mayou',
    status: 'running',
    terminal: `term_fixture_${id}`,
    startedAt: now - 25 * 60_000,
    live
  })
  const open = zhy.open.map((t) =>
    t.id === 'ZHY-241'
      ? {
          ...t,
          sessions: [
            session('ZHY-241-s1', 'ZHY-241-mayou-brade-client', 'client', {
              state: 'working',
              activity: 'Edit',
              stateSince: now - 3 * 60_000 - 12_000,
              lastMessage: null
            })
          ]
        }
      : t
  )
  open.splice(1, 0, {
    ...open[0]!,
    id: 'ZHY-242',
    title: 'Club ranking export',
    stage: 'build',
    needsYou: null,
    prs: [],
    lastNote: null,
    links: [],
    revision: 2,
    sessions: [
      session('ZHY-242-s1', 'ZHY-242-mayou-ranking-review', 'review', {
        state: 'permission',
        activity: null,
        stateSince: now - 90_000,
        lastMessage: 'May I run pnpm test in the fixture repo?'
      })
    ]
  })
  return {
    ...snapshot,
    taskStore: {
      projects: [
        {
          ...zhy,
          bots: ['zhy', 'fanqie', 'xiaoyao', 'zhangxin', 'mayou', 'lele', 'jinbaolai', 'vision'],
          open
        },
        ...snapshot.taskStore!.projects.slice(1)
      ]
    }
  }
}
