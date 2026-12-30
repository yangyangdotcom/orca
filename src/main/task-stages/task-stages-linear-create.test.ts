import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LinearTeam } from '../../shared/linear/workspace-types'
import type {
  TaskStagesLinearTarget,
  TaskStageTaskSnapshot
} from '../../shared/task-stages/task-stages-types'
import { writeFileAtomically } from '../filesystem/atomic-file-publication'
import {
  createLinearIssueForTask,
  listLinearTeamsForTaskStages,
  type CreateLinearIssueDeps,
  type TaskStagesLinearClient
} from './task-stages-linear-create'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

const task: TaskStageTaskSnapshot = {
  key: 'mayou/brade',
  game: 'mayou',
  machine: null,
  task: 'brade',
  worktreePath: null,
  source: 'herdr',
  sessions: [
    { id: 't1', name: 'mayou-brade', role: 'build', state: 'working', lastActivityAt: null }
  ],
  checklist: null,
  checklistSource: null,
  openDecisionForBen: false,
  prMerged: false,
  hostOnline: true
}

const args = {
  taskKey: 'mayou/brade',
  space: 'mayou',
  title: '[mayou] brade',
  workspaceId: 'ws-1',
  teamId: 'team-zhy'
}

function linear(overrides: Partial<TaskStagesLinearClient> = {}): TaskStagesLinearClient {
  return {
    listTeams: vi.fn(async () => []),
    createIssue: vi.fn(async () => ({
      ok: true as const,
      id: 'uuid',
      identifier: 'ZHY-93',
      title: '[mayou] brade',
      url: 'https://linear.app/ben/issue/ZHY-93'
    })),
    ...overrides
  }
}

async function setup(
  config: unknown = {
    enabled: true,
    herdr: { enabled: true, workItemLinks: { 'ZHY-1': 'mayou/old' } }
  },
  lookupOverrides: {
    enabled?: boolean
    task?: TaskStageTaskSnapshot | null
    workItemLinks?: Record<string, string>
    linearTargets?: Record<string, TaskStagesLinearTarget>
  } = {},
  client = linear()
) {
  const root = await mkdtemp(join(tmpdir(), 'task-stages-linear-'))
  roots.push(root)
  const configPath = join(root, 'task-stages.json')
  await writeFile(configPath, JSON.stringify(config), 'utf8')
  const refresh = vi.fn(async () => {})
  const writes = vi.fn((path: string, contents: string) => writeFileAtomically(path, contents))
  const deps: CreateLinearIssueDeps = {
    linear: client,
    lookup: async () => ({
      enabled: true,
      task,
      workItemLinks: { 'ZHY-1': 'mayou/old' },
      linearTargets: {},
      ...lookupOverrides
    }),
    configPath,
    writeFile: writes,
    refresh
  }
  return { deps, configPath, refresh, writes, client }
}

describe('listLinearTeamsForTaskStages', () => {
  it('maps teams of every workspace', async () => {
    const teams: LinearTeam[] = [
      { id: 't1', key: 'ZHY', name: 'Zhy', workspaceId: 'ws-1', workspaceName: 'Ben' },
      { id: 't2', key: 'DIT', name: 'Ditlo', workspaceId: 'ws-2' },
      { id: 't3', key: 'X', name: 'No workspace' }
    ]
    expect(await listLinearTeamsForTaskStages(linear({ listTeams: async () => teams }))).toEqual([
      { workspaceId: 'ws-1', workspaceName: 'Ben', teamId: 't1', teamKey: 'ZHY', teamName: 'Zhy' },
      {
        workspaceId: 'ws-2',
        workspaceName: 'ws-2',
        teamId: 't2',
        teamKey: 'DIT',
        teamName: 'Ditlo'
      }
    ])
  })
  it('returns [] when nothing is connected or Linear fails', async () => {
    expect(await listLinearTeamsForTaskStages(linear())).toEqual([])
    const warn = vi.fn()
    const failing = linear({
      listTeams: async () => {
        throw new Error('auth expired')
      }
    })
    expect(await listLinearTeamsForTaskStages(failing, warn)).toEqual([])
    expect(warn).toHaveBeenCalledOnce()
  })
})

