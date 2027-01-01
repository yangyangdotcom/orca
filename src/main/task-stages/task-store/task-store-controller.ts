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
import { loadTaskStoreTokens, type TokenTable } from './task-store-tokens'

/** Folder of the store inside Borca's profile unless taskStore.dir says otherwise. */
export const TASK_STORE_DIR = 'borca-tasks'
/** Written while the API listens, so the CLI finds the port without configuration. */
export const TASK_STORE_API_FILE = 'api.json'
const LOOPBACK = '127.0.0.1'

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
}

export type TaskStoreSyncInput = {
  config: TaskStoreConfig | null
  bots: TaskStagesBots
  /** Read at import time: work-item links and the Herdr tabs currently on the board. */
  importOptions: () => LinearImportOptions
}

type Running = {
  key: string
  store: TaskStore
  api: TaskStoreApiServer | null
  apiKey: string | null
  off: () => void
}

/**
 * Follows task-stages.json "taskStore" on every config reload: opens the store, keeps the bots'
 * tokens in place and starts, rebinds or stops the task API. Off (or task-stages off) closes
 * everything and the board falls back to today's Herdr cards.
 */
export class TaskStoreController {
  private running: Running | null = null
  private queue: Promise<void> = Promise.resolve()
  private tokens: TokenTable = new Map()
  private importOptions: () => LinearImportOptions = () => ({})
  private lastLog = ''

  constructor(private readonly deps: TaskStoreControllerDeps) {}

  private logOnce(message: string): void {
    if (message !== this.lastLog) {
      this.lastLog = message
      this.deps.log(message)
    }
  }

  /** Board data while the store is open; undefined while it is off (the board then ignores it). */
  boardData(): StoreBoardData | undefined {
    return this.running?.store.boardData(this.deps.sessionLive)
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
      if (this.running) {
        await this.close('task store closed (taskStore.enabled is off)')
      }
      return
    }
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
      this.running = { key, store, api: null, apiKey: null, off }
      this.deps.log(`task-store: open at ${root}`)
      this.deps.onChange()
    }
    const running = this.running
    try {
      this.tokens = await loadTaskStoreTokens(root, running.store.registries())
    } catch (error) {
      this.logOnce(`task-store: tokens not readable: ${String(error)}`)
    }
    await this.syncApi(running, config, root)
  }

  private apiHosts(config: TaskStoreConfig): { hosts: string[]; note: string | null } {
    if (!config.api.tailscale) {
      return { hosts: [LOOPBACK], note: null }
    }
    const bind = resolveWebBoardBind('tailscale', this.deps.interfaces?.())
    if (!bind.ok) {
      return { hosts: [LOOPBACK], note: `Tailscale listener skipped: ${bind.message}` }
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
    if (running.api) {
      await running.api.close()
      await rm(join(running.store.root, TASK_STORE_API_FILE), { force: true }).catch(() => {})
    }
    this.deps.log(`task-store: ${message}`)
    this.deps.onChange()
  }

  async stop(): Promise<void> {
    await this.sync(null)
  }
}
