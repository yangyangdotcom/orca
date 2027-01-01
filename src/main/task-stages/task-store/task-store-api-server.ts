import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import {
  parseCloseTaskInput,
  parseCreateTaskInput,
  parseLinkTabInput,
  parseReopenTaskInput,
  parseUnlinkTabInput,
  parseUpdateTaskInput
} from '#shared/task-stages/task-store/task-store-input'
import type { LinearImportOptions } from '#shared/task-stages/task-store/task-store-linear-import'
import { isStoreBotId, isStoreProjectId } from '#shared/task-stages/task-store/task-store-registry'
import {
  STORE_ERROR_STATUS,
  STORE_TASK_STATES,
  TaskStoreError,
  isTaskStoreError,
  type StoreIdentity,
  type StoreTask,
  type StoreTaskState
} from '#shared/task-stages/task-store/task-store-types'
import { asPlainRecord } from '#shared/validation/plain-record'
import {
  parseEmptyBody,
  parseSendBody,
  parseStartSessionBody,
  parseWaitBody
} from '#shared/task-stages/sessions/borca-session-input'
import type { BorcaSessionRuntime } from '../sessions/borca-session-runtime'
import type { TaskStore } from './task-store'
import { identityForToken, type TokenTable } from './task-store-tokens'

/**
 * The bots' task API (docs/borca-task-store.md). A listener of its own, separate from the
 * read-only phone board: the phone board never gains a write route. Every request needs a Bearer
 * token; a bot token only reaches its own project (the lead bot: every task there), and another
 * project's task id answers 404 like an unknown id. Ben's admin token works on 127.0.0.1 only.
 */

const MAX_BODY_BYTES = 1024 * 1024
const MAX_IMPORT_BYTES = 32 * 1024 * 1024
const TASK_PATH =
  /^\/v1\/tasks\/([A-Za-z0-9][A-Za-z0-9-]{0,40})(?:\/(close|cancel|reopen|links|unlink|events|sessions))?$/
/** Borca-managed sessions (docs/borca-terminals-pilot.md): /v1/sessions/<task>-s<n>[/action]. */
const SESSION_PATH =
  /^\/v1\/sessions\/([A-Za-z][A-Za-z0-9]{1,9}-\d{1,7}-[sS]\d{1,4})(?:\/(read|send|wait|close))?$/

export type TaskStoreApiDeps = {
  store: TaskStore
  tokens: () => TokenTable
  /** Import options that come from Borca's config (work-item links, current Herdr tabs). */
  importOptions?: () => LinearImportOptions
  /** Borca-managed sessions; absent or null = the session routes answer 503 with the Herdr hint. */
  sessions?: () => BorcaSessionRuntime | null
}

type Reply = { status: number; body: unknown }

type WriteRoute = (
  store: TaskStore,
  identity: StoreIdentity,
  id: string,
  body: unknown
) => Promise<StoreTask>

/** "<METHOD> <action>" → the write it performs; anything else on a task path is 404. */
const WRITE_ROUTES: Record<string, WriteRoute | undefined> = {
  'PATCH ': (s, who, id, body) => s.update(who, id, parseUpdateTaskInput(body)),
  'POST close': (s, who, id, body) => s.close(who, id, parseCloseTaskInput(body, 'done')),
  'POST cancel': (s, who, id, body) => s.close(who, id, parseCloseTaskInput(body, 'cancelled')),
  'POST reopen': (s, who, id, body) => s.reopen(who, id, parseReopenTaskInput(body)),
  'POST links': (s, who, id, body) => s.link(who, id, parseLinkTabInput(body)),
  'POST unlink': (s, who, id, body) => s.unlink(who, id, parseUnlinkTabInput(body))
}

function isLoopback(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  })
  res.end(text)
}

function errorReply(error: unknown): Reply {
  if (isTaskStoreError(error)) {
    return {
      status: STORE_ERROR_STATUS[error.code],
      body: { ok: false, error: { code: error.code, message: error.message, ...error.extra } }
    }
  }
  return {
    status: 500,
    body: { ok: false, error: { code: 'internal', message: 'internal error' } }
  }
}

function bearer(req: IncomingMessage): string | null {
  const auth = req.headers.authorization
  if (typeof auth !== 'string' || !/^Bearer\s+/i.test(auth)) {
    return null
  }
  return auth.replace(/^Bearer\s+/i, '').trim()
}

