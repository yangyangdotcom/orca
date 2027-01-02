import React, { useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { createNonSecureContextUuid } from '#shared/identifiers/non-secure-context-uuid'
import {
  START_ROLE,
  type BorcaStartOptions,
  type BorcaStartSessionResult,
  type StoreStartSessionArgs
} from '#shared/task-stages/sessions/borca-desktop-start'
import type { StoreBoardTask } from '#shared/task-stages/task-store/task-store-board'
import { useTaskStagesStore } from './task-stages-store'
import {
  FolderField,
  ModelRoleFields,
  NEW_TASK,
  START_BUTTON,
  StartError,
  TaskField,
  TrustField,
  stopEvent,
  type Busy,
  type StartDone,
  type Translate
} from './BorcaStartSessionFields'

/**
 * The ▶ Start session form (docs/borca-terminals-pilot.md, "Desktop buttons"): task, folder (the
 * ones main listed inside the project's roots here), model, role, "Trust this folder". Its keys
 * are made when it opens, so a retry or a double click never starts (or creates) twice.
 */

const newKey = (): string => `ben-desktop-${createNonSecureContextUuid()}`

/** The bot's open store tasks, as the board lists them. */
function useOpenTasks(project: string, bot: string): StoreBoardTask[] {
  const open = useTaskStagesStore(
    (s) => s.snapshot?.taskStore?.projects.find((p) => p.project === project)?.open
  )
  return (open ?? []).filter((t) => t.ownerBot === bot && t.state === 'open')
}

/** Folders, models and account from main when the form opens; null while loading. */
function useStartOptions(project: string, t: Translate): BorcaStartOptions | null {
  const [options, setOptions] = useState<BorcaStartOptions | null>(null)
  useEffect(() => {
    let live = true
    const load = window.api?.taskStages?.borcaStartOptions
    const request: Promise<BorcaStartOptions> = load
      ? load(project)
      : Promise.resolve({
          ok: false,
          error: t('taskStages.store.unavailable', 'Borca is not available')
        })
    request
      .then((res) => live && setOptions(res))
      .catch((error: unknown) => live && setOptions({ ok: false, error: String(error) }))
    return () => {
      live = false
    }
  }, [project, t])
  return options
}

/** A folder inside a root first: a root itself is rarely where the work is. */
function firstFolder(options: BorcaStartOptions | null): string {
  if (!options?.ok) {
    return ''
  }
  return (options.folders.find((f) => f.trustable) ?? options.folders[0])?.path ?? ''
}

async function requestStart(
  args: StoreStartSessionArgs,
  t: Translate
): Promise<BorcaStartSessionResult> {
  const start = window.api?.taskStages?.borcaStartSession
  return start
    ? start(args)
    : {
        ok: false,
        kind: 'sessions-off',
        error: t('taskStages.store.unavailable', 'Borca is not available'),
        keepKey: true
      }
}

export function BorcaStartSessionForm({
  project,
  bot,
  task,
  models: boardModels,
  onClose,
  onStarted
}: {
  project: string
  bot: string
  task?: StoreBoardTask
  models: string[]
  onClose: () => void
  onStarted: (done: StartDone) => void
}): React.JSX.Element {
  const t = useTranslate()
  const satellite = useTaskStagesStore((s) =>
    Boolean(s.snapshot?.taskStore?.sessionStart?.satellite)
  )
  const openTasks = useOpenTasks(project, bot)
  const options = useStartOptions(project, t)
  const [choice, setChoice] = useState<string>(
    task ? task.id : (openTasks[0]?.id ?? (satellite ? '' : NEW_TASK))
  )
  const [newTitle, setNewTitle] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const [pickedModel, setPickedModel] = useState<string | null>(null)
  const [role, setRole] = useState('ben')
  const [trust, setTrust] = useState(false)
  const [busy, setBusy] = useState<Busy>({ status: 'idle' })
  // Idempotency keys for this form: a retry with the same key never starts (or creates) twice.
  const keys = useRef({ start: newKey(), task: newKey() })

  const loaded = options?.ok ? options : null
  const cwd = picked ?? firstFolder(options)
  const folder = loaded?.folders.find((f) => f.path === cwd) ?? null
  const models = loaded?.models ?? boardModels
  const model = pickedModel ?? models[0] ?? ''
  const creating = !task && choice === NEW_TASK
  const disabled = busy.status === 'busy'
  const hasTask = creating ? newTitle.trim() !== '' : choice !== ''
  const canStart = !disabled && folder !== null && START_ROLE.test(role) && hasTask

  const start = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (!canStart) {
      return
    }
    setBusy({ status: 'busy' })
    try {
      const res = await requestStart(
        {
          project,
          bot,
          task: creating ? { newTitle: newTitle.trim(), key: keys.current.task } : { id: choice },
          cwd,
          model: model === '' ? null : model,
          role,
          trustFolder: trust && folder.trustable,
          key: keys.current.start
        },
        t
      )
      if (res.ok) {
        keys.current = { start: newKey(), task: newKey() }
        setBusy({ status: 'idle' })
        onStarted({
          session: res.session,
          title: res.title,
          focused: res.focused,
          warning: res.warning
        })
        return
      }
      if (!res.keepKey) {
        keys.current = { ...keys.current, start: newKey() }
      }
      setBusy({ status: 'error', kind: res.kind, message: res.error, createdTask: res.createdTask })
    } catch (error) {
      setBusy({ status: 'error', kind: 'other', message: String(error) })
    }
  }

  return (
    <form
      data-borca-start-form={task ? task.id : bot}
      onSubmit={(event) => void start(event)}
      onClick={stopEvent}
      onKeyDown={stopEvent}
      onPointerDown={stopEvent}
      className="mb-2 w-full basis-full space-y-1 rounded-lg border border-dashed border-worktree-sidebar-border bg-background/60 p-1.5 text-3xs"
    >
      <p className="font-medium text-foreground">
        {t('taskStages.start.title', 'Start your own Claude session for @{{bot}}', { bot })}
      </p>
      <TaskField
        task={task}
        satellite={satellite}
        openTasks={openTasks}
        choice={choice}
        onChoice={setChoice}
        newTitle={newTitle}
        onNewTitle={setNewTitle}
        bot={bot}
        disabled={disabled}
        t={t}
      />
      <FolderField
        options={options}
        project={project}
        cwd={cwd}
        onCwd={(next) => {
          setPicked(next)
          setTrust(false)
        }}
        disabled={disabled}
        t={t}
      />
      <ModelRoleFields
        models={models}
        model={model}
        onModel={setPickedModel}
        role={role}
        onRole={setRole}
        disabled={disabled}
        t={t}
      />
      <TrustField
        folder={folder}
        account={loaded?.account ?? '…'}
        checked={trust}
        onChecked={setTrust}
        disabled={disabled}
        t={t}
      />
      {loaded ? (
        <p className="text-muted-foreground">
          {t(
            'taskStages.start.account',
            "Runs on {{project}}'s Claude account ({{account}}), recorded as started by Ben.",
            { project, account: loaded.account }
          )}
        </p>
      ) : null}
      <div className="flex gap-1">
        <button
          type="submit"
          data-borca-start-submit=""
          disabled={!canStart}
          className={START_BUTTON}
        >
          {busy.status === 'busy'
            ? t('taskStages.start.starting', 'Starting…')
            : t('taskStages.start.start', 'Start')}
        </button>
        <button type="button" disabled={disabled} onClick={onClose} className={START_BUTTON}>
          {t('taskStages.store.cancel', 'Cancel')}
        </button>
      </div>
      <StartError busy={busy} t={t} />
    </form>
  )
}
