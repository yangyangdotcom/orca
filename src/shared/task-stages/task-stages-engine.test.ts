import { describe, expect, it } from 'vitest'
import { asksBenForApproval, decideTaskFlag, decideTaskStage } from './task-stages-engine'
import type { TaskStageSession, TaskStageTaskSnapshot } from './task-stages-types'

const NOW = 1_800_000_000_000
const s = (p: Partial<TaskStageSession>): TaskStageSession => ({
  id: 'x',
  name: 'g-t',
  role: 'build',
  state: 'idle',
  lastActivityAt: NOW,
  ...p
})
const task = (p: Partial<TaskStageTaskSnapshot>): TaskStageTaskSnapshot => ({
  key: 'g/t',
  game: 'g',
  task: 't',
  worktreePath: null,
  sessions: [],
  checklist: null,
  checklistSource: null,
  openDecisionForBen: false,
  prMerged: false,
  hostOnline: true,
  ...p
})

describe('decideTaskStage', () => {
  it('override wins', () => {
    expect(
      decideTaskStage({ task: task({ prMerged: true }), current: 'build', override: 'review' })
        .stage
    ).toBe('review')
  })
  it('merged PR is done', () => {
    expect(
      decideTaskStage({ task: task({ prMerged: true }), current: 'review', override: null }).stage
    ).toBe('done')
  })
  it('planner working is plan', () => {
    const t = task({ sessions: [s({ role: 'plan', state: 'working' })] })
    expect(decideTaskStage({ task: t, current: null, override: null }).stage).toBe('plan')
  })
  it('build session working is build', () => {
    const t = task({
      sessions: [s({ role: 'plan', state: 'done' }), s({ role: 'build', state: 'working' })]
    })
    expect(decideTaskStage({ task: t, current: 'plan', override: null }).stage).toBe('build')
  })
  it('ticked checklist means build even if sessions are idle', () => {
    const t = task({
      checklist: [
        { label: 'a', state: 'done' },
        { label: 'b', state: 'todo' }
      ],
      checklistSource: 'file'
    })
    expect(decideTaskStage({ task: t, current: 'plan', override: null }).stage).toBe('build')
  })
  it('review session working is review', () => {
    const t = task({
      sessions: [s({ role: 'build', state: 'done' }), s({ role: 'review', state: 'working' })]
    })
    expect(decideTaskStage({ task: t, current: 'build', override: null }).stage).toBe('review')
  })
  it('open decision for Ben after review is needs-you', () => {
    const t = task({ openDecisionForBen: true, sessions: [s({ role: 'review', state: 'done' })] })
    expect(decideTaskStage({ task: t, current: 'review', override: null }).stage).toBe('needs-you')
  })
  it('a finished session asking Ben to approve the push is needs-you', () => {
    const t = task({
      sessions: [
        s({ role: 'build', state: 'done', lastMessage: 'All green. Approve the push and PR?' })
      ]
    })
    expect(decideTaskStage({ task: t, current: 'build', override: null }).stage).toBe('needs-you')
  })
  it('permission prompt does not change the stage, even for a push command', () => {
    const t = task({
      sessions: [s({ role: 'build', state: 'permission', lastMessage: 'git push origin x' })]
    })
    expect(decideTaskStage({ task: t, current: 'build', override: null }).stage).toBe('build')
  })
  it('needs-you goes back to build when Ben asks for changes', () => {
    const t = task({
      openDecisionForBen: true,
      sessions: [s({ role: 'review', state: 'done' }), s({ role: 'build', state: 'working' })]
    })
    expect(decideTaskStage({ task: t, current: 'needs-you', override: null }).stage).toBe('build')
  })
  it('all steps done and every tab closed after review is done', () => {
    const t = task({
      checklist: [{ label: 'a', state: 'done' }],
      sessions: [s({ role: 'review', state: 'exited' })]
    })
    expect(decideTaskStage({ task: t, current: 'needs-you', override: null }).stage).toBe('done')
  })
  it('keeps review when the build tab is only idle', () => {
    const t = task({ sessions: [s({ role: 'build', state: 'done' })] })
    expect(decideTaskStage({ task: t, current: 'review', override: null }).stage).toBe('review')
  })
  it('never moves build back to plan', () => {
    const t = task({ sessions: [s({ role: 'plan', state: 'working' })] })
    expect(decideTaskStage({ task: t, current: 'build', override: null }).stage).toBe('build')
  })
  it('does not move done back automatically', () => {
    const t = task({ sessions: [s({ role: 'build', state: 'working' })] })
    expect(decideTaskStage({ task: t, current: 'done', override: null }).stage).toBe('done')
  })
  it('keeps current stage when nothing matches', () => {
    expect(decideTaskStage({ task: task({}), current: 'review', override: null }).stage).toBe(
      'review'
    )
  })
})

describe('asksBenForApproval', () => {
  it('matches approval requests in English and Chinese', () => {
    expect(asksBenForApproval('Ready. May I push and open the PR?')).toBe(true)
    expect(asksBenForApproval('改好了，等 Ben 确认后再推送')).toBe(true)
    expect(asksBenForApproval('Should I merge it now?')).toBe(true)
  })
  it('ignores plain progress reports', () => {
    expect(asksBenForApproval('I pushed the fix and the PR is green.')).toBe(false)
    expect(asksBenForApproval('Worked for 1m 9s')).toBe(false)
  })
})

describe('decideTaskFlag', () => {
  it('permission beats stall', () => {
    const t = task({
      sessions: [
        s({ state: 'permission' }),
        s({ state: 'working', lastActivityAt: NOW - 60 * 60_000 })
      ]
    })
    expect(decideTaskFlag({ task: t, now: NOW, stallMinutes: 10 })).toEqual({ kind: 'permission' })
  })
  it('working with no activity past threshold is stalled', () => {
    const t = task({ sessions: [s({ state: 'working', lastActivityAt: NOW - 12 * 60_000 })] })
    expect(decideTaskFlag({ task: t, now: NOW, stallMinutes: 10 })).toEqual({
      kind: 'stalled',
      minutes: 12
    })
  })
  it('idle sessions are not stalled', () => {
    const t = task({ sessions: [s({ state: 'idle', lastActivityAt: NOW - 60 * 60_000 })] })
    expect(decideTaskFlag({ task: t, now: NOW, stallMinutes: 10 })).toBeNull()
  })
  it('offline host is not shown as a stall', () => {
    const t = task({
      hostOnline: false,
      sessions: [s({ state: 'working', lastActivityAt: NOW - 60 * 60_000 })]
    })
    expect(decideTaskFlag({ task: t, now: NOW, stallMinutes: 10 })).toEqual({ kind: 'offline' })
  })
  it('offline host', () => {
    expect(
      decideTaskFlag({ task: task({ hostOnline: false }), now: NOW, stallMinutes: 10 })
    ).toEqual({ kind: 'offline' })
  })
})
