import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  SessionLiveLookup,
  StoreBoardData
} from '#shared/task-stages/task-store/task-store-board'
import type { BorcaSessionRuntime } from '../sessions/borca-session-runtime'
import type { LinearImportOptions } from '#shared/task-stages/task-store/task-store-linear-import'
import { seedStoreRegistry } from '#shared/task-stages/task-store/task-store-registry'
import type { StoreRegistry } from '#shared/task-stages/task-store/task-store-types'
import type { TaskStagesBots } from '#shared/task-stages/task-stages-bots'
import { resolveWebBoardBind, type InterfaceMap } from '../web-board/web-board-bind'
import { TaskStore } from './task-store'
import { TaskStoreApiServer } from './task-store-api-server'
import type { TaskStoreConfig } from './task-store-config'
import { writeJsonAtomic } from './task-store-files'
import {
  loadMachineTokens,
  loadTaskStoreTokens,
  type MachineTokenTable,
  type TokenTable
} from './task-store-tokens'
import type { StoreSessionLive } from '#shared/task-stages/task-store/task-store-board'
import type { SessionStorePort } from '../sessions/borca-session-types'
import { CentralMachineApi } from '../remote/central-machine-api'
import { RemoteLiveBoard } from '../remote/remote-live'
import { startSatellite, type Satellite } from '../remote/satellite-controller'
import { linkedPrUrls, PrStatusPoller } from './task-store-pr-poller'
import { defaultGhRunner, type GhRunner } from './task-store-pr-status-gh'
import type { StorePrStatusMap } from '#shared/task-stages/task-store/task-store-pr-status'

/** Folder of the store inside Borca's profile unless taskStore.dir says otherwise. */
export const TASK_STORE_DIR = 'borca-tasks'
/** Written while the API listens, so the CLI finds the port without configuration. */
export const TASK_STORE_API_FILE = 'api.json'
const LOOPBACK = '127.0.0.1'
/** PRs of tasks closed this recently keep their status on the board. */
export const PR_STATUS_RECENT_MS = 7 * 24 * 3_600_000

export type TaskStoreControllerDeps = {
  profileDir: string
  log: (message: string) => void
  /** The store's board data changed (a write, or the store opened/closed). */
  onChange: () => void
  interfaces?: () => InterfaceMap
  now?: () => number
  /** Borca-managed sessions behind the task API (null while sessions are off). */
  sessions?: () => BorcaSessionRuntime | null
  /** Live state of Borca sessions for the board data. */
  sessionLive?: SessionLiveLookup
  /** Satellite: this machine's tracked sessions, reported to the central store every poll. */
  localLive?: () => { id: string; project: string; live: StoreSessionLive }[]
  /** Satellite: the mirror changed (the session runtime re-attaches to this machine's sessions). */
  onSatelliteSynced?: () => void
  /** Tests: the satellite's HTTP client. */
  fetch?: typeof fetch
  /** Tests: runs gh for PR status (default: the gh on PATH). Only the central store uses it. */
  ghRunner?: GhRunner
  /** Tests: delay of the PR poller's first round. */
  prFirstRoundMs?: number
}

export type TaskStoreSyncInput = {
  config: TaskStoreConfig | null
  bots: TaskStagesBots
  /** This computer's machine name (sessions.machine, else bots.localMachine); a satellite needs it. */
  machine?: string | null
  /** Read at import time: work-item links and the Herdr tabs currently on the board. */
  importOptions: () => LinearImportOptions
}

type Running = {
  key: string
  store: TaskStore
  api: TaskStoreApiServer | null
  apiKey: string | null
  off: () => void
  machineApi: CentralMachineApi
  /** PR status (taskStore.prStatus); null while it is off. */
  pr: { poller: PrStatusPoller; key: string } | null
}

/**
 * Follows task-stages.json "taskStore" on every config reload: opens the store, keeps the bots'
 * tokens in place and starts, rebinds or stops the task API. Off (or task-stages off) closes
 * everything and the board falls back to today's Herdr cards.
 */
