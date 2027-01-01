import { describe, expect, it } from 'vitest'
import type {
  TaskStageSession,
  TaskStageTaskSnapshot,
  TaskStagesSnapshot
} from '../../../shared/task-stages/task-stages-types'
import {
  DEFAULT_BOTS_CONFIG,
  resolveTaskStagesBots
} from '../../../shared/task-stages/task-stages-bots'
import { BUNDLED_BOT_AVATAR_IMAGES } from '../../../shared/task-stages/task-stages-bot-avatar-images'
import {
  WebBoardModel,
  webBoardTerminals,
  webBotAvatarUrl,
  type WebBoardView
} from './web-board-model'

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

  it('has no Bots view without a registry', () => {
    expect(new WebBoardModel().build(snapshot([task({})]), NOW).bots).toBeNull()
  })
})

describe('WebBoardModel Bots view', () => {
  const bots = resolveTaskStagesBots({ ...DEFAULT_BOTS_CONFIG, localMachine: 'desktop' }, null)
  const herdr = (key: string, over: Partial<TaskStageTaskSnapshot> = {}) => {
    const slash = key.indexOf('/')
    const head = key.slice(0, slash)
    const machine = head.includes(':') ? head.slice(0, head.indexOf(':')) : null
    const game = head.includes(':') ? head.slice(head.indexOf(':') + 1) : head
    return task({ key, game, machine, task: key.slice(slash + 1), ...over })
  }
  const build = (tasks: TaskStageTaskSnapshot[]): WebBoardView =>
    new WebBoardModel().build(snapshot(tasks, { bots, overrides: { 'lele/done': 'done' } }), NOW)
  const section = (view: WebBoardView, id: string) => view.bots!.sections.find((s) => s.id === id)!
  const lane = (view: WebBoardView, id: string) =>
    view.bots!.sections.flatMap((s) => s.lanes).find((l) => l.id === id)!

  const view = build([
    herdr('mayou/brade', { sessions: [session({ state: 'permission', stateSince: NOW - 5_000 })] }),
    herdr('mayou/older', {
      sessions: [session({ id: 't9', state: 'idle', stateSince: NOW - 9 * HOUR })]
    }),
    herdr('lele/ZHY-81-longyan01-rules', {
      sessions: [session({ id: 't2', stateSince: NOW - 60_000 })]
    }),
    herdr('lele/done', { sessions: [session({ id: 't3', state: 'done' })] }),
    herdr('macbook:duricor/emc', { sessions: [session({ id: 'macbook/t4', state: 'idle' })] }),
    herdr('laptop:cloud_poker_ai/old', {
      sessions: [session({ id: 'laptop/t5', state: 'idle' })]
    }),
    herdr('User/scratch', { sessions: [session({ id: 't6', state: 'idle' })] })
  ])

  it('groups the phone cards by project and bot with the shared model', () => {
    expect(view.bots!.localMachine).toBe('desktop')
    expect(view.bots!.sections.map((s) => s.id)).toEqual(['zhy', 'duricor', 'ditlo', 'whippets'])
    expect(lane(view, 'mayou')).toMatchObject({
      state: 'needs-you',
      needsYou: 1,
      total: 2,
      since: NOW - 5_000,
      visible: { current: ['mayou/brade'], others: ['mayou/older'], hiddenCount: 0 }
    })
    expect(lane(view, 'duricor').visible.current).toEqual(['macbook:duricor/emc'])
    expect(
      view.bots!.unassigned.visible.current.length + view.bots!.unassigned.visible.others.length
    ).toBe(2)
    expect(view.cards.find((c) => c.key === 'lele/ZHY-81-longyan01-rules')?.taskKey).toBe('ZHY-81')
  })

  it('sends each lane its avatar from the shared model; Unassigned is a neutral "?"', () => {
    // The icon goes out as the board's own URL (v = hash of the image), never as a data URI.
    expect(lane(view, 'mayou').avatar).toEqual({
      initials: 'Ma',
      background: '#92400e',
      foreground: '#ffffff',
      mark: false,
      image: webBotAvatarUrl('mayou', BUNDLED_BOT_AVATAR_IMAGES.mayou!)
    })
    expect(lane(view, 'mayou').avatar.image).toMatch(/^\/bot-avatar\/mayou\.png\?v=[0-9a-z]+$/)
    expect(JSON.stringify(view)).not.toContain('data:')
    expect(lane(view, '78de0b09-f5e2-41a2-9e43-a5413ae7ac77').avatar.image).toMatch(
      /^\/bot-avatar\/78de0b09-f5e2-41a2-9e43-a5413ae7ac77\.png\?v=/
    )
    expect(lane(view, 'zhy').avatar.initials).toBe('Z')
    expect(lane(view, 'duricor').avatar.initials).toBe('Du')
    expect(view.bots!.unassigned.avatar).toMatchObject({ initials: '?', mark: false })
  })

  it('keeps both hide variants so the page toggle needs no grouping logic', () => {
    expect(lane(view, 'lele').visible).toEqual({
      current: ['lele/ZHY-81-longyan01-rules'],
      others: [],
      hiddenCount: 1
    })
    expect(lane(view, 'lele').all).toEqual({
      current: ['lele/ZHY-81-longyan01-rules'],
      others: ['lele/done'],
      hiddenCount: 0
    })
  })

  it('orders lanes for the phone: needs you, working, idle, then no task', () => {
    expect(section(view, 'zhy').lanes.map((l) => [l.id, l.state])).toEqual([
      ['mayou', 'needs-you'],
      ['lele', 'working'],
      ['zhy', 'no-task'],
      ['fanqie', 'no-task'],
      ['xiaoyao', 'no-task'],
      ['zhangxin', 'no-task'],
      ['jinbaolai', 'no-task'],
      ['vision', 'no-task']
    ])
    expect(section(view, 'zhy').needsYou).toBe(1)
  })

  it('never puts one project’s cards in another project’s section', () => {
    const projectOf = (key: string) =>
      view.bots!.sections.find((s) =>
        s.lanes.some((l) => [...l.all.current, ...l.all.others].includes(key))
      )?.id
    expect(projectOf('mayou/brade')).toBe('zhy')
    expect(projectOf('macbook:duricor/emc')).toBe('duricor')
    expect(projectOf('laptop:cloud_poker_ai/old')).toBeUndefined()
    expect(projectOf('User/scratch')).toBeUndefined()
    for (const s of view.bots!.sections) {
      const keys = s.lanes.flatMap((l) => [...l.all.current, ...l.all.others])
      expect(new Set(keys).size).toBe(keys.length)
    }
  })
})
