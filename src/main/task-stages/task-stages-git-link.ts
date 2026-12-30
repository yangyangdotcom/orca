import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { stemTokens, tokenize } from '../../shared/task-stages/task-stages-work-item-match'
import type {
  TaskStageRepoSource,
  TaskStageRepoStatus
} from '../../shared/task-stages/task-stages-types'
import type { TaskStagesConfig } from './task-stages-config'

/**
 * Read-only links from Herdr tasks to local git repos/worktrees, for the branch, dirty count,
 * +/- lines and ahead/behind on Herdr cards.
 *
 * Zero lock-in: this file only ever runs the read commands in GIT_LINK_COMMANDS (argv arrays,
 * no shell), with optional locks off so `git status` never rewrites the index. It never
 * fetches, checks out, or creates/moves/removes worktrees.
 */

/** Runs `git <args>` in `cwd` and resolves to stdout; rejects on a non-zero exit or timeout. */
export type GitRunner = (cwd: string, args: string[], timeoutMs: number) => Promise<string>

export const GIT_LINK_TIMEOUT_MS = 4_000
export const GIT_STATUS_TTL_MS = 20_000
export const GIT_DISCOVERY_TTL_MS = 30_000
/** Git children running at once, across every task. */
const GIT_CONCURRENCY = 2

/** Every git argv this file may run; anything else is refused before spawning. */
export const GIT_LINK_COMMANDS: readonly (readonly string[])[] = [
  ['status', '--porcelain'],
  ['rev-parse', '--abbrev-ref', 'HEAD'],
  ['diff', '--shortstat'],
  ['diff', '--cached', '--shortstat'],
  ['rev-list', '--left-right', '--count', '@{upstream}...HEAD'],
  ['worktree', 'list', '--porcelain']
]

export function assertGitLinkCommand(args: readonly string[]): void {
  const allowed = GIT_LINK_COMMANDS.some(
    (cmd) => cmd.length === args.length && cmd.every((part, i) => part === args[i])
  )
  if (!allowed) {
    throw new Error(`task-stages git link refused: git ${args.join(' ')}`)
  }
}

async function defaultGitRunner(cwd: string, args: string[], timeoutMs: number): Promise<string> {
  // Orca's runner: argv only, fsmonitor off, background admission so it never delays the UI.
  const { gitExecFileAsync } = await import('../git/command-runner/git-exec-file')
  const { stdout } = await gitExecFileAsync(args, {
    cwd,
    timeout: timeoutMs,
    encoding: 'utf8',
    optionalLocksDisabled: true,
    admissionTier: 'background'
  })
  return stdout
}

// ---- Output parsers ----

/** Entries in `git status --porcelain` output (one per line). */
export function countPorcelainLines(output: string): number {
  return output.split(/\r?\n/).filter((line) => line.trim() !== '').length
}

/** " 3 files changed, 10 insertions(+), 2 deletions(-)"; any part may be missing. */
export function parseShortstat(output: string): {
  files: number
  insertions: number
  deletions: number
} {
  const num = (re: RegExp): number => Number(re.exec(output)?.[1] ?? 0)
  return {
    files: num(/(\d+) files? changed/),
    insertions: num(/(\d+) insertions?\(\+\)/),
    deletions: num(/(\d+) deletions?\(-\)/)
  }
}

/** `rev-list --left-right --count @{upstream}...HEAD` prints "<behind>\t<ahead>". */
export function parseLeftRightCount(output: string): { behind: number; ahead: number } | null {
  const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(output)
  return match ? { behind: Number(match[1]), ahead: Number(match[2]) } : null
}

export type GitWorktreeEntry = {
  path: string
  /** Short branch name; null when detached or bare. */
  branch: string | null
  bare: boolean
  /** Git marks a worktree whose folder is gone as prunable. */
  prunable: boolean
}

/** Blocks of `git worktree list --porcelain`, separated by blank lines. */
export function parseWorktreeList(output: string): GitWorktreeEntry[] {
  const out: GitWorktreeEntry[] = []
  let current: GitWorktreeEntry | null = null
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trimEnd()
    if (line.startsWith('worktree ')) {
      if (current) {
        out.push(current)
      }
      current = { path: line.slice('worktree '.length), branch: null, bare: false, prunable: false }
    } else if (!current) {
      continue
    } else if (line.startsWith('branch ')) {
      current.branch = line.slice('branch '.length).replace(/^refs\/heads\//, '')
    } else if (line === 'bare') {
      current.bare = true
    } else if (line === 'prunable' || line.startsWith('prunable ')) {
      current.prunable = true
    }
  }
  if (current) {
    out.push(current)
  }
  return out
}

