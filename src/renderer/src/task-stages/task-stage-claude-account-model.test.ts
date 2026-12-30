import { describe, expect, it } from 'vitest'
import { claudeAccountPickerModel } from './task-stage-claude-account-model'

const claudeAccounts = {
  zhy: { label: 'zhy', configDir: 'C:/Users/User/.claude-zhy' },
  personal: { label: 'Personal', configDir: 'C:/Users/User/.claude-personal' }
}
const repo = {
  path: 'C:/Users/User/Documents/DL/mayou',
  branch: 'main',
  dirty: 0,
  insertions: 0,
  deletions: 0,
  ahead: null,
  behind: null,
  source: 'config' as const
}

describe('claudeAccountPickerModel', () => {
  it('is hidden when no accounts are configured', () => {
    expect(claudeAccountPickerModel({ game: 'mayou', repo }, null)).toBeNull()
    expect(
      claudeAccountPickerModel(
        { game: 'mayou', repo },
        { claudeAccounts: {}, projectClaudeAccount: {} }
      )
    ).toBeNull()
  })

  it('shows Default and saves to the repo path when unmapped', () => {
    const model = claudeAccountPickerModel({ game: 'mayou', repo }, { claudeAccounts })
    expect(model).toMatchObject({
      current: null,
      brokenKey: null,
      writeKey: repo.path,
      matchingKeys: []
    })
    expect(model!.options.map((o) => o.label)).toEqual(['zhy', 'Personal'])
  })

  it('falls back to the Herdr space as the key without a repo', () => {
    expect(claudeAccountPickerModel({ game: 'mayou' }, { claudeAccounts })?.writeKey).toBe('mayou')
  })

  it('reports the routed account and every key Default must clear', () => {
    const model = claudeAccountPickerModel(
      { game: 'mayou', repo },
      {
        claudeAccounts,
        projectClaudeAccount: { 'c:\\users\\user\\documents\\dl\\mayou': 'zhy', mayou: 'personal' }
      }
    )
    expect(model?.current).toMatchObject({ key: 'zhy', via: 'path' })
    expect(model?.matchingKeys).toEqual(['c:\\users\\user\\documents\\dl\\mayou', 'mayou'])
  })

  it('flags a mapping to an unknown account', () => {
    const model = claudeAccountPickerModel(
      { game: 'mayou', repo },
      { claudeAccounts, projectClaudeAccount: { mayou: 'gone' } }
    )
    expect(model?.current).toBeNull()
    expect(model?.brokenKey).toBe('mayou')
  })
})
