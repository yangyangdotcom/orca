import { describe, expect, it } from 'vitest'
import {
  groupHerdrTabsIntoTasks,
  parseTaskGroupKey,
  roleOfTabName,
  taskGroupKey,
  taskStemOfTabName
} from './task-stages-roles'

describe('roles', () => {
  it('maps suffixes to roles', () => {
    expect(roleOfTabName('lele-plan')).toBe('plan')
    expect(roleOfTabName('zhangxin-stats-review')).toBe('review')
    expect(roleOfTabName('zhangxin-stats-align')).toBe('build')
    expect(roleOfTabName('lele-client')).toBe('build')
  })
  it('strips the role suffix to get the task stem', () => {
    expect(taskStemOfTabName('xiaoyao-stats-sx-gap-review')).toBe('xiaoyao-stats-sx-gap')
    expect(taskStemOfTabName('xiaoyao-stats-sx-gap')).toBe('xiaoyao-stats-sx-gap')
  })
})

describe('groupHerdrTabsIntoTasks', () => {
  it('groups a review tab with its build tab and ignores numbered tabs', () => {
    const groups = groupHerdrTabsIntoTasks([
      { space: 'xiaoyao', tab: 'xiaoyao-stats-sx-gap', terminal: 't3x' },
      { space: 'xiaoyao', tab: 'xiaoyao-stats-sx-gap-review', terminal: 't3y' },
      { space: 'xiaoyao', tab: '1', terminal: 't1' },
      { space: 'xiaoyao', tab: 'xiaoyao', terminal: 't0' }
    ])
    expect([...groups.keys()]).toEqual(['xiaoyao/xiaoyao-stats-sx-gap'])
    expect(groups.get('xiaoyao/xiaoyao-stats-sx-gap')?.map((t) => t.terminal)).toEqual([
      't3x',
      't3y'
    ])
  })
  it('attaches pinned game-level client/server tabs to a task', () => {
    const groups = groupHerdrTabsIntoTasks(
      [
        { space: 'lele', tab: 'lele-rules-plan', terminal: 't1' },
        { space: 'lele', tab: 'lele-ui-plan', terminal: 't2' },
        { space: 'lele', tab: 'lele-client', terminal: 't3' }
      ],
      { 'lele/lele-client': 'lele/lele-ui' }
    )
    expect(groups.get('lele/lele-ui')?.map((t) => t.terminal)).toEqual(['t2', 't3'])
    expect(groups.get('lele/lele-rules')?.map((t) => t.terminal)).toEqual(['t1'])
  })
  it("attaches unpinned game-level tabs to the game's only task", () => {
    const groups = groupHerdrTabsIntoTasks([
      { space: 'jinbaolai', tab: 'jinbaolai-rules', terminal: 't1' },
      { space: 'jinbaolai', tab: 'jinbaolai-client', terminal: 't2' }
    ])
    expect([...groups.keys()]).toEqual(['jinbaolai/jinbaolai-rules'])
    expect(groups.get('jinbaolai/jinbaolai-rules')?.map((t) => t.terminal)).toEqual(['t1', 't2'])
  })
  it('keys remote groups by machine so one space name on two machines does not collide', () => {
    const groups = groupHerdrTabsIntoTasks([
      {
        space: 'cloud_poker_ai',
        tab: 'cloud_poker_ai-x',
        terminal: 'laptop/t1',
        machine: 'laptop'
      },
      {
        space: 'cloud_poker_ai',
        tab: 'cloud_poker_ai-x-review',
        terminal: 'laptop/t2',
        machine: 'laptop'
      },
      {
        space: 'cloud_poker_ai',
        tab: 'cloud_poker_ai-x',
        terminal: 'mac-mini/t1',
        machine: 'mac-mini'
      },
      { space: 'cloud_poker_ai', tab: 'cloud_poker_ai-x', terminal: 't9', machine: null },
      { space: 'cloud_poker_ai', tab: 'cloud_poker_ai-x', terminal: 't8' }
    ])
    expect([...groups.keys()]).toEqual([
      'laptop:cloud_poker_ai/cloud_poker_ai-x',
      'mac-mini:cloud_poker_ai/cloud_poker_ai-x',
      'cloud_poker_ai/cloud_poker_ai-x'
    ])
    expect(groups.get('cloud_poker_ai/cloud_poker_ai-x')?.map((t) => t.terminal)).toEqual([
      't9',
      't8'
    ])
  })
  it('attaches game-level tabs within the same machine only', () => {
    const groups = groupHerdrTabsIntoTasks([
      { space: 'lele', tab: 'lele-rules', terminal: 'a/t1', machine: 'a' },
      { space: 'lele', tab: 'lele-client', terminal: 'a/t2', machine: 'a' },
      { space: 'lele', tab: 'lele-ui', terminal: 'b/t1', machine: 'b' }
    ])
    expect(groups.get('a:lele/lele-rules')?.map((t) => t.terminal)).toEqual(['a/t1', 'a/t2'])
    expect(groups.get('b:lele/lele-ui')?.map((t) => t.terminal)).toEqual(['b/t1'])
  })
  it('pins a remote tab by machine-qualified key, falling back to the plain one', () => {
    const tabs = [
      { space: 'lele', tab: 'lele-client', terminal: 'a/t1', machine: 'a' },
      { space: 'lele', tab: 'lele-ui-plan', terminal: 'a/t2', machine: 'a' }
    ]
    expect(
      groupHerdrTabsIntoTasks(tabs, { 'a:lele/lele-client': 'a:lele/lele-ui' }).get(
        'a:lele/lele-ui'
      )
    ).toHaveLength(2)
    expect(
      groupHerdrTabsIntoTasks(tabs, { 'lele/lele-client': 'a:lele/lele-ui' }).get('a:lele/lele-ui')
    ).toHaveLength(2)
  })
  it('parses group keys back into machine, game and stem', () => {
    expect(parseTaskGroupKey('lele/lele-ui')).toEqual({
      machine: null,
      game: 'lele',
      stem: 'lele-ui'
    })
    expect(parseTaskGroupKey('mac-mini:queji/queji-x/y')).toEqual({
      machine: 'mac-mini',
      game: 'queji',
      stem: 'queji-x/y'
    })
    expect(taskGroupKey(null, 'lele', 's')).toBe('lele/s')
  })
  it('keeps game-level tabs as their own task when the game has several tasks', () => {
    const groups = groupHerdrTabsIntoTasks([
      { space: 'lele', tab: 'lele-a', terminal: 't1' },
      { space: 'lele', tab: 'lele-b', terminal: 't2' },
      { space: 'lele', tab: 'lele-plan', terminal: 't3' }
    ])
    expect([...groups.keys()].sort()).toEqual(['lele/lele', 'lele/lele-a', 'lele/lele-b'])
  })
})
