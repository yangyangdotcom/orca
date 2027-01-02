import { describe, expect, it } from 'vitest'
import {
  storeBoardTaskLive,
  type StoreBoardData,
  type StoreSessionLive
} from '#shared/task-stages/task-store/task-store-board'
import { FIXTURE_NOW, fixtureBots } from '#shared/task-stages/task-store/task-store.test-fixture'
import type { StoreSession, StoreTask } from '#shared/task-stages/task-store/task-store-types'
import type { TaskStageTaskSnapshot } from '#shared/task-stages/task-stages-types'
import { NO_HIDDEN_CARDS } from './board-hide-finished-model'
import { stagesViewCards, storeBoardCards, storeClaimedWorktreeIds } from './store-board-cards'
import type { ResolvedStageIds, TaskStageCardModel } from './task-stage-card-model'

const bots = fixtureBots()
const iso = (ms: number) => new Date(ms).toISOString()
const RESOLVED: ResolvedStageIds = {
  plan: 'todo',
  build: 'in-progress',
  review: 'in-review',
  'needs-you': 'needs-you',
  done: 'completed'
}

function session(over: Partial<StoreSession> = {}): StoreSession {
  return {
    id: 'ZHY-241-s1',
    backend: 'borca',
    machine: 'desktop',
    title: 'ZHY-241-mayou-brade-client',
    role: 'client',
    bot: 'mayou',
    cwd: 'C:/Users/User/Documents/DL/fixture-repo',
    model: null,
    account: 'zhy',
    key: 'k1',
    terminal: 'term_1',
    claudeSessionId: null,
    status: 'running',
    startedAt: iso(FIXTURE_NOW),
    closedAt: null,
    closeReason: null,
    by: 'bot:mayou',
    ...over
  }
}

function task(over: Partial<StoreTask> = {}): StoreTask {
  return {
    id: 'ZHY-241',
    project: 'zhy',
    ownerBot: 'mayou',
    unassigned: false,
    title: 'Align brade results',
    description: '',
    state: 'open',
    stage: 'build',
    pinned: false,
    needsYou: null,
    notes: [],
    prs: [],
    aliases: [],
    links: [],
    createdAt: iso(FIXTURE_NOW),
    updatedAt: iso(FIXTURE_NOW),
    closedAt: null,
    closingSummary: null,
    createdBy: 'bot:mayou',
    revision: 1,
    import: null,
    ...over
  }
}

function storeOf(tasks: StoreTask[], live: Record<string, StoreSessionLive> = {}): StoreBoardData {
  return {
    projects: [
      {
        project: 'zhy',
        name: 'zhy',
        status: 'ok',
        leadBot: 'zhy',
        bots: ['zhy', 'mayou', 'lele'],
        open: tasks.map((t) => storeBoardTaskLive(t, (id) => live[id] ?? null)),
        history: []
      }
    ]
  }
}

const herdrCard = (over: Partial<TaskStageCardModel>): TaskStageCardModel => ({
  key: 'mayou/brade',
  worktreeId: null,
  game: 'mayou',
  machine: null,
  task: 'brade',
  tabNames: ['mayou-brade-review'],
  tabs: [{ terminal: 't3w', tab: 'mayou-brade-review', role: 'review', state: 'idle' }],
  stage: 'review',
  reason: '',
  statusId: 'in-review',
  writable: false,
  flag: null,
  steps: null,
  override: null,
  ...over
})

describe('Borca session rows on a store card', () => {
  it('shows Borca sessions beside Herdr tabs, with the Borca badge data and exact state', () => {
    const store = storeOf(
      [
        task({
          sessions: [session(), session({ id: 'ZHY-241-s2', status: 'closed', title: 'old' })],
          links: [
            {
              backend: 'herdr',
              machine: 'desktop',
              space: 'mayou',
              terminal: 't3w',
              tab: null,
              role: 'review',
              linkedAt: iso(FIXTURE_NOW),
              by: 'bot:mayou'
            }
          ]
        })
      ],
      {
        'ZHY-241-s1': {
          state: 'working',
          activity: 'Edit',
          stateSince: FIXTURE_NOW,
          lastMessage: null
        }
      }
    )
    const { cards } = storeBoardCards({ cards: [herdrCard({})], store, bots })
    const card = cards.find((c) => c.storeTask)!
    expect(card.tabs.map((t) => [t.terminal, t.state, t.borca?.state])).toEqual([
      ['borca:ZHY-241-s1', 'working', 'working'],
      ['t3w', 'idle', undefined]
    ])
    expect(card.tabs[0]).toMatchObject({
      tab: 'ZHY-241-mayou-brade-client',
      activity: 'Edit',
      role: 'build'
    })
    // Closed sessions are not rows.
    expect(card.tabs).toHaveLength(2)
  })

  it('flags the card Needs you when a Borca session waits on a prompt, a limit or an error', () => {
    for (const state of ['permission', 'question', 'usage-limit', 'account', 'error'] as const) {
      const store = storeOf([task({ sessions: [session()] })], {
        'ZHY-241-s1': { state, activity: null, stateSince: FIXTURE_NOW, lastMessage: null }
      })
      const card = storeBoardCards({ cards: [], store, bots }).cards[0]!
      expect(card.flag).toEqual({ kind: 'permission' })
      expect(card.tabs[0]?.state).toBe('permission')
    }
  })

  it('flags a session on the folder-trust prompt as "Trust folder?", unless another one needs permission', () => {
    const trust: StoreSessionLive = {
      state: 'trust',
      activity: null,
      stateSince: FIXTURE_NOW,
      lastMessage: null
    }
    const alone = storeBoardCards({
      cards: [],
      store: storeOf([task({ sessions: [session()] })], { 'ZHY-241-s1': trust }),
      bots
    }).cards[0]!
    expect(alone.flag).toEqual({ kind: 'permission', trust: true })
    expect(alone.tabs[0]).toMatchObject({ state: 'permission', borca: { state: 'trust' } })
    const mixed = storeBoardCards({
      cards: [],
      store: storeOf([task({ sessions: [session(), session({ id: 'ZHY-241-s2', key: 'k2' })] })], {
        'ZHY-241-s1': trust,
        'ZHY-241-s2': { ...trust, state: 'permission' }
      }),
      bots
    }).cards[0]!
    expect(mixed.flag).toEqual({ kind: 'permission' })
    // A working session next to the trust prompt does not change the flag.
    const withWorking = storeBoardCards({
      cards: [],
      store: storeOf([task({ sessions: [session(), session({ id: 'ZHY-241-s2', key: 'k2' })] })], {
        'ZHY-241-s1': trust,
        'ZHY-241-s2': { ...trust, state: 'working' }
      }),
      bots
    }).cards[0]!
    expect(withWorking.flag).toEqual({ kind: 'permission', trust: true })
  })

  it('shows a session the runtime has not seen yet as unknown (never idle)', () => {
    const card = storeBoardCards({
      cards: [],
      store: storeOf([task({ sessions: [session()] })]),
      bots
    }).cards[0]!
    expect(card.tabs[0]).toMatchObject({ state: 'unknown', borca: { state: 'unknown' } })
  })
})

