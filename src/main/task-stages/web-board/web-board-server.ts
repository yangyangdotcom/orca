import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { isPngDataUri } from '../../../shared/task-stages/task-stages-bot-avatar'
import type { HerdrTabReadResult } from '../../../shared/task-stages/task-stages-types'
import type { StoreHistoryEntry } from '#shared/task-stages/task-store/task-store-board'
import { isHerdrTerminalId } from '../herdr-commands'
import {
  WEB_BOARD_CSS,
  WEB_BOARD_HTML,
  WEB_BOARD_ICON_SVG,
  webBoardIconPng,
  webBoardManifest
} from './web-board-assets'
import { WEB_BOARD_CLIENT_JS } from './web-board-client'
import { webBoardTerminals, type WebBoardView } from './web-board-model'
import { webBoardTokenMatches } from './web-board-token'

/**
 * The phone board's HTTP server: read-only pages, an SSE stream of the board, and rate-limited
 * reads of a terminal's last output. Every route needs the token (query once, then the cookie,
 * or a Bearer header); there is no route that sends to, moves or closes anything.
 */
export const WEB_BOARD_COOKIE = 'borca_board'
const COOKIE_MAX_AGE_S = 365 * 24 * 60 * 60
const SSE_PING_MS = 15_000
/** Time-dependent fields (stalled minutes, idle hiding) are rebuilt this often for SSE clients. */
const SSE_REFRESH_MS = 30_000
const MAX_SSE_CLIENTS = 16
/** Tab reads: one per terminal per 2 s (cached), and at most 5 real reads per 10 s overall. */
const TAB_CACHE_MS = 2_000
const TAB_WINDOW_MS = 10_000
const TAB_WINDOW_MAX = 5
const TAB_OUTPUT_LINES = 20
/** GET /bot-avatar/<bot id>.png (ids as task-stages-bots.ts parses them). */
const BOT_AVATAR_PATH = /^\/bot-avatar\/([a-z0-9][a-z0-9_.-]{0,63})\.png$/
/** Icon URLs carry ?v=<hash of the image>, so a changed icon gets a new URL. */
const BOT_AVATAR_CACHE = 'private, max-age=86400'
const MAX_AVATAR_CACHE = 64

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join('; ')

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': CSP,
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
}

export type WebBoardServerDeps = {
  token: string
  /** The board as of now (rebuilt per call so elapsed-based fields are fresh). */
  view: () => WebBoardView
  readTab: (terminal: string) => Promise<HerdrTabReadResult>
  /** A bot's icon as a PNG data URI (shared botAvatarImage), or null: no icon, or unknown bot. */
  botAvatar?: (botId: string) => string | null
  /** Borca task store History of one project, searched; null = no such store project (404). */
  history?: (project: string, query: string) => StoreHistoryEntry[] | null
  now?: () => number
}

export type WebBoardAuth = 'ok' | 'query' | 'denied'

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of (header ?? '').split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0) {
      const name = part.slice(0, eq).trim()
      try {
        out[name] = decodeURIComponent(part.slice(eq + 1).trim())
      } catch {
        // Ignore a malformed cookie.
      }
    }
  }
  return out
}

/** 'query': the token came in ?token= (valid), so the caller sets the cookie and redirects. */
export function authenticateWebBoardRequest(
  req: Pick<IncomingMessage, 'headers'>,
  url: URL,
  token: string
): WebBoardAuth {
  const queryToken = url.searchParams.get('token')
  if (queryToken !== null) {
    return webBoardTokenMatches(queryToken, token) ? 'query' : 'denied'
  }
  const auth = req.headers.authorization
  if (typeof auth === 'string' && /^Bearer\s+/i.test(auth)) {
    return webBoardTokenMatches(auth.replace(/^Bearer\s+/i, '').trim(), token) ? 'ok' : 'denied'
  }
  return webBoardTokenMatches(parseCookies(req.headers.cookie)[WEB_BOARD_COOKIE], token)
    ? 'ok'
    : 'denied'
}

/** One SSE message: `event: board` + the JSON view on one data line. */
export function sseBoardMessage(view: WebBoardView): string {
  return `event: board\ndata: ${JSON.stringify(view)}\n\n`
}

