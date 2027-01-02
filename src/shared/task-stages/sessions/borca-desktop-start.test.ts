import { describe, expect, it } from 'vitest'
import {
  machineLabel,
  parseStoreStartSessionArgs,
  startBoardOf,
  startButtonState,
  startErrorKind
} from './borca-desktop-start'

const KEY = 'ben-desktop-1f0c2d4e-0000-4000-8000-000000000001'

describe('startBoardOf / startButtonState', () => {
  const board = startBoardOf({
    machine: 'desktop',
    satellite: false,
    policies: {
      zhy: { machines: ['desktop', 'mac-mini'], models: ['opus', 'fable'] },
      paratant: { machines: ['macbook'], models: [] }
    },
    satellites: {
      macbook: { projects: ['duricor', 'paratant'] },
      'mac-mini': { projects: ['zhy'] }
    },
    backendOf: (bot) => (bot === 'mayou' ? 'borca' : 'herdr'),
    projects: [
      { project: 'zhy', bots: ['zhy', 'mayou'] },
      { project: 'duricor', bots: ['duricor'] },
      { project: 'paratant', bots: ['paratant'] },
      { project: 'jbl', bots: ['jbl'] }
    ]
  })

  it('starts here only for a project whose machines include this one', () => {
    expect(board.projects).toEqual({
      zhy: { status: 'here', models: ['opus', 'fable'], herdrBots: ['zhy'] },
      duricor: { status: 'elsewhere', machines: ['macbook'] },
      paratant: { status: 'elsewhere', machines: ['macbook'] },
      jbl: { status: 'no-policy' }
    })
  })

  it('gives each lane its state; nothing at all while sessions are off', () => {
    expect(startButtonState(board, 'zhy', 'mayou')).toEqual({
      kind: 'enabled',
      models: ['opus', 'fable']
    })
    expect(startButtonState(board, 'zhy', 'zhy')).toEqual({ kind: 'herdr' })
    expect(startButtonState(board, 'duricor', 'duricor')).toEqual({
      kind: 'elsewhere',
      machines: ['macbook']
    })
    expect(startButtonState(board, 'jbl', 'jbl')).toEqual({ kind: 'no-policy' })
    expect(startButtonState(board, 'unknown', 'x')).toBeNull()
    expect(startButtonState(undefined, 'zhy', 'mayou')).toBeNull()
  })

  it('names the machines as Ben does', () => {
    expect(['macbook', 'desktop', 'mac-mini'].map(machineLabel)).toEqual([
      'MacBook',
      'DR4BFHS',
      'mac-mini'
    ])
  })
})

describe('parseStoreStartSessionArgs', () => {
  const ok = {
    project: 'zhy',
    bot: 'lele',
    task: { id: 'ZHY-241' },
    cwd: 'C:/Users/User/Documents/DL/lele-client',
    model: 'opus',
    role: 'ben',
    trustFolder: true,
    key: KEY
  }

  it("accepts an existing task or a new one, and an empty model as Claude's default", () => {
    expect(parseStoreStartSessionArgs(ok)).toEqual(ok)
    expect(
      parseStoreStartSessionArgs({
        ...ok,
        task: { newTitle: '  New one  ', key: KEY },
        model: '',
        trustFolder: 'yes'
      })
    ).toMatchObject({ task: { newTitle: 'New one', key: KEY }, model: null, trustFolder: false })
  })

  it.each([
    [{ project: 'Bad Project' }, 'invalid project'],
    [{ bot: '' }, 'invalid bot'],
    [{ task: { id: 'ZHY 241' } }, 'invalid task id'],
    [{ task: { newTitle: '', key: KEY } }, 'one-line title'],
    [{ task: { newTitle: 'x', key: 'mine' } }, 'invalid task key'],
    [{ task: null }, 'pick a task'],
    [{ cwd: ' ' }, 'pick a folder'],
    [{ model: 'opus; rm -rf' }, 'invalid model'],
    [{ role: 'Ben' }, 'role must be'],
    [{ key: 'bot-key' }, 'invalid key']
  ])('refuses %j', (over, message) => {
    const res = parseStoreStartSessionArgs({ ...ok, ...over })
    expect(res).toMatchObject({ error: expect.stringContaining(message) })
  })
})

describe('startErrorKind', () => {
  it('maps store codes and policy reasons to what the form says', () => {
    expect(startErrorKind('forbidden', 'account-refused')).toBe('account-refused')
    expect(startErrorKind('forbidden', 'cwd-not-allowed')).toBe('cwd-not-allowed')
    expect(startErrorKind('forbidden', 'trust-not-allowed')).toBe('trust-not-allowed')
    expect(startErrorKind('central-unreachable', undefined)).toBe('central-unreachable')
    expect(startErrorKind('unavailable', undefined)).toBe('sessions-off')
    expect(startErrorKind('use-herdr', undefined)).toBe('use-herdr')
    expect(startErrorKind('outcome-unknown', undefined)).toBe('outcome-unknown')
    expect(startErrorKind('forbidden', 'something-else')).toBe('other')
    expect(startErrorKind('not-found', undefined)).toBe('other')
  })
})
