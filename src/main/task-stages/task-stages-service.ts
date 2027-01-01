import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  groupHerdrTabsIntoTasks,
  parseTaskGroupKey,
  roleOfTabName
} from '../../shared/task-stages/task-stages-roles'
import {
  isTaskStage,
  type HerdrTabFocusResult,
  type HerdrTabReadResult,
  type SessionState,
  type TaskStage,
  type TaskStageSession,
  type TaskStageTaskSnapshot,
  type TaskStagesSnapshot,
  type TaskStagesWorktreeRef
} from '../../shared/task-stages/task-stages-types'
import {
  defaultCommandRunner,
  herdrReadSessionState,
  readHerdrSessions,
  type CommandRunner,
  type HerdrReadResult,
  type HerdrSessionRead
} from './herdr-bridge'
import { defaultRaise, tailHerdrOutput } from './herdr-tab-actions'
import type { HerdrInputDeps } from './herdr-input-actions'
import {
  assertSafeHerdrInvocation,
  hcReadInvocation,
  herdrFocusTerminalInvocation,
  herdrRaiseWindowInvocation,
  HERDR_COMMAND_TIMEOUT_MS,
  isHerdrTerminalId,
  type HerdrCommandSettings,
  type HerdrInvocation
} from './herdr-commands'
import {
  readOpenDecision,
  readOrcaWorktreeTask,
  readTaskChecklist,
  type TaskNotesArgs
} from './task-stages-checklist-files'
import {
  DEFAULT_TASK_STAGES_CONFIG,
  loadTaskStagesConfig,
  snapshotBots,
  taskStagesConfigPath,
  type TaskStagesConfig
} from './task-stages-config'
import { setTaskStagesProfileDir } from './task-stages-claude-account-spawn'
import { peekTaskRepo, TaskStagesGitLink, type GitRunner } from './task-stages-git-link'
import { exitedSession, liveSessionFields, LivePollCoalescer } from './task-stages-live-poll'

export const TASK_STAGES_OVERRIDES_FILE = 'task-stages-overrides.json'
/** A task whose tabs all disappeared stays on the board this long, then is hidden. */
const VANISHED_TASK_GRACE_MS = 15 * 60_000
/** Working terminals' screens are sampled this often for stall detection. */
const WORKING_SCREEN_SAMPLE_MS = 60_000
/** After typing into a tab, poll again soon so its state pill catches up. */
const INPUT_REPOLL_MS = 1_500

export type TaskStagesServiceDeps = {
  profileDir: string
  broadcast: (snapshot: TaskStagesSnapshot) => void
  writeFile: (path: string, contents: string) => void
  run?: CommandRunner
  /** Read-only git runner for repo links; defaults to Orca's git runner. */
  git?: GitRunner
  /** Starts `herdr-app` (no args) without waiting for it: the GUI may keep running. */
  raise?: (invocation: HerdrInvocation) => Promise<void>
  now?: () => number
  warn?: (message: string) => void
  /**
   * Borca live board (task-stages-live.ts): the config after every reload while running, and
   * null once stop() is called, so the Herdr event stream and the phone board follow it.
   */
  onLiveConfig?: (config: TaskStagesConfig | null) => void
  /** This computer's host name, for the Bots view's local machine; defaults to os.hostname(). */
  hostname?: () => string
}

/** `hc read --lines` for the card's output view, and the most that is returned to the renderer. */
export const HERDR_TAB_READ_LINES = 25

type ScreenActivity = { hash: string; changedAt: number; sampledAt: number }

export function normalizeTaskPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

function pathIsInside(child: string, parent: string): boolean {
  const c = normalizeTaskPath(child)
  const p = normalizeTaskPath(parent)
  return c === p || c.startsWith(`${p}/`)
}

/** "xiaoyao-stats-sx-gap" in space "xiaoyao" → "stats-sx-gap". */
export function taskNameOfStem(game: string, stem: string): string {
  const prefix = `${game.toLowerCase()}-`
  return stem.toLowerCase().startsWith(prefix) && stem.length > prefix.length
    ? stem.slice(prefix.length)
    : stem
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 300)
}

