import { describe, expect, it } from 'vitest'
import { selectBotBoard } from '#shared/task-stages/task-stages-bot-board'
import {
  storeBoardTask,
  type StoreBoardData,
  type StoreBoardProject
} from '#shared/task-stages/task-store/task-store-board'
import { FIXTURE_NOW, fixtureBots } from '#shared/task-stages/task-store/task-store.test-fixture'
import type { StoreTask } from '#shared/task-stages/task-store/task-store-types'
import { buildDesktopBotBoard } from './bots-board-model'
import { stagesViewCards, storeBoardCards } from './store-board-cards'
import type { TaskStageCardModel } from './task-stage-card-model'

const bots = fixtureBots()
const HOUR = 60 * 60 * 1000

const herdr = (over: Partial<TaskStageCardModel>): TaskStageCardModel => ({
  key: 'mayou/brade',
  worktreeId: null,
  game: 'mayou',
  machine: null,
  task: 'brade',
  tabNames: ['mayou-brade-client'],
  tabs: [
    {
      terminal: 't1',
      tab: 'mayou-brade-client',
      role: 'build',
      state: 'working',
      stateSince: FIXTURE_NOW
    }
  ],
  stage: 'build',
  reason: '',
  statusId: null,
  writable: false,
  flag: null,
  steps: null,
  override: null,
  ...over
})

const iso = (ms: number) => new Date(ms).toISOString()

function storeTask(over: Partial<StoreTask>): StoreTask {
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
    createdAt: iso(FIXTURE_NOW - HOUR),
    updatedAt: iso(FIXTURE_NOW - HOUR),
    closedAt: null,
    closingSummary: null,
    createdBy: 'bot:mayou',
    revision: 1,
    import: null,
    ...over
  }
}

function project(
  id: string,
  tasks: StoreTask[],
  over: Partial<StoreBoardProject> = {}
): StoreBoardProject {
  return {
    project: id,
    name: id,
    status: 'ok',
    leadBot: id,
    open: tasks.filter((t) => t.state === 'open').map(storeBoardTask),
    history: [],
    ...over
  }
}

const link = (machine: string, space: string, terminal: string, tab: string | null = null) => ({
  backend: 'herdr' as const,
  machine,
  space,
  terminal,
  tab,
  role: 'client',
  linkedAt: iso(FIXTURE_NOW),
  by: 'bot:mayou'
})

function run(cards: TaskStageCardModel[], store: StoreBoardData | undefined) {
  return storeBoardCards({ cards, store, bots })
}

describe('storeBoardCards: fallback', () => {
  const cards = [
    herdr({}),
    herdr({ key: 'macbook:ditlo/x', game: 'ditlo', machine: 'macbook', task: 'x' })
  ]

  it('leaves the Herdr cards exactly as they are when the store is off, empty or unavailable', () => {
    for (const store of [
      undefined,
      { projects: [] },
      { projects: [project('zhy', [])] },
      {
        projects: [
          { ...project('zhy', [storeTask({})]), status: 'unavailable' as const, error: 'broken' }
        ]
      }
    ]) {
      const out = run(cards, store)
      expect(out.cards).toEqual(cards)
      expect(out.storeProjects.size).toBe(0)
    }
  })

  it('treats a project with only History as store-backed (it gets the History view)', () => {
    const store = {
      projects: [
        project('zhy', [], {
          history: [
            {
              id: 'ZHY-1',
              ownerBot: 'mayou',
              title: 't',
              state: 'done',
              createdAt: 0,
              closedAt: 0,
              aliases: [],
              summary: null,
              prs: [],
              importedFrom: null
            }
          ]
        })
      ]
    }
    const out = run(cards, store)
    expect([...out.storeProjects]).toEqual(['zhy'])
    expect(out.cards).toEqual(cards)
  })
})

