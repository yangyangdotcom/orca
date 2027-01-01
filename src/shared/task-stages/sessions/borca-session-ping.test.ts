import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { buildPingPayload, mytTime, signPingBody, type BorcaPingInput } from './borca-session-ping'

const INPUT: BorcaPingInput = {
  reason: 'turn-finished',
  claudeSessionId: 'c0ffee00-0000-4000-8000-000000000001',
  cwd: 'C:/Users/User/Documents/DL/fixture-repo',
  spaceName: 'mayou',
  tab: 'ZHY-241-mayou-brade-client',
  session: 'ZHY-241-s1',
  terminalHandle: 'term_fixture',
  host: 'win-pc-dr4bfhs',
  at: Date.UTC(2027, 0, 2, 3, 4, 5),
  lastMessage: 'Fixture: build passed.',
  notification: '',
  project: 'zhy',
  task: 'ZHY-241',
  bot: 'mayou',
  eventId: 'evt-1'
}

const HERDR_HOOK_FIELDS = [
  'event',
  'hook',
  'notification',
  'session_id',
  'cwd',
  'transcript_path',
  'wmux_workspace',
  'wmux_workspace_name',
  'wmux_pty',
  'wmux_surface',
  'host',
  'time_sgt',
  'last_message',
  'mux',
  'herdr_tab'
]

describe('Borca ping payload', () => {
  it("keeps the Herdr hook's fields in its order, then adds Borca's own", () => {
    const payload = buildPingPayload(INPUT)
    expect(Object.keys(payload).slice(0, HERDR_HOOK_FIELDS.length)).toEqual(HERDR_HOOK_FIELDS)
    expect(payload).toMatchObject({
      event: 'stopped',
      hook: 'Stop',
      session_id: INPUT.claudeSessionId,
      wmux_workspace_name: 'mayou',
      wmux_pty: 'ZHY-241-s1',
      mux: 'borca',
      herdr_tab: 'ZHY-241-mayou-brade-client',
      time_sgt: '2027-01-02 11:04:05',
      borca_project: 'zhy',
      borca_task: 'ZHY-241',
      borca_session: 'ZHY-241-s1',
      borca_bot: 'mayou',
      borca_event_id: 'evt-1'
    })
  })

  it('maps needs-input to "waiting" and keeps only the last 1500 characters', () => {
    const payload = buildPingPayload({
      ...INPUT,
      reason: 'needs-input',
      lastMessage: `${'a'.repeat(2000)}END`
    })
    expect(payload.event).toBe('waiting')
    expect(payload.hook).toBe('Notification')
    expect(payload.last_message).toHaveLength(1500)
    expect(payload.last_message.endsWith('END')).toBe(true)
    expect(buildPingPayload({ ...INPUT, reason: 'errored' }).event).toBe('stopped')
  })

  it('signs like wmux-ping.ps1: t=<unix>,v1=HMAC-SHA256(secret, "<t>." + body)', () => {
    const body = JSON.stringify(buildPingPayload(INPUT))
    const header = signPingBody(body, ' fixture-secret\n', 1_800_000_000, (key, data) =>
      createHmac('sha256', Buffer.from(key)).update(Buffer.from(data)).digest('hex')
    )
    const expected = createHmac('sha256', 'fixture-secret')
      .update(`1800000000.${body}`)
      .digest('hex')
    expect(header).toBe(`t=1800000000,v1=${expected}`)
  })

  it('prints MYT (UTC+8)', () => {
    expect(mytTime(Date.UTC(2026, 11, 31, 20, 0, 0))).toBe('2027-01-01 04:00:00')
  })
})
