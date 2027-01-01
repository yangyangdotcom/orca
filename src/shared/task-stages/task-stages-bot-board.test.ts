import { describe, expect, it } from 'vitest'
import {
  ALL_PROJECTS,
  UNASSIGNED_LANE_ID,
  UNASSIGNED_SELECTION,
  botCardSignal,
  buildBotBoard,
  normalizeBotSelection,
  orderLanesByUrgency,
  selectBotBoard,
  splitTaskKey,
  type BotBoard
} from './task-stages-bot-board'
import { DEFAULT_BOTS_CONFIG, resolveTaskStagesBots } from './task-stages-bots'
import { taskGroupKey } from './task-stages-roles'
import type { SessionState, TaskFlag, TaskStage } from './task-stages-types'

type Card = {
  key: string
  game: string
  machine: string | null
  task: string
  stage: TaskStage
  flag: TaskFlag
  tabs: { state: SessionState; stateSince?: number }[]
  hidden?: boolean
}

const card = (
  machine: string | null,
  space: string,
  task: string,
  over: Partial<Card> = {}
): Card => ({
  key: taskGroupKey(machine, space, task),
  game: space,
  machine,
  task,
  stage: 'build',
  flag: null,
  tabs: [{ state: 'idle', stateSince: 1_000 }],
  ...over
})

const bots = resolveTaskStagesBots({ ...DEFAULT_BOTS_CONFIG, localMachine: 'macbook' }, null)

const build = (cards: Card[], showHidden = false): BotBoard<Card> =>
  buildBotBoard(cards, bots, (c) => botCardSignal(c, c.hidden === true), { showHidden })

const lane = (board: BotBoard<Card>, id: string) =>
  board.sections.flatMap((s) => s.lanes).find((l) => l.id === id)!

const keys = (list: readonly Card[]) => list.map((c) => c.key)

