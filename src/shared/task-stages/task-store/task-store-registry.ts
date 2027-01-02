import { asPlainRecord, isPlainRecord } from '../../validation/plain-record'
import { parseBotAvatarOverride } from '../task-stages-bot-avatar-core'
import { normalizeGrokBotId, type TaskStagesBots } from '../task-stages-bots'
import { DEFAULT_BOT_ALIASES } from './task-store-bot-aliases'
import {
  TASK_STORE_SCHEMA_VERSION,
  type StoreIdentity,
  type StoreRegistry,
  type StoreRegistryBot
} from './task-store-types'

/**
 * Task ids and project registries (docs/borca-task-store.md). Each project has its own id prefix,
 * so ids are unique across projects and the prefix alone says which project an id belongs to.
 */

export const DEFAULT_PROJECT_PREFIXES: Readonly<Record<string, string>> = {
  zhy: 'ZHY',
  duricor: 'DUR',
  ditlo: 'DIT',
  whippets: 'WHI'
}

/** Lead bot per project: may act on every task of its project (spec 4.2). */
export const DEFAULT_LEAD_BOTS: Readonly<Record<string, string>> = {
  zhy: 'zhy',
  duricor: 'duricor',
  ditlo: 'ditlo',
  whippets: 'whippets'
}

/**
 * Bot ids of the seeded Bots registry per project (task-stages-bots.ts DEFAULT_BOTS), for code
 * that cannot load that module: the plain Node CLI, whose build cannot load its bundled icons.
 * A test keeps this list equal to DEFAULT_BOTS.
 */
export const DEFAULT_PROJECT_BOT_IDS: Readonly<Record<string, readonly string[]>> = {
  zhy: ['zhy', 'fanqie', 'xiaoyao', 'zhangxin', 'mayou', 'lele', 'jinbaolai', 'vision'],
  duricor: [
    'duricor',
    '78de0b09-f5e2-41a2-9e43-a5413ae7ac77',
    'dc4cbd99-dc2c-4768-8a5c-9c7283029de0'
  ],
  ditlo: ['ditlo'],
  whippets: ['whippets']
}

const PROJECT_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/
const PREFIX = /^[A-Z][A-Z0-9]{1,9}$/
const BOT_ID = /^[a-z0-9][a-z0-9_.-]{0,63}$/
const TASK_ID = /^([A-Za-z][A-Za-z0-9]{1,9})-(\d{1,7})$/

export function isStoreProjectId(value: unknown): value is string {
  return typeof value === 'string' && PROJECT_ID.test(value)
}

/** A task id prefix: 2–10 upper-case letters or digits, starting with a letter ("PAR"). */
export function isStorePrefix(value: unknown): value is string {
  return typeof value === 'string' && PREFIX.test(value)
}

export function isStoreBotId(value: unknown): value is string {
  return typeof value === 'string' && BOT_ID.test(value)
}

/** "zhy-241" → { prefix: "ZHY", number: 241, id: "ZHY-241" }; null if it is not an id. */
export function parseTaskId(value: unknown): { prefix: string; number: number; id: string } | null {
  if (typeof value !== 'string') {
    return null
  }
  const match = TASK_ID.exec(value.trim())
  if (!match) {
    return null
  }
  const prefix = match[1]!.toUpperCase()
  const number = Number(match[2])
  return { prefix, number, id: `${prefix}-${number}` }
}

export function formatTaskId(prefix: string, number: number): string {
  return `${prefix}-${number}`
}

function text(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.trim() !== '' && value.length <= max
    ? value.trim()
    : null
}

/**
 * A fresh registry for one project, seeded from the Bots view registry (task-stages.json "bots"
 * plus the seeded defaults). Only that project's bots are included. Null for a project without a
 * usable id prefix or without bots.
 */
