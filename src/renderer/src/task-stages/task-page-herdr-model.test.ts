import { describe, expect, it } from 'vitest'
import type {
  HerdrTabSummary,
  TaskStagesSnapshot,
  TaskStageTaskSnapshot
} from '../../../shared/task-stages/task-stages-types'
import { matchWorkItemToHerdrCard } from '../../../shared/task-stages/task-stages-work-item-match'
import {
  deriveTaskPageHerdrCards,
  githubDetailHerdrInput,
  githubItemHerdrInput,
  githubRepoNameOfUrl,
  linearIssueHerdrInput,
  mostActiveHerdrTab
} from './task-page-herdr-model'
import type { ResolvedStageIds } from './task-stage-card-model'

const NOW = 1_000_000_000
const resolved: ResolvedStageIds = {
  plan: 'todo',
  build: 'in-progress',
  review: 'in-review',
  'needs-you': null,
  done: 'completed'
}

function task(over: Partial<TaskStageTaskSnapshot>): TaskStageTaskSnapshot {
  return {
    key: 'mayou/mayou-144-zen',
    game: 'mayou',
    machine: null,
    task: '144-zen',
    worktreePath: null,
    worktreeId: null,
    source: 'herdr',
    sessions: [
      {
        id: 't1',
        name: 'mayou-144-zen-client',
        role: 'build',
        state: 'working',
        lastActivityAt: NOW - 12 * 60_000
      }
    ],
    checklist: [
      { label: 'a', state: 'done' },
      { label: 'b', state: 'todo' }
    ],
    checklistSource: 'file',
    openDecisionForBen: false,
    prMerged: false,
    hostOnline: true,
    ...over
  }
}

function snapshot(tasks: TaskStageTaskSnapshot[], over: Partial<TaskStagesSnapshot> = {}) {
  return {
    enabled: true,
    generatedAt: 1,
    stallMinutes: 10,
    stageIds: {
      plan: 'todo',
      build: 'in-progress',
      review: 'in-review',
      'needs-you': 'needs-you',
      done: 'completed'
    },
    tasks,
    overrides: {},
    ...over
  } satisfies TaskStagesSnapshot
}

describe('deriveTaskPageHerdrCards', () => {
  it('keeps Herdr tasks (worktree-matched too), drops Orca-only ones, flags stalls', () => {
    const cards = deriveTaskPageHerdrCards({
      snapshot: snapshot([
        task({}),
        task({ key: 'mac-mini:majsoul/majsoul-zv40', game: 'majsoul', worktreeId: 'repo::wt' }),
        task({ key: 'repo::other', source: 'orca', sessions: [] })
      ]),
      localOverrides: {},
      resolved,
      currentStageOf: () => null,
      now: NOW
    })
    expect(cards.map((c) => c.key)).toEqual([
      'mayou/mayou-144-zen',
      'mac-mini:majsoul/majsoul-zv40'
    ])
    expect(cards[0]).toMatchObject({
      stage: 'build',
      flag: { kind: 'stalled', minutes: 12 },
      steps: [
        { label: 'a', state: 'done' },
        { label: 'b', state: 'todo' }
      ]
    })
    expect(cards[1]!.worktreeId).toBe('repo::wt')
  })
  it('shows the override, with optimistic local overrides winning over the snapshot', () => {
    const base = {
      resolved,
      currentStageOf: () => null,
      now: NOW
    }
    const snap = snapshot([task({})], { overrides: { 'mayou/mayou-144-zen': 'review' } })
    expect(
      deriveTaskPageHerdrCards({ ...base, snapshot: snap, localOverrides: {} })[0]!.stage
    ).toBe('review')
    expect(
      deriveTaskPageHerdrCards({
        ...base,
        snapshot: snap,
        localOverrides: { 'mayou/mayou-144-zen': null }
      })[0]!.stage
    ).toBe('build')
  })
  it('keeps the current stage when the signal would move it backwards', () => {
    const finished = task({})
    finished.sessions = finished.sessions.map((s) => ({ ...s, state: 'done' as const }))
    const cards = deriveTaskPageHerdrCards({
      snapshot: snapshot([finished]),
      localOverrides: {},
      resolved,
      currentStageOf: () => 'review',
      now: NOW
    })
    expect(cards[0]!.stage).toBe('review')
  })
  it('returns nothing while the feature is disabled', () => {
    expect(
      deriveTaskPageHerdrCards({
        snapshot: snapshot([task({})], { enabled: false }),
        localOverrides: {},
        resolved,
        currentStageOf: () => null,
        now: NOW
      })
    ).toEqual([])
  })
  it('produces cards the shared matcher accepts', () => {
    const cards = deriveTaskPageHerdrCards({
      snapshot: snapshot([task({})]),
      localOverrides: {},
      resolved,
      currentStageOf: () => null,
      now: NOW
    })
    const input = linearIssueHerdrInput({
      identifier: 'ZHY-144',
      title: 'Zen',
      project: { id: 'p', name: 'Mayou' }
    })
    expect(matchWorkItemToHerdrCard(input, cards)?.card.key).toBe('mayou/mayou-144-zen')
  })
  it('decides from enriched tasks: a merged PR marks an idle task Done, repo and PR reach the card', () => {
    const repo = {
      path: 'C:/DL/mayou',
      branch: 'feature/144-zen',
      dirty: 2,
      insertions: 5,
      deletions: 1,
      ahead: 1,
      behind: 0,
      source: 'folder' as const
    }
    const merged = {
      number: 9,
      title: 'Zen',
      url: 'https://github.com/o/mayou/pull/9',
      state: 'merged' as const,
      checks: 'passing' as const
    }
    const idle = task({ repo })
    idle.sessions = idle.sessions.map((s) => ({ ...s, state: 'idle' as const }))
    const busy = task({ key: 'mayou/mayou-145-zen', repo })
    const cards = deriveTaskPageHerdrCards({
      snapshot: snapshot([idle, busy]),
      localOverrides: {},
      resolved,
      currentStageOf: () => 'review',
      now: NOW,
      enrichTask: (t) => ({ ...t, pr: merged })
    })
    expect(cards[0]).toMatchObject({ stage: 'done', reason: 'PR #9 merged', repo, pr: merged })
    expect(cards[0]!.statusId).toBe('completed')
    // A working tab keeps it out of Done.
    expect(cards[1]!.stage).not.toBe('done')
    // Without enrichment nothing changes and the card carries no PR.
    const plain = deriveTaskPageHerdrCards({
      snapshot: snapshot([idle]),
      localOverrides: {},
      resolved,
      currentStageOf: () => 'review',
      now: NOW
    })
    expect(plain[0]!.stage).toBe('review')
    expect(plain[0]!.pr).toBeUndefined()
  })
})

