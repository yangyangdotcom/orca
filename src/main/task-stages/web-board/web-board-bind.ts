import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os'

/**
 * Where the phone board may listen. Only this machine's Tailscale IPv4 (100.64.0.0/10, the CGNAT
 * range Tailscale assigns) or, for local testing, 127.0.0.1. Never 0.0.0.0, ::, a LAN address or a
 * host name: the board must not be reachable from anything but the tailnet.
 */
export const WEB_BOARD_LOOPBACK = '127.0.0.1'

export type InterfaceMap = NodeJS.Dict<NetworkInterfaceInfo[]>

export type WebBoardBind =
  | { ok: true; host: string; loopback: boolean }
  /** retry: the setting is allowed but the address is not on this machine (yet). */
  | { ok: false; retry: boolean; message: string }

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

function ipv4Octets(value: string): number[] | null {
  const match = IPV4.exec(value)
  if (!match) {
    return null
  }
  const octets = match.slice(1).map(Number)
  return octets.every((n) => n >= 0 && n <= 255) ? octets : null
}

/** 100.64.0.0/10: first octet 100, second 64–127. */
export function isTailscaleIPv4(value: string): boolean {
  const octets = ipv4Octets(value)
  return octets !== null && octets[0] === 100 && octets[1]! >= 64 && octets[1]! <= 127
}

const isIPv4Family = (family: string | number): boolean => family === 'IPv4' || family === 4

function localIPv4s(interfaces: InterfaceMap): { name: string; address: string }[] {
  const out: { name: string; address: string }[] = []
  for (const [name, infos] of Object.entries(interfaces)) {
    for (const info of infos ?? []) {
      if (isIPv4Family(info.family) && !info.internal) {
        out.push({ name, address: info.address })
      }
    }
  }
  return out
}

/** This machine's Tailscale IPv4, preferring an interface named like Tailscale's; null if none. */
export function detectTailscaleIPv4(interfaces: InterfaceMap = networkInterfaces()): string | null {
  const candidates = localIPv4s(interfaces).filter((i) => isTailscaleIPv4(i.address))
  const named = candidates.find((i) => /tailscale|^utun|^ts\d/i.test(i.name))
  return (named ?? candidates[0])?.address ?? null
}

export function resolveWebBoardBind(
  bind: string,
  interfaces: InterfaceMap = networkInterfaces()
): WebBoardBind {
  const value = bind.trim()
  if (value.toLowerCase() === 'tailscale') {
    const host = detectTailscaleIPv4(interfaces)
    return host
      ? { ok: true, host, loopback: false }
      : { ok: false, retry: true, message: 'no Tailscale IPv4 (100.64.0.0/10) on this machine' }
  }
  if (value === WEB_BOARD_LOOPBACK) {
    return { ok: true, host: value, loopback: true }
  }
  if (isTailscaleIPv4(value)) {
    return localIPv4s(interfaces).some((i) => i.address === value)
      ? { ok: true, host: value, loopback: false }
      : { ok: false, retry: true, message: `${value} is not an address of this machine` }
  }
  return {
    ok: false,
    retry: false,
    message: `refusing to bind ${JSON.stringify(value)}: webBoard.bind must be "tailscale", a Tailscale IPv4 (100.64.0.0/10) or 127.0.0.1; 0.0.0.0, ::, LAN addresses and host names are never allowed`
  }
}
