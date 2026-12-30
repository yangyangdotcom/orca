import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { HerdrInvocation } from './herdr-commands'
import type {
  HerdrPermissionDecision,
  HerdrSendInputOptions
} from '../../shared/task-stages/task-stages-types'
import { respondHerdrPermission, sendHerdrInput } from './herdr-input-actions'
import { HERDR_INPUT_LOCAL_ONLY_ERROR, HERDR_INPUT_TIMEOUT_MS } from './herdr-input-commands'
import { TaskStagesService } from './task-stages-service'

/** The IPC handlers call the actions with the service's deps; so do these tests. */
function inputActions(service: TaskStagesService) {
  return {
    pollNow: () => service.pollNow(),
    sendHerdrInput: (terminal: string, text: string, options?: HerdrSendInputOptions) =>
      sendHerdrInput(service.herdrInputDeps(), terminal, text, options),
    respondHerdrPermission: (terminal: string, decision: HerdrPermissionDecision) =>
      respondHerdrPermission(service.herdrInputDeps(), terminal, decision)
  }
}

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

const DIALOG = [
  '● Bash(git push origin feature/x)',
  '',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  "   2. Yes, and don't ask again for git push commands in /repo",
  '   3. No, and tell Claude what to do differently (esc)'
].join('\n')
const TWO_OPTION_DIALOG = ' Do you want to proceed?\n ❯ 1. Yes\n   2. No'

type Tab = { terminal: string; tab: string; status: string }
type Call = { invocation: HerdrInvocation; timeout: number }

const VERBS = new Set(['ls', 'get', 'read', 'send', 'keys'])

/** Fake Herdr: answers ls/get/read from `tabs`; send/keys succeed unless `fail` says otherwise. */
async function setup(
  config: object,
  tabs: Tab[],
  opts: { screens?: Record<string, string>; fail?: (verb: string) => Error | null } = {}
) {
  const root = await mkdtemp(join(tmpdir(), 'task-stages-input-'))
  roots.push(root)
  await writeFile(join(root, 'task-stages.json'), JSON.stringify(config))
  const calls: Call[] = []
  const screens = { ...opts.screens }
  const service = new TaskStagesService({
    profileDir: root,
    broadcast: () => {},
    writeFile: () => {},
    run: async (invocation, timeout) => {
      calls.push({ invocation, timeout })
      const at = invocation.args.findIndex((a) => VERBS.has(a))
      const verb = invocation.args[at]!
      const terminal = invocation.args[at + 1]
      const failure = opts.fail?.(verb)
      if (failure) {
        throw failure
      }
      if (verb === 'ls') {
        return JSON.stringify({
          spaces: [
            {
              name: 'xiaoyao',
              machine: null,
              tabs: tabs.map((t) => ({
                name: t.tab,
                terminals: [{ terminal: t.terminal, status: t.status, app: 'claude-code' }]
              }))
            }
          ]
        })
      }
      if (verb === 'get') {
        const t = tabs.find((x) => x.terminal === terminal)!
        return JSON.stringify({ state: 'live', status: { state: t.status }, status_ms: 1000 })
      }
      if (verb === 'read') {
        return screens[terminal!] ?? '✻ Worked for 1m 9s'
      }
      return ''
    }
  })
  service.stop()
  const actions = inputActions(service)
  const inputCalls = () =>
    calls.filter(({ invocation }) => invocation.args.some((a) => a === 'send' || a === 'keys'))
  return { service: actions, calls, inputCalls, screens }
}

const enabled = { enabled: true, herdr: { enabled: true, spaces: ['xiaoyao'] } }
const tabs: Tab[] = [
  { terminal: 't1', tab: 'xiaoyao-stats', status: 'idle' },
  { terminal: 't2', tab: 'xiaoyao-stats-review', status: 'blocked' }
]

