import { mkdtemp, readFile, readdir, rm, writeFile, appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  parseCloseTaskInput,
  parseCreateTaskInput,
  parseLinkTabInput,
  parseUpdateTaskInput
} from '#shared/task-stages/task-store/task-store-input'
import {
  ADMIN,
  FIXTURE_NOW,
  FIXTURE_PROJECTS,
  botOf,
  fixtureRegistry
} from '#shared/task-stages/task-store/task-store.test-fixture'
import { TaskStoreError, type StoreEvent } from '#shared/task-stages/task-store/task-store-types'
import { TaskStore } from './task-store'

let root: string
let clock: number

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'borca-task-store-'))
  clock = FIXTURE_NOW
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function newStore(): TaskStore {
  return new TaskStore({
    root,
    seedRegistries: () => FIXTURE_PROJECTS.map(fixtureRegistry),
    now: () => (clock += 1000)
  })
}

async function opened(): Promise<TaskStore> {
  const store = newStore()
  await store.open()
  return store
}

const mayou = botOf('zhy', 'mayou')
const ditlo = botOf('ditlo', 'ditlo', true)
const create = (key: string, title = 'Fixture') => parseCreateTaskInput({ key, title })

async function codeOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p
  } catch (error) {
    return error instanceof TaskStoreError ? error.code : 'other'
  }
  return null
}

