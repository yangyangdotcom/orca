import { describe, expect, it } from 'vitest'
import {
  parseCloseTaskInput,
  parseCreateTaskInput,
  parseLinkTabInput,
  parseReopenTaskInput,
  parseUnlinkTabInput,
  parseUpdateTaskInput
} from './task-store-input'
import {
  closeStoreTask,
  createStoreTask,
  findStoreTask,
  foldEvents,
  reopenStoreTask,
  requireVisibleTask,
  updateStoreTask,
  type ProjectState
} from './task-store-mutations'
import { linkStoreTab, unlinkStoreTab } from './task-store-links'
import {
  ADMIN,
  FIXTURE_NOW,
  FIXTURE_PROJECTS,
  botOf,
  fixtureState
} from './task-store.test-fixture'
import { TaskStoreError, type StoreIdentity } from './task-store-types'

const mayou = botOf('zhy', 'mayou')
const lele = botOf('zhy', 'lele')
const zhyLead = botOf('zhy', 'zhy', true)
const ditlo = botOf('ditlo', 'ditlo', true)

function create(state: ProjectState, who: StoreIdentity, body: Record<string, unknown>) {
  const m = createStoreTask(
    state,
    who,
    parseCreateTaskInput({ title: 'Fixture task', ...body }),
    FIXTURE_NOW
  )
  return { state: { ...state, file: m.file }, m }
}

function codeOf(fn: () => unknown): string | null {
  try {
    fn()
  } catch (error) {
    return error instanceof TaskStoreError ? error.code : 'other'
  }
  return null
}

describe('task store: create, counter and idempotency', () => {
  it('numbers tasks with the project prefix from a counter that never goes back', () => {
    let s = fixtureState('zhy')
    const a = create(s, mayou, { key: 'k1' })
    s = a.state
    const b = create(s, mayou, { key: 'k2' })
    s = b.state
    expect(a.m.task.id).toBe('ZHY-1')
    expect(b.m.task.id).toBe('ZHY-2')
    expect(s.file.nextNumber).toBe(3)
    // Cancelling the newest task does not free its number.
    const closed = closeStoreTask(
      s,
      mayou,
      'ZHY-2',
      parseCloseTaskInput({}, 'cancelled'),
      FIXTURE_NOW
    )
    s = { ...s, file: closed.file }
    expect(create(s, mayou, { key: 'k3' }).m.task.id).toBe('ZHY-3')
  })

  it('uses each project its own prefix and counter', () => {
    const ids = FIXTURE_PROJECTS.map(
      (p) => create(fixtureState(p), ADMIN, { key: 'same-key' }).m.task.id
    )
    expect(ids).toEqual(['ZHY-1', 'DUR-1', 'DIT-1', 'WHI-1'])
  })

  it('returns the original task for a retried key, with no new event', () => {
    const first = create(fixtureState('zhy'), mayou, { key: 'mayou-20270101-brade' })
    const again = create(first.state, mayou, { key: 'mayou-20270101-brade', title: 'Other title' })
    expect(again.m.created).toBe(false)
    expect(again.m.events).toEqual([])
    expect(again.m.task.id).toBe(first.m.task.id)
    expect(again.m.task.title).toBe('Fixture task')
    expect(again.state.file.nextNumber).toBe(2)
  })

  it('refuses a key another bot used instead of returning its task', () => {
    const first = create(fixtureState('zhy'), mayou, { key: 'shared' })
    expect(codeOf(() => create(first.state, lele, { key: 'shared' }))).toBe('key-conflict')
    // The lead bot sees the whole project, so it gets the original back.
    expect(create(first.state, zhyLead, { key: 'shared' }).m.created).toBe(false)
  })

  it('lets only the lead bot or Ben create tasks for another bot', () => {
    const s = fixtureState('zhy')
    expect(codeOf(() => create(s, mayou, { key: 'x', ownerBot: 'lele' }))).toBe('forbidden')
    expect(create(s, zhyLead, { key: 'x', ownerBot: 'lele' }).m.task.ownerBot).toBe('lele')
    expect(codeOf(() => create(s, zhyLead, { key: 'y', ownerBot: 'ditlo' }))).toBe('invalid')
  })

  it('refuses another project passed with --project', () => {
    expect(codeOf(() => create(fixtureState('zhy'), mayou, { key: 'x', project: 'ditlo' }))).toBe(
      'forbidden'
    )
    expect(codeOf(() => create(fixtureState('zhy'), ditlo, { key: 'x' }))).toBe('forbidden')
  })

  it('skips numbers already taken by imported keys', () => {
    const s = fixtureState('zhy')
    const imported = create(s, mayou, { key: 'a' }).state
    const file = {
      ...imported.file,
      nextNumber: 1,
      tasks: imported.file.tasks.map((t) => ({ ...t, id: 'ZHY-1' }))
    }
    expect(create({ ...s, file }, mayou, { key: 'b' }).m.task.id).toBe('ZHY-2')
  })
})

