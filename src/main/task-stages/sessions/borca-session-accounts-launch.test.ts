import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FLOATING_TERMINAL_WORKTREE_ID } from '#shared/workspace/identity/floating-workspace-id'
import { parseCreateTaskInput } from '#shared/task-stages/task-store/task-store-input'
import {
  FIXTURE_NOW,
  FIXTURE_PROJECTS,
  botOf,
  fixtureRegistry
} from '#shared/task-stages/task-store/task-store.test-fixture'
import { TaskStoreError } from '#shared/task-stages/task-store/task-store-types'
import { RuntimeAccountController } from '../../runtime/agent-session/environment/runtime-account-controller'
import { setupLayoutOwnerRuntime } from '../../runtime/terminal/layout/orca-runtime-layout-owner-start-fixture'
import { normalizeTaskStagesConfig } from '../task-stages-config'
import { TaskStore } from '../task-store/task-store'
import { DEFAULT_ACCOUNT_PROBE, type AccountProbe } from './borca-session-account'
import { BorcaSessionRuntime, type StartSessionInput } from './borca-session-runtime'
import { runtimeConfigOf } from './borca-session-runtime-config'
import { createOrcaTerminalPort } from './borca-terminal-port-orca'
import {
  DR4BFHS_ZHY_ACCOUNT,
  FIXTURE_PERSONAL_EMAIL,
  MACBOOK_DURICOR_ACCOUNT,
  MAC_MINI_ZHY_ACCOUNT,
  dr4bfhsConfig,
  macMiniConfig,
  macbookConfig,
  PARATANT_REGISTRY,
  machineFs
} from './borca-rollout-configs.test-support'

/**
 * Per-project Claude accounts through real code: Borca's session runtime (start checks, account
 * env) → Borca's Orca port → Orca's real `createTerminal` (launch planner with its
 * caller-supplied-launch guard, host account env merge). Only the PTY spawn and the launch scope
 * are faked. The configs are the rollout doc's blocks (docs/borca-rollout.md).
 */

const realPlatform = process.platform
function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform })
}

let root: string
let store: TaskStore
let n = 0

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'borca-accounts-launch-'))
  store = new TaskStore({
    root: join(root, 'store'),
    seedRegistries: () => [...FIXTURE_PROJECTS.map(fixtureRegistry), PARATANT_REGISTRY],
    now: () => FIXTURE_NOW
  })
  await store.open()
})