// ---- Resolution ----

/** Case-insensitive, slash-normalized path key (Windows paths and POSIX alike). */
export function gitPathKey(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

function isInside(child: string, parent: string): boolean {
  const c = gitPathKey(child)
  const p = gitPathKey(parent)
  return c === p || c.startsWith(`${p}/`)
}

export type GitLinkTask = {
  key: string
  game: string
  /** Stem without "<game>-" (e.g. "brade"). */
  task: string
  stem: string
  /** Herdr machine; null = this computer. */
  machine: string | null
  /** Orca worktree the task was matched to, or its herdr.taskWorktrees entry. */
  worktreePath: string | null
  /** Session working folders, build tabs first. */
  cwds: string[]
}

export type GitLinkSettings = {
  dlRoot: string | null
  repoPaths: Readonly<Record<string, string>>
  /** False when Herdr runs on another computer (herdr.commandPrefix), so its paths are not here. */
  herdrIsLocal: boolean
}

/** True when the task's terminals, and so its folders, are on this computer. */
export function isLocalGitTask(task: Pick<GitLinkTask, 'machine'>, settings: GitLinkSettings) {
  return settings.herdrIsLocal && (task.machine === null || task.machine === '')
}

/**
 * git.repoPaths entry for the task. Local tasks try the full key, "<game>/<task>", then the
 * game; tasks on another machine only accept machine-qualified keys, so a plain "mayou" entry
 * never points a mac-mini task at this computer's checkout.
 */
export function explicitRepoPath(
  task: Pick<GitLinkTask, 'key' | 'game' | 'task' | 'machine'>,
  repoPaths: Readonly<Record<string, string>>
): string | null {
  const byKey = new Map(Object.entries(repoPaths).map(([k, v]) => [k.trim().toLowerCase(), v]))
  const prefix = task.machine ? `${task.machine}:` : ''
  const keys = [task.key, `${prefix}${task.game}/${task.task}`, `${prefix}${task.game}`]
  for (const key of keys) {
    const hit = byKey.get(key.toLowerCase())
    if (hit) {
      return hit
    }
  }
  return null
}

/** dlRoot folders of a game: named after the space, or "<space>-…" (mayou, mayou-client). */
export function gameRepoFolders(names: readonly string[], game: string): string[] {
  const g = game.trim().toLowerCase()
  if (!g) {
    return []
  }
  return names.filter((name) => {
    const n = name.toLowerCase()
    return n === g || (n.startsWith(`${g}-`) && n.length > g.length + 1)
  })
}

function containsRun(haystack: readonly string[], needle: readonly string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) {
    return false
  }
  for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    if (needle.every((token, j) => haystack[i + j] === token)) {
      return true
    }
  }
  return false
}

/** The branch names the task: its task words (game prefix, dates, versions dropped) appear in it. */
export function branchMatchesTask(
  branch: string | null,
  task: Pick<GitLinkTask, 'game' | 'task'>
): boolean {
  if (!branch) {
    return false
  }
  const game = tokenize(task.game)
  let core = stemTokens(task.task)
  if (
    game.length > 0 &&
    containsRun(core.slice(0, game.length), game) &&
    core.length > game.length
  ) {
    core = core.slice(game.length)
  }
  if (core.join('').length < 3) {
    return false
  }
  return containsRun(stemTokens(branch), core)
}

export type GitRepoCandidate = { path: string; branch: string | null }

export type GitLinkResolution = { path: string; source: TaskStageRepoSource } | null

/**
 * Picks the task's checkout among the game's repos and worktrees, strongest first:
 *   1. a session's cwd inside one of them (deepest wins);
 *   2. exactly one whose branch names the task;
 *   3. the only checkout of the game, when there is just one and no branch names the task.
 * Several branch matches, or several checkouts and none matching, link nothing: no guessing.
 */
export function pickRepoCandidate(
  task: Pick<GitLinkTask, 'game' | 'task' | 'cwds'>,
  candidates: readonly GitRepoCandidate[]
): GitLinkResolution {
  if (candidates.length === 0) {
    return null
  }
  const deepestFirst = [...candidates].sort((a, b) => b.path.length - a.path.length)
  for (const cwd of task.cwds) {
    const hit = deepestFirst.find((c) => isInside(cwd, c.path))
    if (hit) {
      return { path: hit.path, source: 'cwd' }
    }
  }
  const byBranch = candidates.filter((c) => branchMatchesTask(c.branch, task))
  if (byBranch.length === 1) {
    return { path: byBranch[0]!.path, source: 'folder' }
  }
  if (byBranch.length === 0 && candidates.length === 1) {
    return { path: candidates[0]!.path, source: 'folder' }
  }
  return null
}

