import { readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { errorMessage } from '#shared/errors/error-message'
import { asPlainRecord } from '#shared/validation/plain-record'
import {
  callTaskApi,
  defaultStoreDir,
  EXIT,
  resolveTaskApiTarget,
  TaskCliError,
  type TaskApiTarget,
  type TaskCliEnv
} from './borca-task-client'
import { dryRunImportOffline } from './borca-task-offline-import'
import { formatTask, formatTaskList, formatImportReport, formatEvents } from './borca-task-format'
import { BORCA_SESSION_USAGE, runSessionCommand } from './borca-session-cli'
import { ADMIN_USAGE } from './borca-admin-add-bot'
import { ADMIN_VALUE_FLAGS, runAdminCommand } from './borca-admin-cli'

/**
 * `orca borca-task …`: the bots' command for Borca's task store (docs/borca-task-store.md).
 * A thin client of the task API on 127.0.0.1 (or Tailscale): it never writes the store itself.
 * Text that may hold quotes or Chinese comes from UTF-8 files (--desc-file, --note-file, …; "-"
 * reads stdin), so PowerShell and macOS shells behave the same.
 */

export const BORCA_TASK_USAGE = `Usage: orca borca-task <command> --as <bot> [options]

Commands:
  whoami
  start   --title <t> | --title-file <f>  --key <key>  [--desc <t> | --desc-file <f>]
          [--owner <bot>] [--stage plan|build|review|needs-you] [--pin] [--project <p>]
  get     <id>
  list    [--state open|done|cancelled|all] [--owner <bot>] [--search <q>] [--project <p>]
  update  <id> [--stage <s>] [--note <t> | --note-file <f>] [--pr <url>]... [--remove-pr <url>]...
          [--needs-you <t> | --needs-you-file <f>] [--clear-needs-you] [--owner <bot>]
          [--pin | --unpin] [--title <t> | --title-file <f>] [--desc <t> | --desc-file <f>]
  needs-you <id> --text <t> | --text-file <f>
  close   <id> [--summary <t> | --summary-file <f>]
  cancel  <id> [--summary <t> | --summary-file <f>]
  reopen  <id>
  link    <id> --machine <m> --space <s> --terminal <t> [--tab <name>] [--role <r>]
  unlink  <id> --terminal <t> [--machine <m>]
  events  <id>
  import  --file <export.json> [--dry-run] [--offline]   (Ben: --as admin)
  session <start|list|get|read|send|wait|close|backend> …  (Borca terminals; see session --help)
  admin add-bot --bot <id> --name <n> --project <p> --machine <m> --account <a> [--prefix <ABC>] …
          (Ben, on the central store's machine; no Borca API needed; see admin --help)

Every write takes --if-revision <n> to refuse a stale update.
Options: --json  --token-file <f>  --url <http://127.0.0.1:6791>  --store-dir <dir>
Exit codes: 0 ok, 1 error, 2 invalid, 3 not found, 4 conflict, 5 auth, 6 Borca unavailable,
7 session refused (not idle), 8 bot uses Herdr, 9 session wait timed out,
10 session start/send/close outcome unknown (do not fall back to Herdr),
11 the central store (desktop) is unreachable from this satellite, 12 session runs on another machine.
`

const VALUE_FLAGS = new Set([
  'as',
  'token-file',
  'url',
  'store-dir',
  'title',
  'title-file',
  'key',
  'desc',
  'desc-file',
  'owner',
  'stage',
  'project',
  'state',
  'search',
  'note',
  'note-file',
  'pr',
  'remove-pr',
  'needs-you',
  'needs-you-file',
  'text',
  'text-file',
  'summary',
  'summary-file',
  'machine',
  'space',
  'terminal',
  'tab',
  'role',
  'if-revision',
  'file',
  'cwd',
  'prompt',
  'prompt-file',
  'model',
  'slug',
  'lines',
  'until',
  'timeout',
  'backend',
  'task',
  'if',
  'bot',
  ...ADMIN_VALUE_FLAGS
])
const BOOL_FLAGS = new Set([
  'json',
  'pin',
  'unpin',
  'clear-needs-you',
  'dry-run',
  'offline',
  'all',
  'help',
  'trust-folder',
  'lead'
])
const REPEATABLE = new Set(['pr', 'remove-pr', 'roots', 'space'])

export type ParsedArgs = {
  command: string | null
  positionals: string[]
  values: Map<string, string[]>
  bools: Set<string>
}

export function parseTaskCliArgs(argv: readonly string[]): ParsedArgs {
  const values = new Map<string, string[]>()
  const bools = new Set<string>()
  const positionals: string[] = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1))
      break
    }
    if (!arg.startsWith('--') || arg === '-') {
      positionals.push(arg)
      continue
    }
    const eq = arg.indexOf('=')
    const name = arg.slice(2, eq === -1 ? undefined : eq)
    if (BOOL_FLAGS.has(name)) {
      if (eq !== -1) {
        throw new TaskCliError(EXIT.usage, `--${name} takes no value`)
      }
      bools.add(name)
      continue
    }
    if (!VALUE_FLAGS.has(name)) {
      throw new TaskCliError(EXIT.usage, `unknown option --${name}\n\n${BORCA_TASK_USAGE}`)
    }
    const value = eq !== -1 ? arg.slice(eq + 1) : argv[++i]
    if (value === undefined) {
      throw new TaskCliError(EXIT.usage, `--${name} needs a value`)
    }
    const list = values.get(name) ?? []
    if (list.length > 0 && !REPEATABLE.has(name)) {
      throw new TaskCliError(EXIT.usage, `--${name} given twice`)
    }
    values.set(name, [...list, value])
  }
  return { command: positionals.shift() ?? null, positionals, values, bools }
}

