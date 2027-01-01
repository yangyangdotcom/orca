import { describe, expect, it } from 'vitest'
import type { NetworkInterfaceInfo } from 'node:os'
import {
  detectTailscaleIPv4,
  isTailscaleIPv4,
  resolveWebBoardBind,
  type InterfaceMap
} from './web-board-bind'
import { DEFAULT_WEB_BOARD_CONFIG, normalizeWebBoardConfig } from './web-board-config'
import { normalizeTaskStagesConfig } from '../task-stages-config'

const info = (address: string, family: string | number = 'IPv4', internal = false) =>
  ({
    address,
    family,
    internal,
    netmask: '',
    mac: '',
    cidr: null
  }) as unknown as NetworkInterfaceInfo

const lanOnly: InterfaceMap = {
  lo: [info('127.0.0.1', 'IPv4', true)],
  eth0: [info('192.168.1.20'), info('fe80::1', 'IPv6')]
}
const withTailscale: InterfaceMap = {
  ...lanOnly,
  tailscale0: [info('100.101.102.103'), info('fd7a:115c:a1e0::1', 'IPv6')]
}

describe('isTailscaleIPv4', () => {
  it('accepts exactly 100.64.0.0/10', () => {
    for (const ip of ['100.64.0.0', '100.101.102.103', '100.127.255.255']) {
      expect(isTailscaleIPv4(ip)).toBe(true)
    }
    for (const ip of [
      '100.63.255.255',
      '100.128.0.1',
      '10.0.0.1',
      '192.168.1.2',
      '0.0.0.0',
      '100.64.0',
      '100.64.0.256',
      'x'
    ]) {
      expect(isTailscaleIPv4(ip)).toBe(false)
    }
  })
})

describe('detectTailscaleIPv4', () => {
  it('finds the Tailscale IPv4 and ignores LAN, IPv6 and loopback', () => {
    expect(detectTailscaleIPv4(withTailscale)).toBe('100.101.102.103')
    expect(detectTailscaleIPv4(lanOnly)).toBeNull()
    // Older Node reports family as a number; macOS names the interface utunN.
    expect(detectTailscaleIPv4({ utun4: [info('100.80.1.2', 4)] })).toBe('100.80.1.2')
  })

  it('prefers an interface named like Tailscale when a CGNAT address is also elsewhere', () => {
    expect(
      detectTailscaleIPv4({ wwan0: [info('100.70.0.9')], Tailscale: [info('100.99.0.1')] })
    ).toBe('100.99.0.1')
  })
})

describe('resolveWebBoardBind', () => {
  it('binds "tailscale" to the detected address, or waits when there is none', () => {
    expect(resolveWebBoardBind('tailscale', withTailscale)).toEqual({
      ok: true,
      host: '100.101.102.103',
      loopback: false
    })
    expect(resolveWebBoardBind('tailscale', lanOnly)).toMatchObject({ ok: false, retry: true })
  })

  it('accepts an explicit Tailscale IPv4 only when this machine has it', () => {
    expect(resolveWebBoardBind('100.101.102.103', withTailscale)).toMatchObject({ ok: true })
    expect(resolveWebBoardBind('100.101.102.104', withTailscale)).toMatchObject({
      ok: false,
      retry: true
    })
  })

  it('allows 127.0.0.1 for local testing, flagged as loopback', () => {
    expect(resolveWebBoardBind('127.0.0.1', lanOnly)).toEqual({
      ok: true,
      host: '127.0.0.1',
      loopback: true
    })
  })

  it('refuses 0.0.0.0, ::, LAN addresses and host names for good', () => {
    for (const bind of [
      '0.0.0.0',
      '::',
      '[::]',
      '192.168.1.20',
      '10.0.0.5',
      'localhost',
      '::1',
      'desktop.tailnet.ts.net',
      '100.128.0.1'
    ]) {
      const result = resolveWebBoardBind(bind, withTailscale)
      expect(result, bind).toMatchObject({ ok: false, retry: false })
      expect(result.ok ? '' : result.message).toMatch(/refusing to bind/)
    }
  })
})

describe('webBoard config', () => {
  it('is off by default on port 6790 bound to tailscale', () => {
    expect(DEFAULT_WEB_BOARD_CONFIG).toEqual({ enabled: false, port: 6790, bind: 'tailscale' })
    expect(normalizeTaskStagesConfig({ enabled: true }).webBoard).toEqual(DEFAULT_WEB_BOARD_CONFIG)
    expect(normalizeTaskStagesConfig(null).webBoard).toEqual(DEFAULT_WEB_BOARD_CONFIG)
  })

  it('parses enabled, port and bind, falling back on bad values', () => {
    expect(normalizeWebBoardConfig({ enabled: true, port: 7001, bind: ' 100.64.1.2 ' })).toEqual({
      enabled: true,
      port: 7001,
      bind: '100.64.1.2'
    })
    expect(normalizeWebBoardConfig({ enabled: 'yes', port: 80, bind: '' })).toEqual(
      DEFAULT_WEB_BOARD_CONFIG
    )
    expect(normalizeWebBoardConfig({ port: 70000 }).port).toBe(6790)
    expect(normalizeWebBoardConfig({ port: 6790.5 }).port).toBe(6790)
    expect(normalizeWebBoardConfig([1]).enabled).toBe(false)
    // Kept as written: the resolver refuses it and logs, instead of silently changing it.
    expect(normalizeWebBoardConfig({ bind: '0.0.0.0' }).bind).toBe('0.0.0.0')
  })
})
