import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BOTS_CONFIG,
  resolveTaskStagesBots
} from '../../../shared/task-stages/task-stages-bots'
import { selectBotBoard } from '../../../shared/task-stages/task-stages-bot-board'
import type { TaskStageTaskSnapshot } from '../../../shared/task-stages/task-stages-types'
import {
  DEFAULT_BOARD_VIEW,
  buildDesktopBotBoard,
  herdrBoardCards,
  hiddenBoardKeys,
  readBoardView,
  readBotsProject,
  writeBoardView,
  writeBotsProject
} from './bots-board-model'
import type { TaskStageCardModel } from './task-stage-card-model'

const card = (over: Partial<TaskStageCardModel>): TaskStageCardModel => ({
  key: 'mayou/brade',
  worktreeId: null,
  game: 'mayou',
  machine: null,
  task: 'brade',
  tabNames: ['mayou-brade-client'],
  tabs: [{ terminal: 't1', tab: 'mayou-brade-client', role: 'build', state: 'working' }],
  stage: 'build',
  reason: '',
  statusId: 'in-progress',
  writable: false,
  flag: null,
  steps: null,
  override: null,
  ...over
})

const task = (key: string, ids: string[], source: 'herdr' | 'orca' = 'herdr') =>
  ({ key, source, sessions: ids.map((id) => ({ id })) }) as unknown as TaskStageTaskSnapshot

function memoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v)
  } as Storage
}

describe('herdrBoardCards', () => {
  it('adds worktree-linked Herdr cards with only their Herdr tabs; skips Orca-only cards', () => {
    const linked = card({
      key: 'lele/ui',
      game: 'lele',
      task: 'ui',
      worktreeId: 'wt-1',
      tabNames: ['lele-ui-client', 'claude'],
      tabs: [
        { terminal: 't7', tab: 'lele-ui-client', role: 'build', state: 'working' },
        { terminal: 'tab-1:pane-1', tab: 'claude', role: 'build', state: 'working' }
      ]
    })
    const orcaOnly = card({ key: 'wt-2', game: '', task: 'x', worktreeId: 'wt-2' })
    delete (orcaOnly as Partial<TaskStageCardModel>).machine
    const herdrOnly = card({})
    const cards = herdrBoardCards({
      herdrOnlyCards: [herdrOnly],
      cardsByWorktreeId: { 'wt-1': linked, 'wt-2': orcaOnly },
      tasks: [task('mayou/brade', ['t1']), task('lele/ui', ['t7']), task('wt-2', [], 'orca')]
    })
    expect(cards.map((c) => c.key)).toEqual(['mayou/brade', 'lele/ui'])
    expect(cards[1]!.tabs.map((t) => t.terminal)).toEqual(['t7'])
    expect(cards[1]!.tabNames).toEqual(['lele-ui-client'])
    expect(cards[0]).toBe(herdrOnly)
  })
})

describe('hiddenBoardKeys', () => {
  it('hides Herdr-only cards by key and linked cards by worktree id', () => {
    const keys = hiddenBoardKeys([card({}), card({ key: 'lele/ui', worktreeId: 'wt-1' })], {
      herdrKeys: ['mayou/brade'],
      worktreeIds: ['wt-1']
    })
    expect([...keys].sort()).toEqual(['lele/ui', 'mayou/brade'])
  })
})

describe('buildDesktopBotBoard', () => {
  const bots = resolveTaskStagesBots({ ...DEFAULT_BOTS_CONFIG, localMachine: 'desktop' }, null)
  const cards = [
    card({}),
    card({ key: 'mayou/old', task: 'old', tabs: [{ ...card({}).tabs[0]!, state: 'idle' }] }),
    card({ key: 'macbook:ditlo/site', game: 'ditlo', machine: 'macbook', task: 'site' }),
    card({ key: 'User/shell', game: 'User', task: 'shell' })
  ]

  it('applies the hide filter and keeps projects apart', () => {
    const board = buildDesktopBotBoard({
      cards,
      bots,
      hiddenKeys: new Set(['mayou/old']),
      showHidden: false
    })
    const zhy = selectBotBoard(board, 'zhy')
    const mayou = zhy.sections[0]!.lanes.find((l) => l.id === 'mayou')!
    expect(mayou.current.map((c) => c.key)).toEqual(['mayou/brade'])
    expect(mayou.others).toEqual([])
    expect(mayou.hiddenCount).toBe(1)
    expect(zhy.unassigned).toBeNull()
    const zhyKeys = zhy.sections.flatMap((s) => s.lanes.flatMap((l) => l.all.map((c) => c.key)))
    expect(zhyKeys.sort()).toEqual(['mayou/brade', 'mayou/old'])
    const ditlo = selectBotBoard(board, 'ditlo')
    expect(ditlo.sections[0]!.lanes[0]!.current.map((c) => c.key)).toEqual(['macbook:ditlo/site'])
    expect(board.unassigned.all.map((c) => c.key)).toEqual(['User/shell'])
  })
})

describe('view preferences', () => {
  it('defaults to Bots and remembers Stages | Bots and the project per profile', () => {
    const storage = memoryStorage()
    expect(DEFAULT_BOARD_VIEW).toBe('bots')
    expect(readBoardView(storage, 'p1')).toBe('bots')
    writeBoardView(storage, 'p1', 'stages')
    expect(readBoardView(storage, 'p1')).toBe('stages')
    expect(readBoardView(storage, 'p2')).toBe('bots')
    expect(readBotsProject(storage, 'p1')).toBeNull()
    writeBotsProject(storage, 'p1', 'duricor')
    expect(readBotsProject(storage, 'p1')).toBe('duricor')
    expect(readBoardView(null, null)).toBe('bots')
  })

  it('survives broken storage', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('full')
      }
    } as unknown as Storage
    expect(readBoardView(broken, null)).toBe('bots')
    expect(() => writeBoardView(broken, null, 'stages')).not.toThrow()
    expect(readBotsProject(broken, null)).toBeNull()
  })
})