async function readBody(req: IncomingMessage, limit: number): Promise<unknown> {
  const type = String(req.headers['content-type'] ?? '')
  if (!/^application\/json\b/i.test(type)) {
    throw new TaskStoreError('invalid', 'send the body as Content-Type: application/json')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += buf.length
    if (size > limit) {
      throw new TaskStoreError('too-large', `the request body is larger than ${limit} bytes`)
    }
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '') {
    return {}
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new TaskStoreError('invalid', 'the request body is not valid JSON')
  }
}

function whoami(identity: StoreIdentity): unknown {
  return identity.kind === 'admin'
    ? { kind: 'admin' }
    : { kind: 'bot', bot: identity.bot, project: identity.project, lead: identity.lead }
}

export class TaskStoreApiServer {
  private servers: Server[] = []

  constructor(private readonly deps: TaskStoreApiDeps) {}

  private runtime(): BorcaSessionRuntime {
    const runtime = this.deps.sessions?.() ?? null
    if (!runtime) {
      throw new TaskStoreError(
        'unavailable',
        'Borca sessions are off (task-stages.json sessions.enabled). Nothing was started: use Herdr as today (herdr-app, hc) and link the tab with `orca borca-task link`.',
        { backend: 'borca' }
      )
    }
    return runtime
  }

