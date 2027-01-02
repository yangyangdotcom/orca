import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import {
  botInitials,
  freeAvatarColor,
  normalizeAvatarColor,
  normalizeAvatarInitials,
  type BotAvatarOverride
} from '#shared/task-stages/task-stages-bot-avatar-core'
import {
  DEFAULT_BOTS,
  normalizeGrokBotId,
  normalizeMachineName
} from '#shared/task-stages/task-stages-bots'
import {
  DEFAULT_PROJECT_PREFIXES,
  isStoreBotId,
  isStorePrefix,
  isStoreProjectId
} from '#shared/task-stages/task-store/task-store-registry'
import {
  TASK_STORE_SCHEMA_VERSION,
  type StoreRegistry,
  type StoreRegistryBot
} from '#shared/task-stages/task-store/task-store-types'
import { EXIT, TaskCliError } from './borca-task-client'
import {
  avatarImage,
  centralConfig,
  readToken,
  refuseSatelliteStore,
  storeRegistries,
  writeJsonAtomic,
  writeToken
} from './borca-admin-store-files'

/**
 * `orca borca-task admin add-bot` (docs/borca-task-store.md, "Adding a bot"): one command on the
 * central store's machine (DR4BFHS) registers a new bot, and its project when new, with no code
 * change:
 * - <store>/projects/<project>/registry.json: created for a new project (id prefix, lead bot),
 *   or the bot is added to (or updated in) the existing one;
 * - <store>/tokens/bots/<bot>.token: minted when missing (256 random bits, 0600);
 * - the bot's avatar (initials, a colour no other bot shows, or a checked PNG) in its registry
 *   entry, which the boards read.
 * A running Borca picks all of it up on its next config reload (within pollSeconds): the store
 * loads the project or re-reads the registry, the token works, and the project and lane appear on
 * both boards (task-store-roster.ts). No restart.
 *
 * What stays with Ben, per machine, is printed as ready-to-merge task-stages.json snippets: the
 * satellite's projects on DR4BFHS, and the session policy, Claude account and backend on the
 * machine where the bot runs. Borca's files are written atomically; a token is never printed.
 */

export const ADMIN_USAGE = `Usage: orca borca-task admin add-bot --bot <id> --name <name> --project <project>
        --machine <machine> --account <claude account> [--prefix <ABC>] [options]

Registers a bot (and its project, when new) in this machine's central task store, mints its
token and prints the task-stages.json snippets for DR4BFHS and the bot's machine.

  --bot <id>              bot id (letters, digits, _ . -), stored lower-case
  --name <name>           display name, e.g. "@Paratant"
  --project <id>          project id; created when new
  --prefix <ABC>          task id prefix (2-10 upper-case letters/digits); required for a new project
  --project-name <name>   display name of a new project (default: the name without "@")
  --machine <m>           Herdr/Borca machine the bot runs on (desktop, macbook, mac-mini, ...)
  --account <key>         claudeAccounts key its sessions use on that machine
  --roots <dir>           session folder root on that machine (repeatable; "name*" allowed)
  --grokbot-id <uuid>     the bot's Grok Bot id (metadata)
  --avatar <png|name>     a PNG file (<= 96 KB), a bundled icon name, or "none"
  --initials <AB>         1-3 letters or digits for the initials badge
  --color <#rrggbb>       badge colour (default: a palette colour no other bot shows)
  --space <machine/space> Herdr space of the bot (repeatable; default <machine>/<bot>)
  --herdr-prefix <p>      Herdr tab prefix (default the bot id)
  --lead                  make it the project's lead bot (a new project's first bot always is)
  --models <a,b>          session models (default opus,fable)
  --central-machine <m>   the central store's machine (default desktop)
  --token-file <path>     where the bot's machine keeps the token (printed; default ~/.borca/<bot>.token)
  --token-dir <dir>       also write a copy of the token to <dir>/<bot>.token (0600)
  --config <file>         DR4BFHS task-stages.json to read current satellites from (read only;
                          default <store>/../task-stages.json)
  --store-dir <dir>       the store folder (alias --data-dir; default the active profile's)
  --json                  print the result as JSON
`

const ACCOUNT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/
const MAX_NAME = 120

