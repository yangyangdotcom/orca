import { asPlainRecord } from '#shared/validation/plain-record'
import { EXIT, TaskCliError } from './borca-task-client'

/**
 * `orca borca-task session …` (docs/borca-terminals-pilot.md): Claude sessions that Borca starts
 * in its own terminals. A thin client of the same task API, token and project scope as the task
 * commands. Sends are refused unless Claude is idle; there is no force option.
 */

export const BORCA_SESSION_USAGE = `Usage: orca borca-task session <command> --as <bot> [options]

Commands:
  start  <task> --cwd <existing dir> --role <role> --key <key>
         [--prompt-file <f> | --prompt <t>] [--model <m>] [--slug <s>] [--machine <m>]
         [--backend borca|herdr] [--trust-folder]
  list   [--task <id>] [--all] [--project <p>]
  get    <session>
  read   <session> [--lines N]
  send   <session> --text-file <f> | --text <t>   [--if idle]   (only if idle; default)
  wait   <session> [--until idle-or-blocked] [--timeout <seconds>]
  close  <session>                                              (only if idle)
  backend [--bot <bot>]                                         (which backend new sessions use)

Exit codes: 0 ok, 1 error, 2 invalid, 3 not found, 4 conflict, 5 auth/refused by policy,
6 Borca unavailable (use Herdr), 7 refused: not idle (nothing typed), 8 this bot uses Herdr,
9 wait timed out, 10 start/send/close outcome unknown (do NOT use Herdr; see the message),
11 central store unreachable from this satellite (see the message), 12 the session runs on another
machine (run the command there).
`

export type SessionCall = (
  method: 'GET' | 'POST',
  path: string,
  body?: unknown
) => Promise<Record<string, unknown>>

export type SessionCtx = {
  positionals: string[]
  value: (name: string) => string | undefined
  bool: (name: string) => boolean
  text: (name: string) => string | undefined
  call: SessionCall
  json: boolean
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => asPlainRecord(v) ?? {}
const s = (v: unknown): string =>
  typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v)

const SESSION_ID = /^[A-Za-z][A-Za-z0-9]{1,9}-\d{1,7}-[sS]\d{1,4}$/
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,40}$/

function sessionArg(ctx: SessionCtx): string {
  const id = ctx.positionals[0]
  if (!id || !SESSION_ID.test(id)) {
    throw new TaskCliError(EXIT.usage, 'pass the session id, for example ZHY-241-s1')
  }
  // Canonical form: upper-case task id, lower-case "-s" (zhy-241-S1 → ZHY-241-s1).
  return id.replace(
    /^(.*)-s(\d+)$/i,
    (_m, task: string, n: string) => `${task.toUpperCase()}-s${n}`
  )
}

/** "ZHY-241-s1 [idle] running ZHY-241-mayou-brade-client (client) desktop · Borca". */
export function formatSession(value: unknown): string {
  const v = obj(value)
  const live = obj(v.live)
  const activity = live.activity ? ` · ${s(live.activity)}` : ''
  return `${s(v.id)} [${s(live.state)}] ${s(v.status)} ${s(v.title)} (${s(v.role)}) ${s(v.machine)} · Borca${activity}`
}

/** "blocked: trust — …" under text output while Claude waits on the folder-trust prompt. */
function blockedLine(value: unknown): string {
  const blocked = obj(obj(value).blocked)
  return blocked.reason ? `\nblocked: ${s(blocked.reason)} — ${s(blocked.message)}` : ''
}

function show(ctx: SessionCtx, value: unknown, text: () => string): string {
  return ctx.json ? JSON.stringify(value, null, 2) : text() + blockedLine(value)
}

