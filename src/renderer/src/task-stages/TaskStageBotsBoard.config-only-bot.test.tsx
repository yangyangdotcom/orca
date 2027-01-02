// @vitest-environment happy-dom
import { cleanup, render, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BUNDLED_BOT_AVATAR_IMAGES } from '../../../shared/task-stages/task-stages-bot-avatar-images'
import { TaskStageBotsBoard } from './TaskStageBotsBoard'
import { useTaskStagesStore } from './task-stages-store'
import { NO_HIDDEN_CARDS } from './board-hide-finished-model'
import { paratantSnapshot } from './bots-board-remote-fixtures'

/**
 * A project and bot that exist only in the task store's registry (added with `orca borca-task
 * admin add-bot`, docs/borca-task-store.md "Adding a bot"), rendered by the real Bots view. The
 * data path from add-bot to this snapshot: src/cli/borca-tasks/borca-add-bot-board.test.ts.
 */

function renderBoard(selection: string) {
  useTaskStagesStore.setState({
    snapshot: paratantSnapshot(),
    herdrOnlyCards: [],
    cardsByWorktreeId: {},
    hiddenCards: NO_HIDDEN_CARDS,
    showHiddenCards: false,
    botsSelection: selection
  })
  return render(<TaskStageBotsBoard />)
}

describe('Bots view: a store-only project and bot (Paratant)', () => {
  afterEach(() => {
    cleanup()
    useTaskStagesStore.setState({ snapshot: null, botsSelection: null })
  })

  it('has a project button after the configured projects', () => {
    const { container } = renderBoard('paratant')
    const group = container.querySelector('[role="group"]')!
    const buttons = [...group.querySelectorAll('[data-task-stages-bots-project]')].map((b) =>
      b.getAttribute('data-task-stages-bots-project')
    )
    // borca.16: "All projects" comes first, as on the Overview.
    expect(buttons).toEqual(['all', 'zhy', 'duricor', 'ditlo', 'whippets', 'paratant'])
    const paratant = container.querySelector('[data-task-stages-bots-project="paratant"]')!
    expect(paratant.textContent).toBe('Paratant')
    expect(paratant.getAttribute('aria-pressed')).toBe('true')
  })

  it('shows the @Paratant lane with its real icon (PA initials as fallback) and its tasks', () => {
    const { container } = renderBoard('paratant')
    const lanes = [...container.querySelectorAll('[data-task-stages-bot-lane]')]
    expect(lanes.map((l) => l.getAttribute('data-task-stages-bot-lane'))).toEqual(['paratant'])
    const lane = lanes[0] as HTMLElement
    expect(within(lane).getByText('@Paratant')).toBeTruthy()
    expect(lane.getAttribute('data-state')).toBe('working')
    const avatar = lane.querySelector('header [data-task-stages-bot-avatar]')!
    expect(avatar.getAttribute('data-task-stages-bot-avatar')).toBe('PA')
    expect(avatar.hasAttribute('data-task-stages-bot-avatar-image')).toBe(true)
    expect(avatar.querySelector('img')!.getAttribute('src')).toBe(
      BUNDLED_BOT_AVATAR_IMAGES.paratant
    )
    const text = lane.textContent ?? ''
    for (const id of ['PAR-1', 'PAR-2', 'PAR-3']) {
      expect(text).toContain(id)
    }
  })

  it('stacks it as its own section under All projects', () => {
    const { container } = renderBoard('all')
    const sections = [...container.querySelectorAll('[data-task-stages-bots-section]')].map((s) =>
      s.getAttribute('data-task-stages-bots-section')
    )
    expect(sections).toContain('paratant')
    const section = container.querySelector<HTMLElement>(
      '[data-task-stages-bots-section="paratant"]'
    )!
    expect(section.querySelector('[data-task-stages-bot-lane="paratant"]')).toBeTruthy()
  })
})