// ---- Inspector ----

export type TaskStagesGitLinkDeps = {
  run?: GitRunner
  now?: () => number
  /** Directory names directly inside `path`; [] when it cannot be read. */
  listDirs?: (path: string) => Promise<string[]>
  /** True when `path` holds a `.git` folder or file. */
  hasGitDir?: (path: string) => Promise<boolean>
  /**
   * Background reads changed a result. Called once per batch, when no other refresh is still
   * running, so a burst of task refreshes costs one extra poll, not one each.
   */
  onUpdate?: () => void
}

type Cached<T> = { value: T; at: number }
type TaskEntry = { sig: string; value: TaskStageRepoStatus | null; at: number; running: boolean }

async function defaultListDirs(path: string): Promise<string[]> {
  try {
    const entries = await readdir(path, { withFileTypes: true })
    return entries.filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name)
  } catch {
    return []
  }
}

async function defaultHasGitDir(path: string): Promise<boolean> {
  try {
    await stat(join(path, '.git'))
    return true
  } catch {
    return false
  }
}

/**
 * Non-blocking, cached git reads for the Herdr poll: `peek` answers from the cache at once and
 * refreshes stale entries in the background, so slow git never holds up a poll.
 */
export class TaskStagesGitLink {
  private readonly run: GitRunner
  private tasks = new Map<string, TaskEntry>()
  private statuses = new Map<string, Cached<Promise<Omit<TaskStageRepoStatus, 'source'> | null>>>()
  private discoveries = new Map<string, Cached<Promise<GitRepoCandidate[]>>>()
  private active = 0
  private queue: (() => void)[] = []
  private refreshing = 0
  private changed = false