export class TaskStoreController {
  private running: Running | null = null
  private satellite: Satellite | null = null
  private queue: Promise<void> = Promise.resolve()
  private tokens: TokenTable = new Map()
  private machineTokens: MachineTokenTable = new Map()
  private satellites = 0
  /** Central: live states the satellites report for their sessions. */
  readonly remoteLive: RemoteLiveBoard
  private importOptions: () => LinearImportOptions = () => ({})
  private lastLog = ''
  /** The invalid taskStore.central last logged (logged again once it changes or is fixed). */
  private centralError: string | null = null

  constructor(private readonly deps: TaskStoreControllerDeps) {
    // A satellite's report changes the board too: publish it (docs/borca-rollout.md).
    this.remoteLive = new RemoteLiveBoard(deps.now, () => {
      if (this.running) {
        this.deps.onChange()
      }
    })
  }

  /** Any session's live state here: this process's tracker, then a satellite's report. */
  private liveOf(id: string): StoreSessionLive | null {
    return this.deps.sessionLive?.(id) ?? this.remoteLive.live(id)
  }

  /** Where the session runtime keeps records: the store, or a satellite's link to the central one. */
  get sessionStore(): SessionStorePort | null {
    return this.running?.store ?? this.satellite?.store ?? null
  }

  /** Live state of a session another machine runs (central: its report; satellite: the mirror). */
  remoteLiveOf(id: string): StoreSessionLive | null {
    return this.running ? this.remoteLive.live(id) : (this.satellite?.link.mirroredLive(id) ?? null)
  }

  private logOnce(message: string): void {
    if (message !== this.lastLog) {
      this.lastLog = message
      this.deps.log(message)
    }
  }

  /** Board data while the store is open; undefined while it is off (the board then ignores it). */
  boardData(): StoreBoardData | undefined {
    if (this.satellite) {
      return this.satellite.link.boardData((id) => this.deps.sessionLive?.(id) ?? null)
    }
    if (!this.running) {
      return undefined
    }
    const data = this.running.store.boardData((id) => this.liveOf(id))
    const prStatus = this.prStatus()
    return {
      ...data,
      ...(this.satellites > 0 ? { machines: this.remoteLive.machines() } : {}),
      ...(prStatus ? { prStatus } : {})
    }
  }

  /** Central store with PR status on: the statuses of the PRs linked right now; else null. */
  prStatus(): StorePrStatusMap | null {
    const running = this.running
    if (!running?.pr) {
      return null
    }
    const all = running.pr.poller.statuses()
    const out: StorePrStatusMap = {}
    for (const url of this.prUrls(running.store)) {
      const status = all[url]
      if (status) {
        out[url] = status
      }
    }
    return out
  }

  /** PRs of open tasks and of tasks closed in the last 7 days, in every readable project. */
  private prUrls(store: TaskStore): string[] {
    const since = (this.deps.now?.() ?? Date.now()) - PR_STATUS_RECENT_MS
    const projects = store.mirrorOf(store.registries().map((r) => r.project.id))
    return linkedPrUrls(
      projects.flatMap((p) => p.file.tasks),
      since
    )
  }

  /** The PR poller while it runs (tests). */
  get prPoller(): PrStatusPoller | null {
    return this.running?.pr?.poller ?? null
  }

  /** The open store, for tests and the in-process CLI-free import path. */
  get store(): TaskStore | null {
    return this.running?.store ?? null
  }

  sync(input: TaskStoreSyncInput | null): Promise<void> {
    this.queue = this.queue
      .then(() => this.apply(input))
      .catch((error: unknown) => this.deps.log(`task-store: ${String(error)}`))
    return this.queue
  }

  private rootOf(config: TaskStoreConfig): string {
    return config.dir ?? join(this.deps.profileDir, TASK_STORE_DIR)
  }

