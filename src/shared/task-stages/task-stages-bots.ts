/**
 * Borca Bots view (docs/borca-bots-view.md): which Grok bot owns which Herdr space.
 *
 * The registry is explicit and keyed by Herdr machine + space name, so a space with the same name
 * on another machine never joins a bot by accident. Defaults are seeded here; task-stages.json
 * "bots" replaces or adds entries by id. Display-only: nothing here launches, sends or moves.
 */

import { parseBotAvatarOverride, type BotAvatarOverride } from './task-stages-bot-avatar-core'

export type BotSpace = { machine: string; space: string }

export type BotProject = {
  id: string
  name: string
  /** Task store id prefix ("PAR"); seeds a new project's registry.json (docs/borca-task-store.md). */
  prefix?: string
  /** The project's lead bot in a new registry.json; default the first bot listed. */
  leadBot?: string
}

export type BotDefinition = {
  id: string
  name: string
  project: string
  spaces: BotSpace[]
  /** Tab-name prefix the ping relay routes by; also picks among bots sharing one space. */
  herdrPrefix?: string
  /** Lane avatar overrides (initials, #hex colour, icon); see task-stages-bot-avatar.ts. */
  avatar?: BotAvatarOverride
  /** The bot's Grok Bot id (a UUID), when its `id` is a slug. Metadata; Borca never calls Grok. */
  grokBotId?: string
}

/** The parsed "bots" block of task-stages.json, merged with the seeded defaults. */
export type TaskStagesBotsConfig = {
  /** Herdr name of this computer from config; null = infer from the host name. */
  localMachine: string | null
  projects: BotProject[]
  bots: BotDefinition[]
  /** Bot ids the config drops (`{ "id": …, "remove": true }`): never added back from the store. */
  removed?: string[]
  /** Add the task store's projects and bots (registry.json) to the board; default true. */
  fromStore?: boolean
}

export type LocalMachineSource = 'config' | 'hostname' | 'unknown'

/** What main puts in the snapshot: the registry plus this computer's Herdr machine name. */
export type TaskStagesBots = {
  localMachine: string | null
  localMachineSource: LocalMachineSource
  projects: BotProject[]
  bots: BotDefinition[]
  /** See TaskStagesBotsConfig. */
  removed?: string[]
  fromStore?: boolean
}

export const DEFAULT_BOT_PROJECTS: readonly BotProject[] = [
  { id: 'zhy', name: 'zhy' },
  { id: 'duricor', name: 'Duricor' },
  { id: 'ditlo', name: 'Ditlo' },
  { id: 'whippets', name: 'Whippets' }
]

const space = (machine: string, name: string): BotSpace => ({ machine, space: name })

/** Grok bot ids of the Duricor sub-bots (their real ids, not slugs). */
export const DURICOR_WPT_5G_BOT_ID = '78de0b09-f5e2-41a2-9e43-a5413ae7ac77'
export const DURICOR_EMC_TOOL_BOT_ID = 'dc4cbd99-dc2c-4768-8a5c-9c7283029de0'

/**
 * Seeded mapping, 1 Jan 2027 (Ben's approved defaults). The laptop (DESKTOP-LRKEDIB, the work PC)
 * and desktop "User" are deliberately unmapped: their cards go to Unassigned.
 */
