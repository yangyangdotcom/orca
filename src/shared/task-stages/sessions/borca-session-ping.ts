/**
 * Bot pings for Borca-managed sessions (spec 2.5; docs/borca-terminals-pilot.md, "Pings").
 *
 * The body has the same fields, in the same order, as the Herdr/wmux hook `wmux-ping.ps1` posts
 * today, so the routine that relays Herdr pings can read it unchanged. Borca adds `mux: "borca"`,
 * the project, task, session, bot and a unique event id. The signature is the hook's as well:
 * header `t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>." + body)>`.
 *
 * Pure: building and signing take the secret as bytes; reading files and posting live in main.
 */

export type BorcaPingEvent = 'stopped' | 'waiting'

/** Why Borca pings: Claude finished a turn, needs input, or errored / exited. */
export type BorcaPingReason = 'turn-finished' | 'needs-input' | 'errored' | 'exited'

export type BorcaPingInput = {
  reason: BorcaPingReason
  /** Claude's session id when the hook reported it; "" otherwise. */
  claudeSessionId: string
  cwd: string
  /** The bot's usual Herdr space name (e.g. "mayou"), so prefix routing keeps working. */
  spaceName: string
  /** Terminal title, e.g. "ZHY-241-mayou-brade-client". */
  tab: string
  /** Borca session id ("ZHY-241-s1"), used as the terminal id in the payload. */
  session: string
  /** Orca's handle of the terminal, for humans reading the ping. */
  terminalHandle: string
  host: string
  /** Epoch ms of the change. */
  at: number
  lastMessage: string
  /** What the hook reported for a wait (permission tool, question) or an error. */
  notification: string
  project: string
  task: string
  bot: string
  eventId: string
}

/** The hook trims the last message to its final 1500 characters. */
export const PING_LAST_MESSAGE_CHARS = 1500

/** "2027-01-02 11:04:05" in MYT (UTC+8), the hook's `time_sgt` format. */
export function mytTime(ms: number): string {
  const d = new Date(ms + 8 * 3_600_000)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  )
}

export function pingEventOf(reason: BorcaPingReason): BorcaPingEvent {
  return reason === 'needs-input' ? 'waiting' : 'stopped'
}

/** The hook's `hook` field: the Claude hook name that would have fired. */
function hookNameOf(reason: BorcaPingReason): string {
  switch (reason) {
    case 'needs-input':
      return 'Notification'
    case 'errored':
      return 'StopFailure'
    case 'exited':
      return 'SessionEnd'
    case 'turn-finished':
      return 'Stop'
  }
}

/**
 * Field order follows wmux-ping.ps1: event, hook, notification, session_id, cwd, transcript_path,
 * wmux_workspace, wmux_workspace_name, wmux_pty, wmux_surface, host, time_sgt, last_message, then
 * the Herdr additions (mux, herdr_tab) and Borca's own fields.
 */
export function buildPingPayload(input: BorcaPingInput): Record<string, string> {
  const last =
    input.lastMessage.length > PING_LAST_MESSAGE_CHARS
      ? input.lastMessage.slice(-PING_LAST_MESSAGE_CHARS)
      : input.lastMessage
  return {
    event: pingEventOf(input.reason),
    hook: hookNameOf(input.reason),
    notification: input.notification.slice(0, 500),
    session_id: input.claudeSessionId,
    cwd: input.cwd,
    transcript_path: '',
    wmux_workspace: '',
    wmux_workspace_name: input.spaceName,
    wmux_pty: input.session,
    wmux_surface: input.terminalHandle,
    host: input.host,
    time_sgt: mytTime(input.at),
    last_message: last,
    mux: 'borca',
    herdr_tab: input.tab,
    borca_reason: input.reason,
    borca_project: input.project,
    borca_task: input.task,
    borca_session: input.session,
    borca_bot: input.bot,
    borca_event_id: input.eventId
  }
}

export type HmacSha256 = (key: Uint8Array, data: Uint8Array) => string

/** Header value `t=<t>,v1=<hex>` over "<t>." + body, exactly as wmux-ping.ps1 signs. */
export function signPingBody(
  body: string,
  secret: string,
  unixSeconds: number,
  hmac: HmacSha256
): string {
  const encoder = new TextEncoder()
  const t = String(Math.floor(unixSeconds))
  const prefix = encoder.encode(`${t}.`)
  const bytes = encoder.encode(body)
  const data = new Uint8Array(prefix.length + bytes.length)
  data.set(prefix, 0)
  data.set(bytes, prefix.length)
  return `t=${t},v1=${hmac(encoder.encode(secret.trim()), data)}`
}
