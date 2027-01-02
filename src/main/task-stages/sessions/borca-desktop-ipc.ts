import { randomUUID } from 'node:crypto'
import { errorMessage } from '#shared/errors/error-message'
import {
  parseStoreAssignArgs,
  parseStoreCloseArgs,
  parseStoreCreateArgs,
  type BorcaStoreActionResult
} from '#shared/task-stages/sessions/borca-desktop-actions'
import {
  isTaskStoreError,
  type StoreIdentity
} from '#shared/task-stages/task-store/task-store-types'
import type {
  HerdrInputResult,
  HerdrTabFocusResult,
  HerdrTabReadResult
} from '#shared/task-stages/task-stages-types'
import type { TASK_STAGES_IPC_CHANNELS } from '#shared/task-stages/task-stages-api'
import type { TaskStore } from '../task-store/task-store'
import type { BorcaSessionRuntime } from './borca-session-runtime'
import type { SessionRuntimeConfig, SessionStorePort } from './borca-session-types'
import { desktopStartOptions, startFromDesktop, type FolderFs } from './borca-desktop-start'
import {
  parseStoreStartSessionArgs,
  type BorcaStartOptions,
  type BorcaStartSessionResult
} from '#shared/task-stages/sessions/borca-desktop-start'

/**
 * Desktop buttons on the Bots view and Stages view (docs/borca-terminals-pilot.md, "Desktop"):
 * + New task, Mark done, Assign to bot, ▶ Start session, and Last output / Jump / Reply on a Borca
 * session row.
 * They act as Ben (the admin identity) through the same store and session code the task API uses,
 * so every rule (open task, known bot, send only if idle) applies unchanged. Nothing here runs
 * while the store is off: the handlers answer "store is off" and the buttons are not shown.
 */

const BEN: StoreIdentity = { kind: 'admin' }
const SESSION_ID = /^[A-Za-z][A-Za-z0-9]{1,9}-\d{1,7}-s\d{1,4}$/

function failure(error: unknown): { ok: false; error: string } {
  const message = isTaskStoreError(error) ? error.message : errorMessage(error)
  return { ok: false, error: message.slice(0, 400) }
}

export type BorcaDesktopDeps = {
  store: () => TaskStore | null
  sessions: () => BorcaSessionRuntime | null
  /** ▶ Start session: where session records go (a satellite's central link too). */
  sessionStore?: () => SessionStorePort | null
  /** ▶ Start session: the runtime's config (policy, accounts, machine); null = sessions off. */
  sessionConfig?: () => SessionRuntimeConfig | null
  /** Tests inject the folder list's fs and home folder. */
  fs?: FolderFs
  homeDir?: () => string
}

type Channel = (typeof TASK_STAGES_IPC_CHANNELS)[number]

/** The part of Orca's IPC registrar this needs (task-stages-ipc.ts passes its own). */
export type BorcaIpcRegistrar = {
  handle(channel: Channel, listener: (event: unknown, ...args: unknown[]) => unknown): void
}

