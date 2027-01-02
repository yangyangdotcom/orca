import type { TaskStagesSnapshot } from '#shared/task-stages/task-stages-types'
import type {
  StoreBoardProject,
  StoreBoardSession,
  StoreBoardTask
} from '#shared/task-stages/task-store/task-store-board'
import type { StorePrStatusMap } from '#shared/task-stages/task-store/task-store-pr-status'
import { withStoreRoster } from '#shared/task-stages/task-store/task-store-roster'
import { now } from './bots-board-fixtures'
import { mirrorSnapshot, paratantSnapshot } from './bots-board-remote-fixtures'

/**
 * Made-up board data for the Overview (borca.16), fixtures and tests only: on the central store,
 * a question for Ben, a permission prompt, a usage limit (blocked), a session that reports no
 * live state (check), and PRs in every status (merged, open with failing / running / passing CI,
 * draft, closed, no access). No real task data.
 */

const MIN = 60_000

const session = (
  over: Partial<StoreBoardSession> & Pick<StoreBoardSession, 'id' | 'title' | 'bot'>
): StoreBoardSession => ({
  backend: 'borca',
  role: 'build',
  machine: 'desktop',
  status: 'running',
  terminal: `term_fixture_${over.id}`,
  startedAt: now - 40 * MIN,
  live: { state: 'idle', activity: null, stateSince: now - 3 * MIN, lastMessage: null },
  ...over
})

const live = (
  state: string,
  minutes: number,
  activity: string | null = null
): StoreBoardSession['live'] =>
  ({
    state,
    activity,
    stateSince: now - minutes * MIN,
    lastMessage: null
  }) as StoreBoardSession['live']

function task(
  base: StoreBoardTask,
  id: string,
  ownerBot: string,
  title: string,
  over: Partial<StoreBoardTask> = {}
): StoreBoardTask {
  return {
    ...base,
    id,
    ownerBot,
    title,
    stage: 'build',
    needsYou: null,
    prs: [],
    links: [],
    sessions: undefined,
    lastNote: null,
    pinned: false,
    unassigned: false,
    aliases: [],
    importedFrom: null,
    revision: 2,
    createdAt: now - 30 * 3_600_000,
    updatedAt: now - 26 * 3_600_000,
    ...over
  }
}

const PR = {
  merged: 'https://github.com/example/jinbaolai/pull/11',
  failing: 'https://github.com/example/mayou/pull/12',
  draft: 'https://github.com/example/lele/pull/7',
  running: 'https://github.com/example/ditlo/pull/31',
  passing: 'https://github.com/example/ditlo/pull/30',
  closed: 'https://github.com/example/whippets/pull/4',
  hidden: 'https://github.com/other-org/private/pull/9'
}

export const OVERVIEW_PR_STATUS: StorePrStatusMap = {
  [PR.merged]: {
    url: PR.merged,
    number: 11,
    checkedAt: now - MIN,
    ok: true,
    state: 'merged',
    checks: 'none',
    review: null,
    mergedAt: now - 20 * MIN
  },
  [PR.failing]: {
    url: PR.failing,
    number: 12,
    checkedAt: now - MIN,
    ok: true,
    state: 'open',
    checks: 'failing',
    review: 'review-required',
    mergedAt: null
  },
  [PR.draft]: {
    url: PR.draft,
    number: 7,
    checkedAt: now - MIN,
    ok: true,
    state: 'draft',
    checks: 'pending',
    review: null,
    mergedAt: null
  },
  [PR.running]: {
    url: PR.running,
    number: 31,
    checkedAt: now - MIN,
    ok: true,
    state: 'open',
    checks: 'pending',
    review: null,
    mergedAt: null
  },
  [PR.passing]: {
    url: PR.passing,
    number: 30,
    checkedAt: now - MIN,
    ok: true,
    state: 'open',
    checks: 'passing',
    review: 'approved',
    mergedAt: null
  },
  [PR.closed]: {
    url: PR.closed,
    number: 4,
    checkedAt: now - MIN,
    ok: true,
    state: 'closed',
    checks: 'none',
    review: null,
    mergedAt: null
  },
  [PR.hidden]: { url: PR.hidden, number: 9, checkedAt: now - MIN, ok: false, reason: 'no-access' }
}

