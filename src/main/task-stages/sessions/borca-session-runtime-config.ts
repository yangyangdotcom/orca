import {
  DEFAULT_TASK_STAGES_CONFIG,
  snapshotBots,
  type TaskStagesConfig
} from '../task-stages-config'
import { DEFAULT_BORCA_SESSIONS_CONFIG } from './borca-sessions-config'
import type { SessionRuntimeConfig } from './borca-session-runtime'

/**
 * The session runtime's view of task-stages.json (docs/borca-terminals-pilot.md). Sessions count
 * as on only with task-stages, the task store and sessions.enabled all on. Plain Node, no Electron.
 */
export function runtimeConfigOf(
  config: TaskStagesConfig | null,
  hostname?: () => string
): SessionRuntimeConfig {
  const c = config ?? DEFAULT_TASK_STAGES_CONFIG
  return {
    enabled: Boolean(config?.enabled && c.taskStore.enabled),
    sessions: config ? c.sessions : DEFAULT_BORCA_SESSIONS_CONFIG,
    claudeAccounts: config ? c.sessions.accounts : {},
    routing: {
      git: c.git,
      herdr: c.herdr,
      claudeAccounts: c.claudeAccounts,
      projectClaudeAccount: c.projectClaudeAccount
    },
    localMachine: config ? snapshotBots(c, hostname).localMachine : null
  }
}
