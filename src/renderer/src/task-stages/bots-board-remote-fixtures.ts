import { DEFAULT_BOTS_CONFIG, resolveTaskStagesBots } from '#shared/task-stages/task-stages-bots'
import type { TaskStagesSnapshot } from '#shared/task-stages/task-stages-types'
import type {
  StoreBoardSession,
  StoreBoardTask
} from '#shared/task-stages/task-store/task-store-board'
import { now, sessionsSnapshot } from './bots-board-fixtures'

/**
 * Made-up board data for Phase 4 (docs/borca-rollout.md), fixtures only: a session waiting on
 * Claude's folder-trust prompt, a session that runs on the mac-mini, and a satellite's mirror of
 * the central store (fresh and stale). No real task data.
 */

const session = (
  over: Partial<StoreBoardSession> & Pick<StoreBoardSession, 'id' | 'title'>
): StoreBoardSession => ({
  backend: 'borca',
  role: 'client',
  machine: 'desktop',
  bot: 'mayou',
  status: 'running',
  terminal: `term_fixture_${over.id}`,
  startedAt: now - 25 * 60_000,
  live: { state: 'idle', activity: null, stateSince: now - 60_000, lastMessage: null },
  ...over
})

function visionTask(base: StoreBoardTask): StoreBoardTask {
  return {
    ...base,
    id: 'ZHY-245',
    ownerBot: 'vision',
    title: '雀魂 brade replay parity',
    stage: 'build',
    needsYou: null,
    prs: [],
    lastNote: null,
    links: [],
    revision: 3,
    sessions: [
      session({
        id: 'ZHY-245-s1',
        title: 'ZHY-245-vision-replay-client',
        machine: 'mac-mini',
        bot: 'vision',
        live: {
          state: 'working',
          activity: 'Bash',
          stateSince: now - 4 * 60_000,
          lastMessage: null
        }
      })
    ]
  }
}

/** The central board: ZHY-242's review session waits on the trust prompt; Vision runs on mac-mini. */
export function trustSnapshot(): TaskStagesSnapshot {
  const snapshot = sessionsSnapshot()
  const zhy = snapshot.taskStore!.projects[0]!
  const open = zhy.open.map((t) =>
    t.id === 'ZHY-242'
      ? {
          ...t,
          sessions: [
            session({
              id: 'ZHY-242-s1',
              title: 'ZHY-242-mayou-ranking-review',
              role: 'review',
              live: { state: 'trust', activity: null, stateSince: now - 70_000, lastMessage: null }
            })
          ]
        }
      : t
  )
  open.push(visionTask(open[0]!))
  return {
    ...snapshot,
    taskStore: {
      projects: [{ ...zhy, open }, ...snapshot.taskStore!.projects.slice(1)],
      machines: [
        { machine: 'mac-mini', lastSeenAt: now - 3_000, sessions: 1 },
        { machine: 'macbook', lastSeenAt: now - 41 * 60_000, sessions: 0 }
      ]
    }
  }
}

/** A satellite (mac-mini): the zhy project mirrored from the central store, read-only. */
export function mirrorSnapshot(stale: boolean): TaskStagesSnapshot {
  const central = trustSnapshot()
  const zhy = central.taskStore!.projects[0]!
  return {
    ...central,
    bots: resolveTaskStagesBots({ ...DEFAULT_BOTS_CONFIG, localMachine: 'mac-mini' }, null),
    taskStore: {
      projects: [zhy],
      mirror: {
        central: 'http://100.64.0.10:6791',
        machine: 'mac-mini',
        syncedAt: now - (stale ? 7 * 60_000 : 4_000),
        staleSince: stale ? now - 7 * 60_000 : null,
        error: stale
          ? 'the central task store at http://100.64.0.10:6791 is not reachable (connect ETIMEDOUT)'
          : null,
        pending: stale ? 1 : 0
      }
    }
  }
}