describe('buildBotBoard', () => {
  it('has one section per project and a lane for every registered bot, even without cards', () => {
    const board = build([])
    expect(board.sections.map((s) => s.project.id)).toEqual(['zhy', 'duricor', 'ditlo', 'whippets'])
    expect(board.sections[0]!.lanes.map((l) => l.id)).toEqual([
      'zhy',
      'fanqie',
      'xiaoyao',
      'zhangxin',
      'mayou',
      'lele',
      'jinbaolai',
      'vision'
    ])
    for (const l of board.sections.flatMap((s) => s.lanes)) {
      expect(l.state).toBe('no-task')
      expect(l.current).toEqual([])
    }
    expect(board.unassigned.id).toBe(UNASSIGNED_LANE_ID)
    expect(board.unassigned.project).toBeNull()
  })

  it('groups cards by machine + space; unmapped and laptop cards go to Unassigned', () => {
    const board = build([
      card('desktop', 'mayou', 'brade'),
      card('mac-mini', 'majsoul', 'vision-ocr'),
      card(null, 'duricor', 'emc'),
      card('laptop', 'cloud_poker_ai', 'old'),
      card('desktop', 'User', '1'),
      card('desktop', 'scratch', 'x')
    ])
    expect(keys(lane(board, 'mayou').all)).toEqual(['desktop:mayou/brade'])
    expect(keys(lane(board, 'vision').all)).toEqual(['mac-mini:majsoul/vision-ocr'])
    expect(keys(lane(board, 'duricor').all)).toEqual(['duricor/emc'])
    // The Duricor sub-bots have no spaces yet: their lanes show No task.
    const duricor = board.sections.find((s) => s.project.id === 'duricor')!
    expect(duricor.lanes.map((l) => [l.name, l.state])).toEqual([
      ['@Duricor', 'idle'],
      ['@Duricor WPT & 5G', 'no-task'],
      ['@Duricor EMC Tool', 'no-task']
    ])
    expect(keys(board.unassigned.all).sort()).toEqual([
      'desktop:User/1',
      'desktop:scratch/x',
      'laptop:cloud_poker_ai/old'
    ])
  })

  it('current task: needs Ben first, then the most recently active working task', () => {
    const board = build([
      card('desktop', 'lele', 'old-idle', { tabs: [{ state: 'idle', stateSince: 9_000 }] }),
      card('desktop', 'lele', 'work-early', { tabs: [{ state: 'working', stateSince: 2_000 }] }),
      card('desktop', 'lele', 'work-late', { tabs: [{ state: 'working', stateSince: 5_000 }] }),
      card('desktop', 'mayou', 'idle-a', { tabs: [{ state: 'idle', stateSince: 100 }] }),
      card('desktop', 'mayou', 'idle-b', { tabs: [{ state: 'idle', stateSince: 300 }] }),
      card('desktop', 'mayou', 'asks', {
        flag: { kind: 'permission' },
        tabs: [{ state: 'permission', stateSince: 50 }]
      })
    ])
    const lele = lane(board, 'lele')
    expect(lele.state).toBe('working')
    expect(keys(lele.current)).toEqual(['desktop:lele/work-late'])
    expect(keys(lele.others)).toEqual(['desktop:lele/work-early', 'desktop:lele/old-idle'])
    expect(lele.since).toBe(5_000)

    const mayou = lane(board, 'mayou')
    expect(mayou.state).toBe('needs-you')
    expect(keys(mayou.current)).toEqual(['desktop:mayou/asks'])
    expect(keys(mayou.others)).toEqual(['desktop:mayou/idle-b', 'desktop:mayou/idle-a'])
    expect(mayou.needsYouCount).toBe(1)
    expect(board.sections[0]!.needsYouCount).toBe(1)
  })

  it('every card that needs Ben is a current card (Needs-you stage and stalls count)', () => {
    const board = build([
      card('desktop', 'xiaoyao', 'a', { stage: 'needs-you' }),
      card('desktop', 'xiaoyao', 'b', { flag: { kind: 'stalled', minutes: 12 } }),
      card('desktop', 'xiaoyao', 'c', { tabs: [{ state: 'working', stateSince: 10 }] })
    ])
    const l = lane(board, 'xiaoyao')
    expect(keys(l.current).sort()).toEqual(['desktop:xiaoyao/a', 'desktop:xiaoyao/b'])
    expect(keys(l.others)).toEqual(['desktop:xiaoyao/c'])
  })

  it('idle lane: the most recently active card is current', () => {
    const board = build([
      card('desktop', 'fanqie', 'a', { tabs: [{ state: 'idle', stateSince: 1 }] }),
      card('desktop', 'fanqie', 'b', { tabs: [{ state: 'done', stateSince: 7 }] })
    ])
    const l = lane(board, 'fanqie')
    expect(l.state).toBe('idle')
    expect(keys(l.current)).toEqual(['desktop:fanqie/b'])
    expect(l.since).toBe(7)
  })

  it('hide filter: hidden cards leave current/others but still count and keep the lane idle', () => {
    const cards = [
      card('desktop', 'zhangxin', 'finished', { hidden: true, stage: 'done' }),
      card('desktop', 'jinbaolai', 'live', { tabs: [{ state: 'working', stateSince: 3 }] }),
      card('desktop', 'jinbaolai', 'old', { hidden: true })
    ]
    const hiddenBoard = build(cards)
    const zx = lane(hiddenBoard, 'zhangxin')
    expect(zx.state).toBe('idle')
    expect(zx.current).toEqual([])
    expect(zx.hiddenCount).toBe(1)
    expect(keys(lane(hiddenBoard, 'jinbaolai').others)).toEqual([])
    expect(lane(hiddenBoard, 'jinbaolai').hiddenCount).toBe(1)

    const shown = build(cards, true)
    expect(keys(lane(shown, 'zhangxin').current)).toEqual(['desktop:zhangxin/finished'])
    expect(keys(lane(shown, 'jinbaolai').others)).toEqual(['desktop:jinbaolai/old'])
    expect(lane(shown, 'jinbaolai').hiddenCount).toBe(0)
  })

  it('a card key appears once even if passed twice', () => {
    const c = card('desktop', 'mayou', 'x')
    expect(lane(build([c, { ...c }]), 'mayou').all).toHaveLength(1)
  })

  it('remote keys without a machine field still resolve from the key', () => {
    const c = { ...card('mac-mini', 'queji', 'fix'), machine: undefined as unknown as null }
    delete (c as Partial<Card>).machine
    expect(keys(lane(build([c]), 'zhy').all)).toEqual(['mac-mini:queji/fix'])
  })
})