describe('task store: update, revisions and states', () => {
  const base = () => create(fixtureState('zhy'), mayou, { key: 'k' }).state

  it('appends notes with a timestamp and bumps the revision once per change', () => {
    const m = updateStoreTask(
      base(),
      mayou,
      'zhy-1',
      parseUpdateTaskInput({ stage: 'build', note: '进度：完成一半' }),
      FIXTURE_NOW
    )
    expect(m.task.revision).toBe(2)
    expect(m.task.stage).toBe('build')
    expect(m.task.notes).toEqual([
      { at: new Date(FIXTURE_NOW).toISOString(), by: 'bot:mayou', text: '进度：完成一半' }
    ])
    expect(m.events).toHaveLength(1)
    expect(m.events[0]!.seq).toBe(2)
  })

  it('rejects a stale --if-revision with the current revision', () => {
    const s = base()
    try {
      updateStoreTask(
        s,
        mayou,
        'ZHY-1',
        parseUpdateTaskInput({ ifRevision: 7, stage: 'review' }),
        FIXTURE_NOW
      )
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(TaskStoreError)
      expect(error).toMatchObject({ code: 'revision-conflict', extra: { revision: 1 } })
    }
    expect(
      updateStoreTask(
        s,
        mayou,
        'ZHY-1',
        parseUpdateTaskInput({ ifRevision: 1, stage: 'review' }),
        FIXTURE_NOW
      ).task.revision
    ).toBe(2)
  })

  it('records no event for an update that changes nothing', () => {
    const m = updateStoreTask(
      base(),
      mayou,
      'ZHY-1',
      parseUpdateTaskInput({ stage: 'plan' }),
      FIXTURE_NOW
    )
    expect(m.events).toEqual([])
    expect(m.task.revision).toBe(1)
  })

  it('sets and clears needs-you, adds PR links once, pins and hands off', () => {
    let s = base()
    const step = (who: StoreIdentity, body: Record<string, unknown>) => {
      const m = updateStoreTask(s, who, 'ZHY-1', parseUpdateTaskInput(body), FIXTURE_NOW)
      s = { ...s, file: m.file }
      return m.task
    }
    expect(step(mayou, { needsYou: 'Merge PR #3?' }).needsYou?.question).toBe('Merge PR #3?')
    const pr = 'https://github.com/example/repo/pull/3'
    step(mayou, { addPrs: [pr, pr] })
    expect(step(mayou, { addPrs: pr, pinned: true }).prs).toHaveLength(1)
    expect(step(mayou, { clearNeedsYou: true }).needsYou).toBeNull()
    expect(step(mayou, { ownerBot: 'lele' }).ownerBot).toBe('lele')
    // Handed off: mayou no longer sees it, lele does.
    expect(codeOf(() => requireVisibleTask(s, mayou, 'ZHY-1'))).toBe('not-found')
    expect(requireVisibleTask(s, lele, 'ZHY-1').pinned).toBe(true)
  })

  it('closes, cancels and reopens with the right states and conflicts', () => {
    let s = base()
    const closed = closeStoreTask(
      s,
      mayou,
      'ZHY-1',
      parseCloseTaskInput({ summary: 'Shipped' }, 'done'),
      FIXTURE_NOW
    )
    s = { ...s, file: closed.file }
    expect(closed.task).toMatchObject({ state: 'done', closingSummary: 'Shipped' })
    expect(closed.task.closedAt).not.toBeNull()
    expect(
      codeOf(() =>
        closeStoreTask(s, mayou, 'ZHY-1', parseCloseTaskInput({}, 'cancelled'), FIXTURE_NOW)
      )
    ).toBe('invalid-state')
    expect(
      codeOf(() =>
        updateStoreTask(s, mayou, 'ZHY-1', parseUpdateTaskInput({ stage: 'build' }), FIXTURE_NOW)
      )
    ).toBe('invalid-state')
    // Notes may still be added to a closed task.
    expect(
      updateStoreTask(s, mayou, 'ZHY-1', parseUpdateTaskInput({ note: 'follow-up' }), FIXTURE_NOW)
        .task.notes
    ).toHaveLength(1)
    const reopened = reopenStoreTask(s, mayou, 'ZHY-1', parseReopenTaskInput({}), FIXTURE_NOW)
    expect(reopened.task).toMatchObject({ state: 'open', closedAt: null })
    s = { ...s, file: reopened.file }
    expect(
      codeOf(() => reopenStoreTask(s, mayou, 'ZHY-1', parseReopenTaskInput({}), FIXTURE_NOW))
    ).toBe('invalid-state')
  })

  it('validates input strictly', () => {
    expect(codeOf(() => parseUpdateTaskInput({}))).toBe('invalid')
    expect(codeOf(() => parseUpdateTaskInput({ stgae: 'build' }))).toBe('invalid')
    expect(codeOf(() => parseUpdateTaskInput({ stage: 'done' }))).toBe('invalid')
    expect(codeOf(() => parseUpdateTaskInput({ addPrs: ['javascript:alert(1)'] }))).toBe('invalid')
    expect(codeOf(() => parseUpdateTaskInput({ needsYou: 'q', clearNeedsYou: true }))).toBe(
      'invalid'
    )
    expect(codeOf(() => parseCreateTaskInput({ title: 'x' }))).toBe('invalid')
    expect(codeOf(() => parseCreateTaskInput({ title: 'x', key: 'bad key' }))).toBe('invalid')
    expect(codeOf(() => parseCreateTaskInput({ title: 'x'.repeat(301), key: 'k' }))).toBe(
      'too-large'
    )
    expect(parseCreateTaskInput({ title: ' a\n b\u0007 ', key: 'k' }).title).toBe('a b')
  })
})