describe('sendHerdrInput', () => {
  it('types the trimmed text into a known tab with hc send', async () => {
    const { service, inputCalls } = await setup(enabled, tabs)
    await service.pollNow()
    expect(await service.sendHerdrInput('t1', '  please continue  ')).toEqual({ ok: true })
    expect(inputCalls()).toEqual([
      {
        invocation: { command: 'hc', args: ['send', 't1', 'please continue'] },
        timeout: HERDR_INPUT_TIMEOUT_MS
      }
    ])
  })

  it('refuses tabs that were not in the latest successful poll', async () => {
    const { service, inputCalls } = await setup(enabled, tabs)
    expect(await service.sendHerdrInput('t1', 'hi')).toMatchObject({ ok: false })
    await service.pollNow()
    expect(await service.sendHerdrInput('t9', 'hi')).toEqual({
      ok: false,
      error: 'not a Herdr tab from the latest poll'
    })
    expect(inputCalls()).toEqual([])
  })

  it('keeps the last successful poll when Herdr is briefly unreachable', async () => {
    let down = false
    const { service, inputCalls } = await setup(enabled, tabs, {
      fail: (verb) => (down && verb === 'ls' ? new Error('herdr-app: window closed') : null)
    })
    await service.pollNow()
    down = true
    await service.pollNow()
    expect(await service.sendHerdrInput('t1', 'hi')).toEqual({ ok: true })
    expect(inputCalls()).toHaveLength(1)
  })

  it('refuses invalid text and submit:false without running anything', async () => {
    const { service, calls } = await setup(enabled, tabs)
    await service.pollNow()
    const before = calls.length
    for (const bad of ['', '   ', 'a\nb', 'a\u001b[2J', '--force', 'x'.repeat(2001)]) {
      expect(await service.sendHerdrInput('t1', bad)).toMatchObject({ ok: false })
    }
    expect(await service.sendHerdrInput('t1', 'hi', { submit: false })).toEqual({
      ok: false,
      error: 'unsubmitted input is not supported'
    })
    expect(await service.sendHerdrInput('t1; rm', 'hi')).toMatchObject({ ok: false })
    expect(calls.length).toBe(before)
  })

  it('runs nothing when the bridge or the feature is disabled', async () => {
    for (const config of [{ enabled: true, herdr: { enabled: false } }, { enabled: false }, {}]) {
      const { service, inputCalls } = await setup(config, tabs)
      await service.pollNow()
      expect(await service.sendHerdrInput('t1', 'hi')).toMatchObject({ ok: false })
      expect(await service.respondHerdrPermission('t2', 'allow')).toMatchObject({ ok: false })
      expect(inputCalls()).toEqual([])
    }
  })

  it('forgets known tabs once the bridge is switched off', async () => {
    const { service, inputCalls } = await setup(enabled, tabs)
    await service.pollNow()
    // The config is reloaded on an mtime change; set it explicitly so the test is not timing-bound.
    const path = join(roots.at(-1)!, 'task-stages.json')
    await writeFile(path, JSON.stringify({ enabled: true, herdr: { enabled: false } }))
    await utimes(path, 2_000_000, 2_000_000)
    await service.pollNow()
    await writeFile(path, JSON.stringify(enabled))
    await utimes(path, 3_000_000, 3_000_000)
    expect(await service.sendHerdrInput('t1', 'hi')).toMatchObject({ ok: false })
    expect(inputCalls()).toEqual([])
  })

  it('refuses input when Herdr is reached through a command prefix', async () => {
    const { service, inputCalls } = await setup(
      { ...enabled, herdr: { ...enabled.herdr, commandPrefix: ['ssh', 'desktop'] } },
      tabs,
      { screens: { t2: DIALOG } }
    )
    await service.pollNow()
    expect(await service.sendHerdrInput('t1', 'hi')).toEqual({
      ok: false,
      error: HERDR_INPUT_LOCAL_ONLY_ERROR
    })
    expect(await service.respondHerdrPermission('t2', 'allow')).toEqual({
      ok: false,
      error: HERDR_INPUT_LOCAL_ONLY_ERROR
    })
    expect(inputCalls()).toEqual([])
  })

  it('explains hc refusing a blocked tab', async () => {
    const { service } = await setup(enabled, tabs, {
      fail: (verb) =>
        verb === 'send' ? Object.assign(new Error('Command failed: hc send'), { code: 9 }) : null
    })
    await service.pollNow()
    expect(await service.sendHerdrInput('t1', 'hi')).toEqual({
      ok: false,
      error: 'the tab is waiting on a dialog: answer it first'
    })
  })
})

describe('respondHerdrPermission', () => {
  it('re-reads the screen, then presses the decision key', async () => {
    const { service, calls, inputCalls } = await setup(enabled, tabs, { screens: { t2: DIALOG } })
    await service.pollNow()
    const before = calls.length
    expect(await service.respondHerdrPermission('t2', 'allow')).toEqual({ ok: true })
    expect(calls.slice(before).map((c) => c.invocation)).toEqual([
      { command: 'hc', args: ['read', 't2', '--lines', '25'] },
      { command: 'hc', args: ['keys', 't2', '1'] }
    ])
    expect(await service.respondHerdrPermission('t2', 'allow-session')).toEqual({ ok: true })
    expect(await service.respondHerdrPermission('t2', 'deny')).toEqual({ ok: true })
    expect(inputCalls().map((c) => c.invocation.args)).toEqual([
      ['keys', 't2', '1'],
      ['keys', 't2', '2'],
      ['keys', 't2', 'esc']
    ])
  })

  it('refuses a tab that is not waiting for permission', async () => {
    const { service, inputCalls, screens } = await setup(enabled, tabs)
    await service.pollNow()
    // t1 was idle in the poll; a dialog that appeared since is not enough until a poll sees it.
    screens.t1 = DIALOG
    expect(await service.respondHerdrPermission('t1', 'allow')).toEqual({
      ok: false,
      error: 'the tab is not waiting for permission'
    })
    expect(inputCalls()).toEqual([])
  })

  it('refuses when the dialog is gone by the time of the click', async () => {
    const { service, inputCalls, screens } = await setup(enabled, tabs, {
      screens: { t2: DIALOG }
    })
    await service.pollNow()
    screens.t2 = '● Pushed.\n\n> '
    expect(await service.respondHerdrPermission('t2', 'allow')).toEqual({
      ok: false,
      error: 'the permission prompt is no longer showing'
    })
    expect(inputCalls()).toEqual([])
  })

  it('refuses "always" on a dialog whose option 2 is not a Yes', async () => {
    const { service, inputCalls } = await setup(enabled, tabs, {
      screens: { t2: TWO_OPTION_DIALOG }
    })
    await service.pollNow()
    expect(await service.respondHerdrPermission('t2', 'allow-session')).toMatchObject({
      ok: false
    })
    expect(inputCalls()).toEqual([])
    expect(await service.respondHerdrPermission('t2', 'allow')).toEqual({ ok: true })
  })

  it('refuses unknown tabs and invalid decisions', async () => {
    const { service, inputCalls } = await setup(enabled, tabs, { screens: { t2: DIALOG } })
    await service.pollNow()
    expect(await service.respondHerdrPermission('t9', 'allow')).toMatchObject({ ok: false })
    expect(await service.respondHerdrPermission('t2', 'enter' as unknown as 'allow')).toMatchObject(
      { ok: false }
    )
    expect(inputCalls()).toEqual([])
  })
})