type Io = {
  cwd: string
  env: TaskCliEnv
  stdout: (text: string) => void
  stderr: (text: string) => void
  readStdin: () => string
  fetch?: typeof fetch
}

const value = (args: ParsedArgs, name: string): string | undefined => args.values.get(name)?.[0]

function readTextFile(io: Io, path: string): string {
  try {
    const text =
      path === '-'
        ? io.readStdin()
        : readFileSync(isAbsolute(path) ? path : resolve(io.cwd, path), 'utf8')
    return text.replace(/^﻿/, '')
  } catch (error) {
    throw new TaskCliError(EXIT.usage, `cannot read ${path}: ${errorMessage(error)}`)
  }
}

/** --x <text> or --x-file <path>; both together is an error. */
function textOption(io: Io, args: ParsedArgs, name: string): string | undefined {
  const inline = value(args, name)
  const file = value(args, `${name}-file`)
  if (inline !== undefined && file !== undefined) {
    throw new TaskCliError(EXIT.usage, `use --${name} or --${name}-file, not both`)
  }
  return file !== undefined ? readTextFile(io, file) : inline
}

function ifRevision(args: ParsedArgs): { ifRevision?: number } {
  const raw = value(args, 'if-revision')
  if (raw === undefined) {
    return {}
  }
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1) {
    throw new TaskCliError(EXIT.usage, '--if-revision must be a positive whole number')
  }
  return { ifRevision: n }
}

function taskId(args: ParsedArgs): string {
  const id = args.positionals[0]
  if (!id || !/^[A-Za-z0-9][A-Za-z0-9-]{0,40}$/.test(id)) {
    throw new TaskCliError(EXIT.usage, 'pass the task id, for example ZHY-241')
  }
  return encodeURIComponent(id)
}