export type AddBotOptions = {
  bot?: string
  name?: string
  project?: string
  prefix?: string
  projectName?: string
  machine?: string
  account?: string
  roots: string[]
  grokBotId?: string
  avatar?: string
  initials?: string
  color?: string
  spaces: string[]
  herdrPrefix?: string
  lead: boolean
  models?: string
  centralMachine?: string
  tokenFile?: string
  tokenDir?: string
  config?: string
}

export type AddBotResult = {
  bot: string
  name: string
  project: string
  prefix: string
  projectCreated: boolean
  botAdded: boolean
  lead: boolean
  machine: string
  account: string
  storeDir: string
  registryPath: string
  tokenPath: string
  tokenCreated: boolean
  tokenCopy: string | null
  tokenOnMachine: string
  avatar: { initials: string; color: string; image: string | null }
  config: {
    central: { machine: string; snippet: Record<string, unknown>; note: string }
    machine: { machine: string; snippet: Record<string, unknown>; note: string }
  }
  restart: false
}

const usage = (message: string): TaskCliError =>
  new TaskCliError(EXIT.usage, `${message}\n\n${ADMIN_USAGE}`)

function required(value: string | undefined, flag: string): string {
  const v = value?.trim()
  if (!v) {
    throw usage(`pass --${flag}`)
  }
  return v
}

function parseSpace(value: string): { machine: string; space: string } {
  const slash = value.indexOf('/')
  const machine = slash > 0 ? normalizeMachineName(value.slice(0, slash)) : null
  const space = slash > 0 ? value.slice(slash + 1).trim() : ''
  if (!machine || !space || space.includes('/') || space.length > 256) {
    throw usage(`--space must look like <machine>/<space>, not ${value.slice(0, 80)}`)
  }
  return { machine, space }
}

