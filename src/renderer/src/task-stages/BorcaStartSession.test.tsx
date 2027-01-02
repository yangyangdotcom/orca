// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type {
  BorcaStartOptions,
  BorcaStartSessionResult,
  StoreStartSessionArgs
} from '#shared/task-stages/sessions/borca-desktop-start'
import type { TaskStagesSnapshot } from '#shared/task-stages/task-stages-types'
import { TaskStageBotsBoard } from './TaskStageBotsBoard'
import { HerdrTaskCard } from './HerdrTaskCard'
import { BorcaLaneActions, BorcaStartSessionButton } from './BorcaStartSession'
import { useTaskStagesStore } from './task-stages-store'
import { NO_HIDDEN_CARDS } from './board-hide-finished-model'
import { CARDS, sessionsSnapshot } from './bots-board-fixtures'
import { storeBoardCards } from './store-board-cards'
import {
  DR4BFHS_ZHY_OPTIONS,
  STARTED,
  centralStartSnapshot,
  ditloCentralStartSnapshot,
  miniStartSnapshot
} from './borca-start-fixtures'

/**
 * ▶ Start session on the desktop board (docs/borca-terminals-pilot.md, "Desktop buttons"): where
 * the button shows, its disabled state, the form's fields, what it sends to main, and its errors.
 */

let started: StoreStartSessionArgs[]
let answers: BorcaStartSessionResult[]
let options: BorcaStartOptions

function seed(snapshot: TaskStagesSnapshot, selection = 'zhy'): void {
  Reflect.set(window, 'api', {
    taskStages: {
      snapshot: async () => snapshot,
      onChanged: () => () => undefined,
      borcaReadSession: async () => ({ ok: true, output: '' }),
      borcaStartOptions: async () => options,
      borcaStartSession: async (args: StoreStartSessionArgs) => {
        started.push(args)
        return answers.shift() ?? STARTED
      }
    }
  })
  useTaskStagesStore.setState({
    snapshot,
    herdrOnlyCards: CARDS,
    cardsByWorktreeId: {},
    hiddenCards: NO_HIDDEN_CARDS,
    showHiddenCards: false,
    boardView: 'bots',
    botsSelection: selection
  })
}

function storeTask(snapshot: TaskStagesSnapshot, id: string) {
  return snapshot.taskStore!.projects.flatMap((p) => p.open).find((t) => t.id === id)!
}

beforeEach(() => {
  started = []
  answers = []
  options = DR4BFHS_ZHY_OPTIONS
})

afterEach(() => {
  cleanup()
  useTaskStagesStore.setState({ snapshot: null, botsSelection: null })
})

describe('where ▶ Start session shows', () => {
  it('on each bot lane next to + New task, enabled for a Borca bot, off for a Herdr one', () => {
    seed(centralStartSnapshot())
    const { container } = render(<TaskStageBotsBoard />)
    const lane = (bot: string) =>
      container.querySelector<HTMLElement>(`[data-task-stages-bot-lane="${bot}"]`)!
    const mayou = lane('mayou')
    expect(within(mayou).getByText('+ New task')).toBeTruthy()
    expect(within(mayou).getByText('▶ Start session')).toBeTruthy()
    const button = mayou.querySelector<HTMLButtonElement>('[data-borca-start="mayou"] button')!
    expect(button.disabled).toBe(false)
    const zhy = lane('zhy').querySelector('[data-borca-start="zhy"]')!
    expect(zhy.getAttribute('data-borca-start-state')).toBe('herdr')
    expect(zhy.querySelector('button')!.disabled).toBe(true)
    // borca.16: the reason is the button's tooltip, not a line under every lane.
    expect(zhy.querySelector('button')!.title).toContain(
      "@zhy's sessions use Herdr on this machine"
    )
    expect(zhy.textContent).toBe('▶ Start session')
  })

  it('not at all while sessions are off (no start info in the board data)', () => {
    seed(sessionsSnapshot())
    const { container } = render(<TaskStageBotsBoard />)
    expect(container.querySelector('[data-borca-start]')).toBeNull()
    expect(container.querySelectorAll('[data-task-store-new-task]').length).toBeGreaterThan(0)
  })

  it('on an expanded store card', () => {
    const snapshot = centralStartSnapshot()
    seed(snapshot)
    const card = storeBoardCards({
      cards: CARDS,
      store: snapshot.taskStore,
      bots: snapshot.bots!
    }).cards.find((c) => c.storeTask?.id === 'ZHY-241')!
    const { container } = render(<HerdrTaskCard card={card} defaultExpanded />)
    const start = container.querySelector('[data-borca-start="ZHY-241"]')!
    expect(start.getAttribute('data-borca-start-state')).toBe('enabled')
    expect(container.querySelector('[data-task-store-mark-done]')).toBeTruthy()
  })

  it('disabled on DR4BFHS for a MacBook project, saying where to start it', () => {
    seed(ditloCentralStartSnapshot(), 'ditlo')
    const { container } = render(<TaskStageBotsBoard />)
    const start = container.querySelector('[data-borca-start="ditlo"]')!
    expect(start.getAttribute('data-borca-start-state')).toBe('elsewhere')
    expect(start.querySelector('button')!.disabled).toBe(true)
    const button = start.querySelector('button')!
    expect(button.title).toBe("Start it from the MacBook's Borca")
    expect(button.getAttribute('data-borca-start-hint')).toBe("Start it from the MacBook's Borca")
  })

  it('on a satellite mirror too (no + New task there)', () => {
    seed(miniStartSnapshot(), 'zhy')
    const { container } = render(<TaskStageBotsBoard />)
    expect(container.querySelector('[data-task-store-new-task]')).toBeNull()
    const vision = container.querySelector('[data-borca-start="vision"]')!
    expect(vision.getAttribute('data-borca-start-state')).toBe('enabled')
  })
})

