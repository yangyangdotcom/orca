import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { AgentStatusIpcPayload } from '#shared/agent-status/contracts/agent-status-ipc-payload'
import { getSelectedClaudeAccountIdForTarget } from '../../claude-accounts/selection/runtime-selection'
import { FLOATING_TERMINAL_WORKTREE_ID } from '#shared/workspace/identity/floating-workspace-id'
import {
  PortNotStartedError,
  type BorcaTerminalPort,
  type PortCreateInput,
  type PortCreated,
  type PortRow,
  type PortScreen
} from './borca-terminal-port'

/**
 * The Orca backend of Borca sessions: the only Borca file that calls Orca's terminal runtime.
 *
 * - Start: a background terminal filed under Orca's floating workspace (`id:global-floating-terminal`)
 *   with `cwd` set to an existing folder, so no repo row is needed and no git worktree is created,
 *   listed or checked out. Claude starts through Orca's own `startupAgent: 'claude'` path, so
 *   Orca's managed status hooks reach it the way they reach any Orca Claude pane.
 * - CLAUDE_CONFIG_DIR and the BORCA_* vars ride `accountEnv` only: Orca refuses `env` together with
 *   `startupAgent` as a caller-supplied launch, and merges `accountEnv` over the launch plan's env and
 *   over the desktop-selected account's env (runtime-agent-terminal-startup.ts). `envToDelete` is not
 *   a caller-supplied launch; it reaches the PTY spawn as is.
 * - Send: `sendTerminalAgentPrompt` with `onPermission: 'refuse'`, so Orca's own dialog guards run
 *   as well; Borca's `beforeWrite` re-check runs right before each PTY write (paste, then Enter:
 *   see borca-send-guard.ts).
 *
 * Not exercised against a live Orca runtime on this dev box; see docs/borca-terminals-pilot.md.
 */

type Runtime = Pick<OrcaRuntimeService, 'parts'>
export type OrcaRuntimeRef = Runtime

export type AgentRowSource = {
  getStatusSnapshotForPane(paneKey: string): AgentStatusIpcPayload[]
  subscribeEnrichedStatus(listener: (payload: { paneKey: string }) => void): () => void
}

function rowOf(payload: AgentStatusIpcPayload): PortRow {
  const main = payload.mainAgent
  const failure = main?.outcome === 'failure' ? main.failure : undefined
  return {
    state: main?.state ?? payload.state,
    updatedAt: payload.evidenceObservedAt ?? payload.receivedAt,
    restoredUnconfirmed: payload.restoredUnconfirmed === true,
    question:
      (payload.state === 'waiting' && payload.toolName === 'AskUserQuestion') ||
      Boolean(payload.interactivePrompt && payload.state !== 'done'),
    usageLimit: Boolean(failure?.usageLimit) || failure?.error === 'rate_limit',
    failed: Boolean(failure) && !failure?.usageLimit && failure?.error !== 'rate_limit',
    claudeSessionId: payload.providerSession?.id ?? null,
    toolName: payload.toolName ?? null,
    lastMessage: payload.lastAssistantMessage ?? null,
    stateStartedAt: payload.stateStartedAt,
    agentEnded: payload.agentEnded === true,
    sessionBoundary: payload.sessionBoundary === true
  }
}