describe('task store: Herdr tab links', () => {
  const base = () => {
    let s = create(fixtureState('zhy'), mayou, { key: 'a' }).state
    s = create(s, mayou, { key: 'b' }).state
    return create(s, lele, { key: 'c' }).state
  }
  const link = (body: Record<string, unknown>) => parseLinkTabInput(body)

  it("links a tab of the bot's own space, and moves it between its own tasks", () => {
    let s = base()
    const one = linkStoreTab(
      s,
      mayou,
      'ZHY-1',
      link({
        machine: 'desktop',
        space: 'mayou',
        terminal: 't3w',
        role: 'client',
        tab: 'mayou-x-client'
      }),
      FIXTURE_NOW
    )
    s = { ...s, file: one.file }
    expect(one.task.links).toMatchObject([{ machine: 'desktop', terminal: 't3w', role: 'client' }])
    const two = linkStoreTab(
      s,
      mayou,
      'ZHY-2',
      link({ machine: 'desktop', space: 'mayou', terminal: 'desktop/t3w' }),
      FIXTURE_NOW
    )
    expect(two.events.map((e) => [e.type, e.task])).toEqual([
      ['unlinked', 'ZHY-1'],
      ['linked', 'ZHY-2']
    ])
    s = { ...s, file: two.file }
    expect(findStoreTask(s.file, 'ZHY-1')!.links).toEqual([])
    const un = unlinkStoreTab(
      s,
      mayou,
      'ZHY-2',
      parseUnlinkTabInput({ terminal: 't3w' }),
      FIXTURE_NOW
    )
    expect(un.task.links).toEqual([])
  })

  it('refuses spaces of another bot or of no bot in the project', () => {
    const s = base()
    expect(
      codeOf(() =>
        linkStoreTab(
          s,
          mayou,
          'ZHY-1',
          link({ machine: 'desktop', space: 'lele', terminal: 't1' }),
          FIXTURE_NOW
        )
      )
    ).toBe('forbidden')
    expect(
      codeOf(() =>
        linkStoreTab(
          s,
          mayou,
          'ZHY-1',
          link({ machine: 'desktop', space: 'User', terminal: 't1' }),
          FIXTURE_NOW
        )
      )
    ).toBe('forbidden')
    // Same space name on another machine is not the bot's space.
    expect(
      codeOf(() =>
        linkStoreTab(
          s,
          mayou,
          'ZHY-1',
          link({ machine: 'macbook', space: 'mayou', terminal: 't1' }),
          FIXTURE_NOW
        )
      )
    ).toBe('forbidden')
    expect(
      codeOf(() =>
        linkStoreTab(
          s,
          zhyLead,
          'ZHY-1',
          link({ machine: 'macbook', space: 'ditlo', terminal: 't1' }),
          FIXTURE_NOW
        )
      )
    ).toBe('forbidden')
    expect(
      linkStoreTab(
        s,
        zhyLead,
        'ZHY-3',
        link({ machine: 'desktop', space: 'lele', terminal: 't9' }),
        FIXTURE_NOW
      ).task.links
    ).toHaveLength(1)
    expect(
      linkStoreTab(
        s,
        ADMIN,
        'ZHY-1',
        link({ machine: 'desktop', space: 'User', terminal: 't2' }),
        FIXTURE_NOW
      ).task.links
    ).toHaveLength(1)
  })

  it('does not move a tab off a task the caller cannot see', () => {
    let s = base()
    s = {
      ...s,
      file: linkStoreTab(
        s,
        zhyLead,
        'ZHY-3',
        link({ machine: 'desktop', space: 'mayou', terminal: 't5' }),
        FIXTURE_NOW
      ).file
    }
    expect(
      codeOf(() =>
        linkStoreTab(
          s,
          mayou,
          'ZHY-1',
          link({ machine: 'desktop', space: 'mayou', terminal: 't5' }),
          FIXTURE_NOW
        )
      )
    ).toBe('invalid-state')
  })

  it('refuses a terminal given on two different machines', () => {
    expect(
      codeOf(() => link({ machine: 'desktop', space: 'mayou', terminal: 'mac-mini/t1' }))
    ).toBe('invalid')
    expect(codeOf(() => link({ space: 'mayou', terminal: 't1' }))).toBe('invalid')
    expect(codeOf(() => link({ machine: 'desktop', space: 'mayou', terminal: 't1; rm -rf' }))).toBe(
      'invalid'
    )
  })
})

