import React, { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { StoreBoardTask } from '#shared/task-stages/task-store/task-store-board'
import type { BorcaStoreActionResult } from '#shared/task-stages/sessions/borca-desktop-actions'
import { useTaskStagesStore } from './task-stages-store'

/**
 * Ben's buttons on a Borca store card (docs/borca-terminals-pilot.md, "Desktop"): Mark done and
 * Assign to bot. They act through the task store as Ben; closing a task never closes terminals.
 * Shown only on store cards, which exist only while the store is on.
 */

const BUTTON =
  'shrink-0 cursor-pointer rounded border border-worktree-sidebar-border px-1 text-3xs text-foreground hover:bg-foreground/8 disabled:cursor-default disabled:opacity-50'

type Busy = { status: 'idle' } | { status: 'busy' } | { status: 'error'; message: string }

function stop(event: React.SyntheticEvent): void {
  event.stopPropagation()
}

/** Bots of the task's project, for the Assign list: registry ids with the Bots view names. */
export function useProjectBots(project: string): { id: string; name: string }[] {
  const storeBots = useTaskStagesStore(
    (s) => s.snapshot?.taskStore?.projects.find((p) => p.project === project)?.bots
  )
  const bots = useTaskStagesStore((s) => s.snapshot?.bots?.bots)
  const ids = storeBots ?? (bots ?? []).filter((b) => b.project === project).map((b) => b.id)
  return ids.map((id) => ({ id, name: bots?.find((b) => b.id === id)?.name ?? id }))
}

export function BorcaTaskActions({ task }: { task: StoreBoardTask }): React.JSX.Element {
  const t = useTranslate()
  const bots = useProjectBots(task.project).filter((b) => b.id !== task.ownerBot)
  const [confirming, setConfirming] = useState(false)
  const [summary, setSummary] = useState('')
  const [assignTo, setAssignTo] = useState('')
  const [busy, setBusy] = useState<Busy>({ status: 'idle' })
  const api = window.api?.taskStages
  const off: BorcaStoreActionResult = {
    ok: false,
    error: t('taskStages.store.unavailable', 'Borca is not available')
  }

  const run = async (action: () => Promise<BorcaStoreActionResult>): Promise<void> => {
    setBusy({ status: 'busy' })
    try {
      const res = await action()
      setBusy(res.ok ? { status: 'idle' } : { status: 'error', message: res.error })
      if (res.ok) {
        setConfirming(false)
        setSummary('')
        setAssignTo('')
      }
    } catch (error) {
      setBusy({ status: 'error', message: String(error) })
    }
  }

  const markDone = (): void => {
    void run(() =>
      api
        ? api.storeCloseTask({
            id: task.id,
            summary: summary.trim() === '' ? null : summary,
            ifRevision: task.revision
          })
        : Promise.resolve(off)
    )
  }

  const assign = (): void => {
    if (!assignTo) {
      return
    }
    void run(() =>
      api
        ? api.storeAssignTask({ id: task.id, ownerBot: assignTo, ifRevision: task.revision })
        : Promise.resolve(off)
    )
  }

  const disabled = busy.status === 'busy'
  return (
    <div
      data-task-store-actions={task.id}
      onClick={stop}
      onKeyDown={stop}
      onPointerDown={stop}
      className="mb-1.5 space-y-1 text-3xs"
    >
      <div className="flex flex-wrap items-center gap-1">
        {confirming ? null : (
          <button
            type="button"
            data-task-store-mark-done=""
            disabled={disabled}
            onClick={() => setConfirming(true)}
            className={BUTTON}
          >
            {t('taskStages.store.markDone', 'Mark done')}
          </button>
        )}
        {bots.length > 0 ? (
          <span className="flex items-center gap-1">
            <select
              data-task-store-assign-select=""
              value={assignTo}
              disabled={disabled}
              onChange={(event) => setAssignTo(event.target.value)}
              aria-label={t('taskStages.store.assignLabel', 'Assign {{id}} to a bot', {
                id: task.id
              })}
              className="rounded border border-worktree-sidebar-border bg-background px-0.5 text-3xs text-foreground"
            >
              <option value="">{t('taskStages.store.assignTo', 'Assign to bot…')}</option>
              {bots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              data-task-store-assign=""
              disabled={disabled || assignTo === ''}
              onClick={assign}
              className={BUTTON}
            >
              {t('taskStages.store.assign', 'Assign')}
            </button>
          </span>
        ) : null}
      </div>
      {confirming ? (
        <div data-task-store-done-confirm="" className="space-y-1 rounded bg-foreground/5 p-1">
          <p className="text-muted-foreground">
            {t(
              'taskStages.store.markDoneHint',
              'Moves {{id}} to History. Its terminals keep running.',
              { id: task.id }
            )}
          </p>
          <textarea
            value={summary}
            rows={2}
            maxLength={20_000}
            disabled={disabled}
            onChange={(event) => setSummary(event.target.value)}
            placeholder={t('taskStages.store.summaryPlaceholder', 'Closing summary (optional)')}
            className="w-full rounded border border-worktree-sidebar-border bg-background px-1 py-0.5 text-3xs text-foreground"
          />
          <div className="flex gap-1">
            <button
              type="button"
              data-task-store-done-confirm-button=""
              disabled={disabled}
              onClick={markDone}
              className={BUTTON}
            >
              {t('taskStages.store.confirmDone', 'Mark done')}
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => setConfirming(false)}
              className={BUTTON}
            >
              {t('taskStages.store.cancel', 'Cancel')}
            </button>
          </div>
        </div>
      ) : null}
      {busy.status === 'error' ? (
        <div role="alert" className="text-destructive">
          {busy.message}
        </div>
      ) : null}
    </div>
  )
}

/** "+ New task" on a bot lane: creates a store task owned by that bot, as Ben. */
export function BorcaNewTaskButton({
  project,
  bot,
  defaultOpen = false,
  open: openProp,
  onOpenChange
}: {
  project: string
  bot: string
  defaultOpen?: boolean
  /** Controlled open state (the lane shows one form at a time, BorcaLaneActions). */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [ownOpen, setOwnOpen] = useState(defaultOpen)
  const open = openProp ?? ownOpen
  const setOpen = (next: boolean): void => {
    setOwnOpen(next)
    onOpenChange?.(next)
  }
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState<Busy>({ status: 'idle' })
  const disabled = busy.status === 'busy'

  const create = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (title.trim() === '' || disabled) {
      return
    }
    setBusy({ status: 'busy' })
    const api = window.api?.taskStages
    try {
      const res = api
        ? await api.storeCreateTask({ project, ownerBot: bot, title: title.trim(), description })
        : { ok: false as const, error: t('taskStages.store.unavailable', 'Borca is not available') }
      if (res.ok) {
        setOpen(false)
        setTitle('')
        setDescription('')
        setBusy({ status: 'idle' })
      } else {
        setBusy({ status: 'error', message: res.error })
      }
    } catch (error) {
      setBusy({ status: 'error', message: String(error) })
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        data-task-store-new-task={bot}
        onClick={() => setOpen(true)}
        className="mb-1 w-full cursor-pointer rounded border border-dashed border-worktree-sidebar-border px-1 py-0.5 text-left text-3xs text-muted-foreground hover:bg-foreground/5"
      >
        {t('taskStages.store.newTask', '+ New task')}
      </button>
    )
  }
  return (
    <form
      data-task-store-new-task-form={bot}
      onSubmit={(event) => void create(event)}
      onClick={stop}
      onKeyDown={stop}
      onPointerDown={stop}
      className="mb-2 space-y-1 rounded-lg border border-dashed border-worktree-sidebar-border bg-background/60 p-1.5 text-3xs"
    >
      <input
        type="text"
        value={title}
        maxLength={300}
        disabled={disabled}
        autoFocus
        onChange={(event) => setTitle(event.target.value)}
        placeholder={t('taskStages.store.newTaskTitle', 'Task title')}
        aria-label={t('taskStages.store.newTaskTitleLabel', 'Title of the new task for {{bot}}', {
          bot
        })}
        className="w-full rounded border border-worktree-sidebar-border bg-background px-1 py-0.5 text-3xs text-foreground"
      />
      <textarea
        value={description}
        rows={2}
        maxLength={50_000}
        disabled={disabled}
        onChange={(event) => setDescription(event.target.value)}
        placeholder={t('taskStages.store.newTaskDescription', 'Description (optional)')}
        className="w-full rounded border border-worktree-sidebar-border bg-background px-1 py-0.5 text-3xs text-foreground"
      />
      <div className="flex gap-1">
        <button type="submit" disabled={disabled || title.trim() === ''} className={BUTTON}>
          {t('taskStages.store.createTask', 'Create')}
        </button>
        <button type="button" disabled={disabled} onClick={() => setOpen(false)} className={BUTTON}>
          {t('taskStages.store.cancel', 'Cancel')}
        </button>
      </div>
      {busy.status === 'error' ? (
        <div role="alert" className="text-destructive">
          {busy.message}
        </div>
      ) : null}
    </form>
  )
}