  private async apply(input: TaskStoreSyncInput | null): Promise<void> {
    const config = input?.config
    if (!config?.enabled) {
      this.centralError = null
      if (this.running) {
        await this.close('task store closed (taskStore.enabled is off)')
      }
      await this.stopSatellite('central link closed (taskStore.enabled is off)')
      return
    }
    if (config.centralError) {
      // Fail closed: neither a store of its own (ids the central store never sees) nor a link.
      if (this.running) {
        await this.close('task store closed (taskStore.central is invalid)')
      }
      await this.stopSatellite('central link closed (taskStore.central is invalid)')
      if (this.centralError !== config.centralError) {
        this.centralError = config.centralError
        this.deps.log(
          `task-store: ERROR ${config.centralError}. No task store and no central link run on this machine until taskStore.central is fixed (remove it, or set it to null, for a standalone store).`
        )
      }
      return
    }
    this.centralError = null
    if (config.central) {
      if (this.running) {
        await this.close('task store closed (this Borca is now a satellite: taskStore.central)')
      }
      await this.applySatellite(input!, config)
      return
    }
    await this.stopSatellite('central link closed (taskStore.central removed)')
    this.importOptions = input!.importOptions
    const root = this.rootOf(config)
    const projects = input!.bots.projects.map((p) => p.id).join(',')
    const key = `${root}|${projects}`
    if (this.running && this.running.key !== key) {
      await this.close('task store reopening')
    }
    if (!this.running) {
      const seeds = (): StoreRegistry[] =>
        input!.bots.projects.flatMap((p) => seedStoreRegistry(input!.bots, p.id) ?? [])
      const store = new TaskStore({
        root,
        seedRegistries: seeds,
        log: this.deps.log,
        ...(this.deps.now ? { now: this.deps.now } : {})
      })
      await store.open()
      const off = store.onChange(() => this.deps.onChange())
      const machineApi = new CentralMachineApi({
        store,
        machines: () => this.machineTokens,
        remoteLive: this.remoteLive,
        liveOf: (id) => this.liveOf(id),
        prStatus: () => (this.running?.pr ? this.running.pr.poller.statuses() : null),
        ...(this.deps.now ? { now: this.deps.now } : {})
      })
      this.running = { key, store, api: null, apiKey: null, off, machineApi, pr: null }
      this.deps.log(`task-store: open at ${root}`)
      this.deps.onChange()
    }
    const running = this.running
    // registry.json changes (admin add-bot, Ben's edits) apply now, not after a restart.
    await running.store
      .refreshRegistries()
      .catch((error: unknown) =>
        this.logOnce(`task-store: registries not refreshed: ${String(error)}`)
      )
    try {
      this.tokens = await loadTaskStoreTokens(root, running.store.registries())
    } catch (error) {
      this.logOnce(`task-store: tokens not readable: ${String(error)}`)
    }
    try {
      this.machineTokens = await loadMachineTokens(root, config.satellites)
      this.satellites = this.machineTokens.size
    } catch (error) {
      this.logOnce(`task-store: machine tokens not readable: ${String(error)}`)
    }
    this.syncPrStatus(running, config)
    await this.syncApi(running, config, root)
  }

  /** Starts, restarts (new interval) or stops the PR poller. Central or standalone store only. */
  private syncPrStatus(running: Running, config: TaskStoreConfig): void {
    const want = config.prStatus.enabled ? String(config.prStatus.intervalSeconds) : null
    if (running.pr && running.pr.key === want) {
      return
    }
    if (running.pr) {
      running.pr.poller.stop()
      running.pr = null
      if (!want) {
        this.deps.log('task-store: PR status off (taskStore.prStatus.enabled is false)')
      }
      this.deps.onChange()
    }
    if (!want) {
      return
    }
    const poller = new PrStatusPoller({
      dir: running.store.root,
      urls: () => this.prUrls(running.store),
      run: this.deps.ghRunner ?? defaultGhRunner,
      onChange: () => {
        if (this.running === running && running.pr?.poller === poller) {
          this.deps.onChange()
        }
      },
      log: this.deps.log,
      intervalSeconds: config.prStatus.intervalSeconds,
      ...(this.deps.now ? { now: this.deps.now } : {}),
      ...(this.deps.prFirstRoundMs !== undefined ? { firstRoundMs: this.deps.prFirstRoundMs } : {})
    })
    running.pr = { poller, key: want }
    void poller.start()
  }

