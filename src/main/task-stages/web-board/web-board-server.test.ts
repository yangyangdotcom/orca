import { request } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BOT_MARK_PATH, botAvatarImage } from '../../../shared/task-stages/task-stages-bot-avatar'
import { BUNDLED_BOT_AVATAR_IMAGES } from '../../../shared/task-stages/task-stages-bot-avatar-images'
import { DEFAULT_BOTS } from '../../../shared/task-stages/task-stages-bots'
import type { HerdrTabReadResult } from '../../../shared/task-stages/task-stages-types'
import type { WebBoardView } from './web-board-model'
import { sseBoardMessage, WebBoardServer, WEB_BOARD_COOKIE } from './web-board-server'

const TOKEN = 'T'.repeat(43)

function view(over: Partial<WebBoardView> = {}): WebBoardView {
  return {
    enabled: true,
    bots: null,
    now: 1_000,
    generatedAt: 900,
    stages: [{ id: 'build', label: 'Build' }],
    cards: [
      {
        key: 'xy/a',
        game: 'xy',
        task: 'a',
        taskKey: null,
        machine: null,
        stage: 'build',
        flag: null,
        attention: false,
        hidden: null,
        state: 'working',
        activity: 'Editing',
        since: 500,
        turns: 2,
        steps: null,
        tabs: [{ terminal: 't1', tab: 'xy-a', role: 'build', state: 'working' }]
      }
    ],
    ...over
  }
}

type Res = {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: string
  bytes: Buffer
}

const servers: WebBoardServer[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()))
})

async function start(
  readTab = vi.fn(async (): Promise<HerdrTabReadResult> => ({ ok: true, output: 'a\nb\nc' }))
) {
  let current = view()
  const server = new WebBoardServer({
    token: TOKEN,
    view: () => current,
    readTab,
    botAvatar: (id) => {
      const bot = DEFAULT_BOTS.find((b) => b.id === id)
      return bot ? botAvatarImage(bot) : id === 'evil' ? 'file:///etc/passwd' : null
    }
  })
  servers.push(server)
  const { port } = await server.listen('127.0.0.1', 0)
  const get = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
    new Promise<Res>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const bytes = Buffer.concat(chunks)
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: bytes.toString('utf8'),
            bytes
          })
        })
      })
      req.on('error', reject)
      req.end()
    })
  return {
    server,
    port,
    get,
    readTab,
    setView: (next: WebBoardView) => (current = next)
  }
}

const cookie = { Cookie: `${WEB_BOARD_COOKIE}=${TOKEN}` }

describe('WebBoardServer auth', () => {
  it('rejects a missing or wrong token with 401 on every route', async () => {
    const s = await start()
    for (const path of [
      '/',
      '/app.js',
      '/events',
      '/api/tab?terminal=t1',
      '/manifest.webmanifest',
      '/icon-192.png',
      '/nope'
    ]) {
      expect((await s.get(path)).status, path).toBe(401)
    }
    expect((await s.get('/?token=wrong')).status).toBe(401)
    expect((await s.get('/', { Cookie: `${WEB_BOARD_COOKIE}=${'T'.repeat(42)}` })).status).toBe(401)
    expect((await s.get('/', { Authorization: 'Bearer nope' })).status).toBe(401)
    expect(s.readTab).not.toHaveBeenCalled()
  })

  it('turns ?token= into an HttpOnly SameSite=Strict cookie and redirects to the clean URL', async () => {
    const s = await start()
    const res = await s.get(`/?token=${TOKEN}`)
    expect(res.status).toBe(303)
    expect(res.headers.location).toBe('/')
    const setCookie = String(res.headers['set-cookie'])
    expect(setCookie).toContain(`${WEB_BOARD_COOKIE}=${TOKEN}`)
    expect(setCookie).toMatch(/HttpOnly/)
    expect(setCookie).toMatch(/SameSite=Strict/)
    expect(setCookie).toMatch(/Path=\//)
  })

  it('serves the page with the cookie or a Bearer header, with security headers', async () => {
    const s = await start()
    for (const headers of [cookie, { Authorization: `Bearer ${TOKEN}` }]) {
      const res = await s.get('/', headers)
      expect(res.status).toBe(200)
      expect(res.body).toContain('<title>Borca Board</title>')
      expect(res.body).toContain('apple-mobile-web-app-capable')
      expect(res.headers['content-security-policy']).toMatch(/default-src 'none'/)
      expect(res.headers['content-security-policy']).toMatch(/frame-ancestors 'none'/)
      expect(res.headers['content-security-policy']).not.toMatch(/unsafe-inline/)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.headers['referrer-policy']).toBe('no-referrer')
      expect(res.headers['x-frame-options']).toBe('DENY')
    }
    // No inline script or style, so the strict CSP holds.
    const page = (await s.get('/', cookie)).body
    expect(page).not.toMatch(/<script>(?!<)/)
    expect(page).not.toMatch(/<style|style=/)
  })

  it('refuses anything but GET', async () => {
    const s = await start()
    for (const method of ['POST', 'PUT', 'DELETE']) {
      expect((await s.get('/api/tab?terminal=t1', cookie, method)).status).toBe(405)
    }
  })
})