  /** /v1/sessions…, /v1/backend: the same token and project scope as the task routes. */
  private async sessionRoute(
    req: IncomingMessage,
    url: URL,
    method: string,
    path: string,
    identity: StoreIdentity
  ): Promise<Reply> {
    if (path === '/v1/backend' && method === 'GET') {
      const bot = url.searchParams.get('bot') ?? (identity.kind === 'bot' ? identity.bot : null)
      if (!bot || !isStoreBotId(bot)) {
        throw new TaskStoreError('invalid', 'pass bot=<bot id>')
      }
      if (identity.kind === 'bot' && !identity.lead && bot !== identity.bot) {
        throw new TaskStoreError('forbidden', 'a bot can only ask about its own backend')
      }
      const runtime = this.deps.sessions?.() ?? null
      const backend = runtime ? runtime.backendFor(identity, bot, null) : 'herdr'
      return {
        status: 200,
        body: { ok: true, bot, backend, sessionsEnabled: runtime !== null }
      }
    }
    const runtime = this.runtime()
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
    const raw = await readBody(req, MAX_BODY_BYTES)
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

  /** Listens on every host given (127.0.0.1, optionally the Tailscale IPv4); all or nothing. */
  async listen(hosts: readonly string[], port: number): Promise<{ host: string; port: number }[]> {
    const bound: { host: string; port: number }[] = []
    try {
      for (const host of hosts) {
        const server = createServer((req, res) => {
          void this.handle(req, res, host)
        })
        server.headersTimeout = 10_000
        server.requestTimeout = 60_000
        await new Promise<void>((resolve, reject) => {
          server.once('error', reject)
          server.listen(port, host, () => {
            server.off('error', reject)
            resolve()
          })
        })
        this.servers.push(server)
        const address = server.address()
        const boundPort = typeof address === 'object' && address ? address.port : port
        bound.push({ host, port: boundPort })
        // Every listener shares one port: a test's port 0 becomes the first listener's port.
        port = boundPort
      }
    } catch (error) {
      await this.close()
      throw error
    }
    return bound
  }

  async close(): Promise<void> {
    const servers = this.servers
    this.servers = []
    await Promise.all(
      servers.map(
        (s) =>
          new Promise<void>((resolve) => {
            s.close(() => resolve())
            s.closeAllConnections?.()
          })
      )
    )
  }

  private async handle(req: IncomingMessage, res: ServerResponse, host: string): Promise<void> {
    let reply: Reply
    try {
      reply = await this.route(req, host)
    } catch (error) {
      reply = errorReply(error)
    }
    if (!res.headersSent) {
      json(res, reply.status, reply.body)
    }
  }

  private authenticate(req: IncomingMessage): StoreIdentity {
    // A browser page must never drive this API (CSRF, DNS rebinding): bots send no Origin.
    if (req.headers.origin !== undefined) {
      throw new TaskStoreError('forbidden', 'browser requests are not accepted')
    }
    const identity = identityForToken(this.deps.tokens(), bearer(req))
    if (!identity) {
      throw new TaskStoreError(
        'unauthorized',
        'missing or unknown token (Authorization: Bearer <token>)'
      )
    }
    if (identity.kind === 'admin' && !isLoopback(req.socket.remoteAddress)) {
      throw new TaskStoreError('unauthorized', 'the admin token is accepted on 127.0.0.1 only')
    }
    const as = req.headers['x-borca-as']
    if (typeof as === 'string' && as.trim() !== '') {
      const claimed = as.trim().toLowerCase()
      const actual = identity.kind === 'admin' ? 'admin' : identity.bot
      if (claimed !== actual) {
        throw new TaskStoreError('forbidden', `this token belongs to ${actual}, not ${claimed}`)
      }
    }
    return identity
  }

  private async route(req: IncomingMessage, host: string): Promise<Reply> {
    const url = new URL(req.url ?? '/', `http://${host}`)
    const method = req.method ?? 'GET'
    const identity = this.authenticate(req)
    const store = this.deps.store
    const path = url.pathname.replace(/\/+$/, '') || '/'
    if (path === '/v1/whoami' && method === 'GET') {
      return { status: 200, body: { ok: true, identity: whoami(identity) } }
    }
    if (path === '/v1/tasks' && method === 'GET') {
      const stateText = url.searchParams.get('state') ?? 'open'
      const stateParam: StoreTaskState | 'all' | undefined =
        stateText === 'all' ? 'all' : STORE_TASK_STATES.find((s) => s === stateText)
      if (!stateParam) {
        throw new TaskStoreError('invalid', 'state must be open, done, cancelled or all')
      }
      const owner = url.searchParams.get('owner')
      const project = url.searchParams.get('project')
      if ((owner && !isStoreBotId(owner)) || (project && !isStoreProjectId(project))) {
        throw new TaskStoreError('invalid', 'owner must be a bot id and project a project id')
      }
      const tasks = store.list(identity, {
        state: stateParam,
        ...(owner ? { owner } : {}),
        ...(project ? { project } : {}),
        ...(url.searchParams.get('q') ? { search: url.searchParams.get('q')!.slice(0, 200) } : {})
      })
      return { status: 200, body: { ok: true, tasks } }
    }
    if (path === '/v1/tasks' && method === 'POST') {
      const input = parseCreateTaskInput(await readBody(req, MAX_BODY_BYTES))
      const { task, created } = await store.create(identity, input)
      return { status: created ? 201 : 200, body: { ok: true, created, task } }
    }
    if (path === '/v1/import' && method === 'POST') {
      if (identity.kind !== 'admin') {
        throw new TaskStoreError('forbidden', 'only Ben (the admin token) can import')
      }
      const body = await readBody(req, MAX_IMPORT_BYTES)
      const record = asPlainRecord(body) ?? {}
      const exportJson = 'export' in record ? record.export : body
      const dryRun = url.searchParams.get('dryRun') === '1' || record.dryRun === true
      const report = await store.importLinear(
        identity,
        exportJson,
        this.deps.importOptions?.() ?? {},
        dryRun
      )
      return { status: 200, body: { ok: true, report } }
    }
    if (path === '/v1/sessions' || path.startsWith('/v1/sessions/') || path === '/v1/backend') {
      return this.sessionRoute(req, url, method, path, identity)
    }
    const match = TASK_PATH.exec(path)
    if (!match) {
      throw new TaskStoreError('not-found', `no route ${method} ${path.slice(0, 80)}`)
    }
    const id = match[1]!
    const action = match[2] ?? null
    if (action === null && method === 'GET') {
      return { status: 200, body: { ok: true, task: store.get(identity, id) } }
    }
    if (action === 'sessions' && method === 'POST') {
      const input = parseStartSessionBody(await readBody(req, MAX_BODY_BYTES))
      const result = await this.runtime().start(identity, id, input)
      return { status: result.reused ? 200 : 201, body: { ok: true, ...result } }
    }
    if (action === 'sessions' && method === 'GET') {
      return {
        status: 200,
        body: { ok: true, sessions: this.runtime().list(identity, { task: id, all: true }) }
      }
    }
    if (action === 'events' && method === 'GET') {
      return { status: 200, body: { ok: true, events: await store.events(identity, id) } }
    }
    const write = action === 'sessions' ? undefined : WRITE_ROUTES[`${method} ${action ?? ''}`]
    if (!write) {
      throw new TaskStoreError('not-found', `no route ${method} ${path.slice(0, 80)}`)
    }
    const task = await write(store, identity, id, await readBody(req, MAX_BODY_BYTES))
    return { status: 200, body: { ok: true, task } }
  }
}
