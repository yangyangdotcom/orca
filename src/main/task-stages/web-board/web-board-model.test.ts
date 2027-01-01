import { describe, expect, it } from 'vitest'
import type {
  TaskStageSession,
  TaskStageTaskSnapshot,
  TaskStagesSnapshot
} from '../../../shared/task-stages/task-stages-types'
import { WebBoardModel, webBoardTerminals } from './web-board-model'

const HOUR = 60 * 60_000
const NOW = 100 * HOUR

const session = (over: Partial<TaskStageSession>): TaskStageSession => ({
  id: 't1',
  name: 'xy-a',
  role: 'build',
  state: 'working',
  lastActivityAt: NOW - 60_000,
  ...over
})

const task = (over: Partial<TaskStageTaskSnapshot>): TaskStageTaskSnapshot => ({
  key: 'xy/a',
  game: 'xy',
  machine: null,
  task: 'a',
  worktreePath: null,
  source: 'herdr',
  sessions: [session({})],
  checklist: null,
  checklistSource: null,
  openDecisionForBen: false,
  prMerged: false,
  hostOnline: true,
  ...over
})

const snapshot = (tasks: TaskStageTaskSnapshot[], over: Partial<TaskStagesSnapshot> = {}) =>
  ({
    enabled: true,
    generatedAt: NOW,
    stallMinutes: 10,
    stageIds: { plan: 'a', build: 'b', review: 'c', 'needs-you': 'd', done: 'e' },
    tasks,
    overrides: {},
    ...over
  }) as TaskStagesSnapshot

describe('WebBoardModel', () => {
  it('shows Herdr cards with stage, live progress and steps; skips Orca-only cards', () => {
    const view = new WebBoardModel().build(
      snapshot([
        task({
          machine: 'mac-mini',
          sessions: [
            session({ activity: 'Editing a.ts', stateSince: NOW - 185_000, turns: 9 }),
            session({ id: 't2', name: 'xy-a-plan', role: 'plan', state: 'idle' })
          ],
          checklist: [
            { label: 'one', state: 'done' },
            { label: 'two', state: 'todo' }
          ]
        }),
        task({ key: 'wt-1', source: 'orca', sessions: [] })
      ]),
      NOW
    )
    expect(view.enabled).toBe(true)
    expect(view.now).toBe(NOW)
    expect(view.stages.map((s) => s.id)).toEqual(['plan', 'build', 'review', 'needs-you', 'done'])
    expect(view.cards).toHaveLength(1)
    expect(view.cards[0]).toMatchObject({
      key: 'xy/a',
      machine: 'mac-mini',
      stage: 'build',
      flag: null,
      attention: false,
      hidden: null,
      state: 'working',
      activity: 'Editing a.ts',
      since: NOW - 185_000,
      turns: 9,
      steps: { done: 1, total: 2 }
    })
    expect(webBoardTerminals(view)).toEqual(new Set(['t1', 't2']))
  })

  it('puts permission, stalled and needs-you cards in attention', () => {
    const view = new WebBoardModel().build(
      snapshot(
        [
          task({ key: 'p', sessions: [session({ state: 'permission' })] }),
          task({ key: 's', sessions: [session({ lastActivityAt: NOW - 30 * 60_000 })] }),
          task({ key: 'n', sessions: [session({ state: 'idle' })] }),
          task({ key: 'ok' })
        ],
        { overrides: { n: 'needs-you' } }
      ),
      NOW
    )
    const byKey = Object.fromEntries(view.cards.map((c) => [c.key, c]))
    expect(byKey.p).toMatchObject({ attention: true, flag: { kind: 'permission' } })
    expect(byKey.s).toMatchObject({ attention: true, flag: { kind: 'stalled', minutes: 30 } })
    expect(byKey.n).toMatchObject({ attention: true, stage: 'needs-you' })
    expect(byKey.ok?.attention).toBe(false)
  })

  it('uses the desktop hide rules: Done and long-idle cards are hidden, pinned ones are not', () => {
    const idle = session({ state: 'idle', lastActivityAt: NOW - 30 * HOUR })
    const view = new WebBoardModel().build(
      snapshot(
        [
          task({ key: 'idle', sessions: [idle] }),
          task({
            key: 'fresh',
            sessions: [session({ state: 'idle', lastActivityAt: NOW - HOUR })]
          }),
          task({ key: 'done', sessions: [session({ state: 'done' })] }),
          task({ key: 'pinned', sessions: [idle] })
        ],
        { overrides: { done: 'done', pinned: 'review' } }
      ),
      NOW
    )
    const hidden = Object.fromEntries(view.cards.map((c) => [c.key, c.hidden]))
    expect(hidden).toEqual({ idle: 'idle', fresh: null, done: 'done', pinned: null })
  })

  it('remembers each card stage between snapshots and forgets vanished cards', () => {
    const model = new WebBoardModel()
    const review = task({
      sessions: [
        session({ state: 'done' }),
        session({ id: 't2', name: 'xy-a-review', role: 'review', state: 'working' })
      ]
    })
    expect(model.build(snapshot([review]), NOW).cards[0]?.stage).toBe('review')
    // Only the idle builder is left: the engine keeps review instead of going back to build.
    const after = task({ sessions: [session({ state: 'idle' })] })
    expect(model.build(snapshot([after]), NOW).cards[0]?.stage).toBe('review')
    model.build(snapshot([]), NOW)
    expect(model.build(snapshot([after]), NOW).cards[0]?.stage).not.toBe('review')
  })

  it('returns an empty disabled board when task-stages is off', () => {
    const view = new WebBoardModel().build(snapshot([task({})], { enabled: false }), NOW)
    expect(view).toMatchObject({ enabled: false, cards: [] })
    expect(new WebBoardModel().build(null, NOW).enabled).toBe(false)
  })
})