function updateBody(io: Io, args: ParsedArgs): Record<string, unknown> {
  if (args.bools.has('pin') && args.bools.has('unpin')) {
    throw new TaskCliError(EXIT.usage, 'use --pin or --unpin, not both')
  }
  const body: Record<string, unknown> = { ...ifRevision(args) }
  const title = textOption(io, args, 'title')
  const desc = textOption(io, args, 'desc')
  const note = textOption(io, args, 'note')
  const needsYou = textOption(io, args, 'needs-you')
  if (title !== undefined) {
    body.title = title
  }
  if (desc !== undefined) {
    body.description = desc
  }
  if (note !== undefined) {
    body.note = note
  }
  if (needsYou !== undefined) {
    body.needsYou = needsYou
  }
  if (value(args, 'stage')) {
    body.stage = value(args, 'stage')
  }
  if (value(args, 'owner')) {
    body.ownerBot = value(args, 'owner')
  }
  if (args.values.get('pr')) {
    body.addPrs = args.values.get('pr')
  }
  if (args.values.get('remove-pr')) {
    body.removePrs = args.values.get('remove-pr')
  }
  if (args.bools.has('clear-needs-you')) {
    body.clearNeedsYou = true
  }
  if (args.bools.has('pin')) {
    body.pinned = true
  }
  if (args.bools.has('unpin')) {
    body.pinned = false
  }
  return body
}

type Call = (
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: unknown
) => Promise<Record<string, unknown>>
export type { Call as TaskCliCall }
type Ctx = { io: Io; args: ParsedArgs; call: Call; json: boolean }
type Handler = (ctx: Ctx) => Promise<string>

/** --json prints the API object as is; text mode prints a short line. */
function show(ctx: Ctx, res: Record<string, unknown>, key: string, text: () => string): string {
  return ctx.json ? JSON.stringify(res[key] ?? res, null, 2) : text()
}

function requiredFile(args: ParsedArgs): string {
  const file = value(args, 'file')
  if (!file) {
    throw new TaskCliError(EXIT.usage, 'pass --file <export.json>')
  }
  return file
}

function parseJsonFile(io: Io, file: string): unknown {
  const text = readTextFile(io, file)
  try {
    return JSON.parse(text)
  } catch {
    throw new TaskCliError(EXIT.usage, `${file} is not valid JSON`)
  }
}

function startBody(io: Io, args: ParsedArgs): Record<string, unknown> {
  const body: Record<string, unknown> = {
    key: value(args, 'key'),
    title: textOption(io, args, 'title'),
    description: textOption(io, args, 'desc') ?? ''
  }
  const owner = value(args, 'owner')
  const stage = value(args, 'stage')
  const project = value(args, 'project')
  if (owner) {
    body.ownerBot = owner
  }
  if (stage) {
    body.stage = stage
  }
  if (project) {
    body.project = project
  }
  if (args.bools.has('pin')) {
    body.pinned = true
  }
  return body
}

function listQuery(args: ParsedArgs): string {
  const query = new URLSearchParams()
  query.set('state', value(args, 'state') ?? 'open')
  for (const [flag, param] of [
    ['owner', 'owner'],
    ['project', 'project'],
    ['search', 'q']
  ] as const) {
    const v = value(args, flag)
    if (v) {
      query.set(param, v)
    }
  }
  return query.toString()
}

function linkBody(args: ParsedArgs, unlink: boolean): Record<string, unknown> {
  const body: Record<string, unknown> = { terminal: value(args, 'terminal'), ...ifRevision(args) }
  const names = unlink ? (['machine'] as const) : (['machine', 'space', 'tab', 'role'] as const)
  for (const name of names) {
    const v = value(args, name)
    if (v !== undefined) {
      body[name] = v
    }
  }
  return body
}

function closeHandler(kind: 'close' | 'cancel'): Handler {
  return async (ctx) => {
    const summary = textOption(ctx.io, ctx.args, 'summary')
    const body = { ...(summary !== undefined ? { summary } : {}), ...ifRevision(ctx.args) }
    const res = await ctx.call('POST', `/v1/tasks/${taskId(ctx.args)}/${kind}`, body)
    const verb = kind === 'close' ? 'closed' : 'cancelled'
    return show(ctx, res, 'task', () => `${verb} ${formatTask(res.task)}`)
  }
}

