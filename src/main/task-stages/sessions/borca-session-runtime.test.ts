import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCreateTaskInput } from '#shared/task-stages/task-store/task-store-input'
import {
  ADMIN,
  FIXTURE_NOW,
  FIXTURE_PROJECTS,
  botOf,
  fixtureRegistry
} from '#shared/task-stages/task-store/task-store.test-fixture'
import { TaskStoreError } from '#shared/task-stages/task-store/task-store-types'
import { DEFAULT_TASK_STAGES_CONFIG } from '../task-stages-config'
import { TaskStore } from '../task-store/task-store'
import { normalizeBorcaSessionsConfig } from './borca-sessions-config'
import {
  BorcaSessionRuntime,
  type PingRequest,
  type SessionRuntimeConfig,
  type StartSessionInput
} from './borca-session-runtime'
import { FakePort, fakeRow } from './borca-terminal-port.test-support'
import type { SessionAccount } from '#shared/task-stages/sessions/borca-session-policy'

let clock = FIXTURE_NOW
const baseRow = () => fakeRow(clock)
let root: string
let dl: string
let accountDir: string
let store: TaskStore
let port: FakePort
let pings: PingRequest[]
let config: SessionRuntimeConfig
let runtime: BorcaSessionRuntime

const mayou = botOf('zhy', 'mayou')
const lele = botOf('zhy', 'lele')
const ditlo = botOf('ditlo', 'ditlo', true)

function sessionsConfig(over: Record<string, unknown> = {}) {
  return normalizeBorcaSessionsConfig({
    enabled: true,
    bots: { mayou: 'borca' },
    machine: 'desktop',
    projects: {
      zhy: {
        machines: ['desktop', 'mac-mini'],
        roots: { desktop: [dl] },
        claudeAccount: 'zhy',
        models: ['opus']
      }
    },
    ...over
  })
}

function acct(key: string, configDir: string | null, over: Partial<SessionAccount> = {}) {
  return { key, label: key, configDir, projects: null, email: null, ...over }
}

function makeConfig(over: Partial<SessionRuntimeConfig> = {}): SessionRuntimeConfig {
  return {
    enabled: true,
    sessions: sessionsConfig(),
    claudeAccounts: { zhy: acct('zhy', accountDir) },
    routing: {
      git: DEFAULT_TASK_STAGES_CONFIG.git,
      herdr: DEFAULT_TASK_STAGES_CONFIG.herdr,
      claudeAccounts: { zhy: { label: 'zhy', configDir: accountDir } },
      projectClaudeAccount: {}
    },
    localMachine: 'desktop',
    ...over
  }
}

beforeEach(async () => {
  clock = FIXTURE_NOW
  root = await mkdtemp(join(tmpdir(), 'borca-sessions-'))
  dl = join(root, 'DL')
  accountDir = join(root, '.claude-zhy')
  await mkdir(join(dl, 'fixture-repo'), { recursive: true })
  await mkdir(accountDir, { recursive: true })
  store = new TaskStore({
    root: join(root, 'store'),
    seedRegistries: () => FIXTURE_PROJECTS.map(fixtureRegistry),
    now: () => clock
  })
  await store.open()
  await store.create(mayou, parseCreateTaskInput({ key: 't1', title: 'Align brade results' }))
  await store.create(lele, parseCreateTaskInput({ key: 't2', title: 'Lele fixture' }))
  port = new FakePort(() => clock)
  pings = []
  config = makeConfig()
  runtime = new BorcaSessionRuntime({
    store: () => store,
    config: () => config,
    port: () => port,
    ping: (p) => pings.push(p),
    now: () => clock,
    pollMs: 0
  })
})

afterEach(async () => {
  runtime.dispose()
  await rm(root, { recursive: true, force: true })
})

function start(over: Partial<StartSessionInput> = {}): StartSessionInput {
  return {
    key: 'brade-client-1',
    role: 'client',
    cwd: join(dl, 'fixture-repo'),
    model: null,
    prompt: null,
    slug: 'brade',
    machine: null,
    backend: null,
    trustFolder: false,
    ...over
  }
}