export function seedStoreRegistry(bots: TaskStagesBots, projectId: string): StoreRegistry | null {
  const project = bots.projects.find((p) => p.id === projectId)
  if (!project || !isStoreProjectId(project.id)) {
    return null
  }
  const prefix =
    project.prefix ?? DEFAULT_PROJECT_PREFIXES[project.id] ?? project.id.slice(0, 3).toUpperCase()
  if (!PREFIX.test(prefix)) {
    return null
  }
  const members: StoreRegistryBot[] = bots.bots
    .filter((b) => b.project === project.id && isStoreBotId(b.id))
    .map((b) => ({
      id: b.id,
      name: b.name,
      spaces: b.spaces.map((s) => ({ machine: s.machine, space: s.space })),
      ...(b.herdrPrefix ? { herdrPrefix: b.herdrPrefix } : {}),
      ...(DEFAULT_BOT_ALIASES[b.id] ? { aliases: [...DEFAULT_BOT_ALIASES[b.id]!] } : {}),
      ...(b.avatar ? { avatar: { ...b.avatar } } : {}),
      ...(b.grokBotId ? { grokBotId: b.grokBotId } : {})
    }))
  if (members.length === 0) {
    return null
  }
  const preferredLead = project.leadBot ?? DEFAULT_LEAD_BOTS[project.id]
  const leadBot = members.some((b) => b.id === preferredLead) ? preferredLead! : members[0]!.id
  return {
    schemaVersion: TASK_STORE_SCHEMA_VERSION,
    project: { id: project.id, name: project.name, prefix, leadBot },
    bots: members
  }
}

/** Validates a registry.json read from disk; null if it is unusable (the project stays offline). */
export function parseStoreRegistry(value: unknown, projectId: string): StoreRegistry | null {
  const raw = asPlainRecord(value)
  const project = asPlainRecord(raw?.project)
  if (!raw || !project || project.id !== projectId) {
    return null
  }
  const prefix = text(project.prefix, 10)
  const leadBot = text(project.leadBot, 64)
  if (!prefix || !PREFIX.test(prefix) || !leadBot) {
    return null
  }
  const bots: StoreRegistryBot[] = []
  for (const entry of Array.isArray(raw.bots) ? raw.bots : []) {
    if (!isPlainRecord(entry) || !isStoreBotId(entry.id)) {
      continue
    }
    const b = entry
    if (!isStoreBotId(b.id)) {
      continue
    }
    const spaces = (Array.isArray(b.spaces) ? b.spaces : []).flatMap((s: unknown) => {
      const sp = asPlainRecord(s)
      const machine = text(sp?.machine, 64)
      const space = text(sp?.space, 128)
      return machine && space ? [{ machine: machine.toLowerCase(), space }] : []
    })
    const avatar = parseBotAvatarOverride(b.avatar)
    const grokBotId = normalizeGrokBotId(b.grokBotId)
    bots.push({
      id: b.id,
      name: text(b.name, 200) ?? b.id,
      spaces,
      ...(avatar ? { avatar } : {}),
      ...(grokBotId ? { grokBotId } : {}),
      ...(text(b.herdrPrefix, 64) ? { herdrPrefix: text(b.herdrPrefix, 64)! } : {}),
      ...(Array.isArray(b.aliases)
        ? {
            aliases: b.aliases
              .flatMap((a: unknown) => (text(a, 60) ? [text(a, 60)!] : []))
              .slice(0, 20)
          }
        : {})
    })
  }
  if (!bots.some((b) => b.id === leadBot)) {
    return null
  }
  return {
    schemaVersion: typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 1,
    project: {
      id: projectId,
      name: text(project.name, 200) ?? projectId,
      prefix,
      leadBot
    },
    bots
  }
}

export function registryHasBot(registry: StoreRegistry, bot: string): boolean {
  return registry.bots.some((b) => b.id === bot)
}

/** The bot of this project whose Herdr spaces list machine + space (case-insensitive space). */
export function registryBotForSpace(
  registry: StoreRegistry,
  machine: string,
  space: string
): StoreRegistryBot | null {
  const m = machine.toLowerCase()
  const s = space.toLowerCase()
  return (
    registry.bots.find((b) =>
      b.spaces.some((x) => x.machine.toLowerCase() === m && x.space.toLowerCase() === s)
    ) ?? null
  )
}

/** The identity a bot token carries: its project, and whether it is that project's lead bot. */
export function botIdentity(registry: StoreRegistry, bot: string): StoreIdentity | null {
  if (!registryHasBot(registry, bot)) {
    return null
  }
  return {
    kind: 'bot',
    bot,
    project: registry.project.id,
    lead: registry.project.leadBot === bot
  }
}