export class TaskStagesService {
  private config: TaskStagesConfig = DEFAULT_TASK_STAGES_CONFIG
  private configMtimeMs: number | null = -1
  private worktrees: TaskStagesWorktreeRef[] = []
  private overrides: Record<string, TaskStage> = {}
  private overridesLoaded = false
  private lastJson = ''
  private snapshot: TaskStagesSnapshot
  private timer: ReturnType<typeof setTimeout> | null = null
  private polling: Promise<void> | null = null
  private stopped = false
  private screens = new Map<string, ScreenActivity>()
  private lastSeen = new Map<string, { task: TaskStageTaskSnapshot; seenAt: number }>()
  private warnedShape = false
  /** Terminals in the latest successful Herdr poll and their state: the only input targets. */
  private knownTerminals = new Map<string, SessionState>()
  private readonly gitLink: TaskStagesGitLink
  // A poll already in flight may have read the terminal before the event: read again after it.
  private readonly livePoll = new LivePollCoalescer(() =>
    (this.polling ?? Promise.resolve()).then(() => (this.stopped ? undefined : this.pollNow()))
  )

  constructor(private readonly deps: TaskStagesServiceDeps) {
    // The profile stays active while polling is stopped, so stop() does not clear this.
    setTaskStagesProfileDir(deps.profileDir)
    this.snapshot = this.disabledSnapshot()
    this.gitLink = new TaskStagesGitLink({
      ...(deps.git ? { run: deps.git } : {}),
      ...(deps.now ? { now: deps.now } : {}),
      // A background git read changed a card: poll again now instead of waiting a full cycle.
      onUpdate: () => void (this.stopped ? undefined : this.pollNow())
    })
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private disabledSnapshot(): TaskStagesSnapshot {
    return {
      enabled: false,
      generatedAt: this.now(),
      stallMinutes: this.config.stallMinutes,
      stageIds: this.config.stageIds,
      tasks: [],
      overrides: {}
    }
  }

  start(): void {
    this.stopped = false
    if (!this.timer && !this.polling) {
      void this.pollNow()
    }
  }

  stop(): void {
    this.stopped = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.livePoll.cancel()
    this.deps.onLiveConfig?.(null)
  }

  /** A Herdr event said something changed: poll within ~250 ms, bursts coalesced into one poll. */
  requestLivePoll(): void {
    if (!this.stopped) {
      this.livePoll.request()
    }
  }

  async getSnapshot(): Promise<TaskStagesSnapshot> {
    if (!this.lastJson) {
      await this.pollNow()
    }
    this.start()
    return this.snapshot
  }

  async setWorktrees(worktrees: TaskStagesWorktreeRef[]): Promise<void> {
    this.worktrees = worktrees
    await this.pollNow()
  }

  async setOverride(key: string, stage: TaskStage | null): Promise<void> {
    await this.loadOverrides()
    const next = { ...this.overrides }
    if (stage) {
      next[key] = stage
    } else {
      delete next[key]
    }
    this.overrides = next
    this.deps.writeFile(
      join(this.deps.profileDir, TASK_STAGES_OVERRIDES_FILE),
      `${JSON.stringify(next, null, 2)}\n`
    )
    this.publish({ ...this.snapshot, overrides: next })
  }

  /** Freshly reloaded config plus the latest snapshot, for user actions such as "+ Linear issue". */
  async current(): Promise<{ config: TaskStagesConfig; snapshot: TaskStagesSnapshot }> {
    await this.reloadConfigIfChanged()
    return { config: this.config, snapshot: this.snapshot }
  }

  /** task-stages.json was rewritten by Borca (Claude account picker): reload it and republish. */
  async configChanged(): Promise<void> {
    this.configMtimeMs = -1
    await this.pollNow()
  }

  /** Settings for user-triggered Herdr actions; null when the bridge/feature is disabled. */
  private async herdrActionSettings(): Promise<HerdrCommandSettings | null> {
    await this.reloadConfigIfChanged()
    if (!this.config.enabled || !this.config.herdr.enabled) {
      return null
    }
    const { herdrApp, hc, commandPrefix } = this.config.herdr
    return { herdrApp, hc, commandPrefix }
  }

  /** Read-only: the terminal's recent screen text, trailing blanks trimmed, newest lines kept. */
  async readHerdrTab(terminal: string): Promise<HerdrTabReadResult> {
    if (typeof terminal !== 'string' || !isHerdrTerminalId(terminal)) {
      return { ok: false, output: '', error: 'invalid terminal id' }
    }
    try {
      const settings = await this.herdrActionSettings()
      if (!settings) {
        return { ok: false, output: '', error: 'Herdr bridge is disabled' }
      }
      const invocation = hcReadInvocation(settings, terminal, HERDR_TAB_READ_LINES)
      assertSafeHerdrInvocation(settings, invocation)
      const run = this.deps.run ?? defaultCommandRunner
      return {
        ok: true,
        output: tailHerdrOutput(await run(invocation, HERDR_COMMAND_TIMEOUT_MS))
      }
    } catch (error) {
      return { ok: false, output: '', error: errorMessage(error) }
    }
  }

  /** Focuses the pane showing `terminal`, then raises the Herdr window. Types nothing. */
  async focusHerdrTab(terminal: string): Promise<HerdrTabFocusResult> {
    if (typeof terminal !== 'string' || !isHerdrTerminalId(terminal)) {
      return { ok: false, error: 'invalid terminal id' }
    }
    try {
      const settings = await this.herdrActionSettings()
      if (!settings) {
        return { ok: false, error: 'Herdr bridge is disabled' }
      }
      const focus = herdrFocusTerminalInvocation(settings, terminal)
      const raise = herdrRaiseWindowInvocation(settings)
      assertSafeHerdrInvocation(settings, focus)
      assertSafeHerdrInvocation(settings, raise)
      const run = this.deps.run ?? defaultCommandRunner
      await run(focus, HERDR_COMMAND_TIMEOUT_MS)
      await (this.deps.raise ?? defaultRaise)(raise)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: errorMessage(error) }
    }
  }

