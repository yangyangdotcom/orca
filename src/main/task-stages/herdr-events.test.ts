import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  assertReadOnlyHerdrInvocation,
  assertSafeHerdrInvocation,
  hcEventsInvocation,
  parseHcGet,
  type HerdrCommandSettings,
  type HerdrInvocation
} from './herdr-commands'
import {
  classifyHerdrEventLine,
  herdrEventNeedsPoll,
  HerdrEventStream,
  HERDR_EVENTS_BACKOFF_MAX_MS,
  HERDR_EVENTS_HEALTHY_MS,
  HERDR_EVENTS_SILENCE_MS,
  type HerdrEventChild,
  type HerdrEventLine
} from './herdr-events'
import { LivePollCoalescer, liveSessionFields } from './task-stages-live-poll'
import { eventStreamSettings, TaskStagesLive } from './task-stages-live'
import { normalizeTaskStagesConfig } from './task-stages-config'

const local: HerdrCommandSettings = { herdrApp: 'herdr-app', hc: 'hc', commandPrefix: [] }
const viaSsh: HerdrCommandSettings = { ...local, commandPrefix: ['ssh', 'desktop'] }

describe('hc events invocation and guard', () => {
  it('builds hc events --json through the command prefix', () => {
    expect(hcEventsInvocation(local)).toEqual({ command: 'hc', args: ['events', '--json'] })
    expect(hcEventsInvocation(viaSsh)).toEqual({
      command: 'ssh',
      args: ['desktop', 'hc', 'events', '--json']
    })
  })

  it('lets exactly hc events --json through the read-only guard', () => {
    expect(() => assertReadOnlyHerdrInvocation(viaSsh, hcEventsInvocation(viaSsh))).not.toThrow()
    expect(() => assertSafeHerdrInvocation(local, hcEventsInvocation(local))).not.toThrow()
    const refused: HerdrInvocation[] = [
      { command: 'hc', args: ['events'] },
      { command: 'hc', args: ['events', '--json', '--terminal', 't1'] },
      { command: 'hc', args: ['events', '--json', 'send'] },
      { command: 'herdr-app', args: ['events', '--json'] },
      { command: 'hc', args: ['send', 't1', 'hi'] }
    ]
    for (const invocation of refused) {
      expect(() => assertReadOnlyHerdrInvocation(local, invocation)).toThrow(/refusing/)
    }
  })
})

describe('parseHcGet live fields', () => {
  it('reads status.msg and turn', () => {
    const got = parseHcGet({
      state: 'live',
      status: { state: 'working', msg: '  Editing src/a.ts  ' },
      status_ms: 1234,
      turn: 7
    })
    expect(got).toMatchObject({ statusMsg: 'Editing src/a.ts', statusMs: 1234, turn: 7 })
  })

  it('tolerates missing or odd msg/turn', () => {
    expect(parseHcGet({ status: { msg: '' }, turn: 'x' })).toMatchObject({
      statusMsg: null,
      turn: null
    })
    expect(parseHcGet({ turn: { n: 3 } }).turn).toBe(3)
    expect(parseHcGet({ turn: -1 }).turn).toBeNull()
  })

  it('puts activity, stateSince and turns on live sessions only when known', () => {
    expect(liveSessionFields({ live: true, statusMsg: 'Thinking', statusMs: 5, turn: 2 })).toEqual({
      activity: 'Thinking',
      stateSince: 5,
      turns: 2
    })
    expect(
      liveSessionFields({ live: false, statusMsg: 'old', statusMs: null, turn: null })
    ).toEqual({})
  })
})

