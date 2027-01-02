import type { StoreIdentity, StoreTask } from '#shared/task-stages/task-store/task-store-types'
import { TaskStoreError } from '#shared/task-stages/task-store/task-store-types'
import {
  checkSessionCwd,
  checkSessionMachine,
  checkSessionModel,
  resolveSessionAccount,
  sessionSlug,
  sessionTitle,
  splitRootPattern,
  type ResolvedSessionAccount
} from '#shared/task-stages/sessions/borca-session-policy'
import {
  accountPathsEqual,
  resolveClaudeAccount
} from '#shared/task-stages/task-stages-claude-account'
import { spacesForPaths } from '../task-stages-claude-account-spawn'
import type { BorcaSessionBackend } from './borca-sessions-config'
import type { BorcaTerminalPort } from './borca-terminal-port'
import type { AccountProbe } from './borca-session-account'
import { checkTrustFolder } from './borca-session-trust'
import { HERDR_HINT, invalid, refusal, unavailable } from './borca-session-errors'
import type {
  SessionRuntimeConfig,
  SessionRuntimeDeps,
  StartSessionInput
} from './borca-session-types'

/**
 * The checks before a Borca session starts (docs/borca-terminals-pilot.md, "Rules"), in order:
 * backend, Orca available, project policy, machine, existing folder inside the roots, the
 * project's Claude account (no fallback, no conflict), model. Each refusal records nothing.
 */

export type SessionStartPlan = {
  project: string
  bot: string
  machine: string
  title: string
  realCwd: string
  account: ResolvedSessionAccount
  /** The Claude config file that account's Claude reads on this machine (for --trust-folder). */
  accountConfigFile: string
  /** The project roots on this machine, resolved (for --trust-folder). */
  realRoots: string[]
}

export type SessionStartContext = {
  config: SessionRuntimeConfig
  port: BorcaTerminalPort
  fs: NonNullable<SessionRuntimeDeps['fs']>
  accounts: AccountProbe
  backendFor: (
    identity: StoreIdentity,
    bot: string,
    requested: string | null
  ) => BorcaSessionBackend
}

/**
 * The project's roots on this machine with symlinks resolved; a `name*` root keeps its prefix on
 * the resolved parent. A configured root that does not exist here allows nothing.
 */
export async function resolveRealRoots(
  fs: Pick<SessionStartContext['fs'], 'realpath'>,
  roots: readonly string[]
): Promise<string[]> {
  const realRoots: string[] = []
  for (const root of roots) {
    const pattern = splitRootPattern(root)
    try {
      realRoots.push(
        pattern
          ? `${await fs.realpath(pattern.parent)}/${pattern.prefix}*`
          : await fs.realpath(root)
      )
    } catch {
      // Not on this machine.
    }
  }
  return realRoots
}