describe('TaskStore on disk', () => {
  it('creates one folder per project with registry, tasks and events', async () => {
    const store = await opened()
    await store.create(mayou, create('k1', '第一个任务'))
    expect((await readdir(join(root, 'projects'))).sort()).toEqual([
      'ditlo',
      'duricor',
      'whippets',
      'zhy'
    ])
    const zhy = join(root, 'projects', 'zhy')
    expect((await readdir(zhy)).sort()).toEqual([
      'backups',
      'events.jsonl',
      'registry.json',
      'tasks.json'
    ])
    const file = JSON.parse(await readFile(join(zhy, 'tasks.json'), 'utf8'))
    expect(file).toMatchObject({
      project: 'zhy',
      nextNumber: 2,
      lastEventSeq: 1,
      idempotency: { k1: 'ZHY-1' }
    })
    expect(file.tasks[0].title).toBe('第一个任务')
    const events = (await readFile(join(zhy, 'events.jsonl'), 'utf8')).trim().split('\n')
    expect(events).toHaveLength(1)
    expect(JSON.parse(events[0]!)).toMatchObject({
      seq: 1,
      type: 'created',
      task: 'ZHY-1',
      actor: 'bot:mayou'
    })
    // No temp files are left behind by the atomic writes.
    expect((await readdir(zhy)).some((n) => n.includes('.tmp-'))).toBe(false)
  })

  it('keeps state across a restart and keeps counting', async () => {
    const a = await opened()
    await a.create(mayou, create('k1'))
    await a.create(mayou, create('k2'))
    const b = await opened()
    expect(b.list(mayou, {}).map((t) => t.id)).toEqual(['ZHY-1', 'ZHY-2'])
    expect((await b.create(mayou, create('k3'))).task.id).toBe('ZHY-3')
    expect((await b.create(mayou, create('k1'))).created).toBe(false)
  })

  it('replays events newer than tasks.json (crash between the two writes)', async () => {
    const a = await opened()
    await a.create(mayou, create('k1'))
    const zhy = join(root, 'projects', 'zhy')
    const snapshot = await readFile(join(zhy, 'tasks.json'), 'utf8')
    await a.update(mayou, 'ZHY-1', parseUpdateTaskInput({ stage: 'review', note: 'n' }))
    // Simulate a crash after the event was appended but before tasks.json was replaced.
    await writeFile(join(zhy, 'tasks.json'), snapshot)
    const b = await opened()
    expect(b.get(mayou, 'ZHY-1')).toMatchObject({ stage: 'review', revision: 2 })
    expect(JSON.parse(await readFile(join(zhy, 'tasks.json'), 'utf8')).lastEventSeq).toBe(2)
  })

  it('ignores a torn last event line and starts the next event on a fresh line', async () => {
    const a = await opened()
    await a.create(mayou, create('k1'))
    const events = join(root, 'projects', 'zhy', 'events.jsonl')
    await appendFile(events, '{"seq":2,"type":"upd')
    const b = await opened()
    expect(b.list(mayou, {})).toHaveLength(1)
    await b.create(mayou, create('k2'))
    const lines = (await readFile(events, 'utf8')).split('\n').filter(Boolean)
    expect(lines).toHaveLength(3)
    expect(JSON.parse(lines[2]!)).toMatchObject({ seq: 2, task: 'ZHY-2' })
  })

  it('marks only the broken project unavailable and never overwrites its file', async () => {
    const a = await opened()
    await a.create(ditlo, create('d1'))
    const broken = join(root, 'projects', 'zhy', 'tasks.json')
    await writeFile(broken, '{not json')
    const b = await opened()
    expect(await codeOf(b.create(mayou, create('k1')))).toBe('unavailable')
    expect(() => b.list(mayou, {})).toThrow(/cannot be read/)
    expect(await readFile(broken, 'utf8')).toBe('{not json')
    expect(b.list(ditlo, {}).map((t) => t.id)).toEqual(['DIT-1'])
    const board = b.boardData().projects
    expect(board.find((p) => p.project === 'zhy')).toMatchObject({
      status: 'unavailable',
      open: []
    })
    expect(board.find((p) => p.project === 'ditlo')!.open).toHaveLength(1)
  })

  it('serializes concurrent writes to one project: unique ids, no lost notes', async () => {
    const store = await opened()
    await store.create(mayou, create('base'))
    const creates = Array.from({ length: 20 }, (_, i) => store.create(mayou, create(`c${i}`)))
    const notes = Array.from({ length: 20 }, (_, i) =>
      store.update(mayou, 'ZHY-1', parseUpdateTaskInput({ note: `note ${i}` }))
    )
    const ids = (await Promise.all(creates)).map((r) => r.task.id)
    await Promise.all(notes)
    expect(new Set(ids).size).toBe(20)
    const reloaded = await opened()
    expect(reloaded.get(mayou, 'ZHY-1').notes).toHaveLength(20)
    expect(reloaded.get(mayou, 'ZHY-1').revision).toBe(21)
    expect(reloaded.list(mayou, {})).toHaveLength(21)
  })

  it('rejects a stale revision after another write landed', async () => {
    const store = await opened()
    await store.create(mayou, create('k'))
    await store.update(mayou, 'ZHY-1', parseUpdateTaskInput({ note: 'first' }))
    expect(
      await codeOf(
        store.update(mayou, 'ZHY-1', parseUpdateTaskInput({ ifRevision: 1, stage: 'build' }))
      )
    ).toBe('revision-conflict')
  })

  it('keeps projects isolated on disk and through every read path', async () => {
    const store = await opened()
    const byProject = {
      zhy: botOf('zhy', 'zhy', true),
      duricor: botOf('duricor', 'duricor', true),
      ditlo,
      whippets: botOf('whippets', 'whippets', true)
    }
    for (const [project, who] of Object.entries(byProject)) {
      await store.create(who, create(`k-${project}`, `secret-${project}`))
    }
    for (const [project, who] of Object.entries(byProject)) {
      const text = await readFile(join(root, 'projects', project, 'tasks.json'), 'utf8')
      const events = await readFile(join(root, 'projects', project, 'events.jsonl'), 'utf8')
      for (const other of FIXTURE_PROJECTS.filter((p) => p !== project)) {
        expect(text).not.toContain(`secret-${other}`)
        expect(events).not.toContain(`secret-${other}`)
      }
      // Lists never show another project's task, not even with an explicit project.
      expect(store.list(who, {}).map((t) => t.project)).toEqual([project])
      for (const other of FIXTURE_PROJECTS.filter((p) => p !== project)) {
        expect(() => store.list(who, { project: other })).toThrow(TaskStoreError)
        const otherId = `${({ zhy: 'ZHY', duricor: 'DUR', ditlo: 'DIT', whippets: 'WHI' } as const)[other]}-1`
        expect(() => store.get(who, otherId)).toThrow(/not found/)
        expect(await codeOf(store.update(who, otherId, parseUpdateTaskInput({ note: 'x' })))).toBe(
          'not-found'
        )
        expect(await codeOf(store.close(who, otherId, parseCloseTaskInput({}, 'done')))).toBe(
          'not-found'
        )
        expect(await codeOf(store.events(who, otherId))).toBe('not-found')
      }
    }
    // Ben sees each project, one at a time.
    expect(store.list(ADMIN, { project: 'whippets' }).map((t) => t.id)).toEqual(['WHI-1'])
    expect(store.get(ADMIN, 'DUR-1').project).toBe('duricor')
  })

  it('returns a task timeline from the event log, and links survive close', async () => {
    const store = await opened()
    await store.create(mayou, create('k'))
    await store.link(
      mayou,
      'ZHY-1',
      parseLinkTabInput({ machine: 'desktop', space: 'mayou', terminal: 't3w' })
    )
    await store.close(mayou, 'ZHY-1', parseCloseTaskInput({ summary: 'done' }, 'done'))
    const events: StoreEvent[] = await store.events(mayou, 'ZHY-1')
    expect(events.map((e) => e.type)).toEqual(['created', 'linked', 'closed'])
    expect(store.get(mayou, 'ZHY-1').links).toHaveLength(1)
    const history = store.boardData().projects.find((p) => p.project === 'zhy')!.history
    expect(history.map((h) => [h.id, h.state, h.summary])).toEqual([['ZHY-1', 'done', 'done']])
  })

  it('refuses a registry.json edited into an invalid shape (project offline, file kept)', async () => {
    await opened()
    const path = join(root, 'projects', 'duricor', 'registry.json')
    await writeFile(path, JSON.stringify({ project: { id: 'duricor', prefix: 'dur' }, bots: [] }))
    const store = await opened()
    expect(await codeOf(store.create(botOf('duricor', 'duricor', true), create('x')))).toBe(
      'unavailable'
    )
  })
})

