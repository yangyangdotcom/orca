// @vitest-environment happy-dom
import { cleanup, fireEvent, render, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { TaskStagesSnapshot } from '#shared/task-stages/task-stages-types'
import { TaskStageBotsView } from './TaskStageBotsView'
import { followTaskStages, useTaskStagesStore } from './task-stages-store'
import { NO_HIDDEN_CARDS } from './board-hide-finished-model'
import { overviewMirrorSnapshot, overviewSnapshot } from './bots-overview-fixtures'
import { centralStartBoard } from './borca-start-fixtures'
import { botsModeStorageKey, readBotsMode } from './bots-overview-model'
import type { BotsMode } from './bots-overview-model'

/**
 * The Bots view's Overview (borca.16, "Attention first"): the summary strip, the needs-you box,
 * active cards and tiles, the Overview | Detailed switch, the lane a tile opens, the actions that
 * stay reachable, the noise that is gone, PR status chips and search over collapsed tasks.
 */

let unfollow: (() => void) | null = null

function seed(snapshot: TaskStagesSnapshot, selection = 'all', mode: BotsMode = 'overview'): void {
  Reflect.set(window, 'api', {
    taskStages: {
      // Never answers: the test's snapshot stays as seeded.
      snapshot: () => new Promise(() => {}),
      onChanged: () => () => undefined,
      readHerdrTab: async () => ({ ok: true, output: '' }),
      borcaReadSession: async () => ({ ok: true, output: '' })
    }
  })
  useTaskStagesStore.setState({
    snapshot,
    herdrOnlyCards: [],
    cardsByWorktreeId: {},
    hiddenCards: NO_HIDDEN_CARDS,
    showHiddenCards: false,
    boardView: 'bots',
    botsSelection: selection,
    botsMode: mode
  })
  // The board keeps the store followed in the app; an opened card that follows and unmounts
  // must not clear the seeded snapshot here.
  unfollow = followTaskStages()
}

afterEach(() => {
  cleanup()
  unfollow?.()
  unfollow = null
  useTaskStagesStore.setState({ snapshot: null, botsSelection: null, botsMode: 'overview' })
})

const q = <T extends Element = HTMLElement>(root: ParentNode, selector: string): T =>
  root.querySelector<T>(selector)!

describe('Overview', () => {
  it('is the default Bots view, with the summary strip for the selected projects', () => {
    seed(overviewSnapshot())
    const { container } = render(<TaskStageBotsView />)
    expect(container.querySelector('[data-task-stages-bots-overview]')).toBeTruthy()
    expect(container.querySelector('[data-task-stages-bot-lane]')).toBeNull()
    const count = (kind: string) =>
      q(container, `[data-task-stages-summary="${kind}"]`).getAttribute('data-count')
    expect([count('needs-you'), count('working'), count('check')]).toEqual(['3', '1', '1'])
    expect(q(container, '[data-task-stages-summary="working"]').textContent).toContain(
      'ZHY-97 on DR4BFHS'
    )
    expect(q(container, '[data-task-stages-summary="no-session"]').textContent).toContain(
      'Bots with no open session'
    )
  })

  it('lists what needs Ben across projects first, blocked apart, unknown sessions as Check', () => {
    seed(overviewSnapshot())
    const { container } = render(<TaskStageBotsView />)
    const box = q(container, '[data-task-stages-needs-you-box]')
    const items = [...box.querySelectorAll('[data-task-stages-attention]')].map((n) => [
      n.getAttribute('data-task-stages-attention'),
      n.getAttribute('data-task-stages-attention-task')
    ])
    expect(items).toEqual([
      ['needs-you', 'ZHY-241'],
      ['needs-you', 'DIT-56'],
      ['blocked', 'ZHY-93'],
      ['check', 'PAR-1']
    ])
    const question = q(box, '[data-task-stages-attention-task="ZHY-241"]')
    expect(question.textContent).toContain('Merge PR #12 now, or wait')
    expect(question.textContent).toContain('zhy Mayou')
    expect(q(box, '[data-task-stages-attention-task="DIT-56"]').textContent).toContain('MacBook')
    expect(q(box, '[data-task-stages-attention-task="PAR-1"]').textContent).toContain(
      'Check · PAR-1 sessions are unknown'
    )
  })

  it('says so when nothing waits, and follows the project filter', () => {
    seed(overviewSnapshot(), 'whippets')
    const { container } = render(<TaskStageBotsView />)
    expect(q(container, '[data-task-stages-needs-you-empty]').textContent).toContain(
      'Nothing is waiting for your answer.'
    )
    expect(container.querySelector('[data-task-stages-attention]')).toBeNull()
    expect(container.querySelector('[data-task-stages-active-bot]')).toBeNull()
  })

  it('shows active bots as cards (most urgent first) and the rest as tiles with one task', () => {
    seed(overviewSnapshot(), 'zhy')
    const { container } = render(<TaskStageBotsView />)
    const active = [...container.querySelectorAll('[data-task-stages-active-bot]')]
    expect(
      active.map((n) => [
        n.getAttribute('data-task-stages-active-bot'),
        n.getAttribute('data-liveness')
      ])
    ).toEqual([
      ['mayou', 'needs-you'],
      ['lele', 'blocked'],
      ['jinbaolai', 'working']
    ])
    const jinbaolai = active[2] as HTMLElement
    expect(jinbaolai.textContent).toContain('河池 1-2 实打证据 docs PR')
    expect(
      q(jinbaolai, '[data-task-stages-stage-bar]').getAttribute('data-task-stages-stage-bar')
    ).toBe('review')
    expect(
      [...jinbaolai.querySelectorAll('[data-task-stages-session-chip]')].map((n) => n.textContent)
    ).toEqual(['s1 · build · idle', 's2 · review · working'])
    expect(q(jinbaolai, '[data-task-stages-overview-machine]').textContent).toBe('DR4BFHS')
    // A needs-you task draws its bar in the needs-you colour.
    expect(q(active[0]!, '[data-task-stages-stage-bar]').getAttribute('data-needs-you')).toBe(
      'true'
    )
    const zhy = q(container, '[data-task-stages-bot-tile="zhy"]')
    expect(zhy.getAttribute('data-liveness')).toBe('no-session')
    expect(zhy.textContent).toContain('No open session')
    expect(zhy.textContent).not.toContain('Idle')
    // Pinned first; the other task stays collapsed behind the count.
    expect(zhy.textContent).toContain('ZHY-86')
    expect(zhy.textContent).not.toContain('ZHY-22')
    expect(zhy.textContent).toContain('2 open (2 unassigned)')
  })

  it('PR chips carry the status, link to the PR, and explain a missing status', () => {
    seed(overviewSnapshot())
    const { container } = render(<TaskStageBotsView />)
    const chips = [...container.querySelectorAll<HTMLAnchorElement>('[data-task-stages-pr-chip]')]
    const byLabel = new Map(chips.map((c) => [c.textContent!.replace('↗', '').trim(), c]))
    expect([...byLabel.keys()]).toEqual(
      expect.arrayContaining([
        'PR #11 · merged',
        'PR #12 · open · CI failing',
        'PR #7 · draft',
        'PR #31 · open · CI running',
        'PR #30 · open · CI passing'
      ])
    )
    const merged = byLabel.get('PR #11 · merged')!
    expect(merged.getAttribute('href')).toBe('https://github.com/example/jinbaolai/pull/11')
    expect(merged.getAttribute('data-task-stages-pr-chip')).toBe('merged')
    expect(
      byLabel.get('PR #12 · open · CI failing')!.getAttribute('data-task-stages-pr-chip')
    ).toBe('failing')
    expect(byLabel.get('PR #7 · draft')!.getAttribute('data-task-stages-pr-chip')).toBe('draft')
  })

  it('search finds every open task, collapsed ones too, and opens its card', () => {
    seed(overviewSnapshot())
    const { container } = render(<TaskStageBotsView />)
    const search = q<HTMLInputElement>(container, '[data-task-stages-overview-search]')
    fireEvent.change(search, { target: { value: 'ZHY-22' } })
    const results = q(container, '[data-task-stages-search-results]')
    expect(results.getAttribute('data-task-stages-search-results')).toBe('1')
    const row = q(results, '[data-task-stages-bot-row="store:ZHY-22"]')
    fireEvent.click(row)
    expect(results.querySelector('[data-task-store-card="ZHY-22"]')).toBeTruthy()
    fireEvent.change(search, { target: { value: '乐乐麻将' } })
    expect(q(container, '[data-task-stages-search-results]').textContent).toContain('ZHY-93')
    fireEvent.change(search, { target: { value: '' } })
    expect(container.querySelector('[data-task-stages-search-results]')).toBeNull()
  })
})

describe('Overview | Detailed and the lanes', () => {
  it('switches to the detailed lanes and back, and remembers the choice', () => {
    localStorage.clear()
    seed(overviewSnapshot(), 'zhy')
    const { container } = render(<TaskStageBotsView />)
    fireEvent.click(
      q(
        container,
        '[data-task-stages-bots-mode="overview"] [data-task-stages-bots-project="detailed"]'
      )
    )
    expect(useTaskStagesStore.getState().botsMode).toBe('detailed')
    expect(container.querySelector('[data-task-stages-bots-overview]')).toBeNull()
    expect(container.querySelector('[data-task-stages-bot-lane="mayou"]')).toBeTruthy()
    expect(readBotsMode(localStorage, null)).toBe('detailed')
    expect(localStorage.getItem(botsModeStorageKey(null))).toBe('detailed')
    // The detailed lanes use the same liveness words.
    const fanqie = q(container, '[data-task-stages-bot-lane="fanqie"]')
    expect(fanqie.getAttribute('data-liveness')).toBe('no-session')
    expect(fanqie.querySelector('header')!.textContent).toContain('No open session')
    expect(
      q(container, '[data-task-stages-bot-lane="jinbaolai"]').getAttribute('data-liveness')
    ).toBe('working')
    fireEvent.click(
      q(
        container,
        '[data-task-stages-bots-mode="detailed"] [data-task-stages-bots-project="overview"]'
      )
    )
    expect(container.querySelector('[data-task-stages-bots-overview]')).toBeTruthy()
  })

  it('a tile opens that bot’s full lane (+ New task there on the central store); Back returns', () => {
    seed(overviewSnapshot(), 'zhy')
    const { container } = render(<TaskStageBotsView />)
    fireEvent.click(q(container, '[data-task-stages-bot-tile="zhy"]'))
    const lane = q(
      container,
      '[data-task-stages-lane-focus="zhy"] [data-task-stages-bot-lane="zhy"]'
    )
    expect(lane.textContent).toContain('ZHY-86')
    expect(lane.textContent).toContain('ZHY-22')
    expect(lane.querySelector('[data-task-store-new-task]')).toBeTruthy()
    fireEvent.click(q(container, '[data-task-stages-lane-back]'))
    expect(container.querySelector('[data-task-stages-lane-focus]')).toBeNull()
    expect(container.querySelector('[data-task-stages-bot-tile="zhy"]')).toBeTruthy()
  })

  it('keeps the card actions: Open/Reply shows the task card with Mark done, Assign and Jump', () => {
    seed(overviewSnapshot(), 'zhy')
    const { container } = render(<TaskStageBotsView />)
    const item = q(container, '[data-task-stages-attention-task="ZHY-241"]')
    const open = q<HTMLButtonElement>(item, '[data-task-stages-attention-action]')
    // ZHY-241 has no session here to type into: Open, not Reply.
    expect(open.getAttribute('data-task-stages-attention-action')).toBe('open')
    fireEvent.click(open)
    const card = q(item, '[data-task-store-card="ZHY-241"]')
    expect(card.querySelector('[data-task-store-mark-done]')).toBeTruthy()
    expect(card.querySelector('[data-task-store-assign]')).toBeTruthy()
    // An active card's task opens its card too (with Jump for its sessions).
    const jin = q(container, '[data-task-stages-active-bot="jinbaolai"]')
    fireEvent.click(q(jin, '[data-task-stages-overview-task="ZHY-97"]'))
    const jinCard = q(jin, '[data-task-store-card="ZHY-97"]')
    expect(within(jinCard).getAllByText('Jump').length).toBe(2)
  })

  it('offers ▶ Start session in a lane where sessions start here, and hides it (no message) elsewhere', () => {
    const snapshot = overviewSnapshot()
    seed(
      { ...snapshot, taskStore: { ...snapshot.taskStore!, sessionStart: centralStartBoard() } },
      'zhy'
    )
    const { container } = render(<TaskStageBotsView />)
    fireEvent.click(q(container, '[data-task-stages-bot-tile="fanqie"]'))
    const start = container.querySelector('[data-borca-start="fanqie"]')
    expect(start?.getAttribute('data-borca-start-state')).toBe('enabled')
    fireEvent.click(q(container, '[data-task-stages-lane-back]'))
    fireEvent.click(q(container, '[data-task-stages-bots-project="ditlo"]'))
    fireEvent.click(q(container, '[data-task-stages-active-bot="ditlo"] button'))
    const ditlo = container.querySelector('[data-borca-start="ditlo"]')
    // A MacBook project on DR4BFHS: disabled, the reason only as the tooltip.
    expect(ditlo?.getAttribute('data-borca-start-state')).toBe('elsewhere')
    expect(ditlo?.textContent).toBe('▶ Start session')
    expect(container.textContent).not.toContain('No session policy')
  })
})

describe('header and noise', () => {
  it('a satellite says where its mirror comes from in friendly words, without the store URL', () => {
    seed(overviewMirrorSnapshot(false))
    const { container } = render(<TaskStageBotsView />)
    const source = q(container, '[data-task-stages-store-mirror]')
    expect(source.getAttribute('data-task-stages-store-mirror')).toBe('live')
    expect(source.textContent).toMatch(
      /^Mac mini · mirror synced (\w+ \d+, )?\d\d:\d\dRead-only view of the central store$/
    )
    expect(container.textContent).not.toContain('http://')
    // Writes are off on a mirror: no Mark done on an opened card, no + New task in a lane.
    fireEvent.click(
      q(
        container,
        '[data-task-stages-attention-task="ZHY-241"] [data-task-stages-attention-action]'
      )
    )
    expect(container.querySelector('[data-task-store-mark-done]')).toBeNull()
    fireEvent.click(q(container, '[data-task-stages-bot-tile="zhy"]'))
    expect(container.querySelector('[data-task-store-new-task]')).toBeNull()
  })

  it('a stale mirror says so', () => {
    seed(overviewMirrorSnapshot(true))
    const { container } = render(<TaskStageBotsView />)
    const source = q(container, '[data-task-stages-store-mirror]')
    expect(source.getAttribute('data-task-stages-store-mirror')).toBe('stale')
    expect(source.textContent).toContain('central store unreachable since')
    expect(source.textContent).toContain('1 change(s) waiting to send')
  })

  it('no "No Herdr tab linked yet" on collapsed cards (only in the opened card)', () => {
    seed(overviewSnapshot(), 'zhy', 'detailed')
    const { container } = render(<TaskStageBotsView />)
    expect(container.textContent).not.toContain('No Herdr tab linked yet')
    fireEvent.click(
      q(container, '[data-task-stages-bot-lane="fanqie"] [data-task-store-card] button')
    )
    expect(container.querySelector('[data-task-store-no-tabs]')!.textContent).toBe(
      'No Herdr tab linked yet'
    )
  })
})
