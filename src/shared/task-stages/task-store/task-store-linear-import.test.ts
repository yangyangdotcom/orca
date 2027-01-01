import { parseLinearExport } from './task-store-linear-export'
import { describe, expect, it } from 'vitest'
import { parseCreateTaskInput, parseUpdateTaskInput } from './task-store-input'
import {
  assignLinearIssueBot,
  linearIssueStage,
  linearIssueState,
  planLinearImport
} from './task-store-linear-import'
import {
  createStoreTask,
  findStoreTask,
  updateStoreTask,
  type ProjectState
} from './task-store-mutations'
import { ADMIN, FIXTURE_NOW, fixtureRegistry, fixtureState } from './task-store.test-fixture'
import { botByGameName } from './task-store-bot-aliases'
import { DEFAULT_PROJECT_BOT_IDS } from './task-store-registry'
import { DEFAULT_BOTS, DURICOR_EMC_TOOL_BOT_ID, DURICOR_WPT_5G_BOT_ID } from '../task-stages-bots'
import { TaskStoreError } from './task-store-types'

/** A made-up export in the documented format; no real Linear data. */
function fixtureExport(over: Record<string, unknown> = {}) {
  return {
    format: 'borca-linear-export',
    version: 1,
    project: 'zhy',
    workspace: { id: 'ws-fixture', name: 'Fixture workspace' },
    exportedAt: '2027-01-02T00:00:00Z',
    gaps: ['archived issues before 2026-06 were not returned'],
    issues: [
      {
        id: 'i-1',
        identifier: 'ZHY-3',
        title: 'Backlog idea',
        state: { name: 'Backlog', type: 'backlog' },
        labels: { nodes: [{ name: 'mayou' }] },
        createdAt: '2026-12-01T00:00:00Z'
      },
      {
        id: 'i-2',
        identifier: 'ZHY-7',
        title: 'Being built',
        description: '描述：测试',
        state: { name: 'In Progress', type: 'started' },
        labels: [],
        attachments: [{ url: 'https://github.com/example/repo/pull/12' }],
        comments: [
          { body: 'old', createdAt: '2026-12-02T00:00:00Z', user: { name: 'Bot' } },
          { body: 'newer', createdAt: '2026-12-03T00:00:00Z', user: { name: 'Bot' } }
        ]
      },
      {
        id: 'i-3',
        identifier: 'ZHY-9',
        title: 'lele: review me',
        state: { name: 'In Review', type: 'started' }
      },
      {
        id: 'i-4',
        identifier: 'ZHY-12',
        title: 'Finished',
        state: { name: 'Done', type: 'completed' },
        completedAt: '2026-12-20T00:00:00Z'
      },
      {
        id: 'i-5',
        identifier: 'ZHY-15',
        title: 'Dropped',
        state: { name: 'Canceled', type: 'canceled' }
      },
      { id: 'i-6', identifier: 'ZHY-2', title: 'Old closed', state: 'Done' },
      { id: 'bad', title: 'no identifier' }
    ],
    ...over
  }
}

const options = {
  workItemLinks: { 'ZHY-12': 'fanqie/12' },
  tabs: [{ machine: null, space: 'xiaoyao', tab: 'ZHY-15-drop-client' }],
  localMachine: 'desktop'
}

function run(state: ProjectState, dryRun: boolean, exp: unknown = fixtureExport()) {
  return planLinearImport(state, parseLinearExport(exp), options, FIXTURE_NOW, dryRun)
}