describe('mostActiveHerdrTab', () => {
  const tab = (terminal: string, state: HerdrTabSummary['state']): HerdrTabSummary => ({
    terminal,
    tab: terminal,
    role: 'build',
    state
  })
  it('prefers permission, then working, then the first tab', () => {
    expect(
      mostActiveHerdrTab([tab('a', 'idle'), tab('b', 'working'), tab('c', 'permission')])
    ).toMatchObject({ terminal: 'c' })
    expect(mostActiveHerdrTab([tab('a', 'idle'), tab('b', 'working')])).toMatchObject({
      terminal: 'b'
    })
    expect(mostActiveHerdrTab([tab('a', 'idle'), tab('b', 'done')])).toMatchObject({
      terminal: 'a'
    })
    expect(mostActiveHerdrTab([])).toBeNull()
  })
})

describe('work item inputs', () => {
  it('builds GitHub inputs with the repo from the URL and the PR branch', () => {
    expect(githubRepoNameOfUrl('https://github.com/acme/mayou_apk-client/pull/12')).toBe(
      'acme/mayou_apk-client'
    )
    expect(githubRepoNameOfUrl('https://example.com/x')).toBeUndefined()
    expect(
      githubItemHerdrInput({
        type: 'pr',
        number: 12,
        title: 'Brade',
        branchName: 'feat/mayou-brade-client',
        url: 'https://github.com/acme/mayou_apk-client/pull/12'
      })
    ).toEqual({
      kind: 'github-pr',
      number: 12,
      title: 'Brade',
      branchName: 'feat/mayou-brade-client',
      repoName: 'acme/mayou_apk-client'
    })
    expect(
      githubItemHerdrInput({
        type: 'issue',
        number: 3,
        title: 'x',
        url: 'https://github.com/acme/r/issues/3'
      }).kind
    ).toBe('github-issue')
  })
  it('reads the GitHub detail item only on the GitHub source', () => {
    const dialogWorkItem = { type: 'issue' as const, number: 3, title: 'x', url: '' }
    expect(
      githubDetailHerdrInput({
        sourceState: { taskSource: 'linear' },
        codeHostDetail: { dialogWorkItem }
      })
    ).toBeNull()
    expect(
      githubDetailHerdrInput({
        sourceState: { taskSource: 'github' },
        codeHostDetail: { dialogWorkItem }
      })
    ).toMatchObject({ kind: 'github-issue', number: 3 })
    expect(
      githubDetailHerdrInput({
        sourceState: { taskSource: 'github' },
        codeHostDetail: { dialogWorkItem: null }
      })
    ).toBeNull()
  })
})