describe('WebBoardServer assets', () => {
  it('serves the script, manifest and icons', async () => {
    const s = await start()
    const js = await s.get('/app.js', cookie)
    expect(js.headers['content-type']).toMatch(/javascript/)
    expect(js.body).toContain("new EventSource('/events')")
    expect(js.body).not.toMatch(/innerHTML/)
    // The bot avatar mark is passed in from the shared module; colours go through CSSOM only.
    expect(() => new Function(js.body)).not.toThrow()
    expect(js.body).toContain(JSON.stringify(BOT_MARK_PATH))
    expect(js.body).not.toMatch(/setAttribute\('style'|cssText/)
    // Bot icons only from the board's own /bot-avatar/ route.
    expect(js.body).toContain('var AVATAR_URL = /^\\/bot-avatar\\/')
    const manifest = JSON.parse((await s.get('/manifest.webmanifest', cookie)).body)
    expect(manifest).toMatchObject({ name: 'Borca Board', display: 'standalone', scope: '/' })
    expect(manifest.start_url).toBe(`/?token=${TOKEN}`)
    const png = await s.get('/apple-touch-icon.png', cookie)
    expect(png.headers['content-type']).toBe('image/png')
    expect((await s.get('/icon.svg', cookie)).body).toContain('<svg')
  })
})

describe('WebBoardServer bot icons', () => {
  const mayouPng = Buffer.from(BUNDLED_BOT_AVATAR_IMAGES.mayou!.split(',')[1]!, 'base64')

  it('serves a bot icon as PNG behind the token, under the same CSP', async () => {
    const s = await start()
    const ok = await s.get('/bot-avatar/mayou.png?v=abc', cookie)
    expect(ok.status).toBe(200)
    expect(ok.headers['content-type']).toBe('image/png')
    expect(ok.bytes.equals(mayouPng)).toBe(true)
    expect(ok.headers['cache-control']).toBe('private, max-age=86400')
    expect(ok.headers['content-security-policy']).toBe(
      (await s.get('/', cookie)).headers['content-security-policy']
    )
    expect(ok.headers['x-content-type-options']).toBe('nosniff')
    const uuid = await s.get('/bot-avatar/78de0b09-f5e2-41a2-9e43-a5413ae7ac77.png', cookie)
    expect(uuid.status).toBe(200)
    expect((await s.get('/bot-avatar/mayou.png')).status).toBe(401)
    expect((await s.get('/bot-avatar/mayou.png', { Cookie: `${WEB_BOARD_COOKIE}=x` })).status).toBe(
      401
    )
  })

  it('404s unknown bots, non-PNG sources and anything path-like', async () => {
    const s = await start()
    for (const path of [
      '/bot-avatar/nobody.png',
      '/bot-avatar/evil.png',
      '/bot-avatar/mayou',
      '/bot-avatar/mayou.svg',
      '/bot-avatar/MAYOU.png',
      '/bot-avatar/../bot-avatar/mayou.png/x',
      '/bot-avatar/..%2F..%2Fetc%2Fpasswd.png',
      '/bot-avatar/%2e%2e.png',
      '/bot-avatar/.png',
      '/bot-avatar/mayou.png/extra',
      '/resources/borca/bot-avatars/mayou.png'
    ]) {
      const res = await s.get(path, cookie)
      expect([path, res.status]).toEqual([path, 404])
      expect(res.headers['content-type']).not.toBe('image/png')
    }
  })
})

describe('WebBoardServer SSE', () => {
  it('formats one board event with the JSON view', () => {
    const message = sseBoardMessage(view())
    expect(message.startsWith('event: board\ndata: ')).toBe(true)
    expect(message.endsWith('\n\n')).toBe(true)
    const data = JSON.parse(message.slice('event: board\ndata: '.length).trim())
    expect(data).toMatchObject({ enabled: true, now: 1_000, cards: [{ key: 'xy/a', since: 500 }] })
  })

  it('sends the board on connect and pushes changes', async () => {
    const s = await start()
    const events: string[] = []
    await new Promise<void>((resolve, reject) => {
      const req = request(
        { host: '127.0.0.1', port: s.port, path: '/events', headers: cookie },
        (res) => {
          expect(res.statusCode).toBe(200)
          expect(res.headers['content-type']).toMatch(/text\/event-stream/)
          res.setEncoding('utf8')
          let buffer = ''
          res.on('data', (chunk: string) => {
            buffer += chunk
            const parts = buffer.split('\n\n')
            buffer = parts.pop() ?? ''
            for (const part of parts) {
              if (part.startsWith('event: board')) {
                events.push(part)
                if (events.length === 1) {
                  s.setView(view({ cards: [] }))
                  s.server.publish()
                  // Unchanged board: not sent again.
                  s.server.publish()
                } else {
                  req.destroy()
                  resolve()
                }
              }
            }
          })
        }
      )
      req.on('error', (error) => (events.length >= 2 ? resolve() : reject(error)))
      req.end()
    })
    expect(events).toHaveLength(2)
    const second = JSON.parse(events[1]!.split('\ndata: ')[1]!)
    expect(second.cards).toEqual([])
  })
})

describe('WebBoardServer tab output', () => {
  it('reads only terminals on the board, returns the tail, and caches briefly', async () => {
    const s = await start()
    expect((await s.get('/api/tab?terminal=t99', cookie)).status).toBe(404)
    expect((await s.get('/api/tab?terminal=bad%20id', cookie)).status).toBe(404)
    const res = await s.get('/api/tab?terminal=t1', cookie)
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ ok: true, output: 'a\nb\nc' })
    await s.get('/api/tab?terminal=t1', cookie)
    expect(s.readTab).toHaveBeenCalledTimes(1)
    expect(s.readTab).toHaveBeenCalledWith('t1')
  })

  it('rate-limits real reads to 5 per 10 s', async () => {
    const s = await start()
    const tabs = Array.from({ length: 7 }, (_, i) => ({
      terminal: `t${i}`,
      tab: `x${i}`,
      role: 'build' as const,
      state: 'idle' as const
    }))
    s.setView(view({ cards: [{ ...view().cards[0]!, tabs }] }))
    const statuses: number[] = []
    for (const tab of tabs) {
      statuses.push((await s.get(`/api/tab?terminal=${tab.terminal}`, cookie)).status)
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429])
    expect(s.readTab).toHaveBeenCalledTimes(5)
  })
})
