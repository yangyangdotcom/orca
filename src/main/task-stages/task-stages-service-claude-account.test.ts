import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { TaskStagesSnapshot } from '../../shared/task-stages/task-stages-types'
import { TaskStagesService } from './task-stages-service'
import {
  setProjectClaudeAccountInProfile,
  writeProjectClaudeAccount
} from './task-stages-claude-account-file'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

const ACCOUNTS = {
  zhy: { label: 'zhy', configDir: 'C:/Users/User/.claude-zhy' },
  personal: { label: 'personal', configDir: 'C:/Users/User/.claude-personal' }
}

type Setup = {
  root: string
  service: TaskStagesService
  snapshots: TaskStagesSnapshot[]
  writes: string[]
}

async function setup(config: unknown): Promise<Setup> {
  const root = await mkdtemp(join(tmpdir(), 'task-stages-claude-'))
  roots.push(root)
  if (config !== undefined) {
    await writeFile(
      join(root, 'task-stages.json'),
      typeof config === 'string' ? config : JSON.stringify(config)
    )
  }
  const snapshots: TaskStagesSnapshot[] = []
  const writes: string[] = []
  const service = new TaskStagesService({
    profileDir: root,
    broadcast: (snapshot) => snapshots.push(snapshot),
    writeFile: (path, contents) => {
      writes.push(path)
      writeFileSync(path, contents)
    }
  })
  service.stop()
  return { root, service, snapshots, writes }
}

/** What the IPC handler does: write the profile's file, then let the service reload it. */
async function pick(ctx: Setup, update: { key: string; account: string | null; clear?: string[] }) {
  const result = await setProjectClaudeAccountInProfile(ctx.root, update, (path, contents) => {
    ctx.writes.push(path)
    writeFileSync(path, contents)
  })
  if (result.ok) {
    await ctx.service.configChanged()
    ctx.service.stop()
  }
  return result
}

async function readConfig(root: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(root, 'task-stages.json'), 'utf8'))
}

describe('Claude account picker write', () => {
  it('writes only projectClaudeAccount, keeping every other key, and republishes', async () => {
    const ctx = await setup({
      enabled: true,
      stallMinutes: 12,
      custom: { keep: true },
      claudeAccounts: ACCOUNTS,
      projectClaudeAccount: { mayou: 'personal' }
    })
    const { root, service, snapshots, writes } = ctx
    expect(await pick(ctx, { key: 'C:/DL/mayou', account: 'zhy', clear: [] })).toEqual({ ok: true })
    expect(writes).toEqual([join(root, 'task-stages.json')])
    expect(snapshots.at(-1)?.projectClaudeAccount).toEqual({
      mayou: 'personal',
      'C:/DL/mayou': 'zhy'
    })
    expect(await readConfig(root)).toEqual({
      enabled: true,
      stallMinutes: 12,
      custom: { keep: true },
      claudeAccounts: ACCOUNTS,
      projectClaudeAccount: { mayou: 'personal', 'C:/DL/mayou': 'zhy' }
    })
    const snapshot = await service.getSnapshot()
    service.stop()
    expect(snapshot.projectClaudeAccount).toEqual({ mayou: 'personal', 'C:/DL/mayou': 'zhy' })
    expect(snapshot.claudeAccounts).toEqual(ACCOUNTS)
  })

  it('Default removes the key and the cleared keys; an empty mapping is dropped', async () => {
    const ctx = await setup({
      enabled: true,
      claudeAccounts: ACCOUNTS,
      projectClaudeAccount: { mayou: 'personal', 'C:/DL/mayou': 'zhy' }
    })
    expect(await pick(ctx, { key: 'C:/DL/mayou', account: null, clear: ['mayou'] })).toEqual({
      ok: true
    })
    expect(await readConfig(ctx.root)).toEqual({ enabled: true, claudeAccounts: ACCOUNTS })
  })

  it('refuses unknown accounts, a disabled feature, and missing or broken files', async () => {
    const unknown = await setup({ enabled: true, claudeAccounts: ACCOUNTS })
    expect((await pick(unknown, { key: 'x', account: 'gone' })).ok).toBe(false)
    expect(unknown.writes).toEqual([])

    const disabled = await setup({ enabled: false, claudeAccounts: ACCOUNTS })
    expect((await pick(disabled, { key: 'x', account: 'zhy' })).ok).toBe(false)
    expect(disabled.writes).toEqual([])

    const missing = await setup(undefined)
    expect((await pick(missing, { key: 'x', account: null })).ok).toBe(false)
    expect(missing.writes).toEqual([])
  })
})

describe('writeProjectClaudeAccount', () => {
  it('never overwrites a missing, broken or non-object file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'task-stages-claude-file-'))
    roots.push(root)
    const writes: string[] = []
    const write = (path: string): void => {
      writes.push(path)
    }
    const update = { key: 'mayou', account: 'zhy', clear: [] }
    expect((await writeProjectClaudeAccount(join(root, 'none.json'), update, write)).ok).toBe(false)
    await writeFile(join(root, 'broken.json'), '{ "enabled": true,')
    expect((await writeProjectClaudeAccount(join(root, 'broken.json'), update, write)).ok).toBe(
      false
    )
    await writeFile(join(root, 'array.json'), '[1]')
    expect((await writeProjectClaudeAccount(join(root, 'array.json'), update, write)).ok).toBe(
      false
    )
    expect(writes).toEqual([])
  })

  it('reads a BOM file and drops non-string mapping values it cannot keep', async () => {
    const root = await mkdtemp(join(tmpdir(), 'task-stages-claude-file-'))
    roots.push(root)
    const path = join(root, 'task-stages.json')
    await writeFile(path, '\uFEFF{"enabled":true,"projectClaudeAccount":{"a":"zhy","b":3}}')
    let written = ''
    const result = await writeProjectClaudeAccount(
      path,
      { key: 'mayou', account: 'personal' },
      (_path, contents) => {
        written = contents
      }
    )
    expect(result).toEqual({ ok: true })
    expect(JSON.parse(written)).toEqual({
      enabled: true,
      projectClaudeAccount: { a: 'zhy', mayou: 'personal' }
    })
  })
})