export const DEFAULT_BOTS: readonly BotDefinition[] = [
  {
    id: 'zhy',
    name: '@zhy',
    project: 'zhy',
    spaces: [
      space('mac-mini', 'cloud_poker_ai'),
      space('mac-mini', 'queji'),
      space('mac-mini', 'PokerAssistorService'),
      space('desktop', 'zhy'),
      space('mac-mini', 'zhy')
    ],
    herdrPrefix: 'zhy'
  },
  {
    id: 'fanqie',
    name: '@zhy Fanqie',
    project: 'zhy',
    spaces: [space('desktop', 'fanqie')],
    herdrPrefix: 'fanqie'
  },
  {
    id: 'xiaoyao',
    name: '@zhy Xiaoyao',
    project: 'zhy',
    spaces: [space('desktop', 'xiaoyao')],
    herdrPrefix: 'xiaoyao'
  },
  {
    id: 'zhangxin',
    name: '@zhy Zhangxin',
    project: 'zhy',
    spaces: [space('desktop', 'zhangxin')],
    herdrPrefix: 'zhangxin'
  },
  {
    id: 'mayou',
    name: '@zhy Mayou',
    project: 'zhy',
    spaces: [space('desktop', 'mayou')],
    herdrPrefix: 'mayou'
  },
  {
    id: 'lele',
    name: '@zhy Lele',
    project: 'zhy',
    spaces: [space('desktop', 'lele')],
    herdrPrefix: 'lele'
  },
  {
    id: 'jinbaolai',
    name: '@jinbaolai',
    project: 'zhy',
    spaces: [space('desktop', 'jinbaolai')],
    herdrPrefix: 'jinbaolai'
  },
  {
    id: 'vision',
    name: '@zhy Vision',
    project: 'zhy',
    spaces: [space('mac-mini', 'majsoul')],
    herdrPrefix: 'majsoul'
  },
  {
    id: 'duricor',
    name: '@Duricor',
    project: 'duricor',
    spaces: [space('macbook', 'duricor')],
    herdrPrefix: 'duricor'
  },
  // Duricor sub-bots from Ben's Grok sidebar (1 Jan 2027). No spaces yet: their lanes show
  // "No task" until their Herdr spaces are mapped. MacBook duricor stays with @Duricor.
  {
    id: DURICOR_WPT_5G_BOT_ID,
    name: '@Duricor WPT & 5G',
    project: 'duricor',
    spaces: []
  },
  {
    id: DURICOR_EMC_TOOL_BOT_ID,
    name: '@Duricor EMC Tool',
    project: 'duricor',
    spaces: []
  },
  {
    id: 'ditlo',
    name: '@Ditlo',
    project: 'ditlo',
    spaces: [space('macbook', 'ditlo')],
    herdrPrefix: 'ditlo'
  },
  {
    id: 'whippets',
    name: '@Whippets',
    project: 'whippets',
    spaces: [space('macbook', 'whippets')],
    herdrPrefix: 'whippets'
  }
]

export const DEFAULT_BOTS_CONFIG: TaskStagesBotsConfig = {
  localMachine: null,
  projects: [...DEFAULT_BOT_PROJECTS],
  bots: [...DEFAULT_BOTS]
}

const MAX_ID = 64
const MAX_NAME = 120
const MAX_MACHINE = 64
const MAX_SPACE = 256
const MAX_ENTRIES = 200
const ID = /^[a-z0-9][a-z0-9_.-]*$/i
const MACHINE = /^[a-z0-9][a-z0-9_.-]*$/i
/** Same rule as the task store's prefixes (task-store-registry.ts). */
const PREFIX = /^[A-Z][A-Z0-9]{1,9}$/
const GROK_BOT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A Grok Bot id (UUID), lower-cased; anything else → null. */
export function normalizeGrokBotId(value: unknown): string | null {
  const v = text(value, 36)
  return v && GROK_BOT_ID.test(v) ? v.toLowerCase() : null
}

type Raw = Record<string, unknown>

function asRecord(value: unknown): Raw | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : null
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed !== '' && trimmed.length <= max ? trimmed : null
}

function parseId(value: unknown): string | null {
  const id = text(value, MAX_ID)
  return id && ID.test(id) ? id.toLowerCase() : null
}

export function normalizeMachineName(value: unknown): string | null {
  const name = text(value, MAX_MACHINE)
  return name && MACHINE.test(name) ? name.toLowerCase() : null
}

