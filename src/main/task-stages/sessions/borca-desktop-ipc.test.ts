import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ADMIN,
  FIXTURE_NOW,
  FIXTURE_PROJECTS,
  fixtureRegistry
} from '#shared/task-stages/task-store/task-store.test-fixture'
import type { IpcHandleRegistrar } from '../../ipc/lazy-ipc-group'
import { TaskStore } from '../task-store/task-store'
import { registerBorcaDesktopHandlers } from './borca-desktop-ipc'

type Handler = (event: unknown, ...args: unknown[]) => unknown

let root: string
let store: TaskStore | null
let handlers: Map<string, Handler>

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'borca-desktop-ipc-'))
  let clock = FIXTURE_NOW
  const opened = new TaskStore({
    root,
    seedRegistries: () => FIXTURE_PROJECTS.map(fixtureRegistry),
    now: () => (clock += 1000)
  })
  await opened.open()
  store = opened
  handlers = new Map()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a test double with only the members the code under test calls.
  const ipc = {
    handle: (channel: string, fn: Handler) => handlers.set(channel, fn)
  } as unknown as IpcHandleRegistrar<never>
  registerBorcaDesktopHandlers(ipc, { store: () => store, sessions: () => null })
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const call = (channel: string, ...args: unknown[]) =>
  Promise.resolve(handlers.get(`taskStages:${channel}`)!({}, ...args))

describe('desktop store buttons (Ben)', () => {
  it('+ New task creates a task for that lane bot with the next id', async () => {
    const res = await call('storeCreateTask', {
      project: 'zhy',
      ownerBot: 'lele',
      title: 'Fixture task from the desktop',
      description: 'made up'
    })
    expect(res).toEqual({ ok: true, id: 'ZHY-1' })
    expect(store!.get(ADMIN, 'ZHY-1')).toMatchObject({
      ownerBot: 'lele',
      createdBy: 'admin',
      stage: 'plan'
    })
  })

  it('Assign to bot moves the task; Mark done moves it to History with the summary', async () => {
    await call('storeCreateTask', {
      project: 'zhy',
      ownerBot: 'lele',
      title: 'Fixture',
      description: ''
    })
    expect(
      await call('storeAssignTask', { id: 'ZHY-1', ownerBot: 'mayou', ifRevision: 1 })
    ).toEqual({
      ok: true,
      id: 'ZHY-1'
    })
    expect(store!.get(ADMIN, 'ZHY-1').ownerBot).toBe('mayou')
    // A stale card (old revision) is refused instead of overwriting a newer change.
    const stale = await call('storeCloseTask', { id: 'ZHY-1', summary: null, ifRevision: 1 })
    expect(stale).toMatchObject({ ok: false })
    const done = await call('storeCloseTask', {
      id: 'ZHY-1',
      summary: 'Fixture summary',
      ifRevision: 2
    })
    expect(done).toEqual({ ok: true, id: 'ZHY-1' })
    expect(store!.get(ADMIN, 'ZHY-1')).toMatchObject({
      state: 'done',
      closingSummary: 'Fixture summary'
    })
  })

  it('refuses bad input and unknown bots, and answers "off" while the store is off', async () => {
    expect(
      await call('storeCreateTask', {
        project: 'zhy',
        ownerBot: 'lele',
        title: '',
        description: ''
      })
    ).toMatchObject({ ok: false })
    expect(
      await call('storeCreateTask', {
        project: 'zhy',
        ownerBot: 'nobody',
        title: 'x',
        description: ''
      })
    ).toMatchObject({ ok: false })
    expect(await call('storeAssignTask', { id: 'ZHY-99', ownerBot: 'mayou' })).toMatchObject({
      ok: false
    })
    store = null
    const off = await call('storeCreateTask', {
      project: 'zhy',
      ownerBot: 'lele',
      title: 'x',
      description: ''
    })
    expect(off).toMatchObject({ ok: false, error: expect.stringContaining('off') })
    expect(await call('borcaReadSession', 'ZHY-1-s1')).toMatchObject({ ok: false, output: '' })
    expect(await call('borcaSendSession', 'ZHY-1-s1', 'hi')).toMatchObject({ ok: false })
  })
})
