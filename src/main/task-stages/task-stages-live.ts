import type { TaskStagesSnapshot } from '../../shared/task-stages/task-stages-types'
import type { HerdrCommandSettings } from './herdr-commands'
import { HerdrEventStream, type SpawnHerdrEvents } from './herdr-events'
import type { TaskStagesConfig } from './task-stages-config'
import type { WebBoardController } from './web-board/web-board-controller'

/**
 * Borca live board (docs/borca-live-board.md): the parts that follow the task-stages config
 * while the service runs: the Herdr event stream that brings polls forward, and the read-only
 * phone board that shows the same snapshot.
 */
export type TaskStagesLiveDeps = {
  /** Debounced re-poll (TaskStagesService.requestLivePoll). */
  requestPoll: () => void
  spawnEvents?: SpawnHerdrEvents
  log?: (message: string) => void
  /** The phone board; absent in tests that only need the event stream. */
  web?: WebBoardController
}

/** The event stream runs only while task-stages, the Herdr bridge and herdr.events are all on. */
export function eventStreamSettings(config: TaskStagesConfig | null): HerdrCommandSettings | null {
  if (!config?.enabled || !config.herdr.enabled || !config.herdr.events) {
    return null
  }
  const { herdrApp, hc, commandPrefix } = config.herdr
  return { herdrApp, hc, commandPrefix }
}

export class TaskStagesLive {
  readonly events: HerdrEventStream
  private readonly web: WebBoardController | null

  constructor(deps: TaskStagesLiveDeps) {
    this.web = deps.web ?? null
    this.events = new HerdrEventStream({
      onChange: () => deps.requestPoll(),
      ...(deps.spawnEvents ? { spawn: deps.spawnEvents } : {}),
      ...(deps.log ? { log: deps.log } : {})
    })
  }

  /** Called after every config reload; null when the service stops. */
  onConfig(config: TaskStagesConfig | null): void {
    this.events.configure(eventStreamSettings(config))
    void this.web?.sync(config?.enabled ? config.webBoard : null)
  }

  onSnapshot(snapshot: TaskStagesSnapshot): void {
    this.web?.publish(snapshot)
  }

  /** App quit: kill the stream and close the phone board. */
  async dispose(): Promise<void> {
    this.events.stop()
    await this.web?.stop()
  }
}
