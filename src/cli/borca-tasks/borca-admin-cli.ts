import { isAbsolute, resolve } from 'node:path'
import { ADMIN_USAGE, addBot, type AddBotResult } from './borca-admin-add-bot'
import { defaultStoreDir, EXIT, TaskCliError, type TaskCliEnv } from './borca-task-client'

/**
 * `orca borca-task admin …` (docs/borca-task-store.md, "Adding a bot or a project"). Only
 * `add-bot` for now. It writes the central store's files directly, so Borca need not run and no
 * API token is used.
 */

/** Options only `admin add-bot` takes (the shared parser accepts them for every command). */
export const ADMIN_VALUE_FLAGS: readonly string[] = [
  'name',
  'prefix',
  'project-name',
  'account',
  'roots',
  'grokbot-id',
  'avatar',
  'initials',
  'color',
  'space',
  'herdr-prefix',
  'models',
  'central-machine',
  'token-dir',
  'data-dir',
  'config'
]

export type AdminArgs = {
  positionals: readonly string[]
  value: (name: string) => string | undefined
  values: (name: string) => string[]
  bool: (name: string) => boolean
  cwd: string
  env: TaskCliEnv
  json: boolean
}

export function runAdminCommand(a: AdminArgs): string {
  const { json } = a
  const sub = a.positionals[0]
  if (sub !== 'add-bot') {
    throw new TaskCliError(EXIT.usage, `unknown admin command ${sub ?? ''}\n\n${ADMIN_USAGE}`)
  }
  if (a.value('store-dir') && a.value('data-dir')) {
    throw new TaskCliError(EXIT.usage, 'use --store-dir or --data-dir, not both')
  }
  const storeDir =
    a.value('store-dir') ?? a.value('data-dir') ?? a.env.BORCA_TASKS_DIR ?? defaultStoreDir(a.env)
  if (!storeDir) {
    throw new TaskCliError(EXIT.usage, 'cannot find the task store folder; pass --store-dir')
  }
  const result = addBot(
    {
      bot: a.value('bot'),
      name: a.value('name'),
      project: a.value('project'),
      prefix: a.value('prefix'),
      projectName: a.value('project-name'),
      machine: a.value('machine'),
      account: a.value('account'),
      roots: a.values('roots'),
      grokBotId: a.value('grokbot-id'),
      avatar: a.value('avatar'),
      initials: a.value('initials'),
      color: a.value('color'),
      spaces: a.values('space'),
      herdrPrefix: a.value('herdr-prefix'),
      lead: a.bool('lead'),
      models: a.value('models'),
      centralMachine: a.value('central-machine'),
      tokenFile: a.value('token-file'),
      tokenDir: a.value('token-dir'),
      config: a.value('config')
    },
    isAbsolute(storeDir) ? storeDir : resolve(a.cwd, storeDir),
    a.cwd
  )
  return json ? JSON.stringify(result, null, 2) : formatAddBot(result)
}

export function formatAddBot(r: AddBotResult): string {
  const lines = [
    `${r.projectCreated ? 'created project' : 'project'} ${r.project} (prefix ${r.prefix})`,
    `${r.botAdded ? 'added' : 'updated'} bot ${r.bot} "${r.name}"${r.lead ? ' (lead bot)' : ''} on ${r.machine}, account ${r.account}`,
    `avatar: ${r.avatar.image === 'png' ? 'PNG icon' : r.avatar.image ? `icon ${r.avatar.image}` : `initials ${r.avatar.initials}`} on ${r.avatar.color}`,
    `registry: ${r.registryPath}`,
    `token: ${r.tokenPath}${r.tokenCreated ? ' (new)' : ' (kept)'}`,
    ...(r.tokenCopy ? [`token copy: ${r.tokenCopy}`] : []),
    '',
    'A running Borca picks this up on its next config reload (no restart): the project and the',
    "lane appear on the desktop and phone boards, and the bot's token works.",
    '',
    `— ${r.config.central.machine} (central) task-stages.json —`,
    r.config.central.note,
    JSON.stringify(r.config.central.snippet, null, 2)
  ]
  if (r.config.machine.machine !== r.config.central.machine) {
    lines.push(
      '',
      `— ${r.config.machine.machine} task-stages.json —`,
      r.config.machine.note,
      JSON.stringify(r.config.machine.snippet, null, 2)
    )
  }
  return lines.join('\n')
}
