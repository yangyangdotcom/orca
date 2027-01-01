import type { TaskStagesSnapshot } from '../../shared/task-stages/task-stages-types'
import type { HerdrCommandSettings } from './herdr-commands'
import { HerdrEventStream, type SpawnHerdrEvents } from './herdr-events'
import type { TaskStagesConfig } from './task-stages-config'

/**
 * Borca live board (docs/borca-live-board.md): the parts that follow the task-stages config
 * while the service runs. Today: the Herdr event stream that brings polls forward.
 */
export type TaskStagesLiveDeps = {
  /** Debounced re-poll (TaskStagesService.requestLivePoll). */
  requestPoll: () => void
  spawnEvents?: SpawnHerdrEvents
  log?: (message: string) => void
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

  constructor(deps: TaskStagesLiveDeps) {
    this.events = new HerdrEventStream({
      onChange: () => deps.requestPoll(),
      ...(deps.spawnEvents ? { spawn: deps.spawnEvents } : {}),
      ...(deps.log ? { log: deps.log } : {})
    })
  }

  /** Called after every config reload; null when the service stops. */
  onConfig(config: TaskStagesConfig | null): void {
    this.events.configure(eventStreamSettings(config))
  }

  onSnapshot(_snapshot: TaskStagesSnapshot): void {}

  /** App quit: kill the stream. */
  dispose(): void {
    this.events.stop()
  }
}
