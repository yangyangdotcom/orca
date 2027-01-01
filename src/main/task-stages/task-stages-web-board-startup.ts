import { readFile } from 'node:fs/promises'
import { ensureActiveOrcaProfile } from '../orca-profiles/profile-index-store'
import { mainProcessState } from '../startup/main-process-state'
import { taskStagesConfigPath } from './task-stages-config'

/**
 * Borca: imported once, a few seconds after launch (lazy-secondary-ipc-handlers.ts). Reads only
 * task-stages.json; the task-stages module itself loads only when the phone board is on.
 */
async function startIfWebBoardEnabled(): Promise<void> {
  const profileDir =
    mainProcessState.activeOrcaProfile?.profileDirectory ??
    ensureActiveOrcaProfile().profileDirectory
  let text: string
  try {
    text = await readFile(taskStagesConfigPath(profileDir), 'utf8')
  } catch {
    return
  }
  // The phone board and the bots' task API (taskStore) both run without the board window.
  if (!/"webBoard"|"taskStore"/.test(text)) {
    return
  }
  const { startTaskStagesInBackground } = await import('./task-stages-ipc')
  await startTaskStagesInBackground()
}

void startIfWebBoardEnabled().catch((error: unknown) =>
  console.warn(`task-stages: phone board startup failed: ${String(error)}`)
)
