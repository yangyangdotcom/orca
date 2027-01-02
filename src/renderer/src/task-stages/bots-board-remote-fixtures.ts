import { DEFAULT_BOTS_CONFIG, resolveTaskStagesBots } from '#shared/task-stages/task-stages-bots'
import type { TaskStagesSnapshot } from '#shared/task-stages/task-stages-types'
import type {
  StoreBoardSession,
  StoreBoardTask
} from '#shared/task-stages/task-store/task-store-board'
import { withStoreRoster } from '#shared/task-stages/task-store/task-store-roster'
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
        { machine: 'mac-mini', lastSeenAt: now - 3_000, sessions: 1, online: true },
        { machine: 'macbook', lastSeenAt: now - 41 * 60_000, sessions: 0, online: false }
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

function ditloTask(id: string, title: string, over: Partial<StoreBoardTask> = {}): StoreBoardTask {
  return {
    id,
    project: 'ditlo',
    ownerBot: 'ditlo',
    unassigned: false,
    title,
    description: '',
    state: 'open',
    stage: 'plan',
    pinned: false,
    needsYou: null,
    notesCount: 0,
    lastNote: null,
    prs: [],
    aliases: [],
    links: [],
    createdAt: now - 3 * 86_400_000,
    updatedAt: now - 3 * 86_400_000,
    closedAt: null,
    closingSummary: null,
    revision: 1,
    importedFrom: id,
    ...over
  }
}

/**
 * The 2 Jan 2027 rollout case as the central (DR4BFHS) board shows it since borca.14: the MacBook
 * satellite runs DIT-56-s1 for @ditlo and Claude waits on its folder-trust prompt. Older Ditlo
 * tasks have no session. Made-up titles apart from the smoke task's.
 */
export function ditloTrustSnapshot(): TaskStagesSnapshot {
  const base = sessionsSnapshot()
  const open: StoreBoardTask[] = [
    ditloTask('DIT-3', 'Import your data'),
    ditloTask('DIT-4', 'Set up your teams'),
    ditloTask('DIT-29', 'Add .env.example files'),
    ditloTask('DIT-44', 'First-week re-engagement nudge', { stage: 'build' }),
    ditloTask('DIT-56', 'ditlo-borca13-smoke', {
      importedFrom: null,
      createdAt: now - 95_000,
      updatedAt: now - 94_000,
      revision: 3,
      sessions: [
        session({
          id: 'DIT-56-s1',
          title: 'DIT-56-ditlo-smoke-client',
          machine: 'macbook',
          bot: 'ditlo',
          startedAt: now - 94_000,
          live: { state: 'trust', activity: null, stateSince: now - 90_000, lastMessage: null }
        })
      ]
    })
  ]
  return {
    ...base,
    taskStore: {
      projects: [
        ...base.taskStore!.projects.filter((p) => p.project !== 'ditlo'),
        {
          project: 'ditlo',
          name: 'Ditlo',
          status: 'ok',
          leadBot: 'ditlo',
          bots: ['ditlo'],
          open,
          history: []
        }
      ],
      machines: [
        { machine: 'mac-mini', lastSeenAt: now - 2_000, sessions: 0, online: true },
        { machine: 'macbook', lastSeenAt: now - 3_000, sessions: 1, online: true }
      ]
    }
  }
}

/**
 * A project and bot added with `orca borca-task admin add-bot` only (docs/borca-task-store.md,
 * "Adding a bot"): Paratant is in the store's registry, not in task-stages.json `bots`. Its lane
 * and PA badge come from the registry through withStoreRoster, as main merges them. Made-up tasks.
 */
export function paratantSnapshot(): TaskStagesSnapshot {
  const base = ditloTrustSnapshot()
  const task = (id: string, title: string, over: Partial<StoreBoardTask> = {}): StoreBoardTask => ({
    ...ditloTask(id, title, { importedFrom: null, ...over }),
    project: 'paratant',
    ownerBot: 'paratant'
  })
  const store = {
    ...base.taskStore!,
    // DIT-56-s1 and PAR-1-s1 both run on the MacBook.
    machines: base.taskStore!.machines!.map((m) =>
      m.machine === 'macbook' ? { ...m, sessions: 2 } : m
    ),
    projects: [
      ...base.taskStore!.projects,
      {
        project: 'paratant',
        name: 'Paratant',
        status: 'ok' as const,
        leadBot: 'paratant',
        bots: ['paratant'],
        prefix: 'PAR',
        roster: [
          {
            id: 'paratant',
            name: '@Paratant',
            spaces: [{ machine: 'macbook', space: 'paratant' }],
            herdrPrefix: 'paratant',
            avatar: { initials: 'PA', color: '#1d4ed8', image: 'paratant' },
            grokBotId: '2b015486-52ab-4d43-9986-25b1920c76bc'
          }
        ],
        open: [
          task('PAR-1', 'Map view: cluster pins at low zoom', {
            stage: 'build',
            createdAt: now - 3_600_000,
            updatedAt: now - 600_000,
            sessions: [
              session({
                id: 'PAR-1-s1',
                title: 'PAR-1-paratant-pins-client',
                machine: 'macbook',
                bot: 'paratant',
                live: {
                  state: 'working',
                  activity: 'Edit',
                  stateSince: now - 4 * 60_000,
                  lastMessage: null
                }
              })
            ]
          }),
          task('PAR-2', 'Friends layer on the map'),
          task('PAR-3', 'Android: location permission flow')
        ],
        history: []
      }
    ]
  }
  return { ...base, bots: withStoreRoster(base.bots!, store), taskStore: store }
}