/** DR4BFHS with satellites: needs-you, blocked and check items across zhy, Ditlo and Paratant. */
export function overviewSnapshot(): TaskStagesSnapshot {
  const base = paratantSnapshot()
  const store = base.taskStore!
  const zhy = store.projects.find((p) => p.project === 'zhy')!
  const seed = zhy.open[0]!
  const zhyOpen: StoreBoardTask[] = [
    task(seed, 'ZHY-97', 'jinbaolai', '河池 1-2 实打证据 docs PR', {
      stage: 'review',
      prs: [PR.merged],
      updatedAt: now - MIN,
      sessions: [
        session({
          id: 'ZHY-97-s1',
          title: 'ZHY-97-jinbaolai-docs-build',
          bot: 'jinbaolai',
          live: live('idle', 25)
        }),
        session({
          id: 'ZHY-97-s2',
          title: 'ZHY-97-jinbaolai-docs-review',
          role: 'review',
          bot: 'jinbaolai',
          live: live('working', 2, 'Edit docs/hechi.md')
        })
      ]
    }),
    task(seed, 'ZHY-241', 'mayou', 'Align brade results with the replay', {
      stage: 'review',
      needsYou: {
        question: 'Merge PR #12 now, or wait for the flaky replay test to be fixed?',
        raisedAt: now - 5 * MIN,
        by: 'bot:mayou'
      },
      prs: [PR.failing],
      updatedAt: now - 5 * MIN
    }),
    task(seed, 'ZHY-93', 'lele', '乐乐麻将 rules table', {
      prs: [PR.draft],
      updatedAt: now - 12 * MIN,
      sessions: [
        session({
          id: 'ZHY-93-s1',
          title: 'ZHY-93-lele-rules-client',
          bot: 'lele',
          live: live('usage-limit', 12)
        })
      ]
    }),
    task(seed, 'ZHY-84', 'fanqie', '番茄 接 JX · 客户端: 浮窗改走 JX + 结算回调', {
      updatedAt: now - 22 * 24 * 3_600_000
    }),
    task(seed, 'ZHY-85', 'fanqie', '贵州捉鸡: 第二轮待确认规则清单'),
    task(seed, 'ZHY-86', 'zhy', 'Install wmux on the work PC and let the Grok bot control it', {
      unassigned: true,
      pinned: true
    }),
    task(seed, 'ZHY-22', 'zhy', 'MS 雀姬: 深度档 段位场/友人场', { unassigned: true })
  ]
  const ditlo = store.projects.find((p) => p.project === 'ditlo')!
  const ditloOpen = ditlo.open.map((t) =>
    t.id === 'DIT-56'
      ? {
          ...t,
          prs: [PR.running, PR.passing],
          sessions: (t.sessions ?? []).map((s) => ({ ...s, live: live('permission', 4) }))
        }
      : t
  )
  const paratant = store.projects.find((p) => p.project === 'paratant')!
  const paratantOpen = paratant.open.map((t) =>
    t.id === 'PAR-1'
      ? { ...t, sessions: (t.sessions ?? []).map((s) => ({ ...s, live: live('unknown', 35) })) }
      : t.id === 'PAR-2'
        ? { ...t, prs: [PR.closed, PR.hidden] }
        : t
  )
  const projects: StoreBoardProject[] = store.projects.map((p) =>
    p.project === 'zhy'
      ? { ...p, open: zhyOpen }
      : p.project === 'ditlo'
        ? { ...p, open: ditloOpen }
        : p.project === 'paratant'
          ? { ...p, open: paratantOpen }
          : p
  )
  const taskStore = { ...store, projects, prStatus: OVERVIEW_PR_STATUS }
  return { ...base, bots: withStoreRoster(base.bots!, taskStore), taskStore }
}

/** The same board as a MacBook satellite's read-only mirror (PR status came with the mirror). */
export function overviewMirrorSnapshot(stale = false): TaskStagesSnapshot {
  const snapshot = overviewSnapshot()
  const mirror = mirrorSnapshot(stale).taskStore!.mirror!
  const { machines: _machines, sessionStart: _start, ...rest } = snapshot.taskStore!
  return { ...snapshot, taskStore: { ...rest, mirror } }
}
