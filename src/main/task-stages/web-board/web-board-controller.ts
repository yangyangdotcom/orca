import { botAvatarImage } from '../../../shared/task-stages/task-stages-bot-avatar'
import type {
  HerdrTabReadResult,
  TaskStagesSnapshot
} from '../../../shared/task-stages/task-stages-types'
import { resolveWebBoardBind, type InterfaceMap } from './web-board-bind'
import type { TaskStagesWebBoardConfig } from './web-board-config'
import { WebBoardModel } from './web-board-model'
import { WebBoardServer } from './web-board-server'
import { webStoreHistory } from './web-board-store'
import { loadOrCreateWebBoardToken } from './web-board-token'

/** After a failed listen on the same address, wait this long before trying again. */
const LISTEN_RETRY_MS = 30_000

export type WebBoardControllerDeps = {
  profileDir: string
  readTab: (terminal: string) => Promise<HerdrTabReadResult>
  log: (message: string) => void
  interfaces?: () => InterfaceMap
  now?: () => number
  loadToken?: (profileDir: string) => Promise<string>
}

type Running = { key: string; server: WebBoardServer; url: string }

/**
 * Follows task-stages.json "webBoard" on every config reload (each poll): starts, rebinds or
 * stops the phone board. Without a Tailscale address it does not listen and checks again on the
 * next reload. Logs each state once, not every poll.
 */
export class WebBoardController {
  private readonly model = new WebBoardModel()
  private snapshot: TaskStagesSnapshot | null = null
  private running: Running | null = null
  private queue: Promise<void> = Promise.resolve()
  private failed: { key: string; at: number } | null = null
  private lastLog = ''

  constructor(private readonly deps: WebBoardControllerDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  /** The phone URL with its token while listening; null otherwise. */
  get url(): string | null {
    return this.running?.url ?? null
  }

  private logOnce(message: string): void {
    if (message !== this.lastLog) {
      this.lastLog = message
      this.deps.log(message)
    }
  }

  /** null = task-stages off or stopping: close the board. Resolves once the change is applied. */
  sync(config: TaskStagesWebBoardConfig | null): Promise<void> {
    // Serialized: a reload never races a start or close still in progress.
    this.queue = this.queue.then(() => this.apply(config)).catch(() => {})
    return this.queue
  }

  private async apply(config: TaskStagesWebBoardConfig | null): Promise<void> {
    if (!config?.enabled) {
      if (this.running) {
        await this.close('phone board stopped (webBoard.enabled is off)')
      }
      this.lastLog = ''
      return
    }
    const bind = resolveWebBoardBind(config.bind, this.deps.interfaces?.())
    if (!bind.ok) {
      if (this.running) {
        await this.close('phone board stopped')
      }
      this.logOnce(
        `task-stages: phone board not listening: ${bind.message}${bind.retry ? ' (checking again on each config reload)' : ''}`
      )
      return
    }
    const key = `${bind.host}:${config.port}`
    if (this.running?.key === key) {
      return
    }
    if (this.failed?.key === key && this.now() - this.failed.at < LISTEN_RETRY_MS) {
      return
    }
    if (this.running) {
      await this.close(`phone board moving to ${key}`)
    }
    if (bind.loopback) {
      this.logOnce(
        'task-stages: phone board bound to 127.0.0.1 (local testing only; phones cannot reach it)'
      )
    }
    await this.start(key, bind.host, config.port)
  }

  private async start(key: string, host: string, port: number): Promise<void> {
    let server: WebBoardServer | null = null
    try {
      const token = await (this.deps.loadToken ?? loadOrCreateWebBoardToken)(this.deps.profileDir)
      server = new WebBoardServer({
        token,
        view: () => this.model.build(this.snapshot, this.now()),
        readTab: (terminal) => this.deps.readTab(terminal),
        history: (project, query) => webStoreHistory(this.snapshot?.taskStore, project, query),
        botAvatar: (botId) => {
          const bot = this.snapshot?.bots?.bots.find((b) => b.id === botId)
          return bot ? botAvatarImage(bot) : null
        }
      })
      const bound = await server.listen(host, port)
      const url = `http://${bound.host}:${bound.port}/?token=${encodeURIComponent(token)}`
      this.running = { key, server, url }
      this.failed = null
      this.lastLog = ''
      this.deps.log(`task-stages: phone board listening; open ${url}`)
    } catch (error) {
      await server?.close().catch(() => {})
      this.failed = { key, at: this.now() }
      this.logOnce(`task-stages: phone board could not listen on ${key}: ${String(error)}`)
    }
  }

  private async close(message: string): Promise<void> {
    const running = this.running
    this.running = null
    if (running) {
      await running.server.close()
      this.deps.log(`task-stages: ${message}`)
    }
  }

  /** A new snapshot from the service: rebuild the board and push it to phones. */
  publish(snapshot: TaskStagesSnapshot): void {
    this.snapshot = snapshot
    this.running?.server.publish()
  }

  /** App quit or service stop. */
  async stop(): Promise<void> {
    await this.sync(null)
  }
}