describe('duplicate worktree card in the Stages view', () => {
  const worktreeCard = herdrCard({
    key: 'mayou/brade',
    worktreeId: 'repo-1::C:/DL/fixture-repo',
    tabs: [{ terminal: 't3w', tab: 'mayou-brade-review', role: 'review', state: 'idle' }]
  })
  const tasks: TaskStageTaskSnapshot[] = [
    {
      key: 'mayou/brade',
      game: 'mayou',
      machine: null,
      task: 'brade',
      worktreePath: null,
      source: 'herdr',
      sessions: [
        {
          id: 't3w',
          name: 'mayou-brade-review',
          role: 'review',
          state: 'idle',
          lastActivityAt: null
        }
      ],
      checklist: null,
      checklistSource: null,
      openDecisionForBen: false,
      prMerged: false,
      hostOnline: true
    }
  ]
  const linked = { cardsByWorktreeId: { [worktreeCard.worktreeId!]: worktreeCard }, tasks }
  const linkedStore = storeOf([
    task({
      links: [
        {
          backend: 'herdr',
          machine: 'desktop',
          space: 'mayou',
          terminal: 't3w',
          tab: null,
          role: 'review',
          linkedAt: iso(FIXTURE_NOW),
          by: 'bot:mayou'
        }
      ]
    })
  ])

  it('hides the worktree card when a store task links all of its Herdr tabs, and moves the tab', () => {
    const ids = storeClaimedWorktreeIds({ herdrOnlyCards: [], linked, store: linkedStore, bots })
    expect([...ids]).toEqual([worktreeCard.worktreeId])
    const cards = stagesViewCards({
      herdrOnlyCards: [],
      hidden: NO_HIDDEN_CARDS,
      showHidden: false,
      store: linkedStore,
      bots,
      resolved: RESOLVED,
      linked
    })
    expect(cards).toHaveLength(1)
    expect(cards[0]?.storeTask?.id).toBe('ZHY-241')
    expect(cards[0]?.tabs.map((t) => t.terminal)).toEqual(['t3w'])
  })

  it('keeps the worktree card when it still holds a tab no store task took', () => {
    const two = {
      ...worktreeCard,
      tabs: [
        ...worktreeCard.tabs,
        {
          terminal: 't40',
          tab: 'mayou-brade-client',
          role: 'build' as const,
          state: 'working' as const
        }
      ]
    }
    const twoTasks: TaskStageTaskSnapshot[] = [
      {
        ...tasks[0]!,
        sessions: [
          ...tasks[0]!.sessions,
          {
            id: 't40',
            name: 'mayou-brade-client',
            role: 'build',
            state: 'working',
            lastActivityAt: null
          }
        ]
      }
    ]
    const ids = storeClaimedWorktreeIds({
      herdrOnlyCards: [],
      linked: { cardsByWorktreeId: { [two.worktreeId!]: two }, tasks: twoTasks },
      store: linkedStore,
      bots
    })
    expect(ids.size).toBe(0)
  })

  it('changes nothing while the store is off or holds no tasks', () => {
    for (const store of [undefined, { projects: [] }, storeOf([])]) {
      expect(storeClaimedWorktreeIds({ herdrOnlyCards: [], linked, store, bots }).size).toBe(0)
      expect(
        stagesViewCards({
          herdrOnlyCards: [],
          hidden: NO_HIDDEN_CARDS,
          showHidden: false,
          store,
          bots,
          resolved: RESOLVED,
          linked
        })
      ).toEqual([])
    }
  })
})