describe('classifyHerdrEventLine', () => {
  const needsPoll = (line: string): boolean => herdrEventNeedsPoll(classifyHerdrEventLine(line))

  it('recognises the observed snapshot and heartbeat lines', () => {
    expect(
      classifyHerdrEventLine(
        JSON.stringify({ channel: null, seq: 4, terminals: [{ address: 'desktop/t25' }] })
      )
    ).toEqual({ kind: 'snapshot' })
    expect(
      classifyHerdrEventLine('{"jsonrpc":"2.0","method":"heartbeat","params":{"seq":9}}')
    ).toEqual({ kind: 'heartbeat' })
    expect(needsPoll('{"jsonrpc":"2.0","method":"heartbeat","params":{"seq":9}}')).toBe(false)
  })

  it('reads JSON-RPC event notifications and finds the terminal address', () => {
    expect(
      classifyHerdrEventLine(
        JSON.stringify({
          jsonrpc: '2.0',
          method: 'event',
          params: { seq: 10, kind: 'status', address: 'mac-mini/t16' }
        })
      )
    ).toEqual({ kind: 'change', event: 'status', terminal: 'mac-mini/t16' })
    expect(
      classifyHerdrEventLine(
        JSON.stringify({ method: 'event', params: { type: 'turn', terminal: { address: 't3' } } })
      )
    ).toEqual({ kind: 'change', event: 'turn', terminal: 't3' })
    expect(
      classifyHerdrEventLine(
        JSON.stringify({ method: 'event', params: { event: { kind: 'Created', terminal: 't9' } } })
      )
    ).toEqual({ kind: 'change', event: 'created', terminal: 't9' })
  })

  it('reads plain objects with a kind or type field', () => {
    expect(classifyHerdrEventLine('{"kind":"finished","terminal":"desktop/t2"}')).toEqual({
      kind: 'change',
      event: 'finished',
      terminal: 'desktop/t2'
    })
    expect(classifyHerdrEventLine('{"type":"removed","id":"bad id!"}')).toEqual({
      kind: 'change',
      event: 'removed',
      terminal: null
    })
  })

  it('re-polls on every board-relevant kind and on missed', () => {
    for (const kind of ['created', 'lost', 'restarted', 'finished', 'removed', 'status', 'turn']) {
      expect(needsPoll(JSON.stringify({ method: 'event', params: { kind } }))).toBe(true)
    }
    expect(needsPoll(JSON.stringify({ method: 'event', params: { kind: 'title' } }))).toBe(true)
    expect(classifyHerdrEventLine('{"jsonrpc":"2.0","method":"missed","params":{}}')).toEqual({
      kind: 'missed'
    })
    expect(needsPoll('{"method":"event","params":{"kind":"missed"}}')).toBe(true)
  })

  it('ignores facts the board does not show', () => {
    for (const kind of ['keep', 'size', 'doc', 'labels']) {
      expect(needsPoll(JSON.stringify({ method: 'event', params: { kind } }))).toBe(false)
    }
    expect(needsPoll('   ')).toBe(false)
  })

  it('re-polls on anything it cannot classify', () => {
    for (const line of [
      'not json',
      '[1,2]',
      '42',
      '{"jsonrpc":"2.0","id":1,"result":{}}',
      '{"method":"event","params":{}}',
      '{"method":"event","params":{"kind":"brand-new-kind"}}'
    ]) {
      expect(needsPoll(line)).toBe(true)
    }
  })
})

class FakeChild extends EventEmitter implements HerdrEventChild {
  stdout = new PassThrough()
  stderr = new PassThrough()
  killed = false
  kill = vi.fn(() => {
    this.killed = true
    return true
  })
  line(value: unknown): void {
    this.stdout.write(`${typeof value === 'string' ? value : JSON.stringify(value)}\n`)
  }
  exit(code = 1): void {
    this.emit('exit', code, null)
  }
}

