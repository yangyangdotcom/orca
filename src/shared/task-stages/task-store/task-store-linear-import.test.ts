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

function run(state: ProjectState, dryRun: boolean, exp = fixtureExport()) {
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
