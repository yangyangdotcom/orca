import type { TaskRole } from './task-stages-types'

export type RoleSuffixes = { plan: string[]; review: string[]; build: string[] }
export const DEFAULT_ROLE_SUFFIXES: RoleSuffixes = {
  plan: ['-plan', '-planner'],
  review: ['-review'],
  build: ['-client', '-server', '-align', '-parity']
}
export type HerdrTabInput = { space: string; tab: string; terminal: string }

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
    const pinned = pins[`${t.space}/${t.tab}`]
    const stem = taskStemOfTabName(t.tab, suffixes)
    // Game-level tabs ("lele-client") are attached after grouping, once the game's tasks are known.
    const target = pinned ?? `${t.space}/${stem}`
    const bucket = !pinned && stem.toLowerCase() === t.space.toLowerCase() ? gameLevel : groups
    const list = bucket.get(target) ?? []
    list.push(t)
    bucket.set(target, list)
  }
  for (const [key, list] of gameLevel) {
    const space = key.slice(0, key.indexOf('/'))
    const tasksInSpace = [...groups.keys()].filter((k) => k.startsWith(`${space}/`) && k !== key)
    const target = tasksInSpace.length === 1 ? tasksInSpace[0]! : key
    groups.set(target, [...(groups.get(target) ?? []), ...list])
  }
  return groups
}
