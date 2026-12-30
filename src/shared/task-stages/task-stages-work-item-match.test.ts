import { describe, expect, it } from 'vitest'
import type { SessionState } from './task-stages-types'
import {
  cardLinkAliases,
  isDateToken,
  matchWorkItemToHerdrCard,
  stemTokens,
  workItemLinkKeys,
  type WorkItemMatchCard,
  type WorkItemMatchInput
} from './task-stages-work-item-match'

function card(
  key: string,
  tabNames: string[],
  states: SessionState[] = tabNames.map(() => 'idle')
): WorkItemMatchCard {
  const colon = key.indexOf(':')
  const slash = key.indexOf('/')
  const machine = colon > 0 && colon < slash ? key.slice(0, colon) : null
  const game = key.slice(machine ? colon + 1 : 0, slash)
  const stem = key.slice(slash + 1)
  const task = stem.toLowerCase().startsWith(`${game}-`) ? stem.slice(game.length + 1) : stem
  return {
    key,
    game,
    machine,
    task,
    tabNames,
    tabs: states.map((state) => ({ state }))
  }
}

const mayou144 = card('mayou/mayou-144-zen', ['mayou-144-zen-client', 'mayou-144-zen-review'])
const mayouBrade = card('mayou/mayou-brade', ['mayou-brade-client', 'mayou-brade-plan'])
const xiaoyaoChecklist = card('xiaoyao/xiaoyao-checklist-backend', ['xiaoyao-checklist-backend'])
const majsoulTidy = card('mac-mini:majsoul/majsoul-zv40-tidy', [
  'majsoul-zv40-tidy-client',
  'majsoul-zv40-tidy-review'
])
const LIVE = [mayou144, mayouBrade, xiaoyaoChecklist, majsoulTidy]

const linear = (identifier: string, title: string, extra: Partial<WorkItemMatchInput> = {}) =>
  ({ kind: 'linear-issue', identifier, title, ...extra }) satisfies WorkItemMatchInput
const pr = (number: number, title: string, extra: Partial<WorkItemMatchInput> = {}) =>
  ({ kind: 'github-pr', number, title, ...extra }) satisfies WorkItemMatchInput
const issue = (number: number, title: string, extra: Partial<WorkItemMatchInput> = {}) =>
  ({ kind: 'github-issue', number, title, ...extra }) satisfies WorkItemMatchInput

function matchKey(
  item: WorkItemMatchInput,
  cards = LIVE,
  links: Record<string, string> = {}
): string | null {
  return matchWorkItemToHerdrCard(item, cards, links)?.card.key ?? null
}

describe('stemTokens', () => {
  it('strips the prefix path, leading dates, versions and role suffixes', () => {
    expect(stemTokens('feat/mayou-brade-client')).toEqual(['mayou', 'brade'])
    expect(stemTokens('feature/20261223-zv40-tidy')).toEqual(['zv40', 'tidy'])
    expect(stemTokens('feature/20260319-user-export-v0.1')).toEqual(['user', 'export'])
    expect(stemTokens('hotfix/20260319-fix-login')).toEqual(['fix', 'login'])
    expect(stemTokens('checklist-backend')).toEqual(['checklist'])
    expect(stemTokens('mayou-v2-ui')).toEqual(['mayou', 'v2', 'ui'])
    expect(stemTokens('client')).toEqual(['client'])
    expect(stemTokens(undefined)).toEqual([])
  })
  it('recognises dates only as real YYYYMMDD values', () => {
    expect(isDateToken('20261223')).toBe(true)
    expect(isDateToken('20261399')).toBe(false)
    expect(isDateToken('1440')).toBe(false)
  })
})