async function failure(p: Promise<unknown>): Promise<{
  code: string
  reason?: unknown
  message: string
  extra: Record<string, unknown>
}> {
  try {
    await p
  } catch (error) {
    if (error instanceof TaskStoreError) {
      return {
        code: error.code,
        reason: error.extra.reason,
        message: error.message,
        extra: error.extra
      }
    }
    throw error
  }
  throw new Error('expected a failure')
}

async function running(): Promise<string> {
  const { session } = await runtime.start(mayou, 'ZHY-1', start())
  port.setRow('pane_1', { state: 'done' })
  await runtime.get(mayou, session.id)
  return session.id
}

describe('session start', () => {
  it('starts Claude in a Borca terminal under the project account, named <task>-<bot>-<slug>-<role>', async () => {
    const { session, reused } = await runtime.start(
      mayou,
      'ZHY-1',
      start({ prompt: 'Build it', model: 'opus' })
    )
    expect(reused).toBe(false)
    expect(session).toMatchObject({
      id: 'ZHY-1-s1',
      task: 'ZHY-1',
      backend: 'borca',
      title: 'ZHY-1-mayou-brade-client',
      status: 'running',
      terminal: 'term_1',
      account: 'zhy',
      machine: 'desktop'
    })
    expect(port.creates).toHaveLength(1)
    const created = port.creates[0]!
    expect(created.env).toEqual({
      CLAUDE_CONFIG_DIR: accountDir,
      BORCA_PROJECT: 'zhy',
      BORCA_TASK: 'ZHY-1',
      BORCA_SESSION: 'ZHY-1-s1',
      BORCA_BOT: 'mayou'
    })
    expect(created.envToDelete).toEqual(
      expect.arrayContaining(['HC_TERMINAL_ID', 'WMUX_PTY_ID', 'GH_TOKEN'])
    )
    expect(created).toMatchObject({ model: 'opus', prompt: 'Build it' })
    // Recorded on the task before and after the terminal started.
    expect(store.get(mayou, 'ZHY-1').sessions?.[0]).toMatchObject({
      status: 'running',
      terminal: 'term_1'
    })
  })

  it('is idempotent: the same key returns the same session and starts nothing new', async () => {
    const [a, b] = await Promise.all([
      runtime.start(mayou, 'ZHY-1', start()),
      runtime.start(mayou, 'ZHY-1', start())
    ])
    const again = await runtime.start(mayou, 'ZHY-1', start())
    expect(port.creates).toHaveLength(1)
    expect(new Set([a.session.id, b.session.id, again.session.id])).toEqual(new Set(['ZHY-1-s1']))
    expect(again.reused).toBe(true)
  })

  it('keeps the default Herdr backend for bots not in the pilot and for --backend herdr', async () => {
    expect((await failure(runtime.start(lele, 'ZHY-2', start()))).code).toBe('use-herdr')
    expect((await failure(runtime.start(lele, 'ZHY-2', start({ backend: 'borca' })))).code).toBe(
      'use-herdr'
    )
    expect((await failure(runtime.start(mayou, 'ZHY-1', start({ backend: 'herdr' })))).code).toBe(
      'use-herdr'
    )
    expect(port.creates).toHaveLength(0)
    expect(store.get(mayou, 'ZHY-1').sessions ?? []).toHaveLength(0)
  })

  it('fails clearly, records nothing and starts nothing when Borca sessions or Orca are unavailable', async () => {
    config = makeConfig({ sessions: sessionsConfig({ enabled: false }) })
    const off = await failure(runtime.start(mayou, 'ZHY-1', start()))
    expect(off.code).toBe('unavailable')
    config = makeConfig()
    port.down = 'the Orca terminal runtime is not running'
    const down = await failure(runtime.start(mayou, 'ZHY-1', start()))
    expect(down.code).toBe('unavailable')
    expect(port.creates).toHaveLength(0)
    expect(store.get(mayou, 'ZHY-1').sessions ?? []).toHaveLength(0)
  })

  it('marks the session failed when the terminal certainly did not start (Herdr fallback)', async () => {
    port.failCreate = 'not-started'
    const err = await failure(runtime.start(mayou, 'ZHY-1', start()))
    expect(err.code).toBe('unavailable')
    expect(err.message).toContain('Nothing was started')
    expect(store.get(mayou, 'ZHY-1').sessions?.[0]).toMatchObject({ status: 'failed' })
    port.failCreate = false
    // The same key answers with the failed record; a new try needs a new key.
    const retry = await runtime.start(mayou, 'ZHY-1', start())
    expect(retry).toMatchObject({ reused: true, session: { status: 'failed' } })
    expect(port.creates).toHaveLength(0)
  })

  it('reports an unknown outcome, not the Herdr fallback, when create fails after it may have started a terminal', async () => {
    port.failCreate = 'unknown'
    const err = await failure(runtime.start(mayou, 'ZHY-1', start()))
    expect(err.code).toBe('outcome-unknown')
    expect(err.message).not.toContain('Nothing was started')
    expect(err.message).not.toContain('herdr-app')
    expect(err.message).toContain('Do NOT open a Herdr tab')
    expect(err.extra).toMatchObject({ outcome: 'unknown', session: 'ZHY-1-s1' })
    const record = store.get(mayou, 'ZHY-1').sessions?.[0]
    expect(record).toMatchObject({ status: 'failed' })
    expect(record?.closeReason).toContain('outcome unknown')
    port.failCreate = false
    // A retry with the same key starts nothing new.
    const retry = await runtime.start(mayou, 'ZHY-1', start())
    expect(retry).toMatchObject({ reused: true, session: { status: 'failed' } })
    expect(port.creates).toHaveLength(0)
  })

  it("isolates projects and bots: another project's or another bot's task is not found", async () => {
    expect((await failure(runtime.start(ditlo, 'ZHY-1', start()))).code).toBe('not-found')
    expect((await failure(runtime.start(lele, 'ZHY-1', start()))).code).toBe('not-found')
    const { session } = await runtime.start(mayou, 'ZHY-1', start())
    expect((await failure(runtime.get(ditlo, session.id))).code).toBe('not-found')
    expect((await failure(runtime.send(lele, session.id, 'hi'))).code).toBe('not-found')
    expect(runtime.list(ditlo, {})).toEqual([])
    expect(runtime.list(mayou, {}).map((s) => s.id)).toEqual(['ZHY-1-s1'])
    expect(runtime.list(botOf('zhy', 'zhy', true), {})).toHaveLength(1)
  })

  it('refuses machines and folders outside the project, and folders that do not exist', async () => {
    config = makeConfig({ localMachine: 'macbook', sessions: sessionsConfig({ machine: null }) })
    expect(await failure(runtime.start(mayou, 'ZHY-1', start()))).toMatchObject({
      code: 'forbidden',
      reason: 'machine-not-allowed'
    })
    config = makeConfig()
    expect(
      await failure(runtime.start(mayou, 'ZHY-1', start({ machine: 'mac-mini' })))
    ).toMatchObject({
      reason: 'machine-not-allowed'
    })
    expect(await failure(runtime.start(mayou, 'ZHY-1', start({ cwd: root })))).toMatchObject({
      reason: 'cwd-not-allowed'
    })
    expect(
      (await failure(runtime.start(mayou, 'ZHY-1', start({ cwd: join(dl, 'missing') })))).code
    ).toBe('invalid')
    // A symlink inside DL that points outside it resolves outside and is refused.
    await symlink(root, join(dl, 'escape'))
    expect(
      await failure(runtime.start(mayou, 'ZHY-1', start({ cwd: join(dl, 'escape') })))
    ).toMatchObject({
      reason: 'cwd-not-allowed'
    })
    expect(port.creates).toHaveLength(0)
  })

  it('refuses when the Claude account is missing, not allowed or conflicting — never a fallback', async () => {
    config = makeConfig({ claudeAccounts: {} })
    expect(await failure(runtime.start(mayou, 'ZHY-1', start()))).toMatchObject({
      reason: 'account-refused'
    })
    config = makeConfig({
      claudeAccounts: { zhy: acct('zhy', join(root, 'no-such-folder')) }
    })
    expect(await failure(runtime.start(mayou, 'ZHY-1', start()))).toMatchObject({
      reason: 'account-refused'
    })
    config = makeConfig({
      sessions: sessionsConfig({
        projects: {
          zhy: {
            machines: ['desktop'],
            roots: { desktop: [dl] },
            claudeAccount: 'zhy',
            allowedAccounts: ['other']
          }
        }
      })
    })
    expect(await failure(runtime.start(mayou, 'ZHY-1', start()))).toMatchObject({
      reason: 'account-refused'
    })
    config = makeConfig()
    port.orcaAccount = true
    expect(await failure(runtime.start(mayou, 'ZHY-1', start()))).toMatchObject({
      reason: 'account-refused'
    })
    port.orcaAccount = false
    const personal = join(root, '.claude-personal')
    await mkdir(personal)
    config = makeConfig({
      routing: {
        ...makeConfig().routing,
        claudeAccounts: { personal: { label: 'personal', configDir: personal } },
        projectClaudeAccount: { [join(dl, 'fixture-repo')]: 'personal' }
      }
    })
    expect(await failure(runtime.start(mayou, 'ZHY-1', start()))).toMatchObject({
      reason: 'account-refused'
    })
    config = makeConfig({ sessions: sessionsConfig({ projects: {} }) })
    expect(await failure(runtime.start(mayou, 'ZHY-1', start()))).toMatchObject({
      reason: 'no-policy'
    })
    expect(await failure(runtime.start(mayou, 'ZHY-1', start({ model: 'haiku' })))).toMatchObject({
      code: 'forbidden'
    })
    expect(port.creates).toHaveLength(0)
  })
})

