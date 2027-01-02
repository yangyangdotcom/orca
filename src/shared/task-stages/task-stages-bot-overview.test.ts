import { describe, expect, it } from 'vitest'
import { ALL_PROJECTS, buildBotBoard, UNASSIGNED_LANE_ID } from './task-stages-bot-board'
import {
  LIVENESS_LABEL,
  agoText,
  buildBotOverview,
  friendlyMachine,
  laneLiveness,
  searchOverview,
  sessionKindOf,
  sessionShortLabel,
  sessionSummaryText,
  stageBarStep,
  type OverviewSession,
  type OverviewTaskFacts
} from './task-stages-bot-overview'
import { DEFAULT_BOTS_CONFIG, resolveTaskStagesBots } from './task-stages-bots'
import type { TaskStage } from './task-stages-types'

/**
 * The board Overview (borca.16): summary counts, needs-you first across projects, active bots vs
 * the others, liveness words and search over collapsed tasks. Cards here are plain facts; the
 * desktop and phone adapters have their own tests.
 */

const NOW = Date.parse('2027-01-02T11:07:00Z')
const H = 3_600_000
const bots = resolveTaskStagesBots({ ...DEFAULT_BOTS_CONFIG, localMachine: 'desktop' }, null)

type Card = { key: string; game: string; task: string; laneBot: string; facts: OverviewTaskFacts }

const session = (
  id: string,
  state: string,
  over: Partial<OverviewSession> = {}
): OverviewSession => ({
  id,
  label: sessionShortLabel(id),
  role: 'build',
  machine: 'desktop',
  state,
  kind: sessionKindOf(state),
  since: NOW - H,
  borca: true,
  ...over
})

let n = 0
function card(bot: string, id: string, over: Partial<OverviewTaskFacts> = {}): Card {
  n += 1
  return {
    key: `store:${id}`,
    game: '',
    task: id,
    laneBot: bot,
    facts: {
      key: `store:${id}`,
      id,
      title: `Task ${id}`,
      stage: 'build' as TaskStage,
      needsYou: false,
      question: null,
      needsYouAt: null,
      sessions: [],
      prs: [],
      updatedAt: NOW - 48 * H - n,
      pinned: false,
      unassigned: false,
      aliases: [],
      ...over
    }
  }
}

function overview(cards: Card[], selection = ALL_PROJECTS) {
  const board = buildBotBoard(
    cards,
    bots,
    () => ({ needsYou: false, working: false, lastActiveAt: null, since: null, hidden: false }),
    { showHidden: false }
  )
  return buildBotOverview(board, selection, (c) => c.facts, NOW)
}

describe('summary strip', () => {
  it('counts needs-you (incl. blocked), working tasks, sessions to check and quiet bots', () => {
    const o = overview([
      card('jinbaolai', 'ZHY-97', {
        stage: 'review',
        sessions: [session('ZHY-97-s1', 'idle'), session('ZHY-97-s6', 'working')],
        updatedAt: NOW - 60_000
      }),
      card('mayou', 'ZHY-91', {
        needsYou: true,
        question: 'Merge PR #12?',
        needsYouAt: NOW - 5 * 60_000
      }),
      card('lele', 'ZHY-93', { sessions: [session('ZHY-93-s1', 'usage-limit')] }),
      card('ditlo', 'DIT-56', {
        sessions: [session('DIT-56-s1', 'unknown', { machine: 'macbook' })]
      }),
      card('fanqie', 'ZHY-84'),
      card('fanqie', 'ZHY-85', { updatedAt: NOW - H })
    ])
    expect(o.summary).toMatchObject({
      needsYou: 2,
      blocked: 1,
      working: 1,
      workingFirst: { id: 'ZHY-97', machines: ['DR4BFHS'] },
      check: 1,
      checkFirst: { id: 'DIT-56', machines: ['MacBook'] }
    })
    // 17 seeded bots minus the four with a session or a question; Fanqie's 2 tasks, 1 stale.
    expect(o.summary.noSession).toBe(bots.bots.length - 4)
    expect(o.summary.noSessionOpen).toBe(2)
    expect(o.summary.noSessionStale).toBe(1)
  })

  it('follows the project filter', () => {
    const cards = [
      card('mayou', 'ZHY-91', { needsYou: true, question: 'q' }),
      card('ditlo', 'DIT-53', { sessions: [session('DIT-53-s1', 'working')] })
    ]
    expect(overview(cards, 'ditlo').summary).toMatchObject({ needsYou: 0, working: 1 })
    expect(overview(cards, 'zhy').summary).toMatchObject({ needsYou: 1, working: 0 })
    expect(overview(cards, 'zhy').active.map((b) => b.id)).toEqual(['mayou'])
  })
})