const HANDLERS: Record<string, Handler> = {
  whoami: async (ctx) => {
    const res = await ctx.call('GET', '/v1/whoami')
    return show(ctx, res, 'identity', () => JSON.stringify(res.identity))
  },
  start: async (ctx) => {
    const res = await ctx.call('POST', '/v1/tasks', startBody(ctx.io, ctx.args))
    return ctx.json
      ? JSON.stringify({ ...asPlainRecord(res.task), created: res.created }, null, 2)
      : `${res.created ? 'created' : 'exists'} ${formatTask(res.task)}`
  },
  get: async (ctx) => {
    const res = await ctx.call('GET', `/v1/tasks/${taskId(ctx.args)}`)
    return show(ctx, res, 'task', () => formatTask(res.task, true))
  },
  list: async (ctx) => {
    const res = await ctx.call('GET', `/v1/tasks?${listQuery(ctx.args)}`)
    return show(ctx, res, 'tasks', () => formatTaskList(res.tasks))
  },
  update: async (ctx) => {
    const res = await ctx.call(
      'PATCH',
      `/v1/tasks/${taskId(ctx.args)}`,
      updateBody(ctx.io, ctx.args)
    )
    return show(ctx, res, 'task', () => `updated ${formatTask(res.task)}`)
  },
  'needs-you': async (ctx) => {
    const text = textOption(ctx.io, ctx.args, 'text')
    if (!text) {
      throw new TaskCliError(EXIT.usage, 'pass --text <question> or --text-file <file>')
    }
    const body = { needsYou: text, ...ifRevision(ctx.args) }
    const res = await ctx.call('PATCH', `/v1/tasks/${taskId(ctx.args)}`, body)
    return show(ctx, res, 'task', () => `needs you: ${formatTask(res.task)}`)
  },
  close: closeHandler('close'),
  cancel: closeHandler('cancel'),
  reopen: async (ctx) => {
    const res = await ctx.call('POST', `/v1/tasks/${taskId(ctx.args)}/reopen`, ifRevision(ctx.args))
    return show(ctx, res, 'task', () => `reopened ${formatTask(res.task)}`)
  },
  link: async (ctx) => {
    const res = await ctx.call(
      'POST',
      `/v1/tasks/${taskId(ctx.args)}/links`,
      linkBody(ctx.args, false)
    )
    return show(ctx, res, 'task', () => `linked ${formatTask(res.task)}`)
  },
  unlink: async (ctx) => {
    const res = await ctx.call(
      'POST',
      `/v1/tasks/${taskId(ctx.args)}/unlink`,
      linkBody(ctx.args, true)
    )
    return show(ctx, res, 'task', () => `unlinked ${formatTask(res.task)}`)
  },
  events: async (ctx) => {
    const res = await ctx.call('GET', `/v1/tasks/${taskId(ctx.args)}/events`)
    return show(ctx, res, 'events', () => formatEvents(res.events))
  },
  session: (ctx) =>
    runSessionCommand({
      positionals: [...ctx.args.positionals],
      value: (name) => value(ctx.args, name),
      bool: (name) => ctx.args.bools.has(name),
      text: (name) => textOption(ctx.io, ctx.args, name),
      call: (method, path, body) => ctx.call(method, path, body),
      json: ctx.json
    }),
  import: async (ctx) => {
    const exportJson = parseJsonFile(ctx.io, requiredFile(ctx.args))
    const dry = ctx.args.bools.has('dry-run')
    const body = { export: exportJson, dryRun: dry }
    const res = await ctx.call('POST', `/v1/import${dry ? '?dryRun=1' : ''}`, body)
    return show(ctx, res, 'report', () => formatImportReport(res.report))
  }
}

