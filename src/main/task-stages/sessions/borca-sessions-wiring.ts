import type { BorcaStartBoard } from '#shared/task-stages/sessions/borca-desktop-start'
import type { StoreBoardData } from '#shared/task-stages/task-store/task-store-board'
import type { TaskStagesConfig } from '../task-stages-config'
import type { TaskStoreController } from '../task-store/task-store-controller'
import { BorcaPingOutbox } from './borca-ping-outbox'
import { BorcaSessionRuntime, type SessionRuntimeConfig } from './borca-session-runtime'
import { runtimeConfigOf } from './borca-session-runtime-config'
import {
  createOrcaTerminalPort,
  type AgentRowSource,
  type OrcaRuntimeRef
} from './borca-terminal-port-orca'
import type { BorcaTerminalPort } from './borca-terminal-port'
import { sessionStartBoard } from './borca-desktop-start'

/**
 * Builds Borca-managed sessions for task-stages-ipc.ts (docs/borca-terminals-pilot.md). Inert
 * until task-stages.json has `sessions.enabled: true` *and* the task store is on: until then the
 * task API's session routes answer 503 with the Herdr hint and nothing subscribes to anything.
 */

const PUBLISH_THROTTLE_MS = 500

export type BorcaSessions = {
  runtime: BorcaSessionRuntime
  /** The runtime when sessions are on, else null (the task API then answers 503). */
  active: () => BorcaSessionRuntime | null
  onConfig: (config: TaskStagesConfig | null) => Promise<void>
  /** The config the runtime uses now (the desktop Start session button reads its policy). */
  config: () => SessionRuntimeConfig
  /** Where each board project's sessions can start; undefined while sessions are off. */
  startBoard: (data: StoreBoardData | undefined) => BorcaStartBoard | undefined
  dispose: () => void
}

export function createBorcaSessions(deps: {
  taskStore: () => TaskStoreController
  /** Republish the last snapshot with fresh board data. */
  republish: () => void
  log: (message: string) => void
  /** Orca's runtime and agent-status store (task-stages-ipc.ts passes the app's). */
  orca: { runtime: () => OrcaRuntimeRef | null; agentRows: AgentRowSource }
  /** Tests inject a fake instead of Orca's runtime. */
  port?: BorcaTerminalPort
}): BorcaSessions {
  // Computed once per config reload: the runtime reads it on every request and poll.
  let current: SessionRuntimeConfig = runtimeConfigOf(null)
  let full: TaskStagesConfig | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const port = deps.port ?? createOrcaTerminalPort(deps.orca)
  const runtimeConfig = (): SessionRuntimeConfig => current
  const outbox = new BorcaPingOutbox({
    root: () => deps.taskStore().sessionStore?.root ?? null,
    config: () => runtimeConfig().sessions.pings,
    registry: (project) => deps.taskStore().sessionStore?.registryOf(project) ?? null,
    localMachine: () => runtimeConfig().sessions.machine ?? runtimeConfig().localMachine,
    log: deps.log
  })
  const runtime = new BorcaSessionRuntime({
    store: () => deps.taskStore().sessionStore,
    remoteLive: (id) => deps.taskStore().remoteLiveOf(id),
    config: runtimeConfig,
    port: () => port,
    ping: (request) => void outbox.enqueue(request),
    onLiveChange: () => {
      if (!timer) {
        timer = setTimeout(() => {
          timer = null
          deps.republish()
        }, PUBLISH_THROTTLE_MS)
        timer.unref?.()
      }
    },
    log: deps.log
  })
  const on = (): boolean => {
    const c = runtimeConfig()
    return c.enabled && c.sessions.enabled
  }
  return {
    runtime,
    active: () => (on() ? runtime : null),
    config: runtimeConfig,
    startBoard: (data) => sessionStartBoard(full, current, data),
    onConfig: async (next) => {
      current = runtimeConfigOf(next)
      full = next
      await runtime.sync()
      const store = deps.taskStore().sessionStore
      if (on() && store && runtimeConfig().sessions.pings.enabled) {
        await outbox.resume(store.registries().map((r) => r.project.id))
      }
    },
    dispose: () => {
      runtime.dispose()
      outbox.dispose()
      if (timer) {
        clearTimeout(timer)
      }
    }
  }
}