describe('session send (only if idle)', () => {
  const refusals: [string, (id: string) => void, string][] = [
    ['working', () => port.setRow('pane_1', { state: 'working' }), 'working'],
    [
      'a permission prompt',
      () => port.setRow('pane_1', { state: 'waiting', toolName: 'Bash' }),
      'permission'
    ],
    ['a question', () => port.setRow('pane_1', { state: 'waiting', question: true }), 'question'],
    ['a usage limit', () => port.setRow('pane_1', { usageLimit: true }), 'usage-limit'],
    [
      'an account screen',
      () => port.screens.set('pane_1', 'Invalid API key · Please run /login'),
      'account'
    ],
    [
      'a shell prompt',
      () => port.screens.set('pane_1', 'PS C:\\Users\\User\\Documents\\DL>'),
      'shell'
    ],
    ['an unknown state', () => port.rows.delete('pane_1'), 'unknown'],
    ['a restored state', () => port.setRow('pane_1', { restoredUnconfirmed: true }), 'stale'],
    [
      'recent typing',
      () => {
        // Input more than 1.5 s after Borca's own last write counts as a person's.
        clock += 5_000
        port.inputs.set('pty_1', clock - 1_000)
      },
      'user-input'
    ],
    ['unsent text', () => port.drafts.set('term_1', 'half a sentence'), 'unsent-text']
  ]

  for (const [what, arrange, reason] of refusals) {
    it(`refuses on ${what} and types nothing`, async () => {
      const id = await running()
      arrange(id)
      expect(await failure(runtime.send(mayou, id, 'next step'))).toMatchObject({
        code: 'refused',
        reason
      })
      expect(port.sends).toHaveLength(0)
    })
  }

  it('refuses when the terminal is gone', async () => {
    const id = await running()
    port.live.delete('term_1')
    expect(await failure(runtime.send(mayou, id, 'x'))).toMatchObject({
      code: 'refused',
      reason: 'exited'
    })
  })

  it('sends when idle, then refuses a second send until the first lands', async () => {
    const id = await running()
    clock += 1000
    const res = await runtime.send(mayou, id, 'Please run the tests')
    expect(res).toMatchObject({ sent: true, session: id })
    expect(port.sends).toEqual([{ handle: 'term_1', text: 'Please run the tests' }])
    expect(await failure(runtime.send(mayou, id, 'again'))).toMatchObject({
      reason: 'pending-send'
    })
    clock += 1000
    port.setRow('pane_1', { state: 'working', stateStartedAt: clock })
    expect(await failure(runtime.send(mayou, id, 'again'))).toMatchObject({ reason: 'working' })
  })

  it('re-checks right before the write: a state change in between refuses the send', async () => {
    const id = await running()
    port.raceBeforeWrite = () =>
      port.rows.set('pane_1', { ...baseRow(), state: 'working', stateStartedAt: clock + 5 })
    expect(await failure(runtime.send(mayou, id, 'x'))).toMatchObject({ code: 'refused' })
    expect(port.sends).toHaveLength(0)
  })

  // Orca calls beforeWrite before the paste and again before Enter; the paste is recorded as
  // driving input in between. The fake port does the same.
  describe('the check before Enter', () => {
    it("lets Borca's own paste through and presses Enter", async () => {
      const id = await running()
      clock += 1000
      port.raceBeforeEnter = () => {
        clock += 2_000
      }
      expect(await runtime.send(mayou, id, 'Please run the tests')).toMatchObject({ sent: true })
      expect(port.sends).toEqual([{ handle: 'term_1', text: 'Please run the tests' }])
      expect(port.typedInput('pty_1').count).toBe(2)
      // Borca's Enter, written over 1.5 s after the first check, is not taken for a person's typing.
      clock += 1000
      port.setRow('pane_1', { state: 'done', stateStartedAt: clock })
      expect(await runtime.send(mayou, id, 'next')).toMatchObject({ sent: true })
    })

    // true: the row did not move, so the send stays pending until Claude reports again.
    const unsafe: [string, () => void, boolean][] = [
      ['a person typed after the paste', () => port.type('pty_1', clock + 1), true],
      ['a click after the paste', () => port.inputs.set('pty_1', clock + 2), true],
      [
        'a permission dialog',
        () => port.rows.set('pane_1', { ...baseRow(), state: 'waiting', toolName: 'Bash' }),
        false
      ],
      ['a question', () => port.rows.set('pane_1', { ...baseRow(), question: true }), false],
      ['Claude exited', () => port.rows.set('pane_1', { ...baseRow(), agentEnded: true }), false],
      ['the row vanished', () => port.rows.delete('pane_1'), true]
    ]
    for (const [what, arrange, staysPending] of unsafe) {
      it(`keeps Enter back on ${what} and says the text was typed`, async () => {
        const id = await running()
        clock += 1000
        port.raceBeforeEnter = arrange
        const error = await failure(runtime.send(mayou, id, 'Please run the tests'))
        expect(error).toMatchObject({
          code: 'outcome-unknown',
          reason: 'not-submitted',
          extra: { operation: 'send', typed: true, entered: false, session: id }
        })
        expect(error.message).not.toContain('nothing was typed')
        expect(error.message).toContain('Enter was not pressed')
        expect(port.pastes).toHaveLength(1)
        expect(port.sends).toHaveLength(0)
        // A second send must not stack on the unsent text.
        port.raceBeforeEnter = null
        expect(await failure(runtime.send(mayou, id, 'again'))).toMatchObject({ code: 'refused' })
        expect(port.pastes).toHaveLength(1)
        expect((await runtime.wait(mayou, id, 0)).pendingSend).toBe(staysPending)
      })
    }

    it('says nothing was typed when Orca stops after the first check without writing', async () => {
      const id = await running()
      clock += 1000
      port.failBeforePaste = 'agent_permission_prompt'
      const error = await failure(runtime.send(mayou, id, 'x'))
      expect(error).toMatchObject({ code: 'refused', reason: 'write-refused' })
      expect(error.message).toContain('nothing was typed')
      expect(port.pastes).toHaveLength(0)
      expect((await runtime.wait(mayou, id, 0)).pendingSend).toBe(false)
    })

    it('says the text may have been typed when input was recorded before Orca failed', async () => {
      const id = await running()
      clock += 1000
      // Orca records the paste, then the PTY refuses the bytes.
      port.beforePaste = () => port.type('pty_1')
      port.failBeforePaste = 'terminal_not_writable'
      const error = await failure(runtime.send(mayou, id, 'x'))
      expect(error).toMatchObject({
        code: 'outcome-unknown',
        reason: 'not-submitted',
        extra: { typed: 'maybe', entered: false }
      })
      expect(error.message).toContain('may have been typed')
    })

    it('says Enter was pressed when Orca fails after writing it', async () => {
      const id = await running()
      clock += 1000
      port.failAfterEnter = 'agent_prompt_stalled'
      const error = await failure(runtime.send(mayou, id, 'x'))
      expect(error).toMatchObject({
        code: 'outcome-unknown',
        reason: 'not-confirmed',
        extra: { typed: true, entered: true }
      })
      expect(error.message).toContain('Enter was pressed')
      expect(port.sends).toHaveLength(1)
    })
  })
})

