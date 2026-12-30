import type { TaskRole } from './task-stages-types'

export type RoleSuffixes = { plan: string[]; review: string[]; build: string[] }
export const DEFAULT_ROLE_SUFFIXES: RoleSuffixes = {
  plan: ['-plan', '-planner'],
  review: ['-review'],
  build: ['-client', '-server', '-align', '-parity']
}
export type HerdrTabInput = {
  space: string
  tab: string
  terminal: string
  /** Herdr machine of the space; null/undefined = this computer. */
  machine?: string | null
}

/**
 * Task group key scheme (also the key of TaskStageTaskSnapshot, taskWorktrees and overrides):
 *   this computer:  "<space>/<stem>"            (unchanged from before machines existed)
 *   other machine:  "<machine>:<space>/<stem>"  e.g. "mac-mini:cloud_poker_ai/lele-ui"
 * so the same space name on two machines never collides. Always parse with parseTaskGroupKey.
 * Pins stay "<space>/<tab>" for this computer; remote tabs look up "<machine>:<space>/<tab>" first,
 * then fall back to "<space>/<tab>". A pin's value is used as the group key as written.
 */
export function taskGroupKey(
  machine: string | null | undefined,
  space: string,
  stem: string
): string {
  return `${machine ? `${machine}:` : ''}${space}/${stem}`
}

export function parseTaskGroupKey(key: string): {
  machine: string | null
  game: string
  stem: string
} {
  const slash = key.indexOf('/')
  const head = slash === -1 ? key : key.slice(0, slash)
  const colon = head.indexOf(':')
  const machine = colon > 0 ? head.slice(0, colon) : null
  return {
    machine,
    game: colon > 0 ? head.slice(colon + 1) : head,
    stem: slash === -1 ? '' : key.slice(slash + 1)
  }
}

function endsWithAny(name: string, suffixes: readonly string[]): string | null {
  const lower = name.toLowerCase()
  // Longest first so "-planner" is not read as "-plan" + "ner".
  const sorted = [...suffixes].sort((a, b) => b.length - a.length)
  return sorted.find((s) => s.length > 0 && lower.endsWith(s.toLowerCase())) ?? null
}

export function roleOfTabName(name: string, suffixes = DEFAULT_ROLE_SUFFIXES): TaskRole {
  if (endsWithAny(name, suffixes.plan)) {
    return 'plan'
  }
  if (endsWithAny(name, suffixes.review)) {
    return 'review'
  }
  return 'build'
}

export function taskStemOfTabName(name: string, suffixes = DEFAULT_ROLE_SUFFIXES): string {
  const hit =
    endsWithAny(name, suffixes.plan) ??
    endsWithAny(name, suffixes.review) ??
    endsWithAny(name, suffixes.build)
  return hit && hit.length < name.length ? name.slice(0, name.length - hit.length) : name
}

function isIgnorableTab(tab: string, space: string): boolean {
  const name = tab.trim().toLowerCase()
  return name === '' || /^\d+$/.test(name) || name === space.trim().toLowerCase()
}

export function groupHerdrTabsIntoTasks(
  tabs: HerdrTabInput[],
  pins: Record<string, string> = {},
  suffixes = DEFAULT_ROLE_SUFFIXES
): Map<string, HerdrTabInput[]> {
  const groups = new Map<string, HerdrTabInput[]>()
  const gameLevel = new Map<string, HerdrTabInput[]>()
  for (const t of tabs) {
    if (isIgnorableTab(t.tab, t.space)) {
      continue
    }
    const pinned = pins[taskGroupKey(t.machine, t.space, t.tab)] ?? pins[`${t.space}/${t.tab}`]
    const stem = taskStemOfTabName(t.tab, suffixes)
    // Game-level tabs ("lele-client") are attached after grouping, once the game's tasks are known.
    const target = pinned ?? taskGroupKey(t.machine, t.space, stem)
    const bucket = !pinned && stem.toLowerCase() === t.space.toLowerCase() ? gameLevel : groups
    const list = bucket.get(target) ?? []
    list.push(t)
    bucket.set(target, list)
  }
  for (const [key, list] of gameLevel) {
    const prefix = key.slice(0, key.indexOf('/') + 1)
    const tasksInSpace = [...groups.keys()].filter((k) => k.startsWith(prefix) && k !== key)
    const target = tasksInSpace.length === 1 ? tasksInSpace[0]! : key
    groups.set(target, [...(groups.get(target) ?? []), ...list])
  }
  return groups
}
