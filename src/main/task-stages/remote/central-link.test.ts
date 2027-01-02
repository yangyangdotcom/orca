import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { StorePrStatus } from '#shared/task-stages/task-store/task-store-pr-status'
import type { CentralClient } from './central-client'
import { CentralLink, MIRROR_FILE, parseMirror } from './central-link'

const PR = 'https://github.com/org/ditlo/pull/4'
const status: StorePrStatus = {
  url: PR,
  number: 4,
  checkedAt: 5,
  ok: true,
  state: 'open',
  checks: 'failing',
  review: 'changes-requested',
  mergedAt: null
}
/** What a central store from before PR status sent (and saved satellites still hold). */
const oldMirror = { ok: true, machine: 'macbook', projects: [], live: {}, at: 7 }

let dir: string
let body: Record<string, unknown>

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'borca-central-link-'))
  body = oldMirror
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const link = () =>
  new CentralLink({
    dir,
    machine: 'macbook',
    client: {
      url: 'http://127.0.0.1:9',
      machine: async (method: string) => (method === 'GET' ? body : { ok: true })
    } as unknown as CentralClient,
    pollMs: 0,
    localLive: () => [],
    onChange: () => {},
    log: () => {}
  })

describe('mirror PR status', () => {
  it('parses mirrors without prStatus (older central stores) and drops an invalid one', () => {
    expect(parseMirror(oldMirror)).toMatchObject({ machine: 'macbook', prStatus: {} })
    expect(parseMirror({ ...oldMirror, prStatus: 'x' })?.prStatus).toEqual({})
    expect(
      parseMirror({ ...oldMirror, prStatus: { [PR]: status, bad: { url: 'bad' } } })?.prStatus
    ).toEqual({ [PR]: status })
  })

  it('an old mirror gives a board without prStatus; a new one carries it and is saved', async () => {
    const l = link()
    expect(await l.refresh()).toBe(true)
    expect(l.boardData(() => null)).not.toHaveProperty('prStatus')

    body = { ...oldMirror, prStatus: { [PR]: status } }
    expect(await l.refresh()).toBe(true)
    expect(l.boardData(() => null).prStatus).toEqual({ [PR]: status })
    const saved = JSON.parse(await readFile(join(dir, MIRROR_FILE), 'utf8'))
    expect(saved.mirror.prStatus).toEqual({ [PR]: status })
  })

  it('loads a central-mirror.json saved before PR status existed', async () => {
    await writeFile(join(dir, MIRROR_FILE), JSON.stringify({ savedAt: 9, mirror: oldMirror }))
    body = { broken: true }
    const l = link()
    await l.start()
    l.stop()
    expect(l.mirror).toMatchObject({ machine: 'macbook', prStatus: {} })
    expect(l.boardData(() => null)).not.toHaveProperty('prStatus')
  })
})