describe('session wait, read and close', () => {
  it('waits until idle-or-blocked, or reports that it did not get there', async () => {
    const id = await running()
    port.setRow('pane_1', { state: 'working' })
    const slice = await runtime.wait(mayou, id, 0)
    expect(slice).toEqual({ session: id, reached: false, state: 'working', pendingSend: false })
    const waiting = runtime.wait(mayou, id, 5_000)
    port.setRow('pane_1', { state: 'waiting' })
    const done = await waiting
    expect(done).toEqual({ session: id, reached: true, state: 'permission', pendingSend: false })
  })

  it('reports the folder-trust prompt as blocked on Ben in get, read and wait, and refuses send', async () => {
    const { session } = await runtime.start(mayou, 'ZHY-1', start())
    const id = session.id
    // No hook row: Claude runs no hook before the folder is trusted.
    port.screens.set(
      'pane_1',
      [
        ' Trust this folder?',
        ' C:\\Users\\User\\Documents\\DL\\borca-pilot-smoke',
        ' Files here can run code without asking. Learn more',
        ' ❯ No, exit',
        '   Yes, I trust this folder',
        ' enter to confirm · esc to cancel'
      ].join('\n')
    )
    const got = await runtime.get(mayou, id)
    expect(got.live.state).toBe('trust')
    expect(got.blocked).toMatchObject({ reason: 'trust' })
    expect(got.blocked?.message).toMatch(/Ben answers it/)
    expect(await runtime.read(mayou, id, 10)).toMatchObject({
      state: 'trust',
      blocked: { reason: 'trust' }
    })
    expect(await runtime.wait(mayou, id, 0)).toMatchObject({
      reached: true,
      state: 'trust',
      blocked: { reason: 'trust' }
    })
    expect(await failure(runtime.send(mayou, id, 'yes'))).toMatchObject({
      code: 'refused',
      reason: 'trust'
    })
    expect(port.pastes).toHaveLength(0)
    expect(await failure(runtime.close(mayou, id))).toMatchObject({ reason: 'trust' })
    expect(pings.map((p) => [p.reason, p.notification])).toEqual([
      ['needs-input', expect.stringMatching(/trust this folder; tell Ben/)]
    ])
  })

  it('reads the last lines of the screen', async () => {
    const id = await running()
    port.screens.set('pane_1', 'a\nb\nc\nd')
    expect(await runtime.read(mayou, id, 2)).toMatchObject({ output: 'c\nd', lines: 2 })
  })

  it('closes only when idle', async () => {
    const id = await running()
    port.setRow('pane_1', { state: 'working' })
    expect(await failure(runtime.close(mayou, id))).toMatchObject({
      code: 'refused',
      reason: 'working'
    })
    expect(port.closes).toHaveLength(0)
    port.setRow('pane_1', { state: 'done' })
    const { session } = await runtime.close(mayou, id)
    expect(session.status).toBe('closed')
    expect(port.closes).toEqual(['term_1'])
    expect(runtime.list(mayou, {})).toHaveLength(0)
    expect(runtime.list(mayou, { all: true })[0]?.closeReason).toBe('closed by bot:mayou')
  })
})