describe('storeBoardCards: store cards', () => {
  it('moves a linked tab from its Herdr card onto the store card, with live state', () => {
    const two = herdr({
      tabNames: ['mayou-brade-client', 'mayou-brade-review'],
      tabs: [
        {
          terminal: 't1',
          tab: 'mayou-brade-client',
          role: 'build',
          state: 'permission',
          stateSince: FIXTURE_NOW
        },
        { terminal: 't2', tab: 'mayou-brade-review', role: 'review', state: 'idle' }
      ],
      flag: { kind: 'permission' }
    })
    const store = {
      projects: [project('zhy', [storeTask({ links: [link('desktop', 'mayou', 't1')] })])]
    }
    const out = run([two], store)
    const sc = out.cards.find((c) => c.storeTask)!
    expect(sc).toMatchObject({
      key: 'store:ZHY-241',
      task: 'Align brade results',
      laneBot: 'mayou',
      stage: 'build'
    })
    expect(sc.tabs.map((t) => [t.terminal, t.state])).toEqual([['t1', 'permission']])
    expect(sc.flag).toEqual({ kind: 'permission' })
    const rest = out.cards.find((c) => c.key === 'mayou/brade')!
    expect(rest.tabs.map((t) => t.terminal)).toEqual(['t2'])
    expect(rest.tabNames).toEqual(['mayou-brade-review'])
    // The permission tab moved to the store card, so the leftover card no longer needs Ben.
    expect(rest.flag).toBeNull()
  })

  it('takes a whole Herdr card named with the task id or an old Linear key', () => {
    const named = herdr({
      key: 'mayou/ZHY-81-rules',
      task: 'ZHY-81-rules',
      tabNames: ['ZHY-81-rules-client'],
      tabs: [{ terminal: 't5', tab: 'ZHY-81-rules-client', role: 'build', state: 'idle' }]
    })
    const store = {
      projects: [project('zhy', [storeTask({ id: 'ZHY-300', aliases: ['ZHY-81'] })])]
    }
    const out = run([named, herdr({})], store)
    expect(out.cards.map((c) => c.key)).toEqual(['store:ZHY-300', 'mayou/brade'])
    expect(out.cards[0]!.tabs.map((t) => t.terminal)).toEqual(['t5'])
  })

  it('matches a link by tab name when the terminal id changed', () => {
    const store = {
      projects: [
        project('zhy', [
          storeTask({ links: [link('desktop', 'mayou', 't99', 'mayou-brade-client')] })
        ])
      ]
    }
    expect(run([herdr({})], store).cards.map((c) => c.key)).toEqual(['store:ZHY-241'])
  })

  it('never takes a tab of another project, even with the same terminal id or key', () => {
    const ditloCard = herdr({
      key: 'macbook:ditlo/ZHY-241-x',
      game: 'ditlo',
      machine: 'macbook',
      task: 'ZHY-241-x',
      tabs: [{ terminal: 'macbook/t1', tab: 'ditlo-x', role: 'build', state: 'working' }]
    })
    const store = {
      projects: [project('zhy', [storeTask({ links: [link('macbook', 'ditlo', 't1')] })])]
    }
    const out = run([ditloCard], store)
    expect(out.cards.find((c) => c.key === 'macbook:ditlo/ZHY-241-x')).toEqual(ditloCard)
    expect(out.cards.find((c) => c.storeTask)!.tabs).toEqual([])
  })

  it('puts a task of an unknown owner in the lead lane, and groups lanes by owner', () => {
    const store = {
      projects: [
        project('zhy', [
          storeTask({}),
          storeTask({ id: 'ZHY-2', ownerBot: 'ghost', unassigned: true })
        ]),
        project('ditlo', [storeTask({ id: 'DIT-1', project: 'ditlo', ownerBot: 'ditlo' })])
      ]
    }
    const out = run([], store)
    const board = buildDesktopBotBoard({
      cards: out.cards,
      bots,
      hiddenKeys: new Set<string>(),
      showHidden: false
    })
    const zhy = selectBotBoard(board, 'zhy').sections[0]!
    const lane = (id: string) => zhy.lanes.find((l) => l.id === id)!.all.map((c) => c.key)
    expect(lane('mayou')).toEqual(['store:ZHY-241'])
    expect(lane('zhy')).toEqual(['store:ZHY-2'])
    // The zhy selection never shows the Ditlo task.
    expect(zhy.lanes.flatMap((l) => l.all.map((c) => c.key))).not.toContain('store:DIT-1')
    expect(selectBotBoard(board, 'ditlo').sections[0]!.lanes[0]!.all.map((c) => c.key)).toEqual([
      'store:DIT-1'
    ])
  })

  it('never hides open store tasks: old imported backlog without tabs stays visible', () => {
    const old = iso(FIXTURE_NOW - 30 * 24 * HOUR)
    const store = {
      projects: [
        project('zhy', [
          storeTask({ id: 'ZHY-1', updatedAt: old, stage: 'plan' }),
          storeTask({
            id: 'ZHY-2',
            updatedAt: old,
            needsYou: { question: 'Merge?', raisedAt: old, by: 'bot:mayou' }
          }),
          storeTask({ id: 'ZHY-3', updatedAt: old, links: [link('desktop', 'mayou', 't1')] })
        ])
      ]
    }
    // t1 is an idle tab whose last activity is a month old.
    const idle = herdr({
      tabs: [
        {
          terminal: 't1',
          tab: 'mayou-brade-client',
          role: 'build',
          state: 'idle',
          stateSince: FIXTURE_NOW - 30 * 24 * HOUR
        }
      ]
    })
    const out = run([idle], store)
    expect(out.cards.find((c) => c.key === 'store:ZHY-2')!.stage).toBe('needs-you')
    const board = buildDesktopBotBoard({
      cards: out.cards,
      bots,
      hiddenKeys: new Set(),
      showHidden: false
    })
    const mayou = selectBotBoard(board, 'zhy').sections[0]!.lanes.find((l) => l.id === 'mayou')!
    expect(mayou.state).toBe('needs-you')
    expect(mayou.current.map((c) => c.key)).toEqual(['store:ZHY-2'])
    expect(mayou.others.map((c) => c.key).sort()).toEqual(['store:ZHY-1', 'store:ZHY-3'])
    expect(mayou.hiddenCount).toBe(0)
  })
})