describe('needs you right now', () => {
  it('lists needs-you items across projects first (oldest wait first), then blocked; unknown apart', () => {
    const o = overview([
      card('whippets', 'WHI-51', { sessions: [session('WHI-51-s1', 'error')] }),
      card('ditlo', 'DIT-60', {
        sessions: [session('DIT-60-s1', 'trust', { since: NOW - 2 * H, machine: 'macbook' })]
      }),
      card('mayou', 'ZHY-91', {
        needsYou: true,
        question: 'Which account?',
        needsYouAt: NOW - 10 * 60_000
      }),
      card('duricor', 'DUR-38', {
        sessions: [session('DUR-38-s1', 'question', { since: NOW - 3 * H })]
      }),
      card('lele', 'ZHY-93', {
        sessions: [session('ZHY-93-s1', 'unknown'), session('ZHY-93-s2', 'offline')]
      })
    ])
    expect(o.attention.map((a) => [a.kind, a.task.facts.id])).toEqual([
      ['needs-you', 'DUR-38'],
      ['needs-you', 'DIT-60'],
      ['needs-you', 'ZHY-91'],
      ['blocked', 'WHI-51']
    ])
    const trust = o.attention[1]!
    expect(trust).toMatchObject({
      text: 'Trust folder?',
      machines: ['MacBook'],
      since: NOW - 2 * H
    })
    expect(trust.bot).toMatchObject({ id: 'ditlo', projectName: 'Ditlo' })
    expect(o.attention[2]!.text).toBe('Which account?')
    expect(o.attention[3]!.text).toBe('Claude stopped with an error')
    expect(o.check.map((c) => c.task.facts.id)).toEqual(['ZHY-93'])
    expect(o.check[0]!.text).toBe('2 open sessions, neither reports a live state')
  })

  it('is empty when nothing waits', () => {
    const o = overview([
      card('fanqie', 'ZHY-84'),
      card('jinbaolai', 'ZHY-97', { sessions: [session('ZHY-97-s1', 'idle')] })
    ])
    expect(o.attention).toEqual([])
    expect(o.summary.needsYou).toBe(0)
  })
})

describe('active bots and the others', () => {
  it('active = an open session or something for Ben; closed sessions do not count', () => {
    const o = overview([
      card('jinbaolai', 'ZHY-97', { sessions: [session('ZHY-97-s1', 'working')] }),
      card('paratant', 'PAR-2', { sessions: [session('PAR-2-s1', 'unknown')] }),
      card('mayou', 'ZHY-91', { needsYou: true }),
      card('lele', 'ZHY-93', {
        sessions: [session('ZHY-93-s1', 'exited'), session('ZHY-93-s2', 'shell')]
      }),
      card('fanqie', 'ZHY-84')
    ])
    // Paratant is a store-only bot, not in this registry: its card lands in Unassigned (last).
    expect(o.active.map((b) => [b.id, b.liveness])).toEqual([
      ['mayou', 'needs-you'],
      ['jinbaolai', 'working'],
      [UNASSIGNED_LANE_ID, 'check']
    ])
    const lele = o.others.find((b) => b.id === 'lele')!
    expect(lele.liveness).toBe('no-session')
    expect(lele.sessions).toEqual([])
  })

  it('headline task: what needs Ben, then what runs, then pinned, then newest; the rest collapse', () => {
    const o = overview([
      card('zhy', 'ZHY-22', { updatedAt: NOW - H }),
      card('zhy', 'ZHY-23', { pinned: true, updatedAt: NOW - 90 * H }),
      card('zhy', 'ZHY-24', { updatedAt: NOW - 2 * H, unassigned: true })
    ])
    const zhy = o.others.find((b) => b.id === 'zhy')!
    expect(zhy.current!.facts.id).toBe('ZHY-23')
    expect(zhy.others.map((t) => t.facts.id)).toEqual(['ZHY-22', 'ZHY-24'])
    expect(zhy).toMatchObject({ openCount: 3, unassignedCount: 1 })
    const busy = overview([
      card('zhy', 'ZHY-22', { pinned: true }),
      card('zhy', 'ZHY-25', { sessions: [session('ZHY-25-s1', 'idle')] }),
      card('zhy', 'ZHY-26', { needsYou: true })
    ]).active[0]!
    expect([busy.current!.facts.id, ...busy.others.map((t) => t.facts.id)]).toEqual([
      'ZHY-26',
      'ZHY-25',
      'ZHY-22'
    ])
  })

  it('Unassigned (Herdr spaces no bot owns) joins "all" as one more entry', () => {
    const stray: Card = { ...card('nobody', 'X-1'), laneBot: 'nobody' }
    const o = overview([stray])
    expect(o.others.at(-1)!.id).toBe(UNASSIGNED_LANE_ID)
    expect(overview([stray], 'zhy').others.some((b) => b.id === UNASSIGNED_LANE_ID)).toBe(false)
  })
})

