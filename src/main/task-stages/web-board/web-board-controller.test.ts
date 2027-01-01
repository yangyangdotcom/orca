import { createServer } from 'node:net'
import { request } from 'node:http'
import type { NetworkInterfaceInfo } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebBoardController } from './web-board-controller'
import type { InterfaceMap } from './web-board-bind'

const TOKEN = 'k'.repeat(43)

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = createServer()
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address()
      const port = address && typeof address === 'object' ? address.port : 0
      srv.close(() => resolve(port))
    })
  })
}

function status(port: number, path: string): Promise<number> {
  return new Promise((resolve) => {
    const req = request({ host: '127.0.0.1', port, path }, (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.on('error', () => resolve(-1))
    req.end()
  })
}

const lan: InterfaceMap = {
  eth0: [{ address: '192.168.1.9', family: 'IPv4', internal: false } as NetworkInterfaceInfo]
}

const controllers: WebBoardController[] = []
afterEach(async () => {
  await Promise.all(controllers.splice(0).map((c) => c.stop()))
})

function controller(interfaces: InterfaceMap = lan) {
  const log = vi.fn()
  const c = new WebBoardController({
    profileDir: '/nonexistent',
    readTab: async () => ({ ok: true, output: '' }),
    log,
    interfaces: () => interfaces,
    loadToken: async () => TOKEN
  })
  controllers.push(c)
  return { c, log }
}

describe('WebBoardController', () => {
  it('does nothing while webBoard is off', async () => {
    const { c, log } = controller()
    await c.sync({ enabled: false, port: 6790, bind: 'tailscale' })
    await c.sync(null)
    expect(c.url).toBeNull()
    expect(log).not.toHaveBeenCalled()
  })

  it('refuses 0.0.0.0 and LAN addresses and logs it once', async () => {
    const { c, log } = controller()
    for (const bind of ['0.0.0.0', '192.168.1.9', '::']) {
      await c.sync({ enabled: true, port: 6790, bind })
      await c.sync({ enabled: true, port: 6790, bind })
      expect(c.url).toBeNull()
    }
    expect(log).toHaveBeenCalledTimes(3)
    expect(log.mock.calls.every(([m]) => /refusing to bind/.test(String(m)))).toBe(true)
  })

  it('waits without a Tailscale address and says so once', async () => {
    const { c, log } = controller()
    for (let i = 0; i < 3; i += 1) {
      await c.sync({ enabled: true, port: 6790, bind: 'tailscale' })
    }
    expect(c.url).toBeNull()
    expect(log).toHaveBeenCalledTimes(1)
    expect(String(log.mock.calls[0]![0])).toMatch(/no Tailscale IPv4/)
  })

  it('listens on 127.0.0.1 for local testing, logs the URL, rebinds and stops', async () => {
    const { c, log } = controller()
    const port = await freePort()
    await c.sync({ enabled: true, port, bind: '127.0.0.1' })
    expect(c.url).toBe(`http://127.0.0.1:${port}/?token=${TOKEN}`)
    expect(
      log.mock.calls.some(([m]) => String(m).includes(`open http://127.0.0.1:${port}/?token=`))
    ).toBe(true)
    expect(await status(port, '/')).toBe(401)
    expect(await status(port, `/?token=${TOKEN}`)).toBe(303)
    const port2 = await freePort()
    await c.sync({ enabled: true, port: port2, bind: '127.0.0.1' })
    expect(await status(port, '/')).toBe(-1)
    expect(await status(port2, '/')).toBe(401)
    await c.sync({ enabled: false, port: port2, bind: '127.0.0.1' })
    expect(c.url).toBeNull()
    expect(await status(port2, '/')).toBe(-1)
  })

  it('logs a listen failure once and does not throw', async () => {
    const { c, log } = controller()
    const blocker = createServer()
    const port = await new Promise<number>((resolve) =>
      blocker.listen(0, '127.0.0.1', () => {
        const a = blocker.address()
        resolve(a && typeof a === 'object' ? a.port : 0)
      })
    )
    try {
      await c.sync({ enabled: true, port, bind: '127.0.0.1' })
      await c.sync({ enabled: true, port, bind: '127.0.0.1' })
      expect(c.url).toBeNull()
      expect(log.mock.calls.filter(([m]) => /could not listen/.test(String(m)))).toHaveLength(1)
    } finally {
      await new Promise((resolve) => blocker.close(resolve))
    }
  })
})