  /** For the user-clicked input actions in herdr-input-actions.ts (reply, permission answers). */
  herdrInputDeps(): HerdrInputDeps {
    return {
      settings: () => this.herdrActionSettings(),
      // Read after settings(), which reloads the config.
      herdrConfig: () => this.config.herdr,
      knownState: (terminal) => this.knownTerminals.get(terminal),
      run: this.deps.run ?? defaultCommandRunner,
      // pollNow clears the regular timer, so this only brings the next poll forward.
      afterInput: () => {
        if (!this.stopped) {
          setTimeout(() => void this.pollNow(), INPUT_REPOLL_MS)
        }
      }
    }
  }

  /** Runs one poll; concurrent callers share it, so polls never overlap. */
  pollNow(): Promise<void> {
    if (!this.polling) {
      if (this.timer) {
        clearTimeout(this.timer)
        this.timer = null
      }
      this.polling = this.pollOnce()
        .catch((error: unknown) => this.deps.warn?.(`task-stages poll failed: ${String(error)}`))
        .finally(() => {
          this.polling = null
          if (!this.stopped) {
            this.timer = setTimeout(() => void this.pollNow(), this.config.pollSeconds * 1000)
          }
        })
    }
    return this.polling
  }

  private async reloadConfigIfChanged(): Promise<void> {
    const path = taskStagesConfigPath(this.deps.profileDir)
    let mtime: number | null = null
    try {
      mtime = (await stat(path)).mtimeMs
    } catch {
      mtime = null
    }
    if (mtime !== this.configMtimeMs) {
      this.configMtimeMs = mtime
      this.config =
        mtime === null
          ? DEFAULT_TASK_STAGES_CONFIG
          : await loadTaskStagesConfig(this.deps.profileDir)
    }
  }