/** "desktop/mayou" or { machine: "desktop", space: "mayou" }; anything else is dropped. */
function parseSpace(value: unknown): BotSpace | null {
  if (typeof value === 'string') {
    const slash = value.indexOf('/')
    if (slash <= 0) {
      return null
    }
    const machine = normalizeMachineName(value.slice(0, slash))
    const name = text(value.slice(slash + 1), MAX_SPACE)
    return machine && name && !name.includes('/') ? { machine, space: name } : null
  }
  const raw = asRecord(value)
  const machine = normalizeMachineName(raw?.machine)
  const name = text(raw?.space, MAX_SPACE)
  return machine && name && !name.includes('/') ? { machine, space: name } : null
}

function parseProjects(value: unknown): BotProject[] {
  if (!Array.isArray(value)) {
    return []
  }
  const out: BotProject[] = []
  for (const entry of value.slice(0, MAX_ENTRIES)) {
    const raw = asRecord(entry)
    const id = parseId(raw?.id)
    if (!raw || !id) {
      continue
    }
    const prefix = text(raw.prefix, 10)
    const leadBot = parseId(raw.leadBot)
    out.push({
      id,
      name: text(raw.name, MAX_NAME) ?? id,
      ...(prefix && PREFIX.test(prefix) ? { prefix } : {}),
      ...(leadBot ? { leadBot } : {})
    })
  }
  return out
}

type BotEntry = { remove: true; id: string } | { remove: false; bot: BotDefinition }

function parseBot(value: unknown, projects: ReadonlySet<string>): BotEntry | null {
  const raw = asRecord(value)
  const id = parseId(raw?.id)
  if (!raw || !id) {
    return null
  }
  if (raw.remove === true) {
    return { remove: true, id }
  }
  const project = parseId(raw.project)
  if (!project || !projects.has(project) || !Array.isArray(raw.spaces)) {
    return null
  }
  const spaces: BotSpace[] = []
  for (const entry of raw.spaces.slice(0, MAX_ENTRIES)) {
    const parsed = parseSpace(entry)
    if (parsed && !spaces.some((s) => sameSpace(s, parsed.machine, parsed.space))) {
      spaces.push(parsed)
    }
  }
  const herdrPrefix = text(raw.herdrPrefix, MAX_SPACE)
  const avatar = parseBotAvatarOverride(raw.avatar)
  const grokBotId = normalizeGrokBotId(raw.grokBotId)
  return {
    remove: false,
    bot: {
      id,
      name: text(raw.name, MAX_NAME) ?? id,
      project,
      spaces,
      ...(herdrPrefix ? { herdrPrefix } : {}),
      ...(avatar ? { avatar } : {}),
      ...(grokBotId ? { grokBotId } : {})
    }
  }
}

function mergeById<T extends { id: string }>(base: readonly T[], extra: readonly T[]): T[] {
  const out = [...base]
  for (const item of extra) {
    const at = out.findIndex((x) => x.id === item.id)
    if (at === -1) {
      out.push(item)
    } else {
      out[at] = item
    }
  }
  return out
}

/**
 * task-stages.json "bots". Merge rules: a project or bot with the id of a seeded one replaces it
 * (a bot entry replaces the whole bot, spaces included); new ids are added after the defaults;
 * { "id": "...", "remove": true } drops a bot; "replaceDefaults": true starts from nothing.
 * Invalid entries are ignored one by one; a missing or broken block gives the defaults.
 */
export function parseBotsConfig(value: unknown): TaskStagesBotsConfig {
  const raw = asRecord(value)
  if (!raw) {
    return DEFAULT_BOTS_CONFIG
  }
  const replace = raw.replaceDefaults === true
  const projects = mergeById(replace ? [] : DEFAULT_BOT_PROJECTS, parseProjects(raw.projects))
  const projectIds = new Set(projects.map((p) => p.id))
  let bots: BotDefinition[] = replace ? [] : DEFAULT_BOTS.filter((b) => projectIds.has(b.project))
  const removed: string[] = []
  const list = Array.isArray(raw.list) ? raw.list.slice(0, MAX_ENTRIES) : []
  for (const entry of list) {
    const parsed = parseBot(entry, projectIds)
    if (!parsed) {
      continue
    }
    if (parsed.remove) {
      removed.push(parsed.id)
    }
    bots = parsed.remove ? bots.filter((b) => b.id !== parsed.id) : mergeById(bots, [parsed.bot])
  }
  return {
    localMachine: normalizeMachineName(raw.localMachine),
    projects,
    bots,
    ...(removed.length > 0 ? { removed } : {}),
    ...(raw.fromStore === false ? { fromStore: false } : {})
  }
}