afterEach(async () => {
  setPlatform(realPlatform)
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

type SpawnArgs = {
  command?: string
  env?: Record<string, string>
  envToDelete?: string[]
  cwd?: string
}

/** Logins of the fictional account folders; the default login is what cswap last selected. */
function fakeProbe(home: string, logins: Record<string, string | null>): AccountProbe {
  return {
    homeDir: () => home,
    configFile: async (dir) => `${dir ?? home}/.claude.json`,
    loginEmail: async (file) => logins[file] ?? null
  }
}

function machine(
  rawConfig: Record<string, unknown>,
  fs: ReturnType<typeof machineFs>,
  accounts: AccountProbe
) {
  const { runtime: orca, spawn, store: orcaStore } = setupLayoutOwnerRuntime()
  Object.assign(orcaStore, { getSettings: () => ({}) })
  let scopePath = ''
  Object.assign(orca.parts.catalog, {
    resolveTerminalWorkspaceLaunchScope: vi.fn(async () => ({
      id: FLOATING_TERMINAL_WORKTREE_ID,
      path: scopePath,
      connectionId: null,
      repo: null,
      folderWorkspace: null
    }))
  })
  const port = createOrcaTerminalPort({
    runtime: () => orca,
    agentRows: { getStatusSnapshotForPane: () => [], subscribeEnrichedStatus: () => () => {} }
  })
  const config = runtimeConfigOf(normalizeTaskStagesConfig(rawConfig))
  const runtime = new BorcaSessionRuntime({
    store: () => store,
    config: () => config,
    port: () => port,
    fs,
    accounts,
    now: () => FIXTURE_NOW,
    pollMs: 0
  })
  const startFor = async (
    project: string,
    bot: string,
    cwd: string,
    over: Partial<StartSessionInput> = {}
  ) => {
    scopePath = cwd
    const who = botOf(project, bot)
    const { task } = await store.create(
      who,
      parseCreateTaskInput({ key: `${bot}-t${++n}`, title: `${bot} fixture task` })
    )
    return runtime.start(who, task.id, {
      key: `${bot}-k${n}`,
      role: 'client',
      cwd,
      model: 'opus',
      prompt: null,
      slug: null,
      machine: null,
      backend: null,
      trustFolder: false,
      ...over
    })
  }
  const spawned = (): SpawnArgs[] => spawn.mock.calls.map(([args]) => args as SpawnArgs)
  return { runtime, startFor, spawned }
}

async function refusedReason(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (error) {
    if (error instanceof TaskStoreError) {
      return `${error.code}:${String(error.extra.reason ?? '')}:${error.message}`
    }
    throw error
  }
  return 'started'
}

describe('DESKTOP-DR4BFHS (win32): every zhy game bot under the zhy account folder', () => {
  it.each([
    ['mayou', 'C:/Users/User/Documents/DL/mayou_apk'],
    ['fanqie', 'C:/Users/User/Documents/DL/fanqie-client'],
    ['xiaoyao', 'C:/Users/User/Documents/DL/xiaoyao-server'],
    ['zhangxin', 'C:/Users/User/Documents/DL/zhangxin'],
    ['lele', 'C:/Users/User/Documents/DL/lele-client'],
    ['jinbaolai', 'C:/Users/User/Documents/DL/jinbaolai']
  ])('@%s starts claude with CLAUDE_CONFIG_DIR set to the zhy folder', async (bot, cwd) => {
    setPlatform('win32')
    const m = machine(dr4bfhsConfig(), machineFs('desktop'), fakeProbe('C:/Users/User', {}))
    const { session } = await m.startFor('zhy', bot, cwd)
    expect(session).toMatchObject({ machine: 'desktop', account: 'zhy', bot })
    const [spawn] = m.spawned()
    expect(m.spawned()).toHaveLength(1)
    expect(spawn!.command).toMatch(/^claude /)
    expect(spawn!.cwd).toBe(cwd)
    expect(spawn!.env).toMatchObject({
      CLAUDE_CONFIG_DIR: DR4BFHS_ZHY_ACCOUNT,
      BORCA_PROJECT: 'zhy',
      BORCA_BOT: bot,
      BORCA_SESSION: session.id
    })
    expect(spawn!.envToDelete).toEqual(expect.arrayContaining(['HC_TERMINAL_ID', 'GH_TOKEN']))
    expect(spawn!.envToDelete).not.toContain('CLAUDE_CONFIG_DIR')
  })

  it('refuses a folder outside DL, and a missing zhy folder — nothing spawns', async () => {
    setPlatform('win32')
    const m = machine(dr4bfhsConfig(), machineFs('desktop'), fakeProbe('C:/Users/User', {}))
    expect(await refusedReason(m.startFor('zhy', 'lele', 'C:/Users/User/Documents/Other'))).toMatch(
      /^forbidden:cwd-not-allowed/
    )
    const gone = machineFs('desktop')
    const m2 = machine(
      dr4bfhsConfig(),
      { ...gone, isDirectory: async (p) => p !== DR4BFHS_ZHY_ACCOUNT && gone.isDirectory(p) },
      fakeProbe('C:/Users/User', {})
    )
    expect(
      await refusedReason(m2.startFor('zhy', 'lele', 'C:/Users/User/Documents/DL/lele-client'))
    ).toMatch(/^forbidden:account-refused:Claude account folder for zhy does not exist on desktop/)
    expect([...m.spawned(), ...m2.spawned()]).toHaveLength(0)
  })
})

describe('mac-mini (posix): @zhy and @zhy Vision under the mac-mini zhy folder', () => {
  it.each([
    ['zhy', '/Users/mac2.02/Documents/zhy/queji'],
    ['vision', '/Users/mac2.02/Documents/DL/cloud_poker_ai-majsoul-brade']
  ])('@%s gets the mac-mini zhy folder, not the desktop one', async (bot, cwd) => {
    setPlatform('darwin')
    const m = machine(macMiniConfig(), machineFs('mac-mini'), fakeProbe('/Users/mac2.02', {}))
    const { session } = await m.startFor('zhy', bot, cwd)
    expect(session).toMatchObject({ machine: 'mac-mini', account: 'zhy' })
    expect(m.spawned()[0]!.env?.CLAUDE_CONFIG_DIR).toBe(MAC_MINI_ZHY_ACCOUNT)
  })
})

describe('MacBook (posix): Duricor on its own folder, Ditlo and Whippets on the checked default login', () => {
  const logins = {
    [`${MACBOOK_DURICOR_ACCOUNT}/.claude.json`]: null,
    '/Users/bnai/.claude.json': FIXTURE_PERSONAL_EMAIL
  }

  it('@Duricor starts with CLAUDE_CONFIG_DIR set to the Duricor folder', async () => {
    setPlatform('darwin')
    const m = machine(macbookConfig(), machineFs('macbook'), fakeProbe('/Users/bnai', logins))
    await m.startFor('duricor', 'duricor', '/Users/bnai/Documents/duricor-wpt')
    expect(m.spawned()[0]!.env?.CLAUDE_CONFIG_DIR).toBe(MACBOOK_DURICOR_ACCOUNT)
  })

  it.each([
    ['ditlo', '/Users/bnai/Documents/ditlo-web'],
    ['whippets', '/Users/bnai/Documents/whippets-app'],
    ['paratant', '/Users/bnai/Documents/paratant-ios']
  ])('@%s starts without CLAUDE_CONFIG_DIR and removes an inherited one', async (bot, cwd) => {
    setPlatform('darwin')
    const m = machine(macbookConfig(), machineFs('macbook'), fakeProbe('/Users/bnai', logins))
    const { session } = await m.startFor(bot, bot, cwd)
    expect(session.account).toBe('personal')
    const [spawn] = m.spawned()
    expect(spawn!.env).not.toHaveProperty('CLAUDE_CONFIG_DIR')
    expect(spawn!.envToDelete).toContain('CLAUDE_CONFIG_DIR')
    expect(spawn!.env).toMatchObject({ BORCA_PROJECT: bot, BORCA_BOT: bot })
  })

  it("refuses a default-login launch Orca's own account env would reach; a folder account still wins", async () => {
    setPlatform('darwin')
    // Orca merges this into every Claude launch; a default-login session sets no CLAUDE_CONFIG_DIR.
    vi.spyOn(RuntimeAccountController.prototype, 'hostLaunchEnvFor').mockReturnValue({
      CLAUDE_CONFIG_DIR: '/Users/bnai/.orca-selected-claude'
    })
    const m = machine(macbookConfig(), machineFs('macbook'), fakeProbe('/Users/bnai', logins))
    expect(
      await refusedReason(m.startFor('ditlo', 'ditlo', '/Users/bnai/Documents/ditlo-web'))
    ).toMatch(/account-refused:Orca's own Claude account settings would set CLAUDE_CONFIG_DIR/)
    expect(m.spawned()).toHaveLength(0)
    // As in borca.12: Borca's accountEnv overrides Orca's env for a folder account.
    await m.startFor('duricor', 'duricor', '/Users/bnai/Documents/duricor-wpt')
    expect(m.spawned()[0]!.env?.CLAUDE_CONFIG_DIR).toBe(MACBOOK_DURICOR_ACCOUNT)
  })

  it('refuses when cswap switched the default login to another account', async () => {
    setPlatform('darwin')
    const switched = { ...logins, '/Users/bnai/.claude.json': 'someone-else@example.invalid' }
    const m = machine(macbookConfig(), machineFs('macbook'), fakeProbe('/Users/bnai', switched))
    expect(
      await refusedReason(m.startFor('ditlo', 'ditlo', '/Users/bnai/Documents/ditlo-web'))
    ).toMatch(
      /^forbidden:account-refused:the default ~\/\.claude login \(cswap\) on macbook is signed in to another Claude account/
    )
    const signedOut = { ...logins, '/Users/bnai/.claude.json': null }
    const m2 = machine(macbookConfig(), machineFs('macbook'), fakeProbe('/Users/bnai', signedOut))
    expect(
      await refusedReason(m2.startFor('whippets', 'whippets', '/Users/bnai/Documents/whippets-app'))
    ).toMatch(/account-refused:cannot tell which Claude login/)
    expect([...m.spawned(), ...m2.spawned()]).toHaveLength(0)
  })

  it('refuses cross-account launches and cross-project folders', async () => {
    setPlatform('darwin')
    const config = macbookConfig()
    const projects = (config.sessions as { projects: Record<string, Record<string, unknown>> })
      .projects
    // A Duricor task on the personal account, a Ditlo/Whippets task on the Duricor account.
    projects.duricor!.claudeAccount = 'personal'
    projects.ditlo!.claudeAccount = 'duricor'
    projects.whippets!.claudeAccount = 'duricor'
    const m = machine(config, machineFs('macbook'), fakeProbe('/Users/bnai', logins))
    expect(
      await refusedReason(m.startFor('duricor', 'duricor', '/Users/bnai/Documents/duricor-wpt'))
    ).toMatch(
      /account-refused:Claude account personal serves ditlo, whippets, paratant, not duricor/
    )
    expect(
      await refusedReason(m.startFor('ditlo', 'ditlo', '/Users/bnai/Documents/ditlo-web'))
    ).toMatch(/account-refused:Claude account duricor serves duricor, not ditlo/)
    expect(
      await refusedReason(m.startFor('whippets', 'whippets', '/Users/bnai/Documents/whippets-app'))
    ).toMatch(/account-refused:Claude account duricor serves duricor, not whippets/)
    // The real config: Ditlo may not start in a Duricor or Whippets folder.
    const real = machine(macbookConfig(), machineFs('macbook'), fakeProbe('/Users/bnai', logins))
    expect(
      await refusedReason(real.startFor('ditlo', 'ditlo', '/Users/bnai/Documents/duricor-wpt'))
    ).toMatch(/cwd-not-allowed/)
    expect(await refusedReason(real.startFor('ditlo', 'ditlo', '/Users/bnai/Documents'))).toMatch(
      /cwd-not-allowed/
    )
    // Paratant and Ditlo share the account, never each other's folders.
    expect(
      await refusedReason(real.startFor('paratant', 'paratant', '/Users/bnai/Documents/ditlo-web'))
    ).toMatch(/cwd-not-allowed/)
    expect(
      await refusedReason(real.startFor('ditlo', 'ditlo', '/Users/bnai/Documents/paratant-ios'))
    ).toMatch(/cwd-not-allowed/)
    expect([...m.spawned(), ...real.spawned()]).toHaveLength(0)
  })

  it('refuses every zhy start on the MacBook', async () => {
    setPlatform('darwin')
    const m = machine(macbookConfig(), machineFs('macbook'), fakeProbe('/Users/bnai', logins))
    expect(
      await refusedReason(m.startFor('zhy', 'vision', '/Users/bnai/Documents/ditlo-web'))
    ).toMatch(/^(use-herdr|forbidden:no-policy)/)
    expect(m.spawned()).toHaveLength(0)
  })
})

describe('the real account probe (upstream Claude config resolver)', () => {
  it('reads the login of a folder account and of the default login, and nothing else', async () => {
    const home = join(root, 'home')
    const folder = join(root, 'claude-duricor')
    await mkdir(join(home, '.claude'), { recursive: true })
    await mkdir(folder, { recursive: true })
    await writeFile(
      join(home, '.claude.json'),
      JSON.stringify({ oauthAccount: { emailAddress: 'Personal-Login@Example.invalid' } })
    )
    await writeFile(
      join(folder, '.claude.json'),
      JSON.stringify({ oauthAccount: { emailAddress: 'duricor-login@example.invalid' } })
    )
    vi.stubEnv('HOME', home)
    vi.stubEnv('USERPROFILE', home)
    const cwd = join(root, 'repo')
    await mkdir(cwd)
    const folderFile = await DEFAULT_ACCOUNT_PROBE.configFile(folder, cwd)
    const defaultFile = await DEFAULT_ACCOUNT_PROBE.configFile(null, cwd)
    expect(folderFile).toBe(join(folder, '.claude.json'))
    expect(defaultFile).toBe(join(home, '.claude.json'))
    expect(await DEFAULT_ACCOUNT_PROBE.loginEmail(folderFile)).toBe('duricor-login@example.invalid')
    expect(await DEFAULT_ACCOUNT_PROBE.loginEmail(defaultFile)).toBe(
      'personal-login@example.invalid'
    )
    expect(await DEFAULT_ACCOUNT_PROBE.loginEmail(join(root, 'none.json'))).toBeNull()
    vi.unstubAllEnvs()
  })
})