describe('Linear export parsing', () => {
  it('accepts lists and GraphQL connections and lists bad issues instead of failing', () => {
    const exp = parseLinearExport(fixtureExport())
    expect(exp.workspace).toBe('ws-fixture')
    expect(exp.issues).toHaveLength(6)
    expect(exp.issues[0]!.labels).toEqual(['mayou'])
    expect(exp.invalid).toEqual([{ index: 6, reason: 'id, identifier and title are required' }])
  })

  it('reads flat exports: status + statusType, workspace from issue URLs, trashed as a gap', () => {
    const exp = parseLinearExport({
      project: 'zhy',
      exportedAt: '2027-01-01T00:00:00Z',
      issues: [
        {
          id: 'a',
          identifier: 'ZHY-1',
          title: 'T1',
          status: 'In Progress',
          statusType: 'started',
          url: 'https://linear.app/ws-key/issue/ZHY-1/t1',
          labels: [{ id: 'l', name: 'mayou' }],
          archivedAt: '2026-12-01T00:00:00Z'
        },
        {
          id: 'b',
          identifier: 'ZHY-2',
          title: 'T2',
          status: 'Canceled',
          statusType: 'canceled',
          url: 'https://linear.app/ws-key/issue/ZHY-2/t2'
        }
      ],
      trashed: [{ id: 'c' }]
    })
    expect(exp.workspace).toBe('ws-key')
    expect(exp.issues.map((i) => [linearIssueState(i), linearIssueStage(i), i.labels])).toEqual([
      ['open', 'build', ['mayou']],
      ['cancelled', 'plan', []]
    ])
    expect(exp.gaps).toEqual(['1 trashed issue(s) in the export were not imported'])
    // URLs of two workspaces: no guess.
    expect(() =>
      parseLinearExport({
        project: 'zhy',
        issues: [
          { id: 'a', identifier: 'ZHY-1', title: 'T', url: 'https://linear.app/one/issue/ZHY-1' },
          { id: 'b', identifier: 'ZHY-2', title: 'T', url: 'https://linear.app/two/issue/ZHY-2' }
        ]
      })
    ).toThrow(/workspace/)
  })

  it('requires project and workspace, and refuses another project when one is expected', () => {
    expect(() => parseLinearExport({ issues: [] })).toThrow(TaskStoreError)
    expect(() => parseLinearExport({ project: 'zhy', issues: [] })).toThrow(/workspace/)
    expect(() => parseLinearExport(fixtureExport(), 'ditlo')).toThrow(/not ditlo/)
  })

  it('maps Linear states to open, done and cancelled, and stages', () => {
    const [backlog, started, review, done, cancelled, byName] =
      parseLinearExport(fixtureExport()).issues
    expect(
      [backlog, started, review, done, cancelled, byName].map((i) => linearIssueState(i!))
    ).toEqual(['open', 'open', 'open', 'done', 'cancelled', 'done'])
    expect([backlog, started, review].map((i) => linearIssueStage(i!))).toEqual([
      'plan',
      'build',
      'review'
    ])
  })

  it('assigns bots from labels, work-item links, tab names and title prefixes', () => {
    const registry = fixtureRegistry('zhy')
    const issues = parseLinearExport(fixtureExport()).issues
    expect(issues.map((i) => assignLinearIssueBot(registry, i, options))).toEqual([
      'mayou',
      null,
      'lele',
      'fanqie',
      'xiaoyao',
      null
    ])
  })
})

