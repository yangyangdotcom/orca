import { readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { StoreSessionLive } from '#shared/task-stages/task-store/task-store-board'
import type { BorcaSessionRuntime } from '../sessions/borca-session-runtime'
import type { TaskStoreApiConfig, TaskStoreCentral } from '../task-store/task-store-config'
import { writeJsonAtomic } from '../task-store/task-store-files'
import { CentralClient } from './central-client'
import { CentralLink } from './central-link'
import { SatelliteApiServer } from './satellite-api-server'
import { SatelliteSessionStore } from './satellite-session-store'

/**
 * Starts a satellite Borca's pieces (docs/borca-rollout.md): the link to the central store, the
 * session store on top of it and the local task API on 127.0.0.1. No task store is opened here:
 * the central store is the only writer. Stopping leaves the saved mirror and pending queue.
 */

export const SATELLITE_API_FILE = 'api.json'

export type Satellite = {
  key: string
  link: CentralLink
  store: SatelliteSessionStore
  stop: () => Promise<void>
}

const TOKEN = /^[A-Za-z0-9_-]{43,128}$/

/** The machine token file, read on each call (Ben may replace it); null = missing or malformed. */
function readToken(path: string): string | null {
  try {
    const token = readFileSync(path, 'utf8').replace(/^﻿/, '').trim()
    return TOKEN.test(token) ? token : null
  } catch {
    return null
  }
}

export async function startSatellite(deps: {
  key: string
  root: string
  machine: string
  central: TaskStoreCentral
  api: TaskStoreApiConfig
  sessions: () => BorcaSessionRuntime | null
  localLive: () => { id: string; project: string; live: StoreSessionLive }[]
  onChange: () => void
  onSynced: () => void
  log: (message: string) => void
  now?: () => number
  fetch?: typeof fetch
}): Promise<Satellite> {
  const client = new CentralClient({
    url: () => deps.central.url,
    machineToken: () => readToken(deps.central.tokenFile),
    ...(deps.fetch ? { fetch: deps.fetch } : {})
  })
  let lastSynced: number | null = null
  const link = new CentralLink({
    dir: deps.root,
    machine: deps.machine,
    client,
    pollMs: deps.central.pollSeconds * 1000,
    localLive: deps.localLive,
    onChange: () => {
      deps.onChange()
      if (link.syncedAt !== lastSynced) {
        lastSynced = link.syncedAt
        deps.onSynced()
      }
    },
    log: deps.log,
    ...(deps.now ? { now: deps.now } : {})
  })
  const store = new SatelliteSessionStore(link)
  let api: SatelliteApiServer | null = null
  if (deps.api.enabled) {
    api = new SatelliteApiServer({ link, sessions: deps.sessions })
    try {
      const bound = await api.listen(deps.api.port)
      const url = `http://${bound.host}:${bound.port}`
      await writeJsonAtomic(join(deps.root, SATELLITE_API_FILE), {
        schemaVersion: 1,
        url,
        urls: [url],
        pid: process.pid,
        central: deps.central.url,
        machine: deps.machine
      })
      deps.log(
        `task-store: satellite of ${deps.central.url} (${deps.machine}); local task API on ${url}`
      )
    } catch (error) {
      deps.log(
        `task-store: satellite task API could not listen on ${deps.api.port}: ${String(error)}`
      )
      api = null
    }
  }
  // The saved mirror first (the board shows it at once, marked stale), then the first refresh.
  void link.start()
  return {
    key: deps.key,
    link,
    store,
    stop: async () => {
      link.stop()
      if (api) {
        await api.close()
        await rm(join(deps.root, SATELLITE_API_FILE), { force: true }).catch(() => {})
      }
    }
  }
}
