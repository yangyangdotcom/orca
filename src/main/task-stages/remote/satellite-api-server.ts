import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { TaskStoreError, type StoreIdentity } from '#shared/task-stages/task-store/task-store-types'
import type { BorcaSessionRuntime } from '../sessions/borca-session-runtime'
import { bearer, errorReply, json, readBody } from '../task-store/task-store-api-server'
import { isSessionPath, sessionRoute } from '../task-store/task-store-session-routes'
import { CentralUnreachable } from './central-client'
import type { CentralLink } from './central-link'
import { centralUnreachable } from './satellite-session-store'

/**
 * A satellite's local task API on 127.0.0.1 (docs/borca-rollout.md). Bots on this machine use it
 * exactly like the desktop's: the same CLI, commands, tokens and exit codes.
 * - Session routes run here: this machine's Borca owns these terminals. The bot's token is
 *   checked with the central store (remembered for a while, so local sessions keep working
 *   while the desktop is briefly away).
 * - Every other route (tasks, links, events, whoami) is passed to the central store unchanged,
 *   with the bot's own token: the central store stays the only writer and makes every id.
 * It listens on loopback only and never accepts the admin token.
 */

const MAX_BODY_BYTES = 1024 * 1024

export type SatelliteApiDeps = {
  link: CentralLink
  sessions: () => BorcaSessionRuntime | null
}

type Reply = { status: number; body: unknown }

async function rawBody(req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    size += buf.length
    if (size > MAX_BODY_BYTES) {
      throw new TaskStoreError(
        'too-large',
        `the request body is larger than ${MAX_BODY_BYTES} bytes`
      )
    }
    chunks.push(buf)
  }
  return chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : undefined
}

export class SatelliteApiServer {
  private servers: Server[] = []

  constructor(private readonly deps: SatelliteApiDeps) {}

  async listen(port: number): Promise<{ host: string; port: number }> {
    const server = createServer((req, res) => {
      void this.handle(req, res)
    })
    server.headersTimeout = 10_000
    server.requestTimeout = 60_000
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
    this.servers.push(server)
    const address = server.address()
    return { host: '127.0.0.1', port: typeof address === 'object' && address ? address.port : port }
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

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let reply: Reply
    try {
      reply = await this.route(req)
    } catch (error) {
      reply = errorReply(error)
    }
    if (!res.headersSent) {
      json(res, reply.status, reply.body)
    }
  }

  private async identify(req: IncomingMessage): Promise<StoreIdentity> {
    const identity = await this.deps.link.identify(bearer(req))
    const as = req.headers['x-borca-as']
    const claimed = typeof as === 'string' ? as.trim().toLowerCase() : ''
    if (claimed !== '' && identity.kind === 'bot' && claimed !== identity.bot) {
      throw new TaskStoreError('forbidden', `this token belongs to ${identity.bot}, not ${claimed}`)
    }
    return identity
  }

  private async route(req: IncomingMessage): Promise<Reply> {
    if (req.headers.origin !== undefined) {
      throw new TaskStoreError('forbidden', 'browser requests are not accepted')
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const method = req.method ?? 'GET'
    const path = url.pathname.replace(/\/+$/, '') || '/'
    if (path.startsWith('/v1/machine/')) {
      throw new TaskStoreError('not-found', `no route ${method} ${path.slice(0, 80)}`)
    }
    if (isSessionPath(path)) {
      const identity = await this.identify(req)
      return (await sessionRoute(this.deps.sessions, { url, method, path, identity }, () =>
        readBody(req, MAX_BODY_BYTES)
      ))!
    }
    // Bots only, even for forwarded routes: Ben's admin token never travels through a satellite.
    await this.identify(req)
    return this.forward(req, method, `${path}${url.search}`)
  }

  /** Task routes: the central store answers with the bot's own token and scope. */
  private async forward(
    req: IncomingMessage,
    method: string,
    pathAndQuery: string
  ): Promise<Reply> {
    const token = bearer(req)
    if (!token) {
      throw new TaskStoreError('unauthorized', 'missing token (Authorization: Bearer <token>)')
    }
    const body = method === 'GET' ? undefined : await rawBody(req)
    const as = typeof req.headers['x-borca-as'] === 'string' ? req.headers['x-borca-as'] : null
    try {
      const reply = await this.deps.link.client.call(method, pathAndQuery, {
        token,
        as,
        ...(body !== undefined ? { rawBody: body } : {}),
        timeoutMs: 25_000
      })
      return { status: reply.status, body: reply.body }
    } catch (error) {
      if (!(error instanceof CentralUnreachable)) {
        throw error
      }
      throw centralUnreachable(
        error.maybeSent
          ? `${error.message}; the change may or may not have been recorded there. Run \`orca borca-task get\`/\`list\` once the desktop is reachable before repeating a write (\`start\` with the same --key is always safe). Do not invent a task id.`
          : `${error.message}; nothing was recorded. Keep working in Herdr directly if you must, name tabs without a numbered id, and register them once the desktop is reachable. Do not invent a task id.`,
        { recorded: error.maybeSent ? 'maybe' : false }
      )
    }
  }
}
