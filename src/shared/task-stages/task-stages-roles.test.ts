import { describe, expect, it } from 'vitest'
import { groupHerdrTabsIntoTasks, roleOfTabName, taskStemOfTabName } from './task-stages-roles'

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
  it('keeps game-level tabs as their own task when the game has several tasks', () => {
    const groups = groupHerdrTabsIntoTasks([
      { space: 'lele', tab: 'lele-a', terminal: 't1' },
      { space: 'lele', tab: 'lele-b', terminal: 't2' },
      { space: 'lele', tab: 'lele-plan', terminal: 't3' }
    ])
    expect([...groups.keys()].sort()).toEqual(['lele/lele', 'lele/lele-a', 'lele/lele-b'])
  })
})