describe('game names in titles and Linear project names', () => {
  const issue = (title: string, project: string | null = null) =>
    parseLinearExport({
      project: 'zhy',
      workspace: 'w',
      issues: [{ id: 'x', identifier: 'ZHY-1', title, project: project ? { name: project } : null }]
    }).issues[0]!
  const zhy = fixtureRegistry('zhy')
  const assign = (title: string, project: string | null = null, registry = zhy) =>
    assignLinearIssueBot(registry, issue(title, project), {})

  it('recognises each game name and alias of the zhy bots', () => {
    const cases: [string, string][] = [
      ['贵州番茄 结算修复', 'fanqie'],
      ['貴州捉鸡: 规则', 'fanqie'],
      ['番茄 client crash', 'fanqie'],
      ['逍遥龙岩 stats gap', 'xiaoyao'],
      ['掌心 apk build', 'zhangxin'],
      ['麻友圈 brade parity', 'mayou'],
      ['乐乐 planner', 'lele'],
      ['金宝来 rules', 'jinbaolai'],
      ['雀魂 vision model', 'vision'],
      ['DL  vision: capture', 'vision'],
      ['Majsoul OCR', 'vision'],
      ['MS 雀姬 login', 'zhy'],
      ['PAS: health check', 'zhy'],
      ['PokerAssistorService deploy', 'zhy']
    ]
    for (const [title, bot] of cases) {
      expect([title, assign(title)]).toEqual([title, bot])
    }
  })

  it('matches Latin names as whole words only, and nothing at all when no name is present', () => {
    expect(assign('Reset PASSWORD flow')).toBeNull()
    expect(assign('Compass icon')).toBeNull()
    expect(assign('General clean-up')).toBeNull()
  })

  it('uses the first game mentioned, and the Linear project name when the title names none', () => {
    expect(assign('番茄 fix, then port to 逍遥')).toBe('fanqie')
    expect(assign('Port 逍遥 fix to 番茄')).toBe('xiaoyao')
    expect(assign('Settlement totals', '掌心')).toBe('zhangxin')
    expect(assign('乐乐 UI', '掌心')).toBe('lele')
  })

  it('treats two bots at the same spot as ambiguous (no owner from that text)', () => {
    const clash = {
      ...zhy,
      bots: zhy.bots.map((b) => (b.id === 'lele' ? { ...b, aliases: ['番茄酱'] } : b))
    }
    expect(botByGameName(clash, '番茄酱 bug')).toEqual({ ambiguous: ['fanqie', 'lele'] })
    expect(assign('番茄酱 bug', null, clash)).toBeNull()
    expect(assign('番茄酱 bug', '麻友圈', clash)).toBe('mayou')
  })

  it('only assigns registered bots of the same project', () => {
    const noFanqie = { ...zhy, bots: zhy.bots.filter((b) => b.id !== 'fanqie') }
    expect(assign('番茄 client', null, noFanqie)).toBeNull()
    // A Ditlo import never assigns a zhy bot, whatever the title says.
    const ditlo = fixtureRegistry('ditlo')
    const dIssue = parseLinearExport({
      project: 'ditlo',
      workspace: 'w',
      issues: [{ id: 'y', identifier: 'DIT-1', title: '番茄 idea' }]
    }).issues[0]!
    expect(assignLinearIssueBot(ditlo, dIssue, {})).toBeNull()
  })

  it('maps WPT and EMC to the Duricor sub-bots when they are registered', () => {
    const duricor = fixtureRegistry('duricor')
    const d = (title: string) =>
      assignLinearIssueBot(
        duricor,
        parseLinearExport({
          project: 'duricor',
          workspace: 'w',
          issues: [{ id: 'z', identifier: 'DUR-1', title }]
        }).issues[0]!,
        {}
      )
    expect(d('WPT sweep script')).toBe(DURICOR_WPT_5G_BOT_ID)
    expect(d('EMC tool export')).toBe(DURICOR_EMC_TOOL_BOT_ID)
    expect(d('Docs update')).toBeNull()
    // WPT names a bot that is not registered: no owner (never invented).
    const withoutSubBots = { ...duricor, bots: duricor.bots.filter((b) => b.id === 'duricor') }
    expect(
      assignLinearIssueBot(
        withoutSubBots,
        parseLinearExport({
          project: 'duricor',
          workspace: 'w',
          issues: [{ id: 'z', identifier: 'DUR-1', title: 'WPT sweep' }]
        }).issues[0]!,
        {}
      )
    ).toBeNull()
  })

  it('keeps earlier rules first: labels and the title prefix beat game names', () => {
    const labelled = parseLinearExport({
      project: 'zhy',
      workspace: 'w',
      issues: [
        { id: 'x', identifier: 'ZHY-1', title: '番茄 follow-up', labels: [{ name: 'lele' }] }
      ]
    }).issues[0]!
    expect(assignLinearIssueBot(zhy, labelled, {})).toBe('lele')
    expect(assign('mayou: port the 番茄 fix')).toBe('mayou')
  })

  it('keeps the seeded default bot ids in step with the Bots view defaults', () => {
    for (const project of ['zhy', 'duricor', 'ditlo', 'whippets']) {
      expect([project, ...DEFAULT_PROJECT_BOT_IDS[project]!]).toEqual([
        project,
        ...DEFAULT_BOTS.filter((b) => b.project === project).map((b) => b.id)
      ])
    }
  })
})