describe('liveness words', () => {
  it('never says Idle for a bot without an open session', () => {
    expect(LIVENESS_LABEL['no-session']).toBe('No open session')
    expect(LIVENESS_LABEL.check).toBe('Check session')
    const board = buildBotBoard(
      [
        card('fanqie', 'ZHY-84'),
        card('lele', 'ZHY-93', { sessions: [session('s', 'idle'), session('t', 'unknown')] })
      ],
      bots,
      () => ({ needsYou: false, working: false, lastActiveAt: null, since: null, hidden: false }),
      { showHidden: false }
    )
    const lane = (id: string) => board.sections.flatMap((s) => s.lanes).find((l) => l.id === id)!
    expect(laneLiveness(lane('fanqie'), (c) => c.facts)).toBe('no-session')
    expect(laneLiveness(lane('lele'), (c) => c.facts)).toBe('idle')
    expect(laneLiveness(lane('mayou'), (c) => c.facts)).toBe('no-session')
  })

  it('maps exact session states', () => {
    expect(['question', 'permission', 'trust'].map(sessionKindOf)).toEqual([
      'needs-you',
      'needs-you',
      'needs-you'
    ])
    expect(['usage-limit', 'account', 'error'].map(sessionKindOf)).toEqual([
      'blocked',
      'blocked',
      'blocked'
    ])
    expect(
      ['working', 'starting', 'idle', 'unknown', 'offline', 'exited', 'shell', 'done'].map(
        sessionKindOf
      )
    ).toEqual(['working', 'working', 'idle', 'unknown', 'unknown', 'closed', 'closed', 'closed'])
  })
})

describe('search', () => {
  it('finds every open task, including collapsed ones and old keys, and bots by name', () => {
    const cards = [
      card('zhy', 'ZHY-22', { updatedAt: NOW }),
      ...Array.from({ length: 10 }, (_, i) => card('zhy', `ZHY-${30 + i}`)),
      card('jinbaolai', 'ZHY-97', { aliases: ['ZHY-OLD-5'], title: '河池 1-2 实打证据 docs PR' })
    ]
    const o = overview(cards)
    const zhy = o.others.find((b) => b.id === 'zhy')!
    expect(zhy.current!.facts.id).toBe('ZHY-22')
    expect(searchOverview(o, 'zhy-39').map((r) => r.task.facts.id)).toEqual(['ZHY-39'])
    expect(searchOverview(o, 'ZHY-OLD-5').map((r) => r.task.facts.id)).toEqual(['ZHY-97'])
    expect(searchOverview(o, '实打证据').map((r) => r.bot.id)).toEqual(['jinbaolai'])
    expect(searchOverview(o, 'jinbaolai docs').length).toBe(1)
    expect(searchOverview(o, '   ')).toEqual([])
  })
})

describe('helpers', () => {
  it('names machines, stages, sessions and ages', () => {
    expect(
      ['desktop', 'macbook', 'mac-mini', 'laptop', 'other', null].map(friendlyMachine)
    ).toEqual(['DR4BFHS', 'MacBook', 'Mac mini', 'work PC', 'other', null])
    expect((['plan', 'build', 'review', 'done', 'needs-you'] as const).map(stageBarStep)).toEqual([
      0,
      1,
      2,
      3,
      null
    ])
    expect(sessionShortLabel('ZHY-97-s6')).toBe('s6')
    expect(sessionShortLabel('t3w')).toBe('t3w')
    expect(
      sessionSummaryText([
        session('a-s1', 'idle'),
        session('a-s2', 'idle'),
        session('a-s3', 'working'),
        session('a-s4', 'offline')
      ])
    ).toBe('2 idle, 1 working, 1 unknown')
    expect(
      [NOW - 10_000, NOW - 5 * 60_000, NOW - 3 * H, NOW - 50 * H].map((t) => agoText(NOW, t))
    ).toEqual(['<1m ago', '5m ago', '3h ago', '2d ago'])
  })
})
