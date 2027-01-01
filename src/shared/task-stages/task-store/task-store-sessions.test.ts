import { describe, expect, it } from 'vitest'
import { createStoreTask, foldEvents, type ProjectState } from './task-store-mutations'
import { parseCreateTaskInput } from './task-store-input'
import {
  BORCA_SYSTEM_ACTOR,
  listStoreSessions,
  parseSessionId,
  patchStoreSession,
  reserveStoreSession,
  type ReserveSessionInput
} from './task-store-sessions'
import { ADMIN, FIXTURE_NOW, botOf, fixtureState } from './task-store.test-fixture'
import { TaskStoreError } from './task-store-types'

const mayou = botOf('zhy', 'mayou')
const lele = botOf('zhy', 'lele')
const zhyLead = botOf('zhy', 'zhy', true)

function withTask(state: ProjectState, key: string, identity = mayou): ProjectState {
  const m = createStoreTask(
    state,
    identity,
    parseCreateTaskInput({ key, title: 'Fixture' }),
    FIXTURE_NOW
  )
  return { ...state, file: m.file }
}

const input = (key: string, role = 'client'): ReserveSessionInput => ({
  key,
  machine: 'desktop',
  title: `ZHY-1-mayou-fixture-${role}`,
  role,
  bot: 'mayou',
  cwd: 'C:/Users/User/Documents/DL/fixture',
  model: null,
  account: 'zhy'
})

function code(fn: () => unknown): string | null {
  try {
    fn()
  } catch (error) {
    return error instanceof TaskStoreError ? error.code : 'other'
  }
  return null
}

describe('task-store sessions', () => {
  it('records sessions as <task>-s1, -s2 before any terminal exists', () => {
    let state = withTask(fixtureState('zhy'), 't1')
    const a = reserveStoreSession(state, mayou, 'ZHY-1', input('k1'), FIXTURE_NOW)
    expect(a.session).toMatchObject({
      id: 'ZHY-1-s1',
      status: 'starting',
      terminal: null,
      by: 'bot:mayou'
    })
    expect(a.events[0]?.type).toBe('session-started')
    state = { ...state, file: a.file }
    const b = reserveStoreSession(state, mayou, 'ZHY-1', input('k2', 'review'), FIXTURE_NOW)
    expect(b.session.id).toBe('ZHY-1-s2')
    expect(parseSessionId('zhy-1-s2')).toEqual({ task: 'ZHY-1', number: 2 })
  })

  it('returns the same session for a repeated key and refuses the key on another task', () => {
    let state = withTask(withTask(fixtureState('zhy'), 't1'), 't2')
    const first = reserveStoreSession(state, mayou, 'ZHY-1', input('same'), FIXTURE_NOW)
    state = { ...state, file: first.file }
    const again = reserveStoreSession(state, mayou, 'ZHY-1', input('same'), FIXTURE_NOW)
    expect(again.reused).toBe(true)
    expect(again.events).toHaveLength(0)
    expect(again.session.id).toBe(first.session.id)
    expect(code(() => reserveStoreSession(state, mayou, 'ZHY-2', input('same'), FIXTURE_NOW))).toBe(
      'key-conflict'
    )
  })

  it("keeps another bot's task and closed tasks out of reach", () => {
    let state = withTask(fixtureState('zhy'), 't1')
    expect(code(() => reserveStoreSession(state, lele, 'ZHY-1', input('x'), FIXTURE_NOW))).toBe(
      'not-found'
    )
    expect(
      code(() =>
        reserveStoreSession(state, botOf('ditlo', 'ditlo', true), 'ZHY-1', input('x'), FIXTURE_NOW)
      )
    ).toBe('not-found')
    // The lead bot may start one for the task.
    expect(
      code(() => reserveStoreSession(state, zhyLead, 'ZHY-1', input('y'), FIXTURE_NOW))
    ).toBeNull()
    state = {
      ...state,
      file: {
        ...state.file,
        tasks: state.file.tasks.map((t) => ({ ...t, state: 'done' as const }))
      }
    }
    expect(code(() => reserveStoreSession(state, mayou, 'ZHY-1', input('z'), FIXTURE_NOW))).toBe(
      'invalid-state'
    )
  })

  it("records Borca's own changes under the borca actor, and replays from events", () => {
    const base = withTask(fixtureState('zhy'), 't1')
    const r = reserveStoreSession(base, mayou, 'ZHY-1', input('k'), FIXTURE_NOW)
    const state = { ...base, file: r.file }
    const p = patchStoreSession(
      state,
      null,
      'ZHY-1-s1',
      { terminal: 'term_1', status: 'running' },
      FIXTURE_NOW + 1
    )
    expect(p.events[0]?.actor).toBe(BORCA_SYSTEM_ACTOR)
    expect(p.session.status).toBe('running')
    const closed = patchStoreSession(
      { ...state, file: p.file },
      mayou,
      'ZHY-1-s1',
      { status: 'closed', closedAt: 'x', closeReason: 'closed by bot:mayou' },
      FIXTURE_NOW + 2
    )
    expect(closed.events[0]).toMatchObject({ type: 'session-closed', actor: 'bot:mayou' })
    const replayed = foldEvents(base.file, [...r.events, ...p.events, ...closed.events])
    expect(replayed.tasks[0]?.sessions?.[0]).toMatchObject({ status: 'closed', terminal: 'term_1' })
  })

  it('lists only what the caller may see; open only unless asked', () => {
    let state = withTask(fixtureState('zhy'), 't1')
    state = withTask(state, 't2', lele)
    state = {
      ...state,
      file: reserveStoreSession(state, mayou, 'ZHY-1', input('a'), FIXTURE_NOW).file
    }
    state = {
      ...state,
      file: reserveStoreSession(state, lele, 'ZHY-2', { ...input('b'), bot: 'lele' }, FIXTURE_NOW)
        .file
    }
    expect(listStoreSessions(state, mayou).map((f) => f.session.id)).toEqual(['ZHY-1-s1'])
    expect(listStoreSessions(state, zhyLead)).toHaveLength(2)
    expect(listStoreSessions(state, ADMIN)).toHaveLength(2)
    const closed = patchStoreSession(state, null, 'ZHY-1-s1', { status: 'failed' }, FIXTURE_NOW)
    state = { ...state, file: closed.file }
    expect(listStoreSessions(state, mayou, { openOnly: true })).toHaveLength(0)
    expect(listStoreSessions(state, mayou)).toHaveLength(1)
  })
})