describe('game names on re-import', () => {
  it('assigns a previously unassigned untouched import, and never overrides a manual owner', () => {
    const state = fixtureState('zhy')
    const v1 = {
      project: 'zhy',
      workspace: 'w',
      issues: [
        {
          id: 'a',
          identifier: 'ZHY-1',
          title: 'Settlement totals',
          state: { type: 'backlog', name: 'Backlog' }
        },
        {
          id: 'b',
          identifier: 'ZHY-2',
          title: 'Settlement rules',
          state: { type: 'backlog', name: 'Backlog' }
        }
      ]
    }
    let file = run(state, false, v1).file
    expect(findStoreTask(file, 'ZHY-1')).toMatchObject({ ownerBot: 'zhy', unassigned: true })
    // Ben hands ZHY-2 to lele by hand.
    file = updateStoreTask(
      { ...state, file },
      ADMIN,
      'ZHY-2',
      parseUpdateTaskInput({ ownerBot: 'lele' }),
      FIXTURE_NOW
    ).file
    const v2 = {
      ...v1,
      issues: v1.issues.map((i) => ({ ...i, title: `掌心 ${i.title}` }))
    }
    const { report, file: after } = run({ ...state, file }, false, v2)
    expect(findStoreTask(after, 'ZHY-1')).toMatchObject({ ownerBot: 'zhangxin', unassigned: false })
    expect(findStoreTask(after, 'ZHY-2')).toMatchObject({ ownerBot: 'lele', unassigned: false })
    expect(report.items.map((i) => i.action)).toEqual(['update', 'skip'])
    // And a third run changes nothing.
    expect(run({ ...state, file: after }, false, v2).events).toEqual([])
  })
})