const HANDLERS: Record<string, (ctx: SessionCtx) => Promise<string>> = {
  start: async (ctx) => {
    const task = ctx.positionals[0]
    if (!task || !TASK_ID.test(task)) {
      throw new TaskCliError(EXIT.usage, 'pass the task id, for example ZHY-241')
    }
    const body: Obj = {
      key: ctx.value('key'),
      role: ctx.value('role'),
      cwd: ctx.value('cwd')
    }
    for (const [flag, field] of [
      ['model', 'model'],
      ['slug', 'slug'],
      ['machine', 'machine'],
      ['backend', 'backend']
    ] as const) {
      const v = ctx.value(flag)
      if (v !== undefined) {
        body[field] = v
      }
    }
    const prompt = ctx.text('prompt')
    if (prompt !== undefined) {
      body.prompt = prompt
    }
    if (ctx.bool('trust-folder')) {
      body.trustFolder = true
    }
    for (const required of ['key', 'role', 'cwd']) {
      if (!body[required]) {
        throw new TaskCliError(EXIT.usage, `pass --${required}`)
      }
    }
    const res = await ctx.call('POST', `/v1/tasks/${encodeURIComponent(task)}/sessions`, body)
    const out = {
      ...obj(res.session),
      reused: res.reused === true,
      ...(res.warning ? { warning: res.warning } : {})
    }
    return show(ctx, out, () => {
      const line = `${res.reused ? 'exists' : 'started'} ${formatSession(res.session)}`
      return res.warning ? `${line}\nwarning: ${s(res.warning)}` : line
    })
  },
  list: async (ctx) => {
    const query = new URLSearchParams()
    const task = ctx.value('task')
    const project = ctx.value('project')
    if (task) {
      query.set('task', task)
    }
    if (project) {
      query.set('project', project)
    }
    if (ctx.bool('all')) {
      query.set('all', '1')
    }
    const res = await ctx.call('GET', `/v1/sessions${query.size > 0 ? `?${query}` : ''}`)
    const list = Array.isArray(res.sessions) ? res.sessions : []
    return show(ctx, list, () =>
      list.length === 0 ? '(no Borca sessions)' : list.map(formatSession).join('\n')
    )
  },
  get: async (ctx) => {
    const res = await ctx.call('GET', `/v1/sessions/${sessionArg(ctx)}`)
    return show(ctx, res.session, () => {
      const v = obj(res.session)
      return [
        formatSession(v),
        `task ${s(v.task)} · bot @${s(v.bot)} · account ${s(v.account)}${v.model ? ` · model ${s(v.model)}` : ''}`,
        `cwd ${s(v.cwd)}`,
        `terminal ${s(v.terminal) || '—'}${v.claudeSessionId ? ` · claude session ${s(v.claudeSessionId)}` : ''}`,
        ...(v.closeReason ? [`closed: ${s(v.closeReason)}`] : [])
      ].join('\n')
    })
  },
  read: async (ctx) => {
    const lines = ctx.value('lines') ?? '40'
    if (!/^\d{1,3}$/.test(lines)) {
      throw new TaskCliError(EXIT.usage, '--lines must be a whole number from 1 to 500')
    }
    const res = await ctx.call('GET', `/v1/sessions/${sessionArg(ctx)}/read?lines=${lines}`)
    return show(ctx, res, () => s(res.output))
  },
  send: async (ctx) => {
    const id = sessionArg(ctx)
    const mode = ctx.value('if')
    if (mode !== undefined && mode !== 'idle') {
      throw new TaskCliError(EXIT.usage, '--if only takes idle (the only mode; there is no force)')
    }
    const text = ctx.text('text')
    if (!text || text.trim() === '') {
      throw new TaskCliError(EXIT.usage, 'pass --text-file <file> (UTF-8) or --text <text>')
    }
    const res = await ctx.call('POST', `/v1/sessions/${id}/send`, { text, if: 'idle' })
    return show(
      ctx,
      res,
      () =>
        `sent to ${s(res.session)} (${res.delivered ? 'seen on screen' : 'not seen yet; read again to confirm'})`
    )
  },
  wait: async (ctx) => {
    const id = sessionArg(ctx)
    const until = ctx.value('until') ?? 'idle-or-blocked'
    if (until !== 'idle-or-blocked') {
      throw new TaskCliError(EXIT.usage, '--until only takes idle-or-blocked')
    }
    const raw = ctx.value('timeout') ?? '600'
    const seconds = Number(raw)
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 86_400) {
      throw new TaskCliError(EXIT.usage, '--timeout must be seconds, 0–86400')
    }
    const now = ctx.now ?? (() => Date.now())
    const deadline = now() + seconds * 1000
    for (;;) {
      const left = Math.max(0, deadline - now())
      const res = await ctx.call('POST', `/v1/sessions/${id}/wait`, {
        until,
        timeoutMs: Math.min(left, 50_000)
      })
      if (res.reached === true) {
        return show(ctx, res, () => `${s(res.session)} is ${s(res.state)}`)
      }
      if (now() >= deadline) {
        const err = new TaskCliError(
          EXIT.timeout,
          res.pendingSend === true
            ? `${s(res.session)}: the last send was not picked up after ${seconds}s (state ${s(res.state)})`
            : `${s(res.session)} is still ${s(res.state)} after ${seconds}s`,
          'timeout'
        )
        throw err
      }
    }
  },
  close: async (ctx) => {
    const res = await ctx.call('POST', `/v1/sessions/${sessionArg(ctx)}/close`, {})
    return show(ctx, res.session, () => `closed ${formatSession(res.session)}`)
  },
  backend: async (ctx) => {
    const bot = ctx.value('bot')
    const res = await ctx.call('GET', `/v1/backend${bot ? `?bot=${encodeURIComponent(bot)}` : ''}`)
    return show(
      ctx,
      res,
      () =>
        `@${s(res.bot)} new sessions: ${s(res.backend)}${res.sessionsEnabled ? '' : ' (Borca sessions are off)'}`
    )
  }
}

export async function runSessionCommand(ctx: SessionCtx): Promise<string> {
  const sub = ctx.positionals.shift()
  const handler = sub ? HANDLERS[sub] : undefined
  if (!handler) {
    throw new TaskCliError(
      EXIT.usage,
      `unknown session command ${sub ?? ''}\n\n${BORCA_SESSION_USAGE}`
    )
  }
  return handler(ctx)
}
