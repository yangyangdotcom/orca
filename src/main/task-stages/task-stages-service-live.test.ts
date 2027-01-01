import { EventEmitter } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TaskStagesSnapshot } from '../../shared/task-stages/task-stages-types'
import type { CommandRunner } from './herdr-bridge'
import type { HerdrEventChild } from './herdr-events'
import { TaskStagesLive } from './task-stages-live'
import { TaskStagesService } from './task-stages-service'

class FakeChild extends EventEmitter implements HerdrEventChild {
  stdout = new PassThrough()
  stderr = new PassThrough()
  kill = vi.fn(() => true)
}

const roots: string[] = []
const services: TaskStagesService[] = []
afterEach(async () => {
  for (const s of services.splice(0)) {
    s.stop()
  }
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function setup(pollSeconds: number) {
  const root = await mkdtemp(join(tmpdir(), 'task-stages-live-'))
  roots.push(root)
  await writeFile(
    join(root, 'task-stages.json'),
    JSON.stringify({ enabled: true, pollSeconds, herdr: { enabled: true, spaces: ['xy'] } })
  )
  const herdr = { status: 'working', msg: 'Reading files', turn: 3 }
  let polls = 0
  const run: CommandRunner = async ({ args }) => {
    if (args[0] === 'ls') {
      polls += 1
      return JSON.stringify({
        spaces: [
          {
            name: 'xy',
            tabs: [
              {
                name: 'xy-feature',
                terminals: [{ terminal: 't1', status: herdr.status, app: 'claude-code' }]
              }
            ]
          }
        ]
      })
    }
    if (args[0] === 'get') {
      return JSON.stringify({
        state: 'live',
        status: { state: herdr.status, msg: herdr.msg },
        status_ms: 5_000,
        turn: herdr.turn
      })
    }
    return 'screen'
  }
  const children: FakeChild[] = []
  const published: TaskStagesSnapshot[] = []
  let service: TaskStagesService | null = null
  const live = new TaskStagesLive({
    requestPoll: () => service?.requestLivePoll(),
    spawnEvents: () => {
      const child = new FakeChild()
      children.push(child)
      return child
    }
  })
  service = new TaskStagesService({
    profileDir: root,
    broadcast: (s) => {
      published.push(s)
      live.onSnapshot(s)
    },
    writeFile: () => {},
    run,
    onLiveConfig: (config) => live.onConfig(config)
  })
  services.push(service)
  return { service, live, herdr, children, published, polls: () => polls }
}

const session = (s: TaskStagesSnapshot | undefined) => s?.tasks[0]?.sessions[0]

async function waitFor(check: () => boolean, ms: number): Promise<number> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > ms) {
      throw new Error(`condition not met within ${ms} ms`)
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return Date.now() - start
}

describe('TaskStagesService live board', () => {
  it('publishes activity, state time and turn, and re-polls within 1 s of an event', async () => {
    const h = await setup(60)
    await h.service.getSnapshot()
    expect(session(h.published.at(-1))).toMatchObject({
      state: 'working',
      activity: 'Reading files',
      stateSince: 5_000,
      turns: 3
    })
    expect(h.children).toHaveLength(1)
    h.herdr.status = 'done'
    h.herdr.msg = ''
    h.herdr.turn = 4
    // A burst of events becomes one poll.
    for (let i = 0; i < 5; i += 1) {
      h.children[0]!.stdout.write(
        `${JSON.stringify({ method: 'event', params: { kind: 'status', address: 't1' } })}\n`
      )
    }
    const before = h.polls()
    const waited = await waitFor(() => session(h.published.at(-1))?.state === 'done', 1_000)
    expect(waited).toBeLessThan(1_000)
    expect(session(h.published.at(-1))).toMatchObject({ turns: 4 })
    expect(session(h.published.at(-1))?.activity).toBeUndefined()
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(h.polls() - before).toBe(1)
  })

  it('keeps interval polling while the stream is down, and stop() kills it', async () => {
    const h = await setup(2)
    await h.service.getSnapshot()
    h.children[0]!.emit('exit', 1, null)
    h.herdr.status = 'idle'
    await waitFor(() => session(h.published.at(-1))?.state === 'idle', 3_000)
    h.service.stop()
    const alive = h.children.at(-1)!
    expect(alive.kill).toHaveBeenCalled()
    expect(h.live.events.running).toBe(false)
  })

  it('does not run the stream when herdr.events is false', async () => {
    const h = await setup(60)
    const root = roots.at(-1)!
    await writeFile(
      join(root, 'task-stages.json'),
      JSON.stringify({ enabled: true, herdr: { enabled: true, events: false, spaces: ['xy'] } })
    )
    await h.service.getSnapshot()
    expect(h.children).toHaveLength(0)
  })
})
