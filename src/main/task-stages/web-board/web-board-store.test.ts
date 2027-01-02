import { request } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import {
  storeBoardTask,
  type StoreBoardData,
  type StoreHistoryEntry
} from '#shared/task-stages/task-store/task-store-board'
import { FIXTURE_NOW, fixtureBots } from '#shared/task-stages/task-store/task-store.test-fixture'
import type { StoreTask } from '#shared/task-stages/task-store/task-store-types'
import type {
  TaskStageTaskSnapshot,
  TaskStagesSnapshot
} from '#shared/task-stages/task-stages-types'
import { WEB_BOARD_CLIENT_JS } from './web-board-client'
import { WebBoardModel, webBoardTerminals } from './web-board-model'
import { WebBoardServer } from './web-board-server'
import { webStoreHistory } from './web-board-store'

const iso = (ms: number) => new Date(ms).toISOString()

const herdrTask = (over: Partial<TaskStageTaskSnapshot>): TaskStageTaskSnapshot => ({
  key: 'mayou/brade',
  game: 'mayou',
  machine: null,
  task: 'brade',
  worktreePath: null,
  source: 'herdr',
  sessions: [
    {
      id: 't3w',
      name: 'mayou-brade-client',
      role: 'build',
      state: 'working',
      lastActivityAt: FIXTURE_NOW,
      stateSince: FIXTURE_NOW - 60_000
    }
  ],
  checklist: null,
  checklistSource: null,
  openDecisionForBen: false,
  prMerged: false,
  hostOnline: true,
  ...over
})

const storeTask = (over: Partial<StoreTask>): StoreTask => ({
  id: 'ZHY-241',
  project: 'zhy',
  ownerBot: 'mayou',
  unassigned: false,
  title: 'Align brade results',
  description: '',
  state: 'open',
  stage: 'review',
  pinned: false,
  needsYou: { question: 'Merge PR #12?', raisedAt: iso(FIXTURE_NOW), by: 'bot:mayou' },
  notes: [],
  prs: [],
  aliases: [],
  links: [
    {
      backend: 'herdr',
      machine: 'desktop',
      space: 'mayou',
      terminal: 't3w',
      tab: null,
      role: 'client',
      linkedAt: iso(FIXTURE_NOW),
      by: 'bot:mayou'
    }
  ],
  createdAt: iso(FIXTURE_NOW),
  updatedAt: iso(FIXTURE_NOW),
  closedAt: null,
  closingSummary: null,
  createdBy: 'bot:mayou',
  revision: 2,
  import: null,
  ...over
})

const history: StoreHistoryEntry[] = [
  {
    id: 'ZHY-77',
    ownerBot: 'lele',
    title: 'Old fix',
    state: 'done',
    createdAt: 1,
    closedAt: 2,
    aliases: [],
    summary: 'Shipped',
    prs: [],
    importedFrom: 'ZHY-77'
  },
  {
    id: 'ZHY-90',
    ownerBot: 'mayou',
    title: 'Renamed',
    state: 'cancelled',
    createdAt: 1,
    closedAt: 3,
    aliases: ['OLD-4'],
    summary: null,
    prs: [],
    importedFrom: 'OLD-4'
  }
]

function snapshot(taskStore?: StoreBoardData): TaskStagesSnapshot {
  return {
    enabled: true,
    generatedAt: FIXTURE_NOW,
    stallMinutes: 10,
    stageIds: { plan: 'a', build: 'b', review: 'c', 'needs-you': 'd', done: 'e' },
    tasks: [
      herdrTask({}),
      herdrTask({
        key: 'macbook:ditlo/x',
        game: 'ditlo',
        machine: 'macbook',
        task: 'x',
        sessions: [
          {
            id: 'macbook/t1',
            name: 'ditlo-x',
            role: 'build',
            state: 'idle',
            lastActivityAt: FIXTURE_NOW
          }
        ]
      })
    ],
    overrides: {},
    bots: fixtureBots(),
    ...(taskStore ? { taskStore } : {})
  }
}

const store = (): StoreBoardData => ({
  projects: [
    {
      project: 'zhy',
      name: 'zhy',
      status: 'ok',
      leadBot: 'zhy',
      open: [storeBoardTask(storeTask({}))],
      history
    },
    { project: 'ditlo', name: 'Ditlo', status: 'ok', leadBot: 'ditlo', open: [], history: [] }
  ]
})