export async function planSessionStart(
  ctx: SessionStartContext,
  identity: StoreIdentity,
  task: StoreTask,
  input: StartSessionInput
): Promise<SessionStartPlan> {
  const project = task.project
  const { config, port } = ctx
  const bot = task.ownerBot
  const backend = ctx.backendFor(identity, bot, input.backend)
  if (backend === 'herdr') {
    throw new TaskStoreError(
      'use-herdr',
      `@${bot}'s new sessions use Herdr (task-stages.json sessions.bots / defaultBackend). ${HERDR_HINT}`,
      { backend: 'herdr' }
    )
  }
  const down = port.unavailableReason()
  if (down) {
    throw unavailable(`the Orca terminal backend is unavailable: ${down}`)
  }
  const policy = config.sessions.projects[project]
  if (!policy) {
    throw new TaskStoreError(
      'forbidden',
      `project ${project} has no session policy (sessions.projects.${project}); refusing to start`,
      { reason: 'no-policy' }
    )
  }
  const machine = config.sessions.machine ?? config.localMachine
  const machineRefusal = checkSessionMachine(project, policy, machine)
  if (machineRefusal || !machine) {
    throw refusal(machineRefusal!)
  }
  if (input.machine !== null && input.machine.toLowerCase() !== machine) {
    throw new TaskStoreError(
      'forbidden',
      `this Borca runs sessions on ${machine} only; start a ${input.machine} session from that machine's Borca or use Herdr there`,
      { reason: 'machine-not-allowed' }
    )
  }
  // The folder must already exist; Borca never creates folders, repos or worktrees.
  let realCwd: string
  try {
    realCwd = await ctx.fs.realpath(input.cwd)
  } catch {
    throw invalid(`cwd ${input.cwd.slice(0, 200)} does not exist (Borca never creates folders)`)
  }
  if (!(await ctx.fs.isDirectory(realCwd))) {
    throw invalid(`cwd ${input.cwd.slice(0, 200)} is not a folder`)
  }
  const realRoots = await resolveRealRoots(ctx.fs, policy.roots[machine] ?? [])
  const cwdRefusal = checkSessionCwd(project, policy, machine, realCwd, realRoots)
  if (cwdRefusal) {
    throw refusal(cwdRefusal)
  }
  const account = resolveSessionAccount(project, policy, config.claudeAccounts)
  if ('ok' in account) {
    throw refusal(account)
  }
  const accountRefused = (message: string): never => {
    throw refusal({ ok: false, code: 'account-refused', message })
  }
  if (account.configDir !== null && !(await ctx.fs.isDirectory(account.configDir))) {
    accountRefused(
      `Claude account folder for ${account.key} does not exist on ${machine}; refusing to start`
    )
  }
  const accountConfigFile = await ctx.accounts.configFile(account.configDir, realCwd)
  if (account.email !== null) {
    // The default login is whatever cswap last selected: check it is the expected one.
    const login = await ctx.accounts.loginEmail(accountConfigFile)
    if (login === null) {
      accountRefused(
        `cannot tell which Claude login the ${account.key} account uses on ${machine} (no signed-in account in its Claude config); refusing to start`
      )
    }
    if (login !== account.email) {
      accountRefused(
        `the ${account.configDir === null ? 'default ~/.claude login (cswap)' : `${account.key} folder`} on ${machine} is signed in to another Claude account than ${account.key}; refusing to start (Borca never switches accounts)`
      )
    }
  }
  if (port.orcaClaudeAccountSelected()) {
    accountRefused(
      'an Orca-managed Claude account is selected in Orca settings and would own this launch; refusing to start'
    )
  }
  if (account.configDir === null && port.orcaHostClaudeConfigDir()) {
    accountRefused(
      "Orca's own Claude account settings would set CLAUDE_CONFIG_DIR for this default-login launch; refusing to start"
    )
  }
  // Borca's own per-project routing runs at spawn too: it must point at the same folder.
  const routed = resolveClaudeAccount(
    { worktreePath: realCwd, space: spacesForPaths([realCwd], config.routing) },
    config.routing
  )
  if (
    routed &&
    (account.configDir === null || !accountPathsEqual(routed.configDir, account.configDir))
  ) {
    throw refusal({
      ok: false,
      code: 'account-refused',
      message: `projectClaudeAccount maps ${realCwd} to ${routed.key}, not ${account.key}; refusing to start`
    })
  }
  const modelRefusal = checkSessionModel(project, policy, input.model)
  if (modelRefusal) {
    throw refusal(modelRefusal)
  }
  if (input.trustFolder) {
    const trustRefusal = checkTrustFolder(
      { project, machine, realCwd, realRoots },
      ctx.accounts.homeDir()
    )
    if (trustRefusal) {
      throw refusal(trustRefusal)
    }
  }
  const slug = sessionSlug(input.slug ?? task.title)
  const title = sessionTitle(task.id, bot, slug, input.role)
  return { project, bot, machine, title, realCwd, account, accountConfigFile, realRoots }
}