function harness() {
  const children: FakeChild[] = []
  const invocations: HerdrInvocation[] = []
  const changes: HerdrEventLine[] = []
  const logs: string[] = []
  const stream = new HerdrEventStream({
    onChange: (line) => changes.push(line),
    spawn: (invocation) => {
      invocations.push(invocation)
      const child = new FakeChild()
      children.push(child)
      return child
    },
    log: (message) => logs.push(message)
  })
  return { stream, children, invocations, changes, logs, last: () => children.at(-1)! }
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

describe('HerdrEventStream', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']
    })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('spawns one stream and reports only lines that need a poll', async () => {
    const h = harness()
    h.stream.configure(viaSsh)
    h.stream.configure(viaSsh)
    expect(h.invocations).toEqual([{ command: 'ssh', args: ['desktop', 'hc', 'events', '--json'] }])
    h.last().line({ channel: null, seq: 1, terminals: [] })
    h.last().line({ jsonrpc: '2.0', method: 'heartbeat', params: { seq: 2 } })
    // A line split across chunks is joined before it is parsed.
    h.last().stdout.write('{"method":"event","params":{"kind":"sta')
    h.last().stdout.write('tus","address":"t1"}}\n')
    await flush()
    expect(h.changes).toEqual([
      { kind: 'snapshot' },
      { kind: 'change', event: 'status', terminal: 't1' }
    ])
    h.stream.stop()
  })

  it('restarts with doubling backoff up to 60 s and resets after a healthy run', async () => {
    const h = harness()
    h.stream.configure(local)
    const delays: number[] = []
    for (let i = 0; i < 8; i += 1) {
      const before = h.children.length
      h.last().exit(1)
      let waited = 0
      while (h.children.length === before) {
        await vi.advanceTimersByTimeAsync(500)
        waited += 500
      }
      delays.push(waited)
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000])
    expect(HERDR_EVENTS_BACKOFF_MAX_MS).toBe(60000)
    // Healthy: printed a line and stayed up long enough; the next failure retries after 1 s again.
    h.last().line({ method: 'heartbeat' })
    await flush()
    for (let t = 0; t < HERDR_EVENTS_HEALTHY_MS; t += 10_000) {
      h.last().line({ method: 'heartbeat' })
      await vi.advanceTimersByTimeAsync(10_000)
    }
    const before = h.children.length
    h.last().exit(0)
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.children.length).toBe(before + 1)
    expect(h.logs.at(-1)).toMatch(/polling continues, retrying in 1 s/)
    h.stream.stop()
  })

  it('kills and restarts a stream that goes silent', async () => {
    const h = harness()
    h.stream.configure(local)
    const first = h.last()
    first.line({ channel: null, seq: 1, terminals: [] })
    await flush()
    await vi.advanceTimersByTimeAsync(HERDR_EVENTS_SILENCE_MS + 5_000)
    expect(first.kill).toHaveBeenCalled()
    expect(h.logs.some((l) => /no line for 45 s/.test(l))).toBe(true)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(h.children.length).toBe(2)
    // A late exit of the killed child must not schedule a second restart.
    first.exit(0)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(h.children.length).toBe(2)
    h.stream.stop()
  })

  it('keeps a stream alive while heartbeats arrive', async () => {
    const h = harness()
    h.stream.configure(local)
    for (let i = 0; i < 10; i += 1) {
      h.last().line({ method: 'heartbeat', params: { seq: i } })
      await flush()
      await vi.advanceTimersByTimeAsync(15_000)
    }
    expect(h.children).toHaveLength(1)
    expect(h.last().kill).not.toHaveBeenCalled()
    h.stream.stop()
  })

  it('restarts when the hc path or command prefix changes and stops on null', () => {
    const h = harness()
    h.stream.configure(local)
    const first = h.last()
    h.stream.configure({ ...local, hc: '/opt/herdr/hc' })
    expect(first.kill).toHaveBeenCalled()
    expect(h.invocations.at(-1)).toEqual({ command: '/opt/herdr/hc', args: ['events', '--json'] })
    h.stream.configure(viaSsh)
    expect(h.invocations.at(-1)?.command).toBe('ssh')
    const third = h.last()
    h.stream.configure(null)
    expect(third.kill).toHaveBeenCalled()
    expect(h.stream.running).toBe(false)
  })

  it('stop() kills the child and cancels a pending restart', async () => {
    const h = harness()
    h.stream.configure(local)
    h.last().exit(1)
    h.stream.stop()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(h.children).toHaveLength(1)
    h.stream.configure(local)
    const child = h.last()
    h.stream.stop()
    expect(child.kill).toHaveBeenCalled()
    child.line({ method: 'event', params: { kind: 'status' } })
    await flush()
    expect(h.changes).toEqual([])
  })

  it('treats a spawn error like an exit', async () => {
    const h = harness()
    h.stream.configure(local)
    h.last().emit('error', new Error('spawn hc ENOENT'))
    expect(h.stream.running).toBe(false)
    expect(h.logs.at(-1)).toMatch(/spawn hc ENOENT/)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(h.children).toHaveLength(2)
    h.stream.stop()
  })
})