describe('phone board with the task store', () => {
  it('is unchanged without store data (fallback)', () => {
    const plain = new WebBoardModel().build(snapshot(), FIXTURE_NOW)
    const empty = new WebBoardModel().build(snapshot({ projects: [] }), FIXTURE_NOW)
    expect(empty).toEqual(plain)
    expect(plain.bots!.sections.every((s) => !s.store)).toBe(true)
  })

  it('shows a store card in its owner lane with the linked tab, question and attention', () => {
    const view = new WebBoardModel().build(snapshot(store()), FIXTURE_NOW)
    const card = view.cards.find((c) => c.key === 'store:ZHY-241')!
    expect(card).toMatchObject({
      task: 'Align brade results',
      taskKey: 'ZHY-241',
      stage: 'needs-you',
      attention: true,
      store: { id: 'ZHY-241', needsYou: 'Merge PR #12?', ownerBot: 'mayou' }
    })
    expect(card.tabs.map((t) => t.terminal)).toEqual(['t3w'])
    // The tab left its Herdr card, which had no other tab.
    expect(view.cards.some((c) => c.key === 'mayou/brade')).toBe(false)
    const zhy = view.bots!.sections.find((s) => s.id === 'zhy')!
    expect(zhy.store).toBe(true)
    expect(zhy.lanes.find((l) => l.id === 'mayou')!.visible.current).toEqual(['store:ZHY-241'])
    // Ditlo has no store tasks: its Herdr card stays and it is not store-backed.
    expect(view.bots!.sections.find((s) => s.id === 'ditlo')!.store).toBe(false)
    expect(view.cards.some((c) => c.key === 'macbook:ditlo/x')).toBe(true)
    // Output reads still allowed for the linked terminal (it is on the board).
    expect(webBoardTerminals(view).has('t3w')).toBe(true)
  })

  it('keeps an old open task without tabs visible (not hidden), as on the desktop', () => {
    const old = iso(FIXTURE_NOW - 30 * 24 * 60 * 60_000)
    const data = store()
    data.projects[0]!.open.push(
      storeBoardTask(
        storeTask({
          id: 'ZHY-5',
          title: 'Backlog',
          needsYou: null,
          links: [],
          updatedAt: old,
          stage: 'plan'
        })
      )
    )
    const view = new WebBoardModel().build(snapshot(data), FIXTURE_NOW)
    expect(view.cards.find((c) => c.key === 'store:ZHY-5')).toMatchObject({
      hidden: null,
      tabs: []
    })
    const lane = view
      .bots!.sections.find((s) => s.id === 'zhy')!
      .lanes.find((l) => l.id === 'mayou')!
    expect(lane.visible.others).toContain('store:ZHY-5')
    expect(lane.visible.hiddenCount).toBe(0)
  })

  it('lists Borca sessions on store cards (title, state, machine), read-only, and a trust prompt needs Ben', () => {
    const data = store()
    const session = (id: string, machine: string, state: 'working' | 'trust') => ({
      id,
      backend: 'borca' as const,
      title: `${id}-title`,
      role: 'client',
      machine,
      bot: 'mayou',
      status: 'running' as const,
      terminal: `term_${id}`,
      startedAt: FIXTURE_NOW - 60_000,
      live: { state, activity: null, stateSince: FIXTURE_NOW - 30_000, lastMessage: null }
    })
    data.projects[0]!.open.push({
      ...storeBoardTask(storeTask({ id: 'ZHY-7', title: 'Remote', needsYou: null, links: [] })),
      sessions: [
        session('ZHY-7-s1', 'mac-mini', 'working'),
        session('ZHY-7-s2', 'desktop', 'trust')
      ]
    })
    const view = new WebBoardModel().build(snapshot(data), FIXTURE_NOW)
    const card = view.cards.find((c) => c.key === 'store:ZHY-7')!
    expect(card.store!.sessions).toEqual([
      expect.objectContaining({
        id: 'ZHY-7-s1',
        machine: 'mac-mini',
        state: 'working',
        coarse: 'working'
      }),
      expect.objectContaining({
        id: 'ZHY-7-s2',
        machine: 'desktop',
        state: 'trust',
        coarse: 'permission'
      })
    ])
    expect(card.attention).toBe(true)
    // The phone card carries the same flag as the desktop card: its badge reads "Trust folder?".
    expect(card.flag).toEqual({ kind: 'permission', trust: true })
    expect(card.activity).toBe('Trust prompt: Ben answers it')
    // Sessions are not readable terminals on the phone (no /api/tab for them).
    expect([...webBoardTerminals(view)].some((t) => t.includes('ZHY-7'))).toBe(false)
    expect(WEB_BOARD_CLIENT_JS).toContain('data-borca-session')
  })

  it('searches History per project and refuses other projects', () => {
    expect(webStoreHistory(store(), 'zhy', 'old-4')!.map((e) => e.id)).toEqual(['ZHY-90'])
    expect(webStoreHistory(store(), 'zhy', '')!).toHaveLength(2)
    expect(webStoreHistory(store(), 'whippets', '')).toBeNull()
    expect(webStoreHistory(undefined, 'zhy', '')).toBeNull()
  })

  it('keeps the composed client script valid, self-contained and read-only', () => {
    expect(() => new Function(WEB_BOARD_CLIENT_JS)).not.toThrow()
    expect(WEB_BOARD_CLIENT_JS).toContain("'/api/history?project='")
    expect(WEB_BOARD_CLIENT_JS).not.toContain('/*HISTORY*/')
    expect(WEB_BOARD_CLIENT_JS).not.toMatch(/innerHTML|method:\s*'(POST|PATCH|PUT|DELETE)'/)
  })
})

describe('phone board server: /api/history', () => {
  let server: WebBoardServer | null = null
  afterEach(async () => {
    await server?.close()
  })

  function get(
    port: number,
    path: string,
    token: string | null
  ): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port,
          path,
          headers: token ? { Authorization: `Bearer ${token}` } : {}
        },
        (res) => {
          let body = ''
          res.on('data', (c) => (body += c))
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
        }
      )
      req.on('error', reject)
      req.end()
    })
  }

  it('answers History behind the token, read-only', async () => {
    const token = 'T'.repeat(43)
    const model = new WebBoardModel()
    server = new WebBoardServer({
      token,
      view: () => model.build(snapshot(store()), FIXTURE_NOW),
      readTab: async () => ({ ok: true, output: '' }),
      history: (project, q) => webStoreHistory(store(), project, q)
    })
    const { port } = await server.listen('127.0.0.1', 0)
    expect((await get(port, '/api/history?project=zhy', null)).status).toBe(401)
    const ok = await get(port, '/api/history?project=zhy&q=shipped', token)
    expect(ok.status).toBe(200)
    expect(JSON.parse(ok.body).entries.map((e: { id: string }) => e.id)).toEqual(['ZHY-77'])
    expect((await get(port, '/api/history?project=whippets', token)).status).toBe(404)
  })
})
