import { errorMessage } from '#shared/errors/error-message'
import { isTooBroadToPreTrust } from '#shared/agent-launch/permissions/workspace-pretrust-scope'
import {
  strictlyInsideRoots,
  type SessionPolicyRefusal
} from '#shared/task-stages/sessions/borca-session-policy'
import type {
  StoreIdentity,
  StoreFolderTrust
} from '#shared/task-stages/task-store/task-store-types'
import { actorOf } from '#shared/task-stages/task-store/task-store-types'
import { grantClaudeWorkspaceTrust } from '../../claude/configuration/claude-folder-trust-file'
import type { SessionStartPlan } from './borca-session-start'
import type { SessionStorePort } from './borca-session-types'

/**
 * `session start --trust-folder` (docs/borca-rollout.md, "Trust prompt"): pre-trusts exactly the
 * cwd the bot passed, in the Claude config of the project's account on this machine, through
 * Orca's own trust writer (config lock, atomic replace, only projects[<folder>]
 * .hasTrustDialogAccepted). Opt-in per start. Never a root, a home or a parent of one: Claude
 * extends folder trust to every descendant. Bots never answer the trust prompt itself.
 */

export type FolderTrustWriter = (args: { configFile: string; folder: string }) => Promise<string>

export const DEFAULT_TRUST_WRITER: FolderTrustWriter = ({ configFile, folder }) =>
  grantClaudeWorkspaceTrust(
    { configFile, keyStyle: process.platform === 'win32' ? 'win32' : 'posix' },
    folder
  )

/** Why --trust-folder is refused for this cwd; null = allowed. Checked before anything is recorded. */
export function checkTrustFolder(
  plan: Pick<SessionStartPlan, 'project' | 'machine' | 'realCwd' | 'realRoots'>,
  home: string
): SessionPolicyRefusal | null {
  if (!strictlyInsideRoots(plan.realCwd, plan.realRoots)) {
    return {
      ok: false,
      code: 'trust-not-allowed',
      message: `--trust-folder trusts only a folder inside project ${plan.project}'s roots on ${plan.machine}, never a root itself (${plan.realCwd}); start without it and tell Ben`
    }
  }
  if (isTooBroadToPreTrust(plan.realCwd, [home])) {
    return {
      ok: false,
      code: 'trust-not-allowed',
      message: `--trust-folder never trusts a home folder or a parent of one (${plan.realCwd})`
    }
  }
  return null
}

const TRUSTED = new Set(['granted', 'unchanged'])

/**
 * Writes the trust entry and returns the record for the session (the caller saves it, so the
 * write shows in the task's events) plus a warning when the write did not take.
 */
export async function preTrustFolder(
  write: FolderTrustWriter,
  identity: StoreIdentity,
  plan: Pick<SessionStartPlan, 'realCwd' | 'accountConfigFile' | 'account'>,
  now: number,
  /** Recorded instead of the identity's actor (Ben on a satellite: `admin@<machine>`). */
  actor?: string
): Promise<{ record: StoreFolderTrust; warning?: string }> {
  let outcome: string
  try {
    outcome = await write({ configFile: plan.accountConfigFile, folder: plan.realCwd })
  } catch (error) {
    outcome = `failed: ${errorMessage(error).slice(0, 200)}`
  }
  const record: StoreFolderTrust = {
    folder: plan.realCwd,
    account: plan.account.key,
    configFile: plan.accountConfigFile,
    outcome,
    at: new Date(now).toISOString(),
    by: actor ?? actorOf(identity)
  }
  return TRUSTED.has(outcome)
    ? { record }
    : {
        record,
        warning: `--trust-folder did not take (${outcome}); Claude may show its trust prompt, which Ben answers`
      }
}

/** Writes the trust entry and saves it on the session record, so it shows in the task's events. */
export async function recordFolderTrust(
  deps: { write: FolderTrustWriter; log: (message: string) => void },
  args: {
    identity: StoreIdentity
    store: Pick<SessionStorePort, 'patchSession'>
    plan: SessionStartPlan
    sessionId: string
    now: number
    actor?: string
  }
): Promise<{ warning?: string }> {
  const { identity, store, plan, sessionId } = args
  const { record, warning } = await preTrustFolder(deps.write, identity, plan, args.now, args.actor)
  await store
    .patchSession(plan.project, identity, sessionId, { folderTrust: record })
    .catch((error: unknown) => deps.log(`trust record not saved: ${errorMessage(error)}`))
  deps.log(`${sessionId}: --trust-folder ${record.folder} in ${record.account}: ${record.outcome}`)
  return warning ? { warning } : {}
}
