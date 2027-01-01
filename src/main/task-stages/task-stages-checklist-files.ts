import { readFile, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { parseBuildChecklist } from '../../shared/task-stages/task-stages-checklist'
import type {
  ChecklistStep,
  TaskStageTaskSnapshot,
  TaskStagesWorktreeRef
} from '../../shared/task-stages/task-stages-types'
import type { TaskStagesConfig } from './task-stages-config'

const MAX_NOTES_FILE_BYTES = 256 * 1024

export type TaskNotesArgs = {
  config: TaskStagesConfig
  game: string
  /** Task name without the "<game>-" prefix, e.g. "stats-sx-gap". */
  task: string
  /** Full tab stem, e.g. "xiaoyao-stats-sx-gap"; defaults to task. */
  stem?: string
  worktreePath: string | null
}

const PLACEHOLDER = /\{(dlRoot|game|task|stem|worktree|repoParent)\}/g

export function expandNotesPattern(pattern: string, args: TaskNotesArgs): string | null {
  const values: Record<string, string | null> = {
    dlRoot: args.config.dlRoot,
    game: args.game,
    task: args.task,
    stem: args.stem ?? args.task,
    worktree: args.worktreePath,
    repoParent: args.worktreePath ? dirname(args.worktreePath) : null
  }
  let missing = false
  const expanded = pattern.replace(PLACEHOLDER, (_match, name: string) => {
    const value = values[name]
    if (!value) {
      missing = true
      return ''
    }
    return value
  })
  return missing ? null : resolve(expanded)
}

export function allowedNotesRoots(args: TaskNotesArgs): string[] {
  const roots = [args.config.dlRoot, args.worktreePath]
  if (args.worktreePath) {
    roots.push(dirname(args.worktreePath))
  }
  return roots.filter((root): root is string => Boolean(root)).map((root) => resolve(root))
}

export function isUnderAllowedRoot(path: string, roots: string[]): boolean {
  const target = resolve(path)
  return roots.some((root) => {
    // path.relative compares case-insensitively on Windows.
    const rel = relative(resolve(root), target)
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  })
}

export function checklistCandidates(args: TaskNotesArgs): string[] {
  const out: string[] = []
  for (const pattern of args.config.checklist.patterns) {
    const path = expandNotesPattern(pattern, args)
    if (path) {
      out.push(path)
    }
  }
  if (args.worktreePath) {
    out.push(resolve(join(args.worktreePath, args.config.checklist.default)))
  }
  return [...new Set(out)]
}

/** Last good text per path, so a file that is briefly locked mid-write keeps its strip. */
const lastGoodText = new Map<string, string>()

export async function readNotesFile(path: string, roots: string[]): Promise<string | null> {
  if (!isUnderAllowedRoot(path, roots)) {
    return null
  }
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size > MAX_NOTES_FILE_BYTES) {
      return null
    }
    const text = (await readFile(path, 'utf8')).replace(/^﻿/, '')
    lastGoodText.set(path, text)
    return text
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      lastGoodText.delete(path)
      return null
    }
    return lastGoodText.get(path) ?? null
  }
}

export async function readTaskChecklist(
  args: TaskNotesArgs
): Promise<{ steps: ChecklistStep[]; path: string } | null> {
  const roots = allowedNotesRoots(args)
  for (const path of checklistCandidates(args)) {
    const text = await readNotesFile(path, roots)
    const steps = text === null ? null : parseBuildChecklist(text)
    if (steps) {
      return { steps, path }
    }
  }
  return null
}

const UNCHECKED_ITEM = /^\s*[-*+] \[ \] (.+)$/

/** Open "- [ ]" items naming the task; any open item counts when the game has one task. */
export function hasOpenDecisionForTask(
  text: string,
  names: string[],
  onlyTaskInGame: boolean
): boolean {
  const wanted = names.map((n) => n.toLowerCase()).filter((n) => n.length > 0)
  return text.split(/\r?\n/).some((line) => {
    const m = UNCHECKED_ITEM.exec(line)
    if (!m) {
      return false
    }
    const item = m[1]!.toLowerCase()
    return onlyTaskInGame || wanted.some((name) => item.includes(name))
  })
}

/** True when a decisions file (config.decisions.patterns) has an open item for the task. */
export async function readOpenDecision(
  args: TaskNotesArgs,
  names: string[],
  onlyTaskInGame: boolean
): Promise<boolean> {
  const roots = allowedNotesRoots(args)
  for (const pattern of args.config.decisions.patterns) {
    const path = expandNotesPattern(pattern, args)
    const text = path ? await readNotesFile(resolve(path), roots) : null
    if (text && hasOpenDecisionForTask(text, names, onlyTaskInGame)) {
      return true
    }
  }
  return false
}

/** An Orca worktree no Herdr task claimed: a card with its checklist file and no sessions. */
export async function readOrcaWorktreeTask(
  config: TaskStagesConfig,
  worktree: TaskStagesWorktreeRef
): Promise<TaskStageTaskSnapshot> {
  // Orca worktrees have no game; patterns that need {game} are skipped.
  const checklist = await readTaskChecklist({
    config,
    game: '',
    task: worktree.name,
    worktreePath: worktree.path
  })
  return {
    key: worktree.id,
    game: '',
    task: worktree.name,
    worktreePath: worktree.path,
    worktreeId: worktree.id,
    source: 'orca',
    sessions: [],
    checklist: checklist?.steps ?? null,
    checklistSource: checklist ? 'file' : null,
    openDecisionForBen: false,
    prMerged: false,
    hostOnline: true
  }
}