/**
 * This computer's Herdr machine name from its host name (case-insensitive, ".local" ignored):
 * DESKTOP-DR4BFHS → desktop, *MacBook* → macbook, *Mac-mini* / *Macmini* / MAC02* → mac-mini,
 * DESKTOP-LRKEDIB → laptop. Anything else: null (unknown).
 */
export function herdrMachineOfHostname(hostname: string | null | undefined): string | null {
  if (typeof hostname !== 'string') {
    return null
  }
  const name = hostname
    .trim()
    .toLowerCase()
    .replace(/\.local$/, '')
  if (name === '') {
    return null
  }
  if (name === 'desktop-dr4bfhs') {
    return 'desktop'
  }
  if (name === 'desktop-lrkedib') {
    return 'laptop'
  }
  if (name.includes('macbook')) {
    return 'macbook'
  }
  if (/mac-?mini/.test(name) || name.startsWith('mac02')) {
    return 'mac-mini'
  }
  return null
}

/** The snapshot's bots block: config localMachine wins, then the host name, else unknown. */
export function resolveTaskStagesBots(
  config: TaskStagesBotsConfig,
  hostname: string | null | undefined
): TaskStagesBots {
  const inferred = config.localMachine ? null : herdrMachineOfHostname(hostname)
  const localMachine = config.localMachine ?? inferred
  return {
    localMachine,
    localMachineSource: config.localMachine ? 'config' : inferred ? 'hostname' : 'unknown',
    projects: config.projects,
    bots: config.bots,
    ...(config.removed ? { removed: config.removed } : {}),
    ...(config.fromStore === false ? { fromStore: false } : {})
  }
}

function sameSpace(s: BotSpace, machine: string, spaceName: string): boolean {
  return s.machine === machine && s.space.toLowerCase() === spaceName.toLowerCase()
}

function pickByPrefix(candidates: readonly BotDefinition[], stem: string): BotDefinition {
  const lower = stem.toLowerCase()
  const hit = candidates.find((b) => b.herdrPrefix && lower.startsWith(b.herdrPrefix.toLowerCase()))
  return hit ?? candidates[0]!
}

/**
 * The bot owning a Herdr task, or null (Unassigned).
 * - machine set: the bot listing exactly that machine + space (case-insensitive).
 * - machine null/empty = this computer: use bots.localMachine; when that is unknown, match by
 *   space name only if exactly one bot lists a space with that name on any machine.
 * Several bots on one machine + space: the one whose herdrPrefix starts the task stem, else the
 * first listed.
 */
export function botForHerdrSpace(
  bots: Pick<TaskStagesBots, 'bots' | 'localMachine'>,
  machine: string | null | undefined,
  spaceName: string,
  stem = ''
): BotDefinition | null {
  if (spaceName.trim() === '') {
    return null
  }
  const explicit = normalizeMachineName(machine)
  const target = explicit ?? bots.localMachine
  if (target) {
    const candidates = bots.bots.filter((b) =>
      b.spaces.some((s) => sameSpace(s, target, spaceName))
    )
    return candidates.length === 0 ? null : pickByPrefix(candidates, stem)
  }
  const lower = spaceName.toLowerCase()
  const byName = bots.bots.filter((b) => b.spaces.some((s) => s.space.toLowerCase() === lower))
  return byName.length === 1 ? byName[0]! : null
}