  constructor(private readonly deps: TaskStagesGitLinkDeps = {}) {
    this.run = deps.run ?? defaultGitRunner
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  /** Last known repo state for the task (null if none yet); starts a refresh when stale. */
  peek(task: GitLinkTask, settings: GitLinkSettings): TaskStageRepoStatus | null {
    const sig = JSON.stringify([task, settings])
    const entry = this.tasks.get(task.key)
    const fresh = entry && entry.sig === sig && this.now() - entry.at < GIT_STATUS_TTL_MS
    if (!fresh && !entry?.running) {
      const next: TaskEntry = entry
        ? { ...entry, running: true }
        : { sig, value: null, at: 0, running: true }
      this.tasks.set(task.key, next)
      void this.refresh(task, settings, sig)
    }
    return entry?.value ?? null
  }

  /** Forgets tasks that left the board. */
  retain(keys: ReadonlySet<string>): void {
    for (const key of this.tasks.keys()) {
      if (!keys.has(key)) {
        this.tasks.delete(key)
      }
    }
  }

  /** Resolves and reads the task's repo now (tests and the background refresh). */
  async inspect(task: GitLinkTask, settings: GitLinkSettings): Promise<TaskStageRepoStatus | null> {
    const resolved = await this.resolve(task, settings)
    if (!resolved) {
      return null
    }
    const status = await this.readStatus(resolved.path)
    return status ? { ...status, source: resolved.source } : null
  }

  private async refresh(task: GitLinkTask, settings: GitLinkSettings, sig: string): Promise<void> {
    this.refreshing += 1
    let value: TaskStageRepoStatus | null = null
    try {
      value = await this.inspect(task, settings)
    } catch {
      value = null
    }
    const previous = this.tasks.get(task.key)
    this.tasks.set(task.key, { sig, value, at: this.now(), running: false })
    if (JSON.stringify(previous?.value ?? null) !== JSON.stringify(value)) {
      this.changed = true
    }
    this.refreshing -= 1
    if (this.refreshing === 0 && this.changed) {
      this.changed = false
      this.deps.onUpdate?.()
    }
  }

  async resolve(task: GitLinkTask, settings: GitLinkSettings): Promise<GitLinkResolution> {
    const explicit = explicitRepoPath(task, settings.repoPaths)
    if (explicit) {
      return { path: explicit, source: 'config' }
    }
    // Remote tasks' folders are on another computer; only an explicit local path links them.
    if (!isLocalGitTask(task, settings)) {
      return null
    }
    const hasGitDir = this.deps.hasGitDir ?? defaultHasGitDir
    if (task.worktreePath && (await hasGitDir(task.worktreePath))) {
      return { path: task.worktreePath, source: 'worktree' }
    }
    if (!settings.dlRoot) {
      return null
    }
    return pickRepoCandidate(task, await this.discover(settings.dlRoot, task.game))
  }

  /** Checkouts of the game under dlRoot: each matching repo folder and all of its worktrees. */
  private discover(dlRoot: string, game: string): Promise<GitRepoCandidate[]> {
    const key = `${gitPathKey(dlRoot)}|${game.toLowerCase()}`
    const cached = this.discoveries.get(key)
    if (cached && this.now() - cached.at < GIT_DISCOVERY_TTL_MS) {
      return cached.value
    }
    const value = this.discoverNow(dlRoot, game)
    this.discoveries.set(key, { value, at: this.now() })
    return value
  }

  private async discoverNow(dlRoot: string, game: string): Promise<GitRepoCandidate[]> {
    const listDirs = this.deps.listDirs ?? defaultListDirs
    const hasGitDir = this.deps.hasGitDir ?? defaultHasGitDir
    const byPath = new Map<string, GitRepoCandidate>()
    for (const name of gameRepoFolders(await listDirs(dlRoot), game)) {
      const folder = join(dlRoot, name)
      if (!(await hasGitDir(folder))) {
        continue
      }
      const listed = await this.git(folder, ['worktree', 'list', '--porcelain'])
      const entries = listed === null ? [] : parseWorktreeList(listed)
      if (entries.length === 0) {
        byPath.set(gitPathKey(folder), { path: folder, branch: null })
        continue
      }
      for (const entry of entries) {
        if (!entry.bare && !entry.prunable) {
          byPath.set(gitPathKey(entry.path), { path: entry.path, branch: entry.branch })
        }
      }
    }
    return [...byPath.values()]
  }

  private readStatus(path: string): Promise<Omit<TaskStageRepoStatus, 'source'> | null> {
    const key = gitPathKey(path)
    const cached = this.statuses.get(key)
    if (cached && this.now() - cached.at < GIT_STATUS_TTL_MS) {
      return cached.value
    }
    const value = this.readStatusNow(path)
    this.statuses.set(key, { value, at: this.now() })
    return value
  }

  private async readStatusNow(path: string): Promise<Omit<TaskStageRepoStatus, 'source'> | null> {
    const head = await this.git(path, ['rev-parse', '--abbrev-ref', 'HEAD'])
    if (head === null) {
      return null
    }
    const porcelain = await this.git(path, ['status', '--porcelain'])
    if (porcelain === null) {
      return null
    }
    const unstaged = parseShortstat((await this.git(path, ['diff', '--shortstat'])) ?? '')
    const staged = parseShortstat((await this.git(path, ['diff', '--cached', '--shortstat'])) ?? '')
    // Fails without an upstream; that is fine, ahead/behind just stays unknown.
    const counts = await this.git(path, [
      'rev-list',
      '--left-right',
      '--count',
      '@{upstream}...HEAD'
    ])
    const lr = counts === null ? null : parseLeftRightCount(counts)
    const branch = head.trim()
    return {
      path,
      branch: branch && branch !== 'HEAD' ? branch : null,
      dirty: countPorcelainLines(porcelain),
      insertions: unstaged.insertions + staged.insertions,
      deletions: unstaged.deletions + staged.deletions,
      ahead: lr?.ahead ?? null,
      behind: lr?.behind ?? null
    }
  }

  /** One allowlisted git read, bounded in time and concurrency; null on any failure. */
  private async git(cwd: string, args: string[]): Promise<string | null> {
    assertGitLinkCommand(args)
    await this.acquire()
    try {
      return await this.run(cwd, args, GIT_LINK_TIMEOUT_MS)
    } catch {
      return null
    } finally {
      this.release()
    }
  }

  private acquire(): Promise<void> {
    if (this.active < GIT_CONCURRENCY) {
      this.active += 1
      return Promise.resolve()
    }
    return new Promise((resolve) => this.queue.push(resolve))
  }

  private release(): void {
    const next = this.queue.shift()
    if (next) {
      next()
    } else {
      this.active -= 1
    }
  }
}

/** The poll's call: cached repo state for a Herdr task, or null when git links are off. */
export function peekTaskRepo(
  link: TaskStagesGitLink,
  config: Pick<TaskStagesConfig, 'dlRoot' | 'git'> & {
    herdr: Pick<TaskStagesConfig['herdr'], 'commandPrefix'>
  },
  task: GitLinkTask
): TaskStageRepoStatus | null {
  if (!config.git.enabled) {
    return null
  }
  return link.peek(task, {
    dlRoot: config.dlRoot,
    repoPaths: config.git.repoPaths,
    herdrIsLocal: config.herdr.commandPrefix.length === 0
  })
}