  private async loadOverrides(): Promise<void> {
    if (this.overridesLoaded) {
      return
    }
    this.overridesLoaded = true
    try {
      const raw: unknown = JSON.parse(
        await readFile(join(this.deps.profileDir, TASK_STAGES_OVERRIDES_FILE), 'utf8')
      )
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        this.overrides = Object.fromEntries(
          Object.entries(raw).filter((entry): entry is [string, TaskStage] => isTaskStage(entry[1]))
        )
      }
    } catch {
      this.overrides = {}
    }
  }

  private async pollOnce(): Promise<void> {
    await this.reloadConfigIfChanged()
    if (!this.stopped) {
      this.deps.onLiveConfig?.(this.config)
    }
    if (!this.config.enabled || !this.config.herdr.enabled) {
      this.knownTerminals.clear()
    }
    if (!this.config.enabled) {
      this.publish(this.disabledSnapshot())
      return
    }
    await this.loadOverrides()
    const herdrTasks = this.config.herdr.enabled ? await this.readHerdrTasks() : []
    const claimed = new Set(herdrTasks.map((t) => t.worktreeId).filter(Boolean))
    const orcaTasks = await Promise.all(
      this.worktrees
        .filter((w) => !claimed.has(w.id))
        .map((w) => readOrcaWorktreeTask(this.config, w))
    )
    this.publish({
      enabled: true,
      generatedAt: this.now(),
      stallMinutes: this.config.stallMinutes,
      stageIds: this.config.stageIds,
      tasks: [...herdrTasks, ...orcaTasks],
      overrides: this.overrides,
      approvalPhrases: this.config.approvalPhrases,
      roles: this.config.roles,
      workItemLinks: this.config.herdr.workItemLinks,
      linearTargets: this.config.herdr.linearTargets,
      claudeAccounts: this.config.claudeAccounts,
      projectClaudeAccount: this.config.projectClaudeAccount,
      board: this.config.board,
      bots: snapshotBots(this.config, this.deps.hostname)
    })
  }

  private wantsWorkingScreen(terminal: string): boolean {
    const seen = this.screens.get(terminal)
    return !seen || this.now() - seen.sampledAt >= WORKING_SCREEN_SAMPLE_MS
  }

  /** Latest of Herdr's status change and the last time the screen text really changed. */
  private lastActivityOf(read: HerdrSessionRead): number | null {
    const now = this.now()
    const seen = this.screens.get(read.terminal)
    let screenChangedAt = seen?.changedAt ?? null
    if (read.screenHash) {
      // First sight is not evidence of activity, so it starts at the status time.
      screenChangedAt = !seen
        ? (read.statusMs ?? now)
        : seen.hash !== read.screenHash
          ? now
          : seen.changedAt
      this.screens.set(read.terminal, {
        hash: read.screenHash,
        changedAt: screenChangedAt,
        sampledAt: now
      })
    }
    if (read.statusMs === null) {
      return screenChangedAt
    }
    return Math.max(read.statusMs, screenChangedAt ?? 0)
  }

  private matchWorktree(
    cwds: (string | null)[],
    configured: string | undefined
  ): TaskStagesWorktreeRef | null {
    const candidates = configured ? [configured] : cwds.filter((c): c is string => Boolean(c))
    for (const cwd of candidates) {
      // Longest path wins so a nested task worktree beats the main checkout that contains it.
      const hit = [...this.worktrees]
        .sort((a, b) => b.path.length - a.path.length)
        .find((w) => pathIsInside(cwd, w.path))
      if (hit) {
        return hit
      }
    }
    return null
  }

  private async readHerdrTasks(): Promise<TaskStageTaskSnapshot[]> {
    const herdr: HerdrReadResult = await readHerdrSessions(this.config, this.deps.run, {
      readWorkingScreen: (terminal) => this.wantsWorkingScreen(terminal)
    })
    const now = this.now()
    if (herdr.shapeMismatch && !this.warnedShape) {
      this.warnedShape = true
      this.deps.warn?.('task-stages: herdr-app ls output did not have a spaces array')
    }
    if (!herdr.online) {
      return this.keepLastSeen(now, new Set(), false)
    }
    const byTerminal = new Map(herdr.terminals.map((t) => [t.terminal, t]))
    this.knownTerminals = new Map(
      herdr.terminals.map((t) => [t.terminal, herdrReadSessionState(t)])
    )
    for (const terminal of this.screens.keys()) {
      if (!byTerminal.has(terminal)) {
        this.screens.delete(terminal)
      }
    }
    const groups = groupHerdrTabsIntoTasks(
      herdr.terminals.map((t) => ({
        space: t.space,
        tab: t.tab,
        terminal: t.terminal,
        machine: t.machine
      })),
      this.config.herdr.pins,
      this.config.roles
    )
    const taskCountByGame = new Map<string, number>()
    for (const key of groups.keys()) {
      // Counted per machine+space: the key minus its stem.
      const gameKey = key.slice(0, key.indexOf('/'))
      taskCountByGame.set(gameKey, (taskCountByGame.get(gameKey) ?? 0) + 1)
    }
    const tasks: TaskStageTaskSnapshot[] = []
    for (const [key, tabs] of groups) {
      const { machine, game, stem } = parseTaskGroupKey(key)
      const task = taskNameOfStem(game, stem)
      const reads = tabs.map((t) => byTerminal.get(t.terminal)!).filter(Boolean)
      const sessions: TaskStageSession[] = reads.map((read) => ({
        id: read.terminal,
        name: read.tab,
        role: roleOfTabName(read.tab, this.config.roles),
        state: herdrReadSessionState(read),
        lastActivityAt: this.lastActivityOf(read),
        ...(read.lastMessage ? { lastMessage: read.lastMessage } : {}),
        ...liveSessionFields(read)
      }))
      const buildCwds = reads.filter((r) => roleOfTabName(r.tab, this.config.roles) === 'build')
      const cwds = [...buildCwds, ...reads].map((r) => r.cwd)
      const configured = this.config.herdr.taskWorktrees[key]
      const worktree = this.matchWorktree(cwds, configured)
      const worktreePath = worktree?.path ?? configured ?? cwds.find(Boolean) ?? null
      const notesArgs: TaskNotesArgs = { config: this.config, game, task, stem, worktreePath }
      const checklist = await readTaskChecklist(notesArgs)
      const repo = peekTaskRepo(this.gitLink, this.config, {
        key,
        game,
        task,
        stem,
        machine,
        worktreePath: worktree?.path ?? configured ?? null,
        cwds: cwds.filter((c): c is string => Boolean(c))
      })
      tasks.push({
        key,
        game,
        machine,
        task,
        worktreePath,
        worktreeId: worktree?.id ?? null,
        source: 'herdr',
        sessions,
        checklist: checklist?.steps ?? null,
        checklistSource: checklist ? 'file' : null,
        openDecisionForBen: await readOpenDecision(
          notesArgs,
          [task, stem],
          taskCountByGame.get(key.slice(0, key.indexOf('/'))) === 1
        ),
        prMerged: false,
        // Only this task goes offline when all its terminals sit on an unreachable machine.
        hostOnline: !(reads.length > 0 && reads.every((r) => r.unreachable)),
        ...(repo ? { repo } : {})
      })
    }
    this.gitLink.retain(new Set(tasks.map((t) => t.key)))
    for (const t of tasks) {
      this.lastSeen.set(t.key, { task: t, seenAt: now })
    }
    return [...tasks, ...this.keepLastSeen(now, new Set(tasks.map((t) => t.key)), true)]
  }

  /** Tasks missing from this poll: closed tabs keep their card for a grace period. */
  private keepLastSeen(
    now: number,
    present: Set<string>,
    online: boolean
  ): TaskStageTaskSnapshot[] {
    const out: TaskStageTaskSnapshot[] = []
    for (const [key, { task, seenAt }] of this.lastSeen) {
      if (present.has(key)) {
        continue
      }
      if (online && now - seenAt > VANISHED_TASK_GRACE_MS) {
        this.lastSeen.delete(key)
        continue
      }
      out.push({
        ...task,
        hostOnline: online,
        // Offline keeps the last known states so the card stays put; closed tabs read as exited.
        sessions: online ? task.sessions.map(exitedSession) : task.sessions
      })
    }
    return out
  }

  private publish(snapshot: TaskStagesSnapshot): void {
    const json = JSON.stringify({ ...snapshot, generatedAt: 0 })
    this.snapshot = snapshot
    if (json === this.lastJson) {
      return
    }
    this.lastJson = json
    this.deps.broadcast(snapshot)
  }
}