describe('Linear import plan', () => {
  it('dry run reports per-project counts and writes nothing', () => {
    const state = fixtureState('zhy')
    const { report, events, file } = run(state, true)
    expect(events).toEqual([])
    expect(file).toBe(state.file)
    expect(report).toMatchObject({
      project: 'zhy',
      dryRun: true,
      total: 6,
      open: 3,
      done: 2,
      cancelled: 1,
      unassigned: 2,
      highestKey: 'ZHY-15',
      nextNumber: 16,
      create: 6,
      update: 0,
      unchanged: 0,
      skipped: 0,
      renamed: [],
      gaps: ['archived issues before 2026-06 were not returned']
    })
    expect(report.invalid).toHaveLength(1)
    expect(report.byBot).toEqual({ mayou: 1, zhy: 2, lele: 1, fanqie: 1, xiaoyao: 1 })
  })

  it('keeps the Linear key as id, sets History for closed issues and starts the counter above the highest key', () => {
    const { file } = run(fixtureState('zhy'), false)
    expect(file.tasks.map((t) => [t.id, t.state]).sort()).toEqual([
      ['ZHY-12', 'done'],
      ['ZHY-15', 'cancelled'],
      ['ZHY-2', 'done'],
      ['ZHY-3', 'open'],
      ['ZHY-7', 'open'],
      ['ZHY-9', 'open']
    ])
    expect(file.nextNumber).toBe(16)
    const built = findStoreTask(file, 'ZHY-7')!
    expect(built).toMatchObject({
      ownerBot: 'zhy',
      unassigned: true,
      stage: 'build',
      description: '描述：测试'
    })
    expect(built.notes.map((n) => n.text)).toEqual(['old', 'newer'])
    expect(built.prs.map((p) => p.url)).toEqual(['https://github.com/example/repo/pull/12'])
    expect(built.import).toMatchObject({ workspace: 'ws-fixture', issueId: 'i-2', key: 'ZHY-7' })
    const next = createStoreTask(
      { registry: fixtureRegistry('zhy'), file },
      ADMIN,
      parseCreateTaskInput({ key: 'n', title: 'New' }),
      FIXTURE_NOW
    )
    expect(next.task.id).toBe('ZHY-16')
  })

  it('is idempotent by workspace + issue id: a second run changes nothing', () => {
    const state = fixtureState('zhy')
    const first = run(state, false)
    const second = run({ ...state, file: first.file }, false)
    expect(second.events).toEqual([])
    expect(second.report).toMatchObject({ create: 0, update: 0, unchanged: 6, total: 6 })
    expect(second.file.tasks).toHaveLength(6)
  })

  it('updates untouched imports and skips tasks changed in Borca', () => {
    const state = fixtureState('zhy')
    let file = run(state, false).file
    file = updateStoreTask(
      { ...state, file },
      ADMIN,
      'ZHY-3',
      parseUpdateTaskInput({ note: 'Borca note' }),
      FIXTURE_NOW
    ).file
    const base = fixtureExport()
    const changed = {
      ...base,
      issues: base.issues.map((issue, i) =>
        i === 0
          ? { ...issue, title: 'Backlog idea (renamed)' }
          : i === 1
            ? { ...issue, title: 'Being built (renamed)' }
            : issue
      )
    }
    const { report, file: after } = run({ ...state, file }, false, changed)
    expect(report.items.find((i) => i.key === 'ZHY-3')!.action).toBe('skip')
    expect(report.items.find((i) => i.key === 'ZHY-7')!.action).toBe('update')
    expect(findStoreTask(after, 'ZHY-3')!.title).toBe('Backlog idea')
    expect(findStoreTask(after, 'ZHY-7')!.title).toBe('Being built (renamed)')
  })

  it('gives a new number (keeping the key as alias) when the key is taken or has another prefix', () => {
    const state = fixtureState('zhy')
    const taken = createStoreTask(
      state,
      ADMIN,
      parseCreateTaskInput({ key: 'pre', title: 'Made before the import' }),
      FIXTURE_NOW
    )
    const exp = fixtureExport({
      issues: [
        {
          id: 'a',
          identifier: 'ZHY-1',
          title: 'Clashes',
          state: { type: 'started', name: 'In Progress' }
        },
        {
          id: 'b',
          identifier: 'OLD-4',
          title: 'Other team',
          state: { type: 'completed', name: 'Done' }
        }
      ]
    })
    const { report, file } = run({ ...state, file: taken.file }, false, exp)
    // Renamed issues get numbers in key order.
    expect(report.renamed).toEqual([
      { key: 'ZHY-1', id: 'ZHY-2' },
      { key: 'OLD-4', id: 'ZHY-3' }
    ])
    expect(findStoreTask(file, 'OLD-4')!.id).toBe('ZHY-3')
    expect(findStoreTask(file, 'ZHY-2')!.aliases).toEqual(['ZHY-1'])
    expect(findStoreTask(file, 'ZHY-1')!.title).toBe('Made before the import')
  })

  it('gives issues of a single-bot project to that bot, not marked unassigned', () => {
    const exp = fixtureExport({
      project: 'whippets',
      issues: [
        {
          id: 'w',
          identifier: 'WHI-4',
          title: 'Only bot',
          state: { type: 'unstarted', name: 'Todo' }
        }
      ]
    })
    const { report } = run(fixtureState('whippets'), true, exp)
    expect(report).toMatchObject({ unassigned: 0, byBot: { whippets: 1 } })
  })

  it('refuses an export of another project', () => {
    expect(() => run(fixtureState('ditlo'), true)).toThrow(/not ditlo/)
  })
})
