import type {
  BorcaStartBoard,
  BorcaStartOptions,
  BorcaStartSessionResult
} from '#shared/task-stages/sessions/borca-desktop-start'
import type { TaskStagesSnapshot } from '#shared/task-stages/task-stages-types'
import { sessionsSnapshot } from './bots-board-fixtures'
import { ditloTrustSnapshot, mirrorSnapshot } from './bots-board-remote-fixtures'

/**
 * Fixture data for ▶ Start session (component fixtures and tests only). The boards are what main
 * publishes (sessionStartBoard) for the rollout configs of docs/borca-rollout.md: DR4BFHS starts
 * zhy sessions itself and sends the MacBook projects to the MacBook's Borca. Folders are made up.
 */

/** DR4BFHS: zhy here (@zhy and @zhy Vision keep Herdr there), the MacBook projects elsewhere. */
export function centralStartBoard(): BorcaStartBoard {
  const macbook = { status: 'elsewhere' as const, machines: ['macbook'] }
  return {
    machine: 'desktop',
    satellite: false,
    projects: {
      zhy: { status: 'here', models: ['opus', 'fable'], herdrBots: ['zhy', 'vision'] },
      duricor: macbook,
      ditlo: macbook,
      whippets: macbook,
      paratant: macbook
    }
  }
}

function withStart(snapshot: TaskStagesSnapshot, board: BorcaStartBoard): TaskStagesSnapshot {
  return { ...snapshot, taskStore: { ...snapshot.taskStore!, sessionStart: board } }
}

/** The DR4BFHS zhy board with sessions on. */
export function centralStartSnapshot(): TaskStagesSnapshot {
  return withStart(sessionsSnapshot(), centralStartBoard())
}

/** The DR4BFHS board on @Ditlo: a MacBook project, so Start session is off there. */
export function ditloCentralStartSnapshot(): TaskStagesSnapshot {
  return withStart(ditloTrustSnapshot(), centralStartBoard())
}

/** The mac-mini's mirror: zhy sessions start here, new tasks are made on DR4BFHS. */
export function miniStartSnapshot(): TaskStagesSnapshot {
  return withStart(mirrorSnapshot(false), {
    machine: 'mac-mini',
    satellite: true,
    projects: { zhy: { status: 'here', models: ['opus', 'fable'], herdrBots: [] } }
  })
}

/** What borcaStartOptions answers on DR4BFHS for zhy (real paths, as Windows returns them). */
export const DR4BFHS_ZHY_OPTIONS: BorcaStartOptions = {
  ok: true,
  machine: 'desktop',
  account: 'zhy',
  models: ['opus', 'fable'],
  folders: [
    { path: 'C:\\Users\\User\\Documents\\DL', trustable: false },
    { path: 'C:\\Users\\User\\Documents\\DL\\fanqie-client', trustable: true },
    { path: 'C:\\Users\\User\\Documents\\DL\\lele-client', trustable: true },
    { path: 'C:\\Users\\User\\Documents\\DL\\mayou_apk', trustable: true },
    { path: 'C:\\Users\\User\\Documents\\DL\\mayou_apk-brade-checklist', trustable: true }
  ]
}

export const STARTED: BorcaStartSessionResult = {
  ok: true,
  task: 'ZHY-241',
  session: 'ZHY-241-s3',
  title: 'ZHY-241-mayou-align-brade-results-ben',
  reused: false,
  focused: true
}