export function registerBorcaDesktopHandlers(ipc: BorcaIpcRegistrar, deps: BorcaDesktopDeps): void {
  const store = (): TaskStore => {
    const s = deps.store()
    if (!s) {
      throw new Error('the Borca task store is off (taskStore.enabled)')
    }
    return s
  }
  const sessions = (): BorcaSessionRuntime => {
    const s = deps.sessions()
    if (!s) {
      throw new Error('Borca sessions are off (sessions.enabled)')
    }
    return s
  }

  ipc.handle(
    'taskStages:storeCreateTask',
    async (_event, args: unknown): Promise<BorcaStoreActionResult> => {
      const parsed = parseStoreCreateArgs(args)
      if ('error' in parsed) {
        return { ok: false, error: parsed.error }
      }
      try {
        const { task } = await store().create(BEN, {
          key: `ben-desktop-${randomUUID()}`,
          title: parsed.title,
          description: parsed.description,
          ownerBot: parsed.ownerBot,
          stage: 'plan',
          pinned: false,
          project: parsed.project
        })
        return { ok: true, id: task.id }
      } catch (error) {
        return failure(error)
      }
    }
  )

  ipc.handle(
    'taskStages:storeCloseTask',
    async (_event, args: unknown): Promise<BorcaStoreActionResult> => {
      const parsed = parseStoreCloseArgs(args)
      if ('error' in parsed) {
        return { ok: false, error: parsed.error }
      }
      try {
        const task = await store().close(BEN, parsed.id, {
          ifRevision: parsed.ifRevision,
          outcome: 'done',
          summary: parsed.summary
        })
        return { ok: true, id: task.id }
      } catch (error) {
        return failure(error)
      }
    }
  )

  ipc.handle(
    'taskStages:storeAssignTask',
    async (_event, args: unknown): Promise<BorcaStoreActionResult> => {
      const parsed = parseStoreAssignArgs(args)
      if ('error' in parsed) {
        return { ok: false, error: parsed.error }
      }
      try {
        const task = await store().update(BEN, parsed.id, {
          ifRevision: parsed.ifRevision,
          ownerBot: parsed.ownerBot,
          addPrs: [],
          removePrs: [],
          clearNeedsYou: false
        })
        return { ok: true, id: task.id }
      } catch (error) {
        return failure(error)
      }
    }
  )

  const startDeps = () => {
    const config = deps.sessionConfig?.() ?? null
    return {
      sessions: () => (config ? deps.sessions() : null),
      store: deps.store,
      sessionStore: () => deps.sessionStore?.() ?? null,
      config: () => config!,
      ...(deps.fs ? { fs: deps.fs } : {}),
      ...(deps.homeDir ? { homeDir: deps.homeDir } : {})
    }
  }

  ipc.handle(
    'taskStages:borcaStartOptions',
    async (_event, project: unknown): Promise<BorcaStartOptions> => {
      try {
        return await desktopStartOptions(startDeps(), project)
      } catch (error) {
        return failure(error)
      }
    }
  )

  ipc.handle(
    'taskStages:borcaStartSession',
    async (_event, args: unknown): Promise<BorcaStartSessionResult> => {
      const parsed = parseStoreStartSessionArgs(args)
      if ('error' in parsed) {
        return { ok: false, kind: 'invalid', error: parsed.error, keepKey: true }
      }
      return startFromDesktop(startDeps(), parsed)
    }
  )

  ipc.handle(
    'taskStages:borcaReadSession',
    async (_event, id: unknown): Promise<HerdrTabReadResult> => {
      if (typeof id !== 'string' || !SESSION_ID.test(id)) {
        return { ok: false, output: '', error: 'invalid session id' }
      }
      try {
        const read = await sessions().read(BEN, id, 40)
        return { ok: true, output: read.output }
      } catch (error) {
        return { ...failure(error), output: '' }
      }
    }
  )

  ipc.handle(
    'taskStages:borcaFocusSession',
    async (_event, id: unknown): Promise<HerdrTabFocusResult> => {
      if (typeof id !== 'string' || !SESSION_ID.test(id)) {
        return { ok: false, error: 'invalid session id' }
      }
      try {
        return (await sessions().focus(BEN, id))
          ? { ok: true }
          : { ok: false, error: 'the Borca terminal is not open' }
      } catch (error) {
        return failure(error)
      }
    }
  )

  ipc.handle(
    'taskStages:borcaSendSession',
    async (_event, id: unknown, text: unknown): Promise<HerdrInputResult> => {
      if (typeof id !== 'string' || !SESSION_ID.test(id)) {
        return { ok: false, error: 'invalid session id' }
      }
      if (typeof text !== 'string' || text.trim() === '' || text.length > 20_000) {
        return { ok: false, error: 'type a reply first (at most 20 000 characters)' }
      }
      try {
        await sessions().send(BEN, id, text)
        return { ok: true }
      } catch (error) {
        return failure(error)
      }
    }
  )
}