describe('task store: isolation', () => {
  it("answers not-found for other bots' tasks and for other projects", () => {
    let zhy = create(fixtureState('zhy'), mayou, { key: 'k' }).state
    zhy = create(zhy, lele, { key: 'l' }).state
    expect(codeOf(() => requireVisibleTask(zhy, lele, 'ZHY-1'))).toBe('not-found')
    expect(requireVisibleTask(zhy, zhyLead, 'ZHY-1').id).toBe('ZHY-1')
    // A Ditlo bot pointed at the zhy state (or any zhy id) gets not-found, never the task.
    expect(codeOf(() => requireVisibleTask(zhy, ditlo, 'ZHY-1'))).toBe('not-found')
    expect(
      codeOf(() =>
        updateStoreTask(zhy, ditlo, 'ZHY-1', parseUpdateTaskInput({ note: 'x' }), FIXTURE_NOW)
      )
    ).toBe('not-found')
    expect(
      codeOf(() =>
        closeStoreTask(zhy, ditlo, 'ZHY-1', parseCloseTaskInput({}, 'done'), FIXTURE_NOW)
      )
    ).toBe('not-found')
  })

  it('replays events into the same snapshot (fold is the single source of change)', () => {
    const start = fixtureState('whippets')
    const a = createStoreTask(
      start,
      ADMIN,
      parseCreateTaskInput({ key: 'x', title: 'T' }),
      FIXTURE_NOW
    )
    const b = updateStoreTask(
      { ...start, file: a.file },
      ADMIN,
      'WHI-1',
      parseUpdateTaskInput({ note: 'n' }),
      FIXTURE_NOW
    )
    expect(foldEvents(start.file, [...a.events, ...b.events])).toEqual(b.file)
  })
})