describe('createLinearIssueForTask', () => {
  it('creates the issue, writes the link and refreshes', async () => {
    const { deps, configPath, refresh, client } = await setup()
    const result = await createLinearIssueForTask(deps, args)
    expect(result).toEqual({
      ok: true,
      identifier: 'ZHY-93',
      url: 'https://linear.app/ben/issue/ZHY-93',
      title: '[mayou] brade'
    })
    expect(client.createIssue).toHaveBeenCalledWith('team-zhy', '[mayou] brade', undefined, 'ws-1')
    const written = JSON.parse(await readFile(configPath, 'utf8'))
    expect(written).toEqual({
      enabled: true,
      herdr: { enabled: true, workItemLinks: { 'ZHY-1': 'mayou/old', 'ZHY-93': 'mayou/brade' } }
    })
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('writes the remote card key verbatim', async () => {
    const remote = { ...task, key: 'mac-mini:mayou/brade', machine: 'mac-mini' }
    const { deps, configPath } = await setup(undefined, { task: remote })
    await createLinearIssueForTask(deps, { ...args, taskKey: remote.key })
    expect(JSON.parse(await readFile(configPath, 'utf8')).herdr.workItemLinks['ZHY-93']).toBe(
      'mac-mini:mayou/brade'
    )
  })

  it('writes nothing when Linear fails or throws', async () => {
    for (const createIssue of [
      async () => ({ ok: false as const, error: 'Not connected to Linear' }),
      async () => {
        throw new Error('auth expired')
      }
    ]) {
      const { deps, writes, refresh } = await setup(undefined, {}, linear({ createIssue }))
      const result = await createLinearIssueForTask(deps, args)
      expect(result).toMatchObject({ ok: false, code: 'linear-failed' })
      expect(writes).not.toHaveBeenCalled()
      expect(refresh).not.toHaveBeenCalled()
    }
  })

  it('returns the not-connected error from Orca’s Linear client', async () => {
    const createIssue = vi.fn(async () => ({
      ok: false as const,
      error: 'Not connected to Linear'
    }))
    const { deps } = await setup(undefined, {}, linear({ createIssue }))
    expect(await createLinearIssueForTask(deps, args)).toEqual({
      ok: false,
      code: 'linear-failed',
      error: 'Not connected to Linear'
    })
  })

  it('refuses an already linked task without calling Linear', async () => {
    const { deps, client, writes } = await setup(undefined, {
      workItemLinks: { 'ZHY-50': 'local:mayou/brade' }
    })
    expect(await createLinearIssueForTask(deps, args)).toEqual({
      ok: false,
      code: 'already-linked',
      identifier: 'ZHY-50',
      error: 'already linked to ZHY-50'
    })
    expect(client.createIssue).not.toHaveBeenCalled()
    expect(writes).not.toHaveBeenCalled()
  })

  it('refuses a task whose tab names carry a configured team key', async () => {
    const named = {
      ...task,
      sessions: [{ ...task.sessions[0]!, name: 'mayou-brade-zhy-77' }]
    }
    const { deps, client } = await setup(undefined, {
      task: named,
      linearTargets: { mayou: { teamKey: 'ZHY' } }
    })
    expect(await createLinearIssueForTask(deps, args)).toMatchObject({
      code: 'already-linked',
      identifier: 'ZHY-77'
    })
    expect(client.createIssue).not.toHaveBeenCalled()
  })

  it('refuses a second create for the same task while one is in flight', async () => {
    let finish: () => void = () => {}
    const createIssue = vi.fn(
      () =>
        new Promise<{ ok: false; error: string }>((resolve) => {
          finish = () => resolve({ ok: false, error: 'stopped' })
        })
    )
    const { deps } = await setup(undefined, {}, linear({ createIssue }))
    const first = createLinearIssueForTask(deps, args)
    await vi.waitFor(() => expect(createIssue).toHaveBeenCalledOnce())
    expect(await createLinearIssueForTask(deps, args)).toMatchObject({ ok: false, code: 'busy' })
    finish()
    await first
    expect(createIssue).toHaveBeenCalledOnce()
  })

  it('refuses when disabled, unknown task or wrong space', async () => {
    const off = await setup(undefined, { enabled: false })
    expect(await createLinearIssueForTask(off.deps, args)).toMatchObject({ code: 'disabled' })
    const missing = await setup(undefined, { task: null })
    expect(await createLinearIssueForTask(missing.deps, args)).toMatchObject({ code: 'invalid' })
    const wrong = await setup()
    expect(await createLinearIssueForTask(wrong.deps, { ...args, space: 'ditlo' })).toMatchObject({
      code: 'invalid'
    })
    for (const s of [off, missing, wrong]) {
      expect(s.client.createIssue).not.toHaveBeenCalled()
    }
  })

  it('reports the created issue when the link cannot be written', async () => {
    const { deps, configPath, refresh } = await setup({ enabled: true })
    const before = await readFile(configPath, 'utf8')
    const result = await createLinearIssueForTask(deps, args)
    expect(result).toMatchObject({
      ok: false,
      code: 'link-failed',
      identifier: 'ZHY-93',
      url: 'https://linear.app/ben/issue/ZHY-93'
    })
    expect(result.ok ? '' : result.error).toContain('Do not create it again')
    expect(await readFile(configPath, 'utf8')).toBe(before)
    expect(refresh).not.toHaveBeenCalled()
  })

  it('still succeeds when the refresh fails after linking', async () => {
    const { deps } = await setup()
    deps.refresh = async () => {
      throw new Error('poll failed')
    }
    expect(await createLinearIssueForTask(deps, args)).toMatchObject({ ok: true })
  })
})