describe('LivePollCoalescer', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('coalesces a burst into one poll 250 ms later', async () => {
    const poll = vi.fn(async () => {})
    const c = new LivePollCoalescer(poll)
    for (let i = 0; i < 20; i += 1) {
      c.request()
    }
    await vi.advanceTimersByTimeAsync(249)
    expect(poll).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(poll).toHaveBeenCalledTimes(1)
  })

  it('queues exactly one more poll for events during a poll, at most one start per second', async () => {
    let release: () => void = () => {}
    const starts: number[] = []
    const poll = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          starts.push(Date.now())
          release = resolve
        })
    )
    const c = new LivePollCoalescer(poll)
    const t0 = Date.now()
    c.request()
    await vi.advanceTimersByTimeAsync(250)
    c.request()
    c.request()
    await vi.advanceTimersByTimeAsync(100)
    release()
    await vi.advanceTimersByTimeAsync(2_000)
    release()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(poll).toHaveBeenCalledTimes(2)
    expect(starts.map((s) => s - t0)).toEqual([250, 1250])
  })

  it('cancel drops a waiting request', async () => {
    const poll = vi.fn(async () => {})
    const c = new LivePollCoalescer(poll)
    c.request()
    c.cancel()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(poll).not.toHaveBeenCalled()
  })
})

describe('TaskStagesLive event stream config', () => {
  it('runs only with task-stages, herdr and herdr.events all on', () => {
    const on = normalizeTaskStagesConfig({
      enabled: true,
      herdr: { enabled: true, commandPrefix: ['ssh', 'desktop'] }
    })
    expect(eventStreamSettings(on)).toEqual(viaSsh)
    expect(on.herdr.events).toBe(true)
    expect(
      eventStreamSettings(
        normalizeTaskStagesConfig({ enabled: true, herdr: { enabled: true, events: false } })
      )
    ).toBeNull()
    expect(
      eventStreamSettings(normalizeTaskStagesConfig({ enabled: true, herdr: { enabled: false } }))
    ).toBeNull()
    expect(eventStreamSettings(normalizeTaskStagesConfig({ herdr: { enabled: true } }))).toBeNull()
    expect(eventStreamSettings(null)).toBeNull()
  })

  it('starts, follows and kills the stream from config reloads and dispose', () => {
    const children: FakeChild[] = []
    const requestPoll = vi.fn()
    const live = new TaskStagesLive({
      requestPoll,
      spawnEvents: () => {
        const child = new FakeChild()
        children.push(child)
        return child
      }
    })
    const config = normalizeTaskStagesConfig({ enabled: true, herdr: { enabled: true } })
    live.onConfig(config)
    live.onConfig(config)
    expect(children).toHaveLength(1)
    live.onConfig({ ...config, herdr: { ...config.herdr, events: false } })
    expect(children[0]!.kill).toHaveBeenCalled()
    live.onConfig(config)
    expect(children).toHaveLength(2)
    live.dispose()
    expect(children[1]!.kill).toHaveBeenCalled()
  })
})

describe('TaskStagesLive phone board wiring', () => {
  it('passes webBoard only while task-stages is on, forwards snapshots, stops on dispose', async () => {
    const web = { sync: vi.fn(async () => {}), publish: vi.fn(), stop: vi.fn(async () => {}) }
    const live = new TaskStagesLive({
      requestPoll: () => {},
      spawnEvents: () => new FakeChild(),
      web: web as unknown as ConstructorParameters<typeof TaskStagesLive>[0]['web']
    })
    const on = normalizeTaskStagesConfig({ enabled: true, webBoard: { enabled: true } })
    live.onConfig(on)
    expect(web.sync).toHaveBeenLastCalledWith(on.webBoard)
    live.onConfig({ ...on, enabled: false })
    expect(web.sync).toHaveBeenLastCalledWith(null)
    live.onConfig(null)
    expect(web.sync).toHaveBeenLastCalledWith(null)
    const snapshot = { enabled: true } as never
    live.onSnapshot(snapshot)
    expect(web.publish).toHaveBeenCalledWith(snapshot)
    await live.dispose()
    expect(web.stop).toHaveBeenCalled()
  })
})