describe('pings', () => {
  it('pings on a finished turn, a prompt, an error and an exit — once each', async () => {
    const { session } = await runtime.start(mayou, 'ZHY-1', start({ prompt: 'go' }))
    clock += 1000
    port.setRow('pane_1', { state: 'working', stateStartedAt: clock })
    await runtime.get(mayou, session.id)
    clock += 1000
    port.setRow('pane_1', { state: 'done', stateStartedAt: clock, lastMessage: 'Fixture: done' })
    await runtime.get(mayou, session.id)
    await runtime.get(mayou, session.id)
    clock += 1000
    port.setRow('pane_1', { state: 'waiting', toolName: 'Bash', stateStartedAt: clock })
    await runtime.get(mayou, session.id)
    clock += 1000
    port.setRow('pane_1', { state: 'done', usageLimit: true, stateStartedAt: clock })
    await runtime.get(mayou, session.id)
    port.exit(1)
    await vi.waitFor(() => expect(pings).toHaveLength(4))
    expect(pings.map((p) => p.reason)).toEqual([
      'turn-finished',
      'needs-input',
      'errored',
      'exited'
    ])
    expect(pings[0]).toMatchObject({
      project: 'zhy',
      lastMessage: 'Fixture: done',
      session: { id: 'ZHY-1-s1', bot: 'mayou' }
    })
    expect(pings[1]?.notification).toContain('Bash')
    expect(store.get(mayou, 'ZHY-1').sessions?.[0]).toMatchObject({
      status: 'closed',
      closeReason: 'terminal exited'
    })
  })

  it('does not ping for the first look after a restart or for restored states', async () => {
    const { session } = await runtime.start(mayou, 'ZHY-1', start())
    runtime.dispose()
    runtime = new BorcaSessionRuntime({
      store: () => store,
      config: () => config,
      port: () => port,
      ping: (p) => pings.push(p),
      now: () => clock,
      pollMs: 0
    })
    port.setRow('pane_1', { state: 'waiting', restoredUnconfirmed: true })
    await runtime.sync()
    await runtime.get(mayou, session.id)
    port.setRow('pane_1', { state: 'done', restoredUnconfirmed: true })
    await runtime.get(mayou, session.id)
    expect(pings).toEqual([])
  })

  it('marks a start left half-done by a crash as failed on the next launch', async () => {
    await store.reserveSession(mayou, 'ZHY-1', {
      key: 'crashed',
      machine: 'desktop',
      title: 'ZHY-1-mayou-x-client',
      role: 'client',
      bot: 'mayou',
      cwd: dl,
      model: null,
      account: 'zhy'
    })
    // A fresh record may belong to a start still in flight: left alone.
    await runtime.sync()
    expect(store.get(ADMIN, 'ZHY-1').sessions?.[0]).toMatchObject({ status: 'starting' })
    clock += 3 * 60_000
    await runtime.sync()
    expect(store.get(ADMIN, 'ZHY-1').sessions?.[0]).toMatchObject({ status: 'failed' })
    expect(port.creates).toHaveLength(0)
  })
})