describe('the form', () => {
  async function openLane(bot = 'mayou') {
    const view = render(<BorcaLaneActions project="zhy" bot={bot} canCreate />)
    fireEvent.click(view.getByText('▶ Start session'))
    await waitFor(() =>
      expect(view.container.querySelector('[data-borca-start-folder]')).toBeTruthy()
    )
    return view
  }

  it("offers a new task or the bot's open tasks, the folders main listed, models and role ben", async () => {
    seed(centralStartSnapshot())
    const { container } = await openLane()
    const taskSelect = container.querySelector<HTMLSelectElement>('[data-borca-start-task]')!
    const taskOptions = [...taskSelect.options].map((o) => o.value)
    expect(taskOptions[0]).toBe('__new__')
    expect(taskOptions.slice(1).every((id) => /^ZHY-\d+$/.test(id))).toBe(true)
    expect(taskOptions).toContain('ZHY-241')
    // Only the folders main listed (inside the roots); the first one inside a root is chosen.
    const folder = container.querySelector<HTMLSelectElement>('[data-borca-start-folder]')!
    expect([...folder.options].map((o) => o.value)).toEqual(
      DR4BFHS_ZHY_OPTIONS.ok ? DR4BFHS_ZHY_OPTIONS.folders.map((f) => f.path) : []
    )
    expect(folder.value).toBe('C:\\Users\\User\\Documents\\DL\\fanqie-client')
    const model = container.querySelector<HTMLSelectElement>('[data-borca-start-model]')!
    expect([...model.options].map((o) => o.value)).toEqual(['opus', 'fable', ''])
    expect(model.value).toBe('opus')
    expect(container.querySelector<HTMLInputElement>('[data-borca-start-role]')!.value).toBe('ben')
    // A root cannot be trusted; a folder inside it can.
    fireEvent.change(folder, { target: { value: 'C:\\Users\\User\\Documents\\DL' } })
    expect(container.querySelector<HTMLInputElement>('[data-borca-start-trust]')!.disabled).toBe(
      true
    )
    fireEvent.change(folder, { target: { value: 'C:\\Users\\User\\Documents\\DL\\lele-client' } })
    expect(container.querySelector<HTMLInputElement>('[data-borca-start-trust]')!.disabled).toBe(
      false
    )
  })

  it("starts with a generated key, Ben's role and the chosen folder, then shows the session", async () => {
    seed(centralStartSnapshot())
    const { container, getByText } = await openLane()
    fireEvent.change(container.querySelector('[data-borca-start-task]')!, {
      target: { value: 'ZHY-241' }
    })
    fireEvent.change(container.querySelector('[data-borca-start-folder]')!, {
      target: { value: 'C:\\Users\\User\\Documents\\DL\\mayou_apk' }
    })
    fireEvent.click(container.querySelector('[data-borca-start-trust]')!)
    fireEvent.click(getByText('Start'))
    await waitFor(() => expect(container.querySelector('[data-borca-start-done]')).toBeTruthy())
    expect(started).toHaveLength(1)
    expect(started[0]).toEqual({
      project: 'zhy',
      bot: 'mayou',
      task: { id: 'ZHY-241' },
      cwd: 'C:\\Users\\User\\Documents\\DL\\mayou_apk',
      model: 'opus',
      role: 'ben',
      trustFolder: true,
      key: expect.stringMatching(/^ben-desktop-[0-9a-f-]{36}$/)
    })
    expect(container.querySelector('[data-borca-start-done]')!.textContent).toContain(
      'Started ZHY-241-s3'
    )
  })

  it('a new task sends its title and its own key', async () => {
    seed(centralStartSnapshot())
    const { container, getByText } = await openLane('lele')
    expect(container.querySelector<HTMLSelectElement>('[data-borca-start-task]')!.value).toBe(
      '__new__'
    )
    fireEvent.change(container.querySelector('[data-borca-start-new-title]')!, {
      target: { value: 'Check the lele client myself' }
    })
    fireEvent.click(getByText('Start'))
    await waitFor(() => expect(started).toHaveLength(1))
    expect(started[0]!.task).toEqual({
      newTitle: 'Check the lele client myself',
      key: expect.stringMatching(/^ben-desktop-/)
    })
    const task = started[0]!.task
    expect('key' in task ? task.key : null).not.toBe(started[0]!.key)
  })

  it.each([
    ['account-refused', "the project's Claude account cannot be used (account-refused, exit 5)"],
    ['cwd-not-allowed', "the folder is not inside the project's roots on this machine (exit 5)"],
    ['central-unreachable', 'The central store on DR4BFHS is unreachable (exit 11)'],
    ['sessions-off', 'Borca sessions are off or unavailable here (exit 6)']
  ] as const)('shows %s clearly, and a retry keeps the same key', async (kind, headline) => {
    seed(centralStartSnapshot())
    answers = [{ ok: false, kind, error: `fixture ${kind} message`, keepKey: true }]
    const { container, getByText } = await openLane()
    fireEvent.change(container.querySelector('[data-borca-start-task]')!, {
      target: { value: 'ZHY-241' }
    })
    fireEvent.click(getByText('Start'))
    await waitFor(() => expect(container.querySelector('[data-borca-start-error]')).toBeTruthy())
    const alert = container.querySelector('[data-borca-start-error]')!
    expect(alert.getAttribute('data-borca-start-error')).toBe(kind)
    expect(alert.textContent).toContain(headline)
    expect(alert.textContent).toContain(`fixture ${kind} message`)
    fireEvent.click(getByText('Start'))
    await waitFor(() => expect(started).toHaveLength(2))
    expect(started[1]!.key).toBe(started[0]!.key)
  })

  it('uses a new key after a failed record, and names a task that was created', async () => {
    seed(centralStartSnapshot())
    answers = [
      {
        ok: false,
        kind: 'failed-before',
        error: 'ZHY-1-s1 was already started with this key and is failed',
        createdTask: 'ZHY-1',
        keepKey: false
      }
    ]
    const { container, getByText } = await openLane('lele')
    fireEvent.change(container.querySelector('[data-borca-start-new-title]')!, {
      target: { value: 'x' }
    })
    fireEvent.click(getByText('Start'))
    await waitFor(() => expect(container.querySelector('[data-borca-start-error]')).toBeTruthy())
    expect(container.textContent).toContain('ZHY-1 was created; its session did not start.')
    fireEvent.click(getByText('Start'))
    await waitFor(() => expect(started).toHaveLength(2))
    expect(started[1]!.key).not.toBe(started[0]!.key)
    // The new task's key stays, so the retry creates no second task.
    expect(started[1]!.task).toEqual(started[0]!.task)
  })

  it("on a satellite offers the bot's open tasks and a new task, made by DR4BFHS's store", async () => {
    seed(miniStartSnapshot())
    const snapshot = miniStartSnapshot()
    const open = snapshot.taskStore!.projects[0]!.open
    const bot = open[0]!.ownerBot
    const { container, getByText } = await openLane(bot)
    const select = container.querySelector<HTMLSelectElement>('[data-borca-start-task]')!
    const values = [...select.options].map((o) => o.value)
    expect(values).toEqual(['__new__', ...open.filter((t) => t.ownerBot === bot).map((t) => t.id)])
    expect(container.querySelector('[data-borca-start-central-note]')).toBeNull()
    fireEvent.change(select, { target: { value: '__new__' } })
    expect(container.querySelector('[data-borca-start-central-note]')!.textContent).toBe(
      "DR4BFHS's task store makes the new task, so it must be reachable."
    )
    fireEvent.change(container.querySelector('[data-borca-start-new-title]')!, {
      target: { value: 'Check it from the mini' }
    })
    fireEvent.click(getByText('Start'))
    await waitFor(() => expect(started).toHaveLength(1))
    expect(started[0]!.task).toEqual({
      newTitle: 'Check it from the mini',
      key: expect.stringMatching(/^ben-desktop-/)
    })
  })

  it('on a card the task is fixed to that card', async () => {
    const snapshot = centralStartSnapshot()
    seed(snapshot)
    const view = render(
      <BorcaStartSessionButton
        project="zhy"
        bot="mayou"
        task={storeTask(snapshot, 'ZHY-241')}
        defaultOpen
      />
    )
    await waitFor(() =>
      expect(view.container.querySelector('[data-borca-start-folder]')).toBeTruthy()
    )
    expect(view.container.querySelector('[data-borca-start-task]')).toBeNull()
    expect(view.container.querySelector('[data-borca-start-task-fixed]')!.textContent).toBe(
      'ZHY-241 · Align brade results'
    )
    fireEvent.click(view.getByText('Start'))
    await waitFor(() => expect(started).toHaveLength(1))
    expect(started[0]!.task).toEqual({ id: 'ZHY-241' })
  })

  it('shows why the folder list is empty and keeps Start off', async () => {
    seed(centralStartSnapshot())
    options = { ok: true, machine: 'desktop', account: 'zhy', models: ['opus'], folders: [] }
    const view = render(<BorcaLaneActions project="zhy" bot="mayou" canCreate />)
    fireEvent.click(view.getByText('▶ Start session'))
    await waitFor(() =>
      expect(view.container.querySelector('[data-borca-start-no-folder]')).toBeTruthy()
    )
    expect(
      view.container.querySelector<HTMLButtonElement>('[data-borca-start-submit]')!.disabled
    ).toBe(true)
  })
})
