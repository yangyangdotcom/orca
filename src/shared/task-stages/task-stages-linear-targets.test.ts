import { describe, expect, it } from 'vitest'
import {
  defaultLinearIssueTitle,
  linearKeysInCardNames,
  linkedLinearKeysForCard,
  parseCreateLinearIssueArgs,
  parseLinearTargets,
  resolveDefaultLinearTeam
} from './task-stages-linear-targets'
import type { TaskStagesLinearTeam } from './task-stages-types'

const team = (key: string, workspaceId = 'ws-1', teamId = `id-${key}`): TaskStagesLinearTeam => ({
  workspaceId,
  workspaceName: workspaceId === 'ws-1' ? 'Ben' : 'Other',
  teamId,
  teamKey: key,
  teamName: `Team ${key}`
})

const card = {
  key: 'mayou/brade',
  game: 'mayou',
  machine: null,
  task: 'brade',
  tabNames: ['mayou-brade', 'mayou-brade-review']
}

describe('parseLinearTargets', () => {
  it('reads valid entries', () => {
    expect(
      parseLinearTargets({
        mayou: { teamKey: 'ZHY' },
        ditlo: { teamKey: ' DIT ', workspaceId: 'ws-2' }
      })
    ).toEqual({ mayou: { teamKey: 'ZHY' }, ditlo: { teamKey: 'DIT', workspaceId: 'ws-2' } })
  })
  it('drops invalid entries', () => {
    expect(
      parseLinearTargets({
        a: 'ZHY',
        b: { teamKey: '' },
        c: { teamKey: 3 },
        d: { teamKey: 'ZH Y' },
        e: null,
        f: [],
        g: { teamKey: 'WHI', workspaceId: 7 },
        ' ': { teamKey: 'X' }
      })
    ).toEqual({ g: { teamKey: 'WHI' } })
  })
  it('reads missing or non-object as {}', () => {
    expect(parseLinearTargets(undefined)).toEqual({})
    expect(parseLinearTargets(['x'])).toEqual({})
    expect(parseLinearTargets('mayou')).toEqual({})
  })
})

describe('resolveDefaultLinearTeam', () => {
  const teams = [team('DIT'), team('ZHY'), team('ZHY', 'ws-2', 'other-zhy')]
  it('picks the configured team for the space (case-insensitive)', () => {
    expect(resolveDefaultLinearTeam(teams, { mayou: { teamKey: 'zhy' } }, 'Mayou')).toEqual({
      team: teams[1],
      fromConfig: true
    })
  })
  it('honours the configured workspace', () => {
    expect(
      resolveDefaultLinearTeam(teams, { mayou: { teamKey: 'ZHY', workspaceId: 'ws-2' } }, 'mayou')
        ?.team.teamId
    ).toBe('other-zhy')
  })
  it('falls back to the first team when unconfigured or not connected', () => {
    expect(resolveDefaultLinearTeam(teams, {}, 'mayou')).toEqual({
      team: teams[0],
      fromConfig: false
    })
    expect(resolveDefaultLinearTeam(teams, { mayou: { teamKey: 'NOPE' } }, 'mayou')).toEqual({
      team: teams[0],
      fromConfig: false
    })
    expect(resolveDefaultLinearTeam(teams, undefined, 'mayou')?.fromConfig).toBe(false)
  })
  it('returns null with no teams', () => {
    expect(resolveDefaultLinearTeam([], { mayou: { teamKey: 'ZHY' } }, 'mayou')).toBeNull()
  })
})

describe('linked Linear issue detection', () => {
  it('finds Linear-key workItemLinks pointing at the card, ignoring other kinds', () => {
    expect(
      linkedLinearKeysForCard(card, {
        'zhy-93': 'Mayou/Brade',
        'ZHY-94': 'local:mayou/brade',
        'repo#12': 'mayou/brade',
        'ZHY-95': 'mayou/other'
      })
    ).toEqual(['ZHY-93', 'ZHY-94'])
    expect(linkedLinearKeysForCard(card, undefined)).toEqual([])
  })
  it('matches a remote card by its full key', () => {
    const remote = { ...card, key: 'mac-mini:mayou/brade', machine: 'mac-mini' }
    expect(linkedLinearKeysForCard(remote, { 'ZHY-1': 'mac-mini:mayou/brade' })).toEqual(['ZHY-1'])
    expect(linkedLinearKeysForCard(remote, { 'ZHY-1': 'local:mayou/brade' })).toEqual([])
  })
  it('reads Linear keys in names only for configured team keys', () => {
    const named = { task: 'zhy-93-brade', tabNames: ['mayou-144', 'ZHY-93-review'] }
    expect(linearKeysInCardNames(named, ['ZHY'])).toEqual(['ZHY-93'])
    expect(linearKeysInCardNames(named, [])).toEqual([])
    expect(linearKeysInCardNames(named, ['DIT'])).toEqual([])
  })
})

describe('parseCreateLinearIssueArgs', () => {
  const ok = {
    taskKey: 'mayou/brade',
    space: 'mayou',
    title: '  [mayou] brade ',
    workspaceId: 'ws-1',
    teamId: 'team-1'
  }
  it('trims and accepts valid input', () => {
    expect(parseCreateLinearIssueArgs({ ...ok, description: ' notes ' })).toEqual({
      ...ok,
      title: '[mayou] brade',
      description: 'notes'
    })
    expect(parseCreateLinearIssueArgs({ ...ok, description: '  ' })).not.toHaveProperty(
      'description'
    )
  })
  it('refuses empty, wrong-type and over-long fields', () => {
    expect(parseCreateLinearIssueArgs(null)).toHaveProperty('error')
    expect(parseCreateLinearIssueArgs({ ...ok, taskKey: '' })).toHaveProperty('error')
    expect(parseCreateLinearIssueArgs({ ...ok, title: '   ' })).toHaveProperty('error')
    expect(parseCreateLinearIssueArgs({ ...ok, title: 'x'.repeat(257) })).toHaveProperty('error')
    expect(parseCreateLinearIssueArgs({ ...ok, teamId: 5 })).toHaveProperty('error')
    expect(parseCreateLinearIssueArgs({ ...ok, workspaceId: 'w'.repeat(129) })).toHaveProperty(
      'error'
    )
    expect(parseCreateLinearIssueArgs({ ...ok, description: 'd'.repeat(10_001) })).toHaveProperty(
      'error'
    )
  })
  it('prefills a title from the card', () => {
    expect(defaultLinearIssueTitle(card)).toBe('[mayou] brade')
  })
})