export class WebBoardServer {
  private server: Server | null = null
  private clients = new Set<ServerResponse>()
  private lastSent = ''
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private refreshTimer: ReturnType<typeof setInterval> | null = null
  private tabCache = new Map<string, { at: number; result: HerdrTabReadResult }>()
  private tabReads: number[] = []
  private tabInFlight = new Map<string, Promise<HerdrTabReadResult>>()
  private avatarPngs = new Map<string, Buffer>()

  constructor(private readonly deps: WebBoardServerDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  get clientCount(): number {
    return this.clients.size
  }

  listen(host: string, port: number): Promise<{ host: string; port: number }> {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        this.handle(req, res).catch(() => {
          if (!res.headersSent) {
            this.send(res, 500, 'text/plain; charset=utf-8', 'error')
          } else {
            res.end()
          }
        })
      })
      server.headersTimeout = 10_000
      server.requestTimeout = 15_000
      server.once('error', reject)
      server.listen({ host, port, exclusive: true }, () => {
        server.off('error', reject)
        this.server = server
        const address = server.address()
        this.pingTimer = setInterval(() => this.writeAll(': ping\n\n'), SSE_PING_MS)
        this.refreshTimer = setInterval(() => this.publish(), SSE_REFRESH_MS)
        resolve({
          host,
          port: address && typeof address === 'object' ? address.port : port
        })
      })
    })
  }

  async close(): Promise<void> {
    if (this.pingTimer) {
      clearInterval(this.pingTimer)
      this.pingTimer = null
    }
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer)
      this.refreshTimer = null
    }
    for (const client of this.clients) {
      client.end()
    }
    this.clients.clear()
    const server = this.server
    this.server = null
    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
    }
  }

  /** Pushes the current board to SSE clients when it differs from the last push. */
  publish(): void {
    if (this.clients.size === 0) {
      return
    }
    const view = this.deps.view()
    const key = JSON.stringify({ ...view, now: 0 })
    if (key === this.lastSent) {
      return
    }
    this.lastSent = key
    this.writeAll(sseBoardMessage(view))
  }

  private writeAll(text: string): void {
    for (const client of this.clients) {
      client.write(text)
    }
  }

  private send(
    res: ServerResponse,
    status: number,
    type: string,
    body: string | Buffer,
    extra: Record<string, string | string[]> = {}
  ): void {
    res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, ...extra })
    res.end(body)
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'GET') {
      this.send(res, 405, 'text/plain; charset=utf-8', 'read-only', { Allow: 'GET' })
      return
    }
    const url = new URL(req.url ?? '/', 'http://board.invalid')
    const auth = authenticateWebBoardRequest(req, url, this.deps.token)
    if (auth === 'denied') {
      this.send(
        res,
        401,
        'text/plain; charset=utf-8',
        'Unauthorized. Open the board link with its token.'
      )
      return
    }
    if (auth === 'query') {
      res.writeHead(303, {
        ...SECURITY_HEADERS,
        'Set-Cookie': `${WEB_BOARD_COOKIE}=${encodeURIComponent(this.deps.token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${COOKIE_MAX_AGE_S}`,
        Location: url.pathname === '/' || url.pathname === '' ? '/' : url.pathname
      })
      res.end()
      return
    }
    switch (url.pathname) {
      case '/':
        return this.send(res, 200, 'text/html; charset=utf-8', WEB_BOARD_HTML)
      case '/app.js':
        return this.send(res, 200, 'text/javascript; charset=utf-8', WEB_BOARD_CLIENT_JS)
      case '/app.css':
        return this.send(res, 200, 'text/css; charset=utf-8', WEB_BOARD_CSS)
      case '/manifest.webmanifest':
        return this.send(res, 200, 'application/manifest+json', webBoardManifest(this.deps.token))
      case '/icon.svg':
        return this.send(res, 200, 'image/svg+xml', WEB_BOARD_ICON_SVG)
      case '/apple-touch-icon.png':
        return this.send(res, 200, 'image/png', webBoardIconPng(180))
      case '/icon-192.png':
        return this.send(res, 200, 'image/png', webBoardIconPng(192))
      case '/icon-512.png':
        return this.send(res, 200, 'image/png', webBoardIconPng(512))
      case '/api/ping':
        return this.send(res, 200, 'application/json', '{"ok":true}')
      case '/api/board':
        return this.send(res, 200, 'application/json', JSON.stringify(this.deps.view()))
      case '/api/tab':
        return this.handleTab(res, url.searchParams.get('terminal') ?? '')
      case '/api/history':
        return this.handleHistory(res, url)
      case '/events':
        return this.handleEvents(req, res)
      default:
        return this.handleBotAvatar(res, url.pathname)
    }
  }

  /** Read-only History of a store-backed project (docs/borca-task-store.md). */
  private handleHistory(res: ServerResponse, url: URL): void {
    const entries = this.deps.history?.(
      url.searchParams.get('project') ?? '',
      url.searchParams.get('q') ?? ''
    )
    if (!entries) {
      this.send(res, 404, 'application/json', '{"ok":false,"error":"no history for that project"}')
      return
    }
    this.send(res, 200, 'application/json', JSON.stringify({ ok: true, entries }))
  }

  /** A bot's icon, decoded from its checked PNG data URI. Unknown bot or no icon: 404. */
  private handleBotAvatar(res: ServerResponse, pathname: string): void {
    const id = BOT_AVATAR_PATH.exec(pathname)?.[1]
    const image = id ? (this.deps.botAvatar?.(id) ?? null) : null
    if (typeof image !== 'string' || !isPngDataUri(image)) {
      this.send(res, 404, 'text/plain; charset=utf-8', 'not found')
      return
    }
    let png = this.avatarPngs.get(image)
    if (!png) {
      png = Buffer.from(image.slice(image.indexOf(',') + 1), 'base64')
      if (this.avatarPngs.size >= MAX_AVATAR_CACHE) {
        this.avatarPngs.clear()
      }
      this.avatarPngs.set(image, png)
    }
    this.send(res, 200, 'image/png', png, { 'Cache-Control': BOT_AVATAR_CACHE })
  }

  private handleEvents(req: IncomingMessage, res: ServerResponse): void {
    if (this.clients.size >= MAX_SSE_CLIENTS) {
      this.send(res, 503, 'text/plain; charset=utf-8', 'too many viewers')
      return
    }
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': 'text/event-stream; charset=utf-8',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    })
    res.write('retry: 5000\n\n')
    res.write(sseBoardMessage(this.deps.view()))
    this.clients.add(res)
    req.socket.setKeepAlive(true)
    req.socket.setTimeout(0)
    const drop = (): void => {
      this.clients.delete(res)
    }
    req.once('close', drop)
    res.once('close', drop)
  }

  private async handleTab(res: ServerResponse, terminal: string): Promise<void> {
    if (!isHerdrTerminalId(terminal) || !webBoardTerminals(this.deps.view()).has(terminal)) {
      this.send(res, 404, 'application/json', '{"ok":false,"error":"unknown terminal"}')
      return
    }
    const now = this.now()
    const cached = this.tabCache.get(terminal)
    let result: HerdrTabReadResult
    if (cached && now - cached.at < TAB_CACHE_MS) {
      result = cached.result
    } else if (this.tabInFlight.has(terminal)) {
      result = await this.tabInFlight.get(terminal)!
    } else {
      this.tabReads = this.tabReads.filter((at) => now - at < TAB_WINDOW_MS)
      if (this.tabReads.length >= TAB_WINDOW_MAX) {
        this.send(res, 429, 'application/json', '{"ok":false,"error":"too many reads"}', {
          'Retry-After': '5'
        })
        return
      }
      this.tabReads.push(now)
      const read = this.deps.readTab(terminal)
      this.tabInFlight.set(terminal, read)
      try {
        result = await read
      } finally {
        this.tabInFlight.delete(terminal)
      }
      this.tabCache.set(terminal, { at: this.now(), result })
    }
    const output = result.output.split('\n').slice(-TAB_OUTPUT_LINES).join('\n')
    this.send(
      res,
      200,
      'application/json',
      JSON.stringify({ ok: result.ok, output, ...(result.error ? { error: result.error } : {}) })
    )
  }
}
