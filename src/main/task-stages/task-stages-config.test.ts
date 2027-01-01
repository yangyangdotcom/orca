import { describe, expect, it } from 'vitest'
import { normalizeTaskStagesConfig, snapshotBots } from './task-stages-config'

describe('normalizeTaskStagesConfig', () => {
  it('fills defaults', () => {
    const c = normalizeTaskStagesConfig({ enabled: true })
    expect(c.enabled).toBe(true)
    expect(c.stallMinutes).toBe(10)
    expect(c.pollSeconds).toBe(10)
    expect(c.checklist.default).toBe('.orca/steps.md')
    expect(c.stageIds).toEqual({
      plan: 'todo',
      build: 'in-progress',
      review: 'in-review',
      'needs-you': 'needs-you',
      done: 'completed'
    })
    expect(c.herdr.enabled).toBe(false)
    expect(c.herdr.commandPrefix).toEqual([])
    expect(c.herdr.workItemLinks).toEqual({})
    expect(c.git).toEqual({ enabled: true, repoPaths: {} })
  })
  it('reads git settings: off only when explicitly false, string non-empty repoPaths', () => {
    const c = normalizeTaskStagesConfig({
      enabled: true,
      git: { enabled: 'no', repoPaths: { mayou: 'C:\\DL\\mayou', bad: 3, empty: ' ' } }
    })
    expect(c.git).toEqual({ enabled: true, repoPaths: { mayou: 'C:\\DL\\mayou' } })
    expect(normalizeTaskStagesConfig({ enabled: true, git: { enabled: false } }).git.enabled).toBe(
      false
    )
  })
  it('reads Claude account routing defensively', () => {
    expect(normalizeTaskStagesConfig({ enabled: true }).claudeAccounts).toEqual({})
    expect(normalizeTaskStagesConfig({ enabled: true }).projectClaudeAccount).toEqual({})
    const c = normalizeTaskStagesConfig({
      enabled: true,
      claudeAccounts: {
        zhy: { label: 'zhy', configDir: 'C:/Users/User/.claude-zhy' },
        bad: { label: 'bad', configDir: 'relative' }
      },
      projectClaudeAccount: { 'C:/DL/mayou': 'zhy', mayou: 7 }
    })
    expect(c.claudeAccounts).toEqual({
      zhy: { label: 'zhy', configDir: 'C:/Users/User/.claude-zhy' }
    })
    expect(c.projectClaudeAccount).toEqual({ 'C:/DL/mayou': 'zhy' })
  })
  it('reads board.hideFinishedAfterHours: default 24, 0 allowed, invalid falls back', () => {
    const hours = (board: unknown) =>
      normalizeTaskStagesConfig({ enabled: true, board }).board.hideFinishedAfterHours
    expect(normalizeTaskStagesConfig({ enabled: true }).board).toEqual({
      hideFinishedAfterHours: 24
    })
    expect(hours({ hideFinishedAfterHours: 0 })).toBe(0)
    expect(hours({ hideFinishedAfterHours: 6 })).toBe(6)
    expect(hours({ hideFinishedAfterHours: 0.5 })).toBe(0.5)
    expect(hours({ hideFinishedAfterHours: -1 })).toBe(24)
    expect(hours({ hideFinishedAfterHours: '12' })).toBe(24)
    expect(hours({ hideFinishedAfterHours: Number.NaN })).toBe(24)
    expect(hours({ hideFinishedAfterHours: 1e9 })).toBe(24)
    expect(hours('nope')).toBe(24)
  })
  it('disables on garbage', () => {
    expect(normalizeTaskStagesConfig('nope').enabled).toBe(false)
    expect(normalizeTaskStagesConfig({ enabled: 'yes' }).enabled).toBe(false)
  })
  it('clamps bad numbers', () => {
    expect(
      normalizeTaskStagesConfig({ enabled: true, stallMinutes: -3, pollSeconds: 0 }).stallMinutes
    ).toBe(10)
    expect(normalizeTaskStagesConfig({ enabled: true, pollSeconds: 0 }).pollSeconds).toBe(10)
  })
  it('accepts the spec spelling needsYou and a remote Herdr wrapper', () => {
    const c = normalizeTaskStagesConfig({
      enabled: true,
      stageIds: { needsYou: 'status-5' },
      herdr: { enabled: true, commandPrefix: ['ssh', 'desktop'], machine: 'desktop', pins: 7 }
    })
    expect(c.stageIds['needs-you']).toBe('status-5')
    expect(c.stageIds.plan).toBe('todo')
    expect(c.herdr.commandPrefix).toEqual(['ssh', 'desktop'])
    expect(c.herdr.machine).toBe('desktop')
    expect(c.herdr.pins).toEqual({})
  })
  it('drops approval phrases that are not valid regular expressions', () => {
    const c = normalizeTaskStagesConfig({ enabled: true, approvalPhrases: ['ok to push', '(['] })
    expect(c.approvalPhrases).toEqual(['ok to push'])
  })
  it('reads herdr.linearTargets defensively', () => {
    expect(normalizeTaskStagesConfig({ herdr: {} }).herdr.linearTargets).toEqual({})
    expect(
      normalizeTaskStagesConfig({ herdr: { linearTargets: [1] } }).herdr.linearTargets
    ).toEqual({})
    const c = normalizeTaskStagesConfig({
      herdr: {
        linearTargets: {
          mayou: { teamKey: 'ZHY' },
          ditlo: { teamKey: 'DIT', workspaceId: 'ws-1' },
          bad: { teamKey: 5 },
          worse: 'WHI'
        }
      }
    })
    expect(c.herdr.linearTargets).toEqual({
      mayou: { teamKey: 'ZHY' },
      ditlo: { teamKey: 'DIT', workspaceId: 'ws-1' }
    })
  })
  it('keeps string workItemLinks and drops the rest', () => {
    const c = normalizeTaskStagesConfig({
      enabled: true,
      herdr: {
        workItemLinks: { 'ZHY-144': 'local/mayou/144', 'mayou_apk-client#12': 'mayou/brade', n: 1 }
      }
    })
    expect(c.herdr.workItemLinks).toEqual({
      'ZHY-144': 'local/mayou/144',
      'mayou_apk-client#12': 'mayou/brade'
    })
    expect(
      normalizeTaskStagesConfig({ herdr: { workItemLinks: ['x'] } }).herdr.workItemLinks
    ).toEqual({})
  })
})

describe('bots', () => {
  it('seeds the default registry and applies the "bots" block', () => {
    const plain = normalizeTaskStagesConfig({ enabled: true })
    expect(plain.bots.bots.map((b) => b.id)).toContain('mayou')
    const custom = normalizeTaskStagesConfig({
      bots: { localMachine: 'macbook', list: [{ id: 'vision', remove: true }] }
    })
    expect(custom.bots.localMachine).toBe('macbook')
    expect(custom.bots.bots.some((b) => b.id === 'vision')).toBe(false)
  })

  it('snapshotBots resolves this computer from config, else the host name, never throws', () => {
    const config = normalizeTaskStagesConfig({})
    expect(snapshotBots(config, () => 'DESKTOP-DR4BFHS')).toMatchObject({
      localMachine: 'desktop',
      localMachineSource: 'hostname'
    })
    const failing = (): string => {
      throw new Error('no host name')
    }
    expect(snapshotBots(config, failing)).toMatchObject({
      localMachine: null,
      localMachineSource: 'unknown'
    })
    const pinned = normalizeTaskStagesConfig({ bots: { localMachine: 'mac-mini' } })
    expect(snapshotBots(pinned, () => 'DESKTOP-DR4BFHS').localMachine).toBe('mac-mini')
  })
})
