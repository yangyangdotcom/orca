import {
  parseEmptyBody,
  parseSendBody,
  parseStartSessionBody,
  parseWaitBody
} from '#shared/task-stages/sessions/borca-session-input'
import { isStoreBotId, isStoreProjectId } from '#shared/task-stages/task-store/task-store-registry'
import { TaskStoreError, type StoreIdentity } from '#shared/task-stages/task-store/task-store-types'
import type { BorcaSessionRuntime } from '../sessions/borca-session-runtime'

/**
 * The session routes of the bots' task API (docs/borca-terminals-pilot.md, "HTTP API"), shared by
 * the store's own listener and a satellite's local listener (docs/borca-rollout.md): sessions
 * always run in the Borca that answers these routes.
 */

type Reply = { status: number; body: unknown }

/** /v1/sessions/<task>-s<n>[/action]. */
const SESSION_PATH =
  /^\/v1\/sessions\/([A-Za-z][A-Za-z0-9]{1,9}-\d{1,7}-[sS]\d{1,4})(?:\/(read|send|wait|close))?$/
const TASK_SESSIONS_PATH = /^\/v1\/tasks\/([A-Za-z0-9][A-Za-z0-9-]{0,40})\/sessions$/

export function isSessionPath(path: string): boolean {
  return (
    path === '/v1/backend' ||
    path === '/v1/sessions' ||
    path.startsWith('/v1/sessions/') ||
    TASK_SESSIONS_PATH.test(path)
  )
}

function required(runtime: BorcaSessionRuntime | null): BorcaSessionRuntime {
  if (!runtime) {
    throw new TaskStoreError(
      'unavailable',
      'Borca sessions are off (task-stages.json sessions.enabled). Nothing was started: use Herdr as today (herdr-app, hc) and link the tab with `orca borca-task link`.',
      { backend: 'borca' }
    )
  }
  return runtime
}

/** Answers a session route; null when the path is not one (the caller routes it on). */
export async function sessionRoute(
  runtimeOf: () => BorcaSessionRuntime | null,
  req: { url: URL; method: string; path: string; identity: StoreIdentity },
  readBody: () => Promise<unknown>
): Promise<Reply | null> {
  const { url, method, path, identity } = req
  if (!isSessionPath(path)) {
    return null
  }
  if (path === '/v1/backend' && method === 'GET') {
    const bot = url.searchParams.get('bot') ?? (identity.kind === 'bot' ? identity.bot : null)
    if (!bot || !isStoreBotId(bot)) {
      throw new TaskStoreError('invalid', 'pass bot=<bot id>')
    }
    if (identity.kind === 'bot' && !identity.lead && bot !== identity.bot) {
      throw new TaskStoreError('forbidden', 'a bot can only ask about its own backend')
    }
    const runtime = runtimeOf()
    const backend = runtime ? runtime.backendFor(identity, bot, null) : 'herdr'
    return { status: 200, body: { ok: true, bot, backend, sessionsEnabled: runtime !== null } }
  }
  const runtime = required(runtimeOf())
  const onTask = TASK_SESSIONS_PATH.exec(path)
  if (onTask) {
    const id = onTask[1]!
    if (method === 'POST') {
      const input = parseStartSessionBody(await readBody())
      const result = await runtime.start(identity, id, input)
      return { status: result.reused ? 200 : 201, body: { ok: true, ...result } }
    }
    if (method === 'GET') {
      return {
        status: 200,
        body: { ok: true, sessions: runtime.list(identity, { task: id, all: true }) }
      }
    }
    throw new TaskStoreError('not-found', `no route ${method} ${path.slice(0, 80)}`)
  }
  if (path === '/v1/sessions' && method === 'GET') {
    const task = url.searchParams.get('task')
    const project = url.searchParams.get('project')
    if (project && !isStoreProjectId(project)) {
      throw new TaskStoreError('invalid', 'project must be a project id')
    }
    if (identity.kind === 'admin' && !task && !project) {
      throw new TaskStoreError('invalid', 'pass project=<id> or task=<id> with the admin token')
    }
    const sessions = runtime.list(identity, {
      ...(task ? { task } : {}),
      ...(project ? { project } : {}),
      all: url.searchParams.get('all') === '1'
    })
    return { status: 200, body: { ok: true, sessions } }
  }
  const match = SESSION_PATH.exec(path)
  if (!match) {
    throw new TaskStoreError('not-found', `no route ${method} ${path.slice(0, 80)}`)
  }
  const id = match[1]!
  const action = match[2] ?? null
  if (action === null && method === 'GET') {
    return { status: 200, body: { ok: true, session: await runtime.get(identity, id) } }
  }
  if (action === 'read' && method === 'GET') {
    const lines = Number(url.searchParams.get('lines') ?? '40')
    if (!Number.isInteger(lines) || lines < 1 || lines > 500) {
      throw new TaskStoreError('invalid', 'lines must be a whole number from 1 to 500')
    }
    return { status: 200, body: { ok: true, ...(await runtime.read(identity, id, lines)) } }
  }
  if (method !== 'POST') {
    throw new TaskStoreError('not-found', `no route ${method} ${path.slice(0, 80)}`)
  }
  const raw = await readBody()
  if (action === 'send') {
    const { text } = parseSendBody(raw)
    return { status: 200, body: { ok: true, ...(await runtime.send(identity, id, text)) } }
  }
  if (action === 'wait') {
    const { timeoutMs } = parseWaitBody(raw)
    return { status: 200, body: { ok: true, ...(await runtime.wait(identity, id, timeoutMs)) } }
  }
  if (action === 'close') {
    parseEmptyBody(raw)
    return { status: 200, body: { ok: true, ...(await runtime.close(identity, id)) } }
  }
  throw new TaskStoreError('not-found', `no route ${method} ${path.slice(0, 80)}`)
}
