import { describe, expect, it } from 'vitest'
import { withoutLinearWhileStoreOn } from './use-borca-task-providers'

describe('Tasks tab sources while the Borca task store is on', () => {
  it('leaves Linear out only while the store is on, and keeps the rest in order', () => {
    const all = ['github', 'gitlab', 'linear', 'jira'] as const
    expect(withoutLinearWhileStoreOn(all, false)).toEqual(all)
    expect(withoutLinearWhileStoreOn(all, true)).toEqual(['github', 'gitlab', 'jira'])
  })

  it('never leaves the Tasks tab without a source', () => {
    expect(withoutLinearWhileStoreOn(['linear'], true)).toEqual(['github'])
    expect(withoutLinearWhileStoreOn(['linear'], false)).toEqual(['linear'])
  })
})