  private apiHosts(config: TaskStoreConfig): {
    hosts: string[]
    note: string | null
  } {
    if (!config.api.tailscale) {
      return { hosts: [LOOPBACK], note: null }
    }
    const bind = resolveWebBoardBind('tailscale', this.deps.interfaces?.())
    if (!bind.ok) {
      return {
        hosts: [LOOPBACK],
        note: `Tailscale listener skipped: ${bind.message}`
      }
    }
    return { hosts: [LOOPBACK, bind.host], note: null }
  }

  private async syncApi(running: Running, config: TaskStoreConfig, root: string): Promise<void> {
    if (!config.api.enabled) {
      if (running.api) {
        await running.api.close()
        running.api = null
        running.apiKey = null
        await rm(join(root, TASK_STORE_API_FILE), { force: true }).catch(() => {})
        this.deps.log('task-store: task API stopped (taskStore.api.enabled is off)')
      }
      return
    }
    const { hosts, note } = this.apiHosts(config)
    if (note) {
      this.logOnce(`task-store: ${note}`)
    }
    const apiKey = `${hosts.join(',')}:${config.api.port}`
    if (running.api && running.apiKey === apiKey) {
      return
    }
    if (running.api) {
      await running.api.close()
      running.api = null
    }
    const api = new TaskStoreApiServer({
      store: running.store,
      tokens: () => this.tokens,
      importOptions: () => this.importOptions(),
      machineApi: () => (this.machineTokens.size > 0 ? running.machineApi : null),
      ...(this.deps.sessions ? { sessions: this.deps.sessions } : {})
    })
    try {
      const bound = await api.listen(hosts, config.api.port)
      running.api = api
      running.apiKey = apiKey
      const urls = bound.map((b) => `http://${b.host}:${b.port}`)
      await writeJsonAtomic(join(root, TASK_STORE_API_FILE), {
        schemaVersion: 1,
        url: urls[0],
        urls,
        pid: process.pid
      })
      this.lastLog = ''
      this.deps.log(`task-store: task API listening on ${urls.join(', ')}`)
    } catch (error) {
      this.logOnce(`task-store: task API could not listen on ${apiKey}: ${String(error)}`)
    }
  }

  private async close(message: string): Promise<void> {
    const running = this.running
    this.running = null
    if (!running) {
      return
    }
    running.off()
    running.pr?.poller.stop()
    running.pr = null
    if (running.api) {
      await running.api.close()
      await rm(join(running.store.root, TASK_STORE_API_FILE), {
        force: true
      }).catch(() => {})
    }
    this.deps.log(`task-store: ${message}`)
    this.deps.onChange()
  }

  private async applySatellite(input: TaskStoreSyncInput, config: TaskStoreConfig): Promise<void> {
    const central = config.central!
    const machine = input.machine ?? null
    if (!machine) {
      this.logOnce(
        'task-store: a satellite needs its machine name (sessions.machine); central link not started'
      )
      await this.stopSatellite('central link closed (no machine name)')
      return
    }
    const root = this.rootOf(config)
    const key = `${root}|${central.url}|${central.tokenFile}|${central.pollSeconds}|${machine}|${config.api.enabled ? config.api.port : 'off'}`
    if (this.satellite?.key === key) {
      return
    }
    await this.stopSatellite('central link restarting')
    this.satellite = await startSatellite({
      key,
      root,
      machine,
      central,
      api: config.api,
      sessions: this.deps.sessions ?? (() => null),
      localLive: this.deps.localLive ?? (() => []),
      onChange: () => this.deps.onChange(),
      onSynced: () => this.deps.onSatelliteSynced?.(),
      log: this.deps.log,
      ...(this.deps.now ? { now: this.deps.now } : {}),
      ...(this.deps.fetch ? { fetch: this.deps.fetch } : {})
    })
    this.deps.onChange()
  }

  private async stopSatellite(message: string): Promise<void> {
    const satellite = this.satellite
    this.satellite = null
    if (!satellite) {
      return
    }
    await satellite.stop()
    this.deps.log(`task-store: ${message}`)
    this.deps.onChange()
  }

  /** Satellite only: the link to the central store (tests, the desktop IPC). */
  get centralLink() {
    return this.satellite?.link ?? null
  }

  async stop(): Promise<void> {
    await this.sync(null)
    this.remoteLive.dispose()
  }
}