describe('stagesViewCards (desktop Stages view)', () => {
  const resolved = {
    plan: 'todo',
    build: 'in-progress',
    review: 'in-review',
    'needs-you': 'needs-you',
    done: 'completed'
  }
  const cards = [
    herdr({ statusId: 'in-progress' }),
    herdr({
      key: 'lele/ui',
      game: 'lele',
      task: 'ui',
      statusId: 'todo',
      tabNames: ['lele-ui'],
      tabs: [{ terminal: 't7', tab: 'lele-ui', role: 'build', state: 'idle' }]
    })
  ]
  const hidden = { worktreeIds: [], herdrKeys: ['lele/ui'] }
  const args = (store: StoreBoardData | undefined) => ({
    herdrOnlyCards: cards,
    hidden,
    showHidden: false,
    store,
    bots,
    resolved
  })

  it('is exactly the old hide-filtered Herdr list when the store is off, empty or unavailable', () => {
    for (const store of [
      undefined,
      { projects: [] },
      { projects: [project('zhy', [])] },
      {
        projects: [
          { ...project('zhy', [storeTask({})]), status: 'unavailable' as const, error: 'x' }
        ]
      }
    ]) {
      expect(stagesViewCards(args(store))).toEqual([cards[0]])
    }
    expect(stagesViewCards({ ...args(undefined), showHidden: true })).toEqual(cards)
    expect(
      stagesViewCards({ ...args({ projects: [project('zhy', [storeTask({})])] }), bots: null })
    ).toEqual([cards[0]])
  })

  it('puts store tasks in their stage column and drops a Herdr card whose tabs they took', () => {
    const store = {
      projects: [
        project('zhy', [
          storeTask({ id: 'ZHY-241', stage: 'review', links: [link('desktop', 'mayou', 't1')] }),
          storeTask({ id: 'ZHY-5', stage: 'plan' }),
          storeTask({
            id: 'ZHY-6',
            stage: 'build',
            needsYou: { question: 'q', raisedAt: iso(FIXTURE_NOW), by: 'b' }
          })
        ])
      ]
    }
    const out = stagesViewCards(args(store))
    expect(out.map((c) => [c.key, c.statusId])).toEqual([
      ['store:ZHY-241', 'in-review'],
      ['store:ZHY-5', 'todo'],
      ['store:ZHY-6', 'needs-you']
    ])
    // mayou/brade gave its only tab to ZHY-241, and the hidden lele card stays hidden.
    expect(out.some((c) => c.key === 'mayou/brade' || c.key === 'lele/ui')).toBe(false)
    // A board without a Needs-you column: that store card has no column (like Herdr cards).
    const noNeeds = stagesViewCards({
      ...args(store),
      resolved: { ...resolved, 'needs-you': null }
    })
    expect(noNeeds.find((c) => c.key === 'store:ZHY-6')!.statusId).toBeNull()
  })
})