describe('TaskStore registry.json changes without a restart (admin add-bot)', () => {
  const paratant = {
    schemaVersion: 1,
    project: { id: 'paratant', name: 'Paratant', prefix: 'PAR', leadBot: 'paratant' },
    bots: [{ id: 'paratant', name: '@Paratant', spaces: [], avatar: { initials: 'PA' } }]
  }
  const writeRegistry = async (project: string, value: unknown): Promise<void> => {
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(root, 'projects', project), { recursive: true })
    await writeFile(join(root, 'projects', project, 'registry.json'), JSON.stringify(value))
  }
  const bump = async (project: string, value: unknown): Promise<void> => {
    const { utimes } = await import('node:fs/promises')
    await writeRegistry(project, value)
    const later = new Date(Date.now() + 5_000)
    await utimes(join(root, 'projects', project, 'registry.json'), later, later)
  }

  it('opens a project folder that only has a registry.json, and adds one created later', async () => {
    await writeRegistry('paratant', paratant)
    const store = await opened()
    expect(store.registryOf('paratant')).toMatchObject({ project: { prefix: 'PAR' } })
    expect(await store.refreshRegistries()).toBe(false)
    await writeRegistry('other', {
      ...paratant,
      project: { ...paratant.project, id: 'other', prefix: 'OTH', leadBot: 'o' },
      bots: [{ id: 'o', name: 'o', spaces: [] }]
    })
    let changes = 0
    store.onChange(() => (changes += 1))
    expect(await store.refreshRegistries()).toBe(true)
    expect(changes).toBe(1)
    expect(store.registryOf('other')?.project.prefix).toBe('OTH')
    const created = await store.create(ADMIN, { ...create('o-1'), project: 'other' })
    expect(created.task.id).toBe('OTH-1')
  })

  it("re-reads a changed registry (a new bot) and keeps the project's tasks", async () => {
    const store = await opened()
    await store.create(ditlo, create('d-1'))
    const registry = fixtureRegistry('ditlo')
    await bump('ditlo', {
      ...registry,
      bots: [...registry.bots, { id: 'ditlo-qa', name: '@Ditlo QA', spaces: [] }]
    })
    expect(await store.refreshRegistries()).toBe(true)
    expect(store.registryOf('ditlo')!.bots.map((b) => b.id)).toEqual(['ditlo', 'ditlo-qa'])
    expect(store.list(ditlo, {}).map((t) => t.id)).toEqual(['DIT-1'])
    // Unchanged file: nothing to do.
    expect(await store.refreshRegistries()).toBe(false)
  })

  it('refuses a registry that changes the prefix or is broken, keeping the one in memory', async () => {
    const logs: string[] = []
    const store = new TaskStore({
      root,
      seedRegistries: () => FIXTURE_PROJECTS.map(fixtureRegistry),
      now: () => (clock += 1000),
      log: (m) => logs.push(m)
    })
    await store.open()
    const registry = fixtureRegistry('ditlo')
    await bump('ditlo', { ...registry, project: { ...registry.project, prefix: 'DTL' } })
    expect(await store.refreshRegistries()).toBe(false)
    expect(store.registryOf('ditlo')!.project.prefix).toBe('DIT')
    expect(logs.some((m) => m.includes('refused, kept DIT'))).toBe(true)
    await bump('ditlo', { nope: true })
    expect(await store.refreshRegistries()).toBe(false)
    expect(store.registryOf('ditlo')!.project.prefix).toBe('DIT')
  })
})