describe('project filter isolation', () => {
  const all = [
    card('desktop', 'mayou', 'a'),
    card('mac-mini', 'queji', 'b'),
    card('macbook', 'duricor', 'c'),
    card('macbook', 'ditlo', 'd'),
    card('macbook', 'whippets', 'e'),
    card('laptop', 'aibotplatform', 'f')
  ]
  const board = build(all)
  const projectOf = new Map(
    board.sections.flatMap((s) => s.lanes.flatMap((l) => l.all.map((c) => [c.key, s.project.id])))
  )

  it('a single project shows only its own cards and never Unassigned', () => {
    for (const project of ['zhy', 'duricor', 'ditlo', 'whippets']) {
      const view = selectBotBoard(board, project)
      expect(view.unassigned).toBeNull()
      expect(view.sections.map((s) => s.project.id)).toEqual([project])
      const shown = view.sections.flatMap((s) => s.lanes.flatMap((l) => l.all))
      expect(shown.length).toBeGreaterThan(0)
      for (const c of shown) {
        expect(projectOf.get(c.key)).toBe(project)
      }
    }
  })

  it('every card is in exactly one lane', () => {
    const everywhere = [
      ...board.sections.flatMap((s) => s.lanes.flatMap((l) => l.all)),
      ...board.unassigned.all
    ]
    expect(keys(everywhere).sort()).toEqual(keys(all).sort())
  })

  it('all: separate sections per project plus Unassigned; unassigned: only that lane', () => {
    const view = selectBotBoard(board, ALL_PROJECTS)
    expect(view.sections.map((s) => s.project.id)).toEqual(['zhy', 'duricor', 'ditlo', 'whippets'])
    expect(keys(view.unassigned!.all)).toEqual(['laptop:aibotplatform/f'])
    const tray = selectBotBoard(board, UNASSIGNED_SELECTION)
    expect(tray.sections).toEqual([])
    expect(keys(tray.unassigned!.all)).toEqual(['laptop:aibotplatform/f'])
  })

  it('normalizeBotSelection keeps known values and falls back to the first project', () => {
    expect(normalizeBotSelection('ditlo', bots.projects)).toBe('ditlo')
    expect(normalizeBotSelection('all', bots.projects)).toBe('all')
    expect(normalizeBotSelection('unassigned', bots.projects)).toBe('unassigned')
    expect(normalizeBotSelection('gone', bots.projects)).toBe('zhy')
    expect(normalizeBotSelection(null, bots.projects)).toBe('zhy')
    expect(normalizeBotSelection('x', [])).toBe('all')
  })
})

describe('orderLanesByUrgency', () => {
  it('needs you, then working, then idle, then no task; registry order inside each', () => {
    const board = build([
      card('desktop', 'lele', 'w', { tabs: [{ state: 'working', stateSince: 1 }] }),
      card('desktop', 'mayou', 'i'),
      card('desktop', 'jinbaolai', 'n', { stage: 'needs-you' }),
      card('desktop', 'fanqie', 'w2', { tabs: [{ state: 'working', stateSince: 1 }] })
    ])
    const order = orderLanesByUrgency(board.sections[0]!.lanes).map((l) => l.id)
    expect(order).toEqual([
      'jinbaolai',
      'fanqie',
      'lele',
      'mayou',
      'zhy',
      'xiaoyao',
      'zhangxin',
      'vision'
    ])
  })
})

describe('botCardSignal', () => {
  it('uses the permission tab, then the working tab, then the newest tab for since', () => {
    const s = botCardSignal(
      {
        stage: 'build',
        flag: null,
        tabs: [
          { state: 'idle', stateSince: 90 },
          { state: 'working', stateSince: 40 }
        ]
      },
      false
    )
    expect(s).toEqual({
      needsYou: false,
      working: true,
      lastActiveAt: 90,
      since: 40,
      hidden: false
    })
    const idle = botCardSignal({ stage: 'plan', flag: null, tabs: [{ state: 'idle' }] }, true)
    expect(idle).toEqual({
      needsYou: false,
      working: false,
      lastActiveAt: null,
      since: null,
      hidden: true
    })
  })
})

describe('splitTaskKey', () => {
  it('keeps a Linear key at the start of a tab stem', () => {
    expect(splitTaskKey('ZHY-81-longyan01-rules')).toEqual({
      key: 'ZHY-81',
      title: 'longyan01-rules'
    })
    expect(splitTaskKey('ZHY-88-huangmei-01')).toEqual({ key: 'ZHY-88', title: 'huangmei-01' })
    expect(splitTaskKey('DUR-3')).toEqual({ key: 'DUR-3', title: 'DUR-3' })
  })

  it('leaves game-topic names alone', () => {
    expect(splitTaskKey('lele-plan')).toEqual({ key: null, title: 'lele-plan' })
    expect(splitTaskKey('lele-12-fix')).toEqual({ key: null, title: 'lele-12-fix' })
    expect(splitTaskKey('stats-sx-gap')).toEqual({ key: null, title: 'stats-sx-gap' })
  })
})
