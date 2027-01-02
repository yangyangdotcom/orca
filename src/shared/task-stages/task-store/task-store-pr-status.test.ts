import { describe, expect, it } from 'vitest'
import {
  parseGitHubPrUrl,
  parseStorePrStatus,
  parseStorePrStatusMap,
  prChip,
  prNumberOf,
  type StorePrStatus
} from './task-store-pr-status'

const URL = 'https://github.com/gamexproject/jinbaolai_apk/pull/11'
const merged: StorePrStatus = {
  url: URL,
  number: 11,
  checkedAt: 1,
  ok: true,
  state: 'merged',
  checks: 'none',
  review: null,
  mergedAt: Date.parse('2027-01-02T11:07:27Z')
}

describe('PR URLs', () => {
  it('parses GitHub PR links only', () => {
    expect(parseGitHubPrUrl(URL)).toEqual({
      owner: 'gamexproject',
      repo: 'jinbaolai_apk',
      number: 11
    })
    expect(parseGitHubPrUrl(`${URL}/files#diff`)).toMatchObject({ number: 11 })
    for (const url of [
      'http://github.com/o/r/pull/1',
      'https://github.com/o/r/issues/1',
      'https://github.com/o/r/pull/0',
      'https://github.com.evil.example/o/r/pull/1',
      'https://gitlab.com/o/r/-/merge_requests/2',
      '--repo=x https://github.com/o/r/pull/1'
    ]) {
      expect(parseGitHubPrUrl(url)).toBeNull()
    }
    expect(prNumberOf('https://gitlab.com/o/r/-/merge_requests/2')).toBe(2)
    expect(prNumberOf('https://example.com/review')).toBeNull()
  })
})

describe('prChip', () => {
  it('labels known statuses', () => {
    expect(prChip(URL, merged)).toMatchObject({ label: 'PR #11 · merged', kind: 'merged' })
    expect(prChip(URL, merged).title).toContain('merged 2027-01-02 11:07 UTC')
    const open = { ...merged, state: 'open' as const, mergedAt: null }
    expect(prChip(URL, { ...open, checks: 'failing' })).toMatchObject({
      label: 'PR #11 · open · CI failing',
      kind: 'failing'
    })
    expect(prChip(URL, { ...open, checks: 'pending' }).kind).toBe('pending')
    expect(prChip(URL, { ...open, checks: 'passing' }).label).toBe('PR #11 · open · CI passing')
    expect(prChip(URL, { ...open, checks: 'none' })).toMatchObject({
      label: 'PR #11 · open',
      kind: 'open'
    })
    expect(prChip(URL, { ...open, state: 'draft' })).toMatchObject({
      label: 'PR #11 · draft',
      kind: 'draft'
    })
    expect(prChip(URL, { ...open, state: 'closed' }).kind).toBe('closed')
    expect(prChip(URL, { ...open, review: 'approved' }).title).toContain('review: approved')
  })

  it('shows just the number and the reason when there is no status', () => {
    expect(prChip(URL, undefined)).toMatchObject({ label: '#11', kind: 'unknown' })
    expect(prChip(URL, undefined).title).toMatch(/not known yet/)
    expect(
      prChip(URL, { url: URL, number: 11, checkedAt: 0, ok: false, reason: 'gh-missing' })
    ).toMatchObject({ label: '#11', kind: 'unknown' })
    expect(
      prChip(URL, { url: URL, number: 11, checkedAt: 0, ok: false, reason: 'no-access' }).title
    ).toMatch(/cannot see this repo/)
    expect(prChip('https://example.com/review', undefined)).toMatchObject({ label: 'PR' })
  })
})

describe('validators', () => {
  it('accepts valid entries and drops invalid ones', () => {
    expect(parseStorePrStatus(merged)).toEqual(merged)
    expect(parseStorePrStatus({ url: URL, ok: false, reason: 'gh-auth' })).toEqual({
      url: URL,
      number: null,
      checkedAt: 0,
      ok: false,
      reason: 'gh-auth'
    })
    for (const bad of [
      null,
      'x',
      { ...merged, url: 'javascript:alert(1)' },
      { ...merged, state: 'weird' },
      { ...merged, checks: undefined },
      { url: URL, ok: false, reason: 'nope' },
      { url: URL }
    ]) {
      expect(parseStorePrStatus(bad)).toBeNull()
    }
    expect(
      parseStorePrStatusMap({ [URL]: merged, 'https://github.com/o/r/pull/2': merged, x: 1 })
    ).toEqual({ [URL]: merged })
    expect(parseStorePrStatusMap(undefined)).toEqual({})
    expect(parseStorePrStatusMap([merged])).toEqual({})
  })
})