export function createOrcaTerminalPort(deps: {
  runtime: () => Runtime | null
  agentRows: AgentRowSource
}): BorcaTerminalPort {
  const rt = (): Runtime => {
    const runtime = deps.runtime()
    if (!runtime) {
      throw new Error('the Orca terminal runtime is not running in this process')
    }
    return runtime
  }

  return {
    unavailableReason() {
      const runtime = deps.runtime()
      if (!runtime) {
        return 'the Orca terminal runtime is not running in this Borca process'
      }
      return null
    },

    orcaClaudeAccountSelected() {
      const settings = deps.runtime()?.parts.host.store?.getSettings()
      return settings
        ? Boolean(getSelectedClaudeAccountIdForTarget(settings, { runtime: 'host' }))
        : false
    },

    orcaHostClaudeConfigDir() {
      // The desktop-selected account env Orca merges into every Claude launch. A folder account's
      // accountEnv wins over it; a default-login launch sets no CLAUDE_CONFIG_DIR, so it would leak.
      const host = deps.runtime()?.parts.host
      const env = (agent: string | null): Readonly<Record<string, string>> =>
        host?.accounts?.hostLaunchEnvFor(agent) ?? {}
      return env('claude').CLAUDE_CONFIG_DIR || env(null).CLAUDE_CONFIG_DIR || null
    },

    async create(input: PortCreateInput): Promise<PortCreated> {
      const runtime = deps.runtime()
      if (!runtime) {
        // Certain: Orca was never asked for a terminal.
        throw new PortNotStartedError('the Orca terminal runtime is not running in this process')
      }
      // From here on a failure may come after Orca created the PTY or tab (outcome unknown).
      let carried = false
      const created = await runtime.parts.launches.createTerminal(
        `id:${FLOATING_TERMINAL_WORKTREE_ID}`,
        {
          cwd: input.cwd,
          title: input.title,
          startupAgent: 'claude',
          // Never also `env`: Orca refuses `env` with `startupAgent` as a caller-supplied launch.
          accountEnv: input.env,
          envToDelete: input.envToDelete,
          ...(input.model ? { extraAgentArgs: `--model ${input.model}` } : {}),
          ...(input.prompt
            ? {
                startupPrompt: input.prompt,
                startupPromptCarry: 'force-line' as const,
                onStartupPromptCarry: (value: boolean) => {
                  carried = value
                }
              }
            : {}),
          suppressStartupUpdatePrompt: true,
          presentation: 'background',
          surfaceOwner: false,
          focus: false,
          activate: false
        }
      )
      let promptDelivery: PortCreated['promptDelivery'] = input.prompt ? 'launch-line' : 'none'
      if (input.prompt && !carried) {
        promptDelivery = 'follow-up'
        // Orca pastes it once Claude's composer is up (up to its own 60 s budget).
        void runtime.parts.startupPrompts
          .deliverStartupFollowup(
            created.handle,
            { agent: 'claude', prompt: input.prompt },
            { terminalCreation: created }
          )
          .catch(() => {})
      }
      return {
        handle: created.handle,
        paneKey: created.paneKey ?? null,
        ptyId: created.ptyId ?? null,
        promptDelivery
      }
    },

    livePty(handle) {
      const live = deps.runtime()?.parts.records.getLivePtyForHandle(handle)
      if (!live) {
        return null
      }
      const pane = deps.runtime()!.parts.records.paneOfPty(live.pty)
      return { ptyId: live.pty.ptyId, paneKey: pane.paneKey ?? null }
    },

    async readScreen(handle, lines): Promise<PortScreen> {
      const read = await rt().parts.queries.readTerminal(handle, { screen: true, limit: lines })
      return { text: read.tail.join('\n'), draft: read.draft ?? null }
    },

    agentRow(paneKey) {
      const rows = deps.agentRows.getStatusSnapshotForPane(paneKey)
      const newest = rows.reduce<AgentStatusIpcPayload | null>(
        (best, row) => (!best || row.receivedAt > best.receivedAt ? row : best),
        null
      )
      return newest ? rowOf(newest) : null
    },

    lastInputAt(ptyId) {
      return deps.runtime()?.parts.records.terminalRunFacts.readLastDrivingInputAt(ptyId) ?? null
    },

    typedInput(ptyId) {
      const facts = deps.runtime()?.parts.records.terminalRunFacts
      return facts
        ? { count: facts.readTypedInputRevision(ptyId), at: facts.readLastTypedInputAt(ptyId) }
        : null
    },

    async send(handle, text, beforeWrite) {
      const sent = await rt().parts.input.sendTerminalAgentPrompt(handle, text, {
        inputKind: 'driving',
        onPermission: 'refuse',
        acceptQueued: true,
        beforeWrite: () => beforeWrite()
      })
      if (!sent.accepted) {
        throw new Error(`Orca refused the write (${sent.refusedReason ?? 'not accepted'})`)
      }
    },

    async close(handle) {
      await rt().parts.tabClose.closeTerminal(handle)
    },

    async focus(handle) {
      const result = await rt().parts.queries.terminalFocus.focus(handle, { navigateHost: true })
      return result.navigated !== false
    },

    onAgentRowChange(listener) {
      return deps.agentRows.subscribeEnrichedStatus((payload) => listener(payload.paneKey))
    },

    onPtyExit(ptyId, listener) {
      const runtime = deps.runtime()
      return runtime ? runtime.parts.ptyHost.subscribeToPtyExit(ptyId, listener) : () => {}
    }
  }
}
