import {
  DEFAULT_BOTS_CONFIG,
  resolveTaskStagesBots,
  type TaskStagesBots
} from '../task-stages-bots'
import { emptyProjectFile, type ProjectState } from './task-store-mutations'
import { seedStoreRegistry } from './task-store-registry'
import type { StoreIdentity, StoreRegistry } from './task-store-types'

/** Test fixtures only: the seeded bot registry and made-up tasks, never real task data. */

export const FIXTURE_NOW = Date.UTC(2027, 0, 2, 3, 4, 5)
export const FIXTURE_PROJECTS = ['zhy', 'duricor', 'ditlo', 'whippets'] as const

export function fixtureBots(): TaskStagesBots {
  return resolveTaskStagesBots(DEFAULT_BOTS_CONFIG, 'DESKTOP-DR4BFHS')
}

export function fixtureRegistry(project: string): StoreRegistry {
  const registry = seedStoreRegistry(fixtureBots(), project)
  if (!registry) {
    throw new Error(`no fixture registry for ${project}`)
  }
  return registry
}

export function fixtureState(project: string): ProjectState {
  return { registry: fixtureRegistry(project), file: emptyProjectFile(project) }
}

export const ADMIN: StoreIdentity = { kind: 'admin' }

export function botOf(project: string, bot: string, lead = false): StoreIdentity {
  return { kind: 'bot', bot, project, lead }
}