export function addBot(options: AddBotOptions, storeDir: string, cwd: string): AddBotResult {
  const bot = required(options.bot, 'bot').toLowerCase()
  if (!isStoreBotId(bot)) {
    throw usage(
      `--bot ${String(bot).slice(0, 64)} is not a valid id (lower-case letters, digits, _ . -; up to 64)`
    )
  }
  const name = required(options.name, 'name')
  if (name.length > MAX_NAME || /[\r\n]/.test(name)) {
    throw usage(`--name must be one line of at most ${MAX_NAME} characters`)
  }
  const project = required(options.project, 'project').toLowerCase()
  if (!isStoreProjectId(project)) {
    throw usage(
      `--project ${String(project).slice(0, 32)} is not a valid id (lower-case letters, digits, _ -; up to 32)`
    )
  }
  const machine = normalizeMachineName(required(options.machine, 'machine'))
  if (!machine) {
    throw usage('--machine must be a machine name such as desktop, macbook or mac-mini')
  }
  const account = required(options.account, 'account')
  if (!ACCOUNT.test(account)) {
    throw usage('--account must be a claudeAccounts key (letters, digits, . _ -)')
  }
  const centralMachine = normalizeMachineName(options.centralMachine ?? 'desktop')
  if (!centralMachine) {
    throw usage('--central-machine must be a machine name')
  }
  const grokBotId = options.grokBotId === undefined ? null : normalizeGrokBotId(options.grokBotId)
  if (options.grokBotId !== undefined && !grokBotId) {
    throw usage('--grokbot-id must be a Grok Bot id (a UUID)')
  }
  const initials = options.initials === undefined ? null : normalizeAvatarInitials(options.initials)
  if (options.initials !== undefined && !initials) {
    throw usage('--initials must be 1-3 letters or digits')
  }
  const color = options.color === undefined ? null : normalizeAvatarColor(options.color)
  if (options.color !== undefined && !color) {
    throw usage('--color must be #rgb or #rrggbb')
  }
  const models = (options.models ?? 'opus,fable')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean)
  if (models.length === 0 || !models.every((m) => MODEL.test(m))) {
    throw usage('--models must be a comma-separated list such as opus,fable')
  }
  const roots = options.roots.flatMap((r) =>
    r
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
  )
  if (roots.some((r) => !(isAbsolute(r) || /^[A-Za-z]:[\\/]/.test(r) || r.startsWith('~/')))) {
    throw usage('--roots must be absolute folders on that machine (or ~/…)')
  }
  const spaces =
    options.spaces.length > 0 ? options.spaces.map(parseSpace) : [{ machine, space: bot }]
  const herdrPrefix = (options.herdrPrefix ?? bot).trim()
  if (!herdrPrefix || herdrPrefix.length > 64 || /\s/.test(herdrPrefix)) {
    throw usage('--herdr-prefix must be one word')
  }
  const image = avatarImage(options.avatar, cwd)

  if (!existsSync(storeDir)) {
    throw new TaskCliError(
      EXIT.usage,
      `no task store at ${storeDir}: start Borca with "taskStore": { "enabled": true } on this machine first, or pass --store-dir`
    )
  }
  refuseSatelliteStore(storeDir)
  const configPath = options.config
    ? isAbsolute(options.config)
      ? options.config
      : resolve(cwd, options.config)
    : join(storeDir, '..', 'task-stages.json')
  const central = centralConfig(existsSync(configPath) ? configPath : null)

  const registries = storeRegistries(storeDir)
  const current = registries.find((r) => r.project.id === project) ?? null
  // Bot ids are unique across projects (one token per id): the store, the seeded bots, the config.
  const elsewhere =
    registries.find((r) => r.project.id !== project && r.bots.some((b) => b.id === bot))?.project
      .id ??
    DEFAULT_BOTS.find((b) => b.id === bot && b.project !== project)?.project ??
    [...central.botIds]
      .find((k) => k.endsWith(`/${bot}`) && !k.startsWith(`${project}/`))
      ?.split('/')[0]
  if (elsewhere) {
    throw new TaskCliError(
      EXIT.conflict,
      `bot ${bot} already belongs to project ${elsewhere}`,
      'key-conflict'
    )
  }
  const prefix = current?.project.prefix ?? options.prefix?.trim().toUpperCase()
  if (!prefix) {
    throw usage(`project ${project} is new: pass --prefix (for example --prefix PAR)`)
  }
  if (!isStorePrefix(prefix)) {
    throw usage('--prefix must be 2-10 upper-case letters or digits, starting with a letter')
  }
  if (current && options.prefix && options.prefix.trim().toUpperCase() !== prefix) {
    throw new TaskCliError(
      EXIT.conflict,
      `project ${project} already uses the prefix ${prefix}; ids cannot change prefix`,
      'key-conflict'
    )
  }
  const taken = new Map<string, string>()
  for (const [id, p] of Object.entries(DEFAULT_PROJECT_PREFIXES)) {
    taken.set(p, id)
  }
  for (const [id, p] of central.prefixes) {
    taken.set(p, id)
  }
  for (const r of registries) {
    taken.set(r.project.prefix, r.project.id)
  }
  const owner = taken.get(prefix)
  if (owner && owner !== project) {
    throw new TaskCliError(
      EXIT.conflict,
      `prefix ${prefix} is already used by project ${owner}`,
      'key-conflict'
    )
  }

  // Avatar: explicit fields, else initials from the name and a colour no other bot shows.
  const existingBots = [
    ...DEFAULT_BOTS.filter((b) => !registries.some((r) => r.project.id === b.project)).map((b) => ({
      id: b.id,
      project: b.project,
      ...(b.avatar ? { avatar: b.avatar } : {})
    })),
    ...registries.flatMap((r) =>
      r.bots
        .filter((b) => b.id !== bot)
        .map((b) => ({
          id: b.id,
          project: r.project.id,
          ...(b.avatar ? { avatar: b.avatar } : {})
        }))
    )
  ]
  const previous = current?.bots.find((b) => b.id === bot) ?? null
  const avatar: BotAvatarOverride = {
    initials: initials ?? previous?.avatar?.initials ?? botInitials(name, bot),
    color: color ?? previous?.avatar?.color ?? freeAvatarColor(bot, existingBots),
    ...(image ? { image } : previous?.avatar?.image ? { image: previous.avatar.image } : {})
  }

  const entry: StoreRegistryBot = {
    id: bot,
    name,
    spaces,
    herdrPrefix,
    ...(previous?.aliases ? { aliases: previous.aliases } : {}),
    avatar,
    ...(grokBotId ? { grokBotId } : previous?.grokBotId ? { grokBotId: previous.grokBotId } : {})
  }
  const projectName =
    current?.project.name ?? (options.projectName?.trim() || name.replace(/^@+/, '').trim())
  const lead = !current || options.lead ? bot : current.project.leadBot
  const registry: StoreRegistry = current
    ? {
        ...current,
        project: { ...current.project, leadBot: lead },
        bots: previous
          ? current.bots.map((b) => (b.id === bot ? entry : b))
          : [...current.bots, entry]
      }
    : {
        schemaVersion: TASK_STORE_SCHEMA_VERSION,
        project: { id: project, name: projectName.slice(0, 200), prefix, leadBot: bot },
        bots: [entry]
      }

  // Token before registry: Borca only mints tokens for bots it has read from a registry.
  const tokenPath = join(storeDir, 'tokens', 'bots', `${bot}.token`)
  let token = readToken(tokenPath)
  let tokenCreated = false
  if (!token) {
    token = randomBytes(32).toString('base64url')
    try {
      writeToken(tokenPath, token)
      tokenCreated = true
    } catch (error) {
      token = readToken(tokenPath)
      if (!token) {
        throw new TaskCliError(EXIT.error, `cannot write ${tokenPath}: ${String(error)}`)
      }
    }
  }
  const registryPath = join(storeDir, 'projects', project, 'registry.json')
  writeJsonAtomic(registryPath, registry)

  let tokenCopy: string | null = null
  if (options.tokenDir) {
    const dir = isAbsolute(options.tokenDir) ? options.tokenDir : resolve(cwd, options.tokenDir)
    tokenCopy = join(dir, `${bot}.token`)
    const existing = readToken(tokenCopy)
    if (existing && existing !== token) {
      throw new TaskCliError(
        EXIT.conflict,
        `${tokenCopy} holds another token; remove it first (the store's token is ${tokenPath})`,
        'key-conflict'
      )
    }
    if (!existing) {
      writeToken(tokenCopy, token)
    }
  }

  const tokenOnMachine = options.tokenFile ?? `~/.borca/${bot}.token`
  const satelliteProjects = [...(central.satellites[machine] ?? [])]
  if (!satelliteProjects.includes(project)) {
    satelliteProjects.push(project)
  }
  const session = {
    claudeAccounts: { [account]: { projects: ['<projects already listed>', project] } },
    sessions: {
      enabled: true,
      machine,
      bots: { [bot]: 'borca' },
      projects: {
        [project]: {
          machines: [machine],
          roots: {
            [machine]: roots.length > 0 ? roots : [`<folders of ${project} on ${machine}>`]
          },
          claudeAccount: account,
          models
        }
      }
    }
  }
  const onCentral = machine === centralMachine
  const config: AddBotResult['config'] = {
    central: {
      machine: centralMachine,
      snippet: onCentral
        ? session
        : { taskStore: { satellites: { [machine]: { projects: satelliteProjects } } } },
      note: onCentral
        ? `${bot} runs on the central machine: merge into its task-stages.json (add "${project}" to claudeAccounts.${account}.projects, keep the other keys).`
        : `Merge into the central (${centralMachine}) task-stages.json: the ${machine} satellite may then mirror ${project} and reserve its sessions. Its machine token file stays the same.`
    },
    machine: {
      machine,
      snippet: onCentral ? {} : session,
      note: onCentral
        ? 'Nothing else: the bot uses the store folder token on this machine.'
        : `Merge into ${machine}'s task-stages.json (add "${project}" to claudeAccounts.${account}.projects, keep the other keys). Copy ${tokenPath} to ${tokenOnMachine} on ${machine} (chmod 600).`
    }
  }
  return {
    bot,
    name,
    project,
    prefix,
    projectCreated: !current,
    botAdded: !previous,
    lead: lead === bot,
    machine,
    account,
    storeDir,
    registryPath,
    tokenPath,
    tokenCreated,
    tokenCopy,
    tokenOnMachine,
    avatar: {
      initials: avatar.initials!,
      color: avatar.color!,
      image: avatar.image ? (avatar.image.startsWith('data:') ? 'png' : avatar.image) : null
    },
    config,
    restart: false
  }
}