/** `import --dry-run --offline`: counts from the export file alone; Borca need not run. */
function offlineImport(io: Io, args: ParsedArgs, json: boolean): string {
  if (!args.bools.has('dry-run')) {
    throw new TaskCliError(
      EXIT.usage,
      '--offline only works with --dry-run; a real import goes through Borca'
    )
  }
  const storeDir = value(args, 'store-dir') ?? io.env.BORCA_TASKS_DIR ?? defaultStoreDir(io.env)
  const report = dryRunImportOffline(readTextFile(io, requiredFile(args)), storeDir)
  return json ? JSON.stringify(report, null, 2) : formatImportReport(report)
}

async function runCommand(io: Io, args: ParsedArgs): Promise<string> {
  const json = args.bools.has('json')
  if (args.command === 'import' && args.bools.has('offline')) {
    return offlineImport(io, args, json)
  }
  if (args.command === 'admin') {
    return runAdminCommand({
      positionals: args.positionals,
      value: (name) => value(args, name),
      values: (name) => args.values.get(name) ?? [],
      bool: (name) => args.bools.has(name),
      cwd: io.cwd,
      env: io.env,
      json
    })
  }
  const handler = args.command ? HANDLERS[args.command] : undefined
  if (!handler) {
    throw new TaskCliError(
      EXIT.usage,
      `unknown command ${args.command ?? ''}\n\n${BORCA_TASK_USAGE}`
    )
  }
  const target: TaskApiTarget = resolveTaskApiTarget(
    {
      as: value(args, 'as') ?? null,
      tokenFile: value(args, 'token-file') ?? null,
      url: value(args, 'url') ?? null,
      storeDir: value(args, 'store-dir') ?? null
    },
    io.env
  )
  // session wait long-polls up to 50 s per request.
  const call: Call = (method, path, body) =>
    callTaskApi(target, method, path, body, io.fetch, path.endsWith('/wait') ? 70_000 : 30_000)
  return handler({ io, args, call, json })
}

/** Runs one command; returns the process exit code. Errors go to stderr (JSON with --json). */
export async function runBorcaTaskCli(
  argv: readonly string[],
  cwd: string,
  io: Partial<Io> = {}
): Promise<number> {
  const full: Io = {
    cwd,
    env: io.env ?? process.env,
    stdout: io.stdout ?? ((text) => process.stdout.write(text)),
    stderr: io.stderr ?? ((text) => process.stderr.write(text)),
    readStdin: io.readStdin ?? (() => readFileSync(0, 'utf8')),
    ...(io.fetch ? { fetch: io.fetch } : {})
  }
  let json = argv.includes('--json')
  try {
    const args = parseTaskCliArgs(argv)
    json = args.bools.has('json')
    if (args.command === 'admin' && (args.bools.has('help') || args.positionals.length === 0)) {
      full.stdout(ADMIN_USAGE)
      return args.bools.has('help') ? EXIT.ok : EXIT.usage
    }
    if (args.command === 'session' && (args.bools.has('help') || args.positionals.length === 0)) {
      full.stdout(BORCA_SESSION_USAGE)
      return args.bools.has('help') ? EXIT.ok : EXIT.usage
    }
    if (args.bools.has('help') || args.command === 'help' || args.command === null) {
      full.stdout(BORCA_TASK_USAGE)
      return args.command === null && !args.bools.has('help') ? EXIT.usage : EXIT.ok
    }
    full.stdout(`${await runCommand(full, args)}\n`)
    return EXIT.ok
  } catch (error) {
    const cli =
      error instanceof TaskCliError ? error : new TaskCliError(EXIT.error, errorMessage(error))
    full.stderr(
      json
        ? `${JSON.stringify({ ok: false, error: { code: cli.code, message: cli.message, exitCode: cli.exitCode, ...cli.extra } })}\n`
        : `orca borca-task: ${cli.message}\n`
    )
    return cli.exitCode
  }
}
