// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TaskStageBotsBoard } from './TaskStageBotsBoard'
import { useTaskStagesStore } from './task-stages-store'
import { NO_HIDDEN_CARDS } from './board-hide-finished-model'
import { ditloTrustSnapshot } from './bots-board-remote-fixtures'

/**
 * The desktop Bots view for the 2 Jan 2027 rollout case (docs/borca-rollout.md): the MacBook
 * satellite's DIT-56-s1 waits on Claude's folder-trust prompt. ditloTrustSnapshot() is pinned to
 * what the real central store publishes by src/cli/borca-tasks/borca-satellite-board.test.ts.
 */

function seed(selection: string): void {
  useTaskStagesStore.setState({
    snapshot: ditloTrustSnapshot(),
    herdrOnlyCards: [],
    cardsByWorktreeId: {},
    hiddenCards: NO_HIDDEN_CARDS,
    showHiddenCards: false,
    botsSelection: selection
  })
}

describe('Bots view: a satellite session on the trust prompt', () => {
  beforeEach(() => seed('ditlo'))
  afterEach(() => {
    cleanup()
    useTaskStagesStore.setState({ snapshot: null, botsSelection: null })
  })

  it('counts the MacBook session in the machines strip', () => {
    const { container } = render(<TaskStageBotsBoard />)
    const pill = container.querySelector('[data-task-stages-store-machine="macbook"]')!
    expect(pill.getAttribute('data-task-stages-store-machine-state')).toBe('online')
    // borca.16: friendly machine names in the header.
    expect(pill.textContent).toBe('MacBook online · 1 session(s)')
  })

  it('marks @Ditlo Needs you and puts the trust card first, badged "Trust folder?"', () => {
    const { container } = render(<TaskStageBotsBoard />)
    const lane = container.querySelector<HTMLElement>('[data-task-stages-bot-lane="ditlo"]')!
    expect(lane.getAttribute('data-state')).toBe('needs-you')
    expect(within(lane).getByText('Needs you')).toBeTruthy()
    const text = lane.textContent ?? ''
    expect(text.indexOf('ditlo-borca13-smoke')).toBeGreaterThan(-1)
    expect(text.indexOf('ditlo-borca13-smoke')).toBeLessThan(text.indexOf('Import your data'))
    const badges = within(lane).getAllByRole('status')
    expect(badges.map((b) => b.textContent)).toEqual(['Trust folder?'])
    expect(text).not.toContain('Needs permission')
    expect(lane.querySelector('[data-task-stages-live-elapsed]')?.textContent).toMatch(/^trust /)
    // The project filter counts it too.
    expect(screen.getByText('1 need you')).toBeTruthy()
  })
})