describe('matchWorkItemToHerdrCard: positive cases', () => {
  it('matches a Linear issue to mayou-144-* tabs by number and game', () => {
    const hit = matchWorkItemToHerdrCard(
      linear('ZHY-144', 'Zen mode for the table', { projectName: 'Mayou client' }),
      LIVE
    )
    expect(hit?.card.key).toBe('mayou/mayou-144-zen')
    expect(hit?.rule).toBe('number')
  })
  it('takes the game from the GitHub repository name', () => {
    expect(matchKey(issue(144, 'Zen mode', { repoName: 'acme/mayou_apk-client' }))).toBe(
      'mayou/mayou-144-zen'
    )
  })
  it('matches the full Linear key inside a tab name without any game signal', () => {
    const zhy = card('poker/poker-zhy-144', ['poker-zhy-144-client'])
    const hit = matchWorkItemToHerdrCard(linear('zhy-144', 'Unrelated title'), [mayouBrade, zhy])
    expect(hit).toEqual({ card: zhy, rule: 'linear-key' })
  })
  it('matches a PR branch feat/mayou-brade-client to mayou · brade', () => {
    const hit = matchWorkItemToHerdrCard(
      pr(12, 'Brade client', { branchName: 'feat/mayou-brade-client', repoName: 'mayou' }),
      LIVE
    )
    expect(hit).toEqual({ card: mayouBrade, rule: 'branch' })
  })
  it('matches xiaoyao-checklist-backend from a branch that drops the role word', () => {
    expect(
      matchKey(pr(7, 'Checklist API', { branchName: 'feat/xiaoyao-checklist', repoName: 'x' }))
    ).toBe('xiaoyao/xiaoyao-checklist-backend')
    expect(
      matchKey(
        pr(8, 'Checklist API', {
          branchName: 'feature/20261220-checklist-backend',
          repoName: 'xiaoyao-server'
        })
      )
    ).toBe('xiaoyao/xiaoyao-checklist-backend')
  })
  it('matches mac-mini majsoul · zv40-tidy via feature/20261223-zv40-tidy', () => {
    expect(
      matchKey(
        pr(31, 'Tidy zv40', { branchName: 'feature/20261223-zv40-tidy', repoName: 'majsoul-web' })
      )
    ).toBe('mac-mini:majsoul/majsoul-zv40-tidy')
  })
  it('needs no game signal for a branch when every live card is in one game', () => {
    expect(
      matchKey(pr(31, 'Tidy', { branchName: 'feature/20261223-zv40-tidy' }), [majsoulTidy])
    ).toBe('mac-mini:majsoul/majsoul-zv40-tidy')
  })
})

describe('matchWorkItemToHerdrCard: explicit workItemLinks', () => {
  it('follows a link by Linear identifier to "<game>/<task>"', () => {
    const hit = matchWorkItemToHerdrCard(linear('ZHY-200', 'Anything'), LIVE, {
      'ZHY-200': 'mayou/brade'
    })
    expect(hit).toEqual({ card: mayouBrade, rule: 'link' })
  })
  it('accepts the exact key, the key without machine, and "<machine>/<game>/<task>"', () => {
    const item = pr(9, 'x', { repoName: 'acme/majsoul-web' })
    expect(matchKey(item, LIVE, { 'majsoul-web#9': 'mac-mini:majsoul/majsoul-zv40-tidy' })).toBe(
      majsoulTidy.key
    )
    expect(matchKey(item, LIVE, { 'acme/majsoul-web#9': 'majsoul/majsoul-zv40-tidy' })).toBe(
      majsoulTidy.key
    )
    expect(matchKey(item, LIVE, { 'pr#9': 'mac-mini/majsoul/zv40-tidy' })).toBe(majsoulTidy.key)
    expect(matchKey(linear('ZHY-1', 'x'), LIVE, { 'zhy-1': 'local/mayou/144-zen' })).toBe(
      mayou144.key
    )
  })
  it('beats a heuristic match and keys pr# and issue# apart', () => {
    const item = linear('ZHY-144', 'Zen', { projectName: 'mayou' })
    expect(matchKey(item, LIVE, { 'ZHY-144': 'xiaoyao/checklist-backend' })).toBe(
      xiaoyaoChecklist.key
    )
    expect(matchKey(issue(9, 'x'), LIVE, { 'pr#9': 'mayou/brade' })).toBeNull()
  })
  it('falls back to the rules when the linked task is not live', () => {
    const item = linear('ZHY-144', 'Zen', { projectName: 'mayou' })
    expect(matchKey(item, LIVE, { 'ZHY-144': 'mayou/gone' })).toBe(mayou144.key)
  })
  it('lists the link keys and card aliases it compares', () => {
    expect(workItemLinkKeys(pr(5, 'x', { repoName: 'acme/Repo' }))).toEqual([
      'acme/repo#5',
      'repo#5',
      'pr#5'
    ])
    expect(cardLinkAliases(majsoulTidy)).toContain('mac-mini/majsoul/zv40-tidy')
    expect(cardLinkAliases(mayou144)).toContain('local/mayou/144-zen')
  })
})

