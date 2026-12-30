import type {
  SessionState,
  TaskFlag,
  TaskStage,
  TaskStageSession,
  TaskStageTaskSnapshot
} from './task-stages-types'
import { decidePrDone } from './task-stages-pr-done'

/** Task-level approvals (push, PR, merge, deploy) Ben must answer; tool permission prompts are flags. */
export const DEFAULT_APPROVAL_PATTERNS: readonly RegExp[] = [
  /\b(approve|ok|okay|go ahead|go-ahead|confirm|green light|sign off)\b[^.\n]*\b(push|pr|pull request|merge|deploy|release)\b/i,
  /\b(may|can|shall|should) i\b[^.\n?]*\b(push|open (a |the )?pr|merge|deploy|release)\b/i,
  /\b(push|pr|pull request|merge|deploy)\b[^.\n]*\b(approval|approve|go-ahead|your ok|sign-off)\b/i,
  /等\s*Ben/i,
  /(需要|请|待)\s*Ben\s*(确认|批准|同意|决定)/i,
  /(是否|要不要|可以|能否).{0,20}(推送|push|合并|merge|PR|部署|上线)/i
]

const STAGE_RANK: Record<TaskStage, number> = {
  plan: 0,
  build: 1,
  review: 2,
  'needs-you': 3,
  done: 4
}
const ALLOWED_BACKWARD = new Set(['review>build', 'needs-you>build', 'needs-you>review'])

const started = (state: SessionState): boolean =>
  state === 'working' || state === 'done' || state === 'permission'
const turnFinished = (state: SessionState): boolean => state === 'done' || state === 'idle'

export function asksBenForApproval(
  text: string | undefined,
  patterns: readonly RegExp[] = DEFAULT_APPROVAL_PATTERNS
): boolean {
  if (!text) {
    return false
  }
  return patterns.some((pattern) => pattern.test(text))
}

function decideForwardStage(
  task: TaskStageTaskSnapshot,
  current: TaskStage | null,
  approvalPatterns: readonly RegExp[]
): { stage: TaskStage; reason: string } {
  const review = task.sessions.filter((x) => x.role === 'review')
  const build = task.sessions.filter((x) => x.role === 'build')
  const plan = task.sessions.filter((x) => x.role === 'plan')
  const reviewStarted = review.some((x) => started(x.state))
  const reviewFinished = review.length > 0 && review.every((x) => turnFinished(x.state))
  const steps = task.checklist ?? []
  const anyTicked = steps.some((x) => x.state !== 'todo')
  const allDone = steps.length > 0 && steps.every((x) => x.state === 'done')
  const allClosed = task.sessions.length > 0 && task.sessions.every((x) => x.state === 'exited')
  // Live build/review work means Ben already answered; it wins over static Needs-you signals.
  const workInFlight = [...build, ...review].some((x) => x.state === 'working')

  if (allDone && allClosed && (current === 'review' || current === 'needs-you')) {
    return { stage: 'done', reason: 'all steps done and every session closed' }
  }
  if (!workInFlight) {
    if (task.openDecisionForBen && (reviewStarted || allDone)) {
      return { stage: 'needs-you', reason: 'waiting for Ben decision' }
    }
    const asking = task.sessions.find(
      (x: TaskStageSession) =>
        turnFinished(x.state) && asksBenForApproval(x.lastMessage, approvalPatterns)
    )
    if (asking) {
      return { stage: 'needs-you', reason: `${asking.name} asks Ben to approve` }
    }
    if (reviewFinished && allDone && (current === 'review' || current === 'build')) {
      return { stage: 'needs-you', reason: 'build and review finished, not merged' }
    }
  }
  if (review.some((x) => x.state === 'working')) {
    return { stage: 'review', reason: 'review session working' }
  }
  if (reviewStarted && (current === 'build' || current === 'review' || allDone)) {
    return { stage: 'review', reason: 'review started' }
  }
  if (build.some((x) => started(x.state)) || anyTicked) {
    return { stage: 'build', reason: 'build started' }
  }
  if (plan.length > 0) {
    return { stage: 'plan', reason: 'planner present' }
  }
  return { stage: current ?? 'plan', reason: 'no signal' }
}

export function decideTaskStage(input: {
  task: TaskStageTaskSnapshot
  current: TaskStage | null
  override: TaskStage | null
  approvalPatterns?: readonly RegExp[]
}): { stage: TaskStage; reason: string } {
  const { task, current, override } = input
  if (override) {
    return { stage: override, reason: 'manual override' }
  }
  if (current === 'done') {
    return { stage: 'done', reason: 'already done' }
  }
  if (
    task.prMerged &&
    // Same guard as decidePrDone: a tab still working or waiting on permission means work continues.
    !task.sessions.some((x) => x.state === 'working' || x.state === 'permission')
  ) {
    return { stage: 'done', reason: 'PR merged' }
  }
  const prDone = decidePrDone(task)
  if (prDone) {
    return prDone
  }
  const next = decideForwardStage(
    task,
    current,
    input.approvalPatterns ?? DEFAULT_APPROVAL_PATTERNS
  )
  if (
    current &&
    STAGE_RANK[next.stage] < STAGE_RANK[current] &&
    // Going back needs live work in the earlier stage, not an idle tab left over from it.
    !(
      ALLOWED_BACKWARD.has(`${current}>${next.stage}`) &&
      task.sessions.some((x) => x.role === next.stage && x.state === 'working')
    )
  ) {
    return { stage: current, reason: `kept ${current}; ${next.reason}` }
  }
  return next
}

export function decideTaskFlag(input: {
  task: TaskStageTaskSnapshot
  now: number
  stallMinutes: number
}): TaskFlag {
  const { task, now, stallMinutes } = input
  if (task.sessions.some((x) => x.state === 'permission')) {
    return { kind: 'permission' }
  }
  // Session times are stale while the host is unreachable, so they must not read as a stall.
  if (!task.hostOnline) {
    return { kind: 'offline' }
  }
  let worst = 0
  for (const x of task.sessions) {
    if (x.state !== 'working' || x.lastActivityAt === null) {
      continue
    }
    const minutes = Math.floor((now - x.lastActivityAt) / 60_000)
    if (minutes >= stallMinutes) {
      worst = Math.max(worst, minutes)
    }
  }
  if (worst > 0) {
    return { kind: 'stalled', minutes: worst }
  }
  return null
}