describe('matchWorkItemToHerdrCard: tie-breaking', () => {
  it('prefers the working card, then the smaller key', () => {
    const idle = card('mayou/mayou-144-a', ['mayou-144-a-client'], ['idle'])
    const working = card('mac-mini:mayou/mayou-144-b', ['mayou-144-b-client'], ['working'])
    const item = linear('ZHY-144', 'x', { projectName: 'mayou' })
    expect(matchKey(item, [idle, working])).toBe(working.key)
    const idle2 = card('mayou/mayou-144-0', ['mayou-144-0-client'], ['idle'])
    expect(matchKey(item, [idle, idle2])).toBe('mayou/mayou-144-0')
    const asking = card('mayou/mayou-144-z', ['mayou-144-z-client'], ['permission'])
    expect(matchKey(item, [working, asking])).toBe(asking.key)
  })
  it('lets a stronger rule beat a more active weaker match', () => {
    const byKey = card('mayou/mayou-zhy-144', ['mayou-zhy-144-client'], ['idle'])
    const byNumber = card('mayou/mayou-144-x', ['mayou-144-x-client'], ['working'])
    const hit = matchWorkItemToHerdrCard(linear('ZHY-144', 'x', { projectName: 'mayou' }), [
      byNumber,
      byKey
    ])
    expect(hit?.card.key).toBe(byKey.key)
    expect(hit?.rule).toBe('linear-key')
  })
})

describe('matchWorkItemToHerdrCard: negative cases', () => {
  it('never matches a bare number without a game signal', () => {
    expect(matchKey(linear('ZHY-144', 'Zen mode'))).toBeNull()
    expect(matchKey(pr(144, 'Zen mode', { repoName: 'acme/website' }))).toBeNull()
  })
  it('ignores unrelated repositories and titles', () => {
    expect(
      matchKey(pr(3, 'Bump deps', { branchName: 'chore/bump-deps', repoName: 'acme/infra' }))
    ).toBeNull()
  })
  it('does not match numbers inside longer numbers', () => {
    const c1440 = card('mayou/mayou-1440-fix', ['mayou-1440-fix-client'])
    expect(matchKey(linear('ZHY-144', 'x', { projectName: 'mayou' }), [c1440])).toBeNull()
    expect(matchKey(linear('ZHY-1440', 'x', { projectName: 'mayou' }), [mayou144])).toBeNull()
    const zhy1440 = card('poker/poker-zhy-1440', ['poker-zhy-1440-client'])
    expect(matchKey(linear('ZHY-144', 'x'), [zhy1440])).toBeNull()
  })
  it('treats 8-digit dates as dates, not issue numbers', () => {
    const dated = card('mayou/mayou-20261223-tidy', ['mayou-20261223-tidy-client'])
    expect(matchKey(issue(20261223, 'x', { repoName: 'mayou' }), [dated])).toBeNull()
    expect(matchKey(issue(1223, 'x', { repoName: 'mayou' }), [dated])).toBeNull()
  })
  it('rejects short or numeric stems and partial stems', () => {
    const ui = card('mayou/mayou-ui', ['mayou-ui-client'])
    expect(matchKey(pr(4, 'x', { branchName: 'feat/mayou-ui', repoName: 'mayou' }), [ui])).toBe(
      null
    )
    expect(
      matchKey(pr(4, 'x', { branchName: 'feat/mayou-brade-v2-shop', repoName: 'mayou' }))
    ).toBeNull()
    expect(matchKey(pr(4, 'x', { branchName: 'feat/brade', repoName: 'acme/web' }))).toBeNull()
  })
  it('requires the game when several games are live', () => {
    const lele = card('lele/lele-tidy', ['lele-tidy-client'])
    const mayouTidy = card('mayou/mayou-tidy', ['mayou-tidy-client'])
    expect(matchKey(pr(1, 'Tidy', { branchName: 'feat/tidy' }), [lele, mayouTidy])).toBeNull()
    expect(
      matchKey(pr(1, 'Tidy', { branchName: 'feat/tidy', repoName: 'lele-app' }), [lele, mayouTidy])
    ).toBe(lele.key)
  })
  it('does not take two-letter games as a signal', () => {
    const ai = card('ai/ai-144-x', ['ai-144-x-client'])
    expect(matchKey(linear('ZHY-144', 'AI tweaks'), [ai])).toBeNull()
  })
  it('returns null with no live cards', () => {
    expect(matchKey(linear('ZHY-144', 'x'), [])).toBeNull()
  })
})
