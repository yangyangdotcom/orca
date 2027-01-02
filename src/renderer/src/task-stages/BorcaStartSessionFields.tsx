import React from 'react'
import type { useTranslate } from '@/i18n/use-translate'
import {
  START_ROLE,
  machineLabel,
  type BorcaStartErrorKind,
  type BorcaStartFolder,
  type BorcaStartOptions
} from '#shared/task-stages/sessions/borca-desktop-start'
import type { StoreBoardTask } from '#shared/task-stages/task-store/task-store-board'

/** The fields of the ▶ Start session form (BorcaStartSessionForm.tsx) and its error block. */

export const START_BUTTON =
  'shrink-0 cursor-pointer rounded border border-worktree-sidebar-border px-1 text-3xs text-foreground hover:bg-foreground/8 disabled:cursor-default disabled:opacity-50'
export const FIELD =
  'w-full min-w-0 rounded border border-worktree-sidebar-border bg-background px-1 py-0.5 text-3xs text-foreground disabled:opacity-60'
export const NEW_TASK = '__new__'

export type Translate = ReturnType<typeof useTranslate>
export type Busy =
  | { status: 'idle' }
  | { status: 'busy' }
  | { status: 'error'; kind: BorcaStartErrorKind; message: string; createdTask?: string }
export type StartDone = { session: string; title: string; focused: boolean; warning?: string }

export function stopEvent(event: React.SyntheticEvent): void {
  event.stopPropagation()
}

/** The headline the form shows above the error's own message, with the CLI's exit code. */
const HEADLINES: Record<BorcaStartErrorKind, [string, string]> = {
  'account-refused': [
    'taskStages.start.err.account',
    "Refused: the project's Claude account cannot be used (account-refused, exit 5)"
  ],
  'cwd-not-allowed': [
    'taskStages.start.err.cwd',
    "Refused: the folder is not inside the project's roots on this machine (exit 5)"
  ],
  'trust-not-allowed': [
    'taskStages.start.err.trust',
    'Refused: "Trust this folder" is only for a folder inside a root, never a root or home (exit 5)'
  ],
  'machine-not-allowed': [
    'taskStages.start.err.machine',
    "Refused: this project's sessions do not run on this machine (exit 5)"
  ],
  'model-not-allowed': ['taskStages.start.err.model', 'Refused: model not allowed (exit 5)'],
  'no-policy': [
    'taskStages.start.err.noPolicy',
    'Refused: the project has no session policy here (exit 5)'
  ],
  'central-unreachable': [
    'taskStages.start.err.central',
    'The central store on DR4BFHS is unreachable (exit 11). Nothing was started on this machine; try again later.'
  ],
  'sessions-off': [
    'taskStages.start.err.off',
    'Borca sessions are off or unavailable here (exit 6). Nothing was started.'
  ],
  'use-herdr': ['taskStages.start.err.herdr', "This bot's new sessions use Herdr (exit 8)"],
  'outcome-unknown': [
    'taskStages.start.err.unknown',
    'Outcome unknown (exit 10): a terminal may exist. Press Start again (same key) to check; do not open another.'
  ],
  'failed-before': [
    'taskStages.start.err.failedBefore',
    'This key already belongs to a failed session'
  ],
  invalid: ['taskStages.start.err.invalid', 'Could not start the session'],
  other: ['taskStages.start.err.other', 'Could not start the session']
}

export function TaskField(props: {
  task?: StoreBoardTask
  satellite: boolean
  openTasks: StoreBoardTask[]
  choice: string
  onChoice: (id: string) => void
  newTitle: string
  onNewTitle: (title: string) => void
  bot: string
  disabled: boolean
  t: Translate
}): React.JSX.Element {
  const { task, satellite, openTasks, choice, bot, disabled, t } = props
  return (
    <>
      <label className="block space-y-0.5">
        <span className="text-muted-foreground">{t('taskStages.start.task', 'Task')}</span>
        {task ? (
          <span data-borca-start-task-fixed="" className="block truncate text-foreground">
            {task.id} · {task.title}
          </span>
        ) : (
          <select
            data-borca-start-task=""
            value={choice}
            disabled={disabled}
            onChange={(event) => props.onChoice(event.target.value)}
            className={FIELD}
          >
            {satellite ? null : (
              <option value={NEW_TASK}>{t('taskStages.start.newTask', 'New task…')}</option>
            )}
            {satellite && openTasks.length === 0 ? (
              <option value="">{t('taskStages.start.noTask', 'No open task')}</option>
            ) : null}
            {openTasks.map((o) => (
              <option key={o.id} value={o.id}>
                {o.id} · {o.title}
              </option>
            ))}
          </select>
        )}
      </label>
      {!task && satellite ? (
        <p className="text-muted-foreground">
          {t(
            'taskStages.start.mirrorTasks',
            "This board is a mirror: create new tasks on DR4BFHS's board or with borca-task start."
          )}
        </p>
      ) : null}
      {!task && choice === NEW_TASK ? (
        <input
          type="text"
          data-borca-start-new-title=""
          value={props.newTitle}
          maxLength={300}
          disabled={disabled}
          autoFocus
          onChange={(event) => props.onNewTitle(event.target.value)}
          placeholder={t('taskStages.start.newTaskTitle', 'New task title (owned by @{{bot}})', {
            bot
          })}
          aria-label={t('taskStages.start.newTaskTitleLabel', 'Title of the new task for {{bot}}', {
            bot
          })}
          className={FIELD}
        />
      ) : null}
    </>
  )
}

export function FolderField(props: {
  options: BorcaStartOptions | null
  project: string
  cwd: string
  onCwd: (cwd: string) => void
  disabled: boolean
  t: Translate
}): React.JSX.Element {
  const { options, project, cwd, disabled, t } = props
  let body: React.JSX.Element
  if (options === null) {
    body = (
      <span className="block text-muted-foreground">
        {t('taskStages.start.loading', 'Loading folders…')}
      </span>
    )
  } else if (!options.ok) {
    body = (
      <span role="alert" className="block text-destructive">
        {options.error}
      </span>
    )
  } else if (options.folders.length === 0) {
    body = (
      <span data-borca-start-no-folder="" className="block text-muted-foreground">
        {t(
          'taskStages.start.noFolder',
          "No folder inside {{project}}'s roots exists on this machine (Borca never creates one)",
          { project }
        )}
      </span>
    )
  } else {
    body = (
      <select
        data-borca-start-folder=""
        value={cwd}
        disabled={disabled}
        onChange={(event) => props.onCwd(event.target.value)}
        className={FIELD}
      >
        {options.folders.map((f) => (
          <option key={f.path} value={f.path}>
            {f.path}
          </option>
        ))}
      </select>
    )
  }
  return (
    <label className="block space-y-0.5">
      <span className="text-muted-foreground">
        {options?.ok
          ? t('taskStages.start.folderOn', 'Folder on {{machine}}', {
              machine: machineLabel(options.machine)
            })
          : t('taskStages.start.folder', 'Folder')}
      </span>
      {body}
    </label>
  )
}

export function ModelRoleFields(props: {
  models: string[]
  model: string
  onModel: (model: string) => void
  role: string
  onRole: (role: string) => void
  disabled: boolean
  t: Translate
}): React.JSX.Element {
  const { models, model, role, disabled, t } = props
  return (
    <div className="flex gap-1">
      <label className="block min-w-0 flex-1 space-y-0.5">
        <span className="text-muted-foreground">{t('taskStages.start.model', 'Model')}</span>
        <select
          data-borca-start-model=""
          value={model}
          disabled={disabled}
          onChange={(event) => props.onModel(event.target.value)}
          className={FIELD}
        >
          {models.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
          <option value="">{t('taskStages.start.defaultModel', "Claude's default")}</option>
        </select>
      </label>
      <label className="block min-w-0 flex-1 space-y-0.5">
        <span className="text-muted-foreground">{t('taskStages.start.role', 'Role')}</span>
        <input
          type="text"
          data-borca-start-role=""
          value={role}
          maxLength={32}
          disabled={disabled}
          onChange={(event) => props.onRole(event.target.value.trim())}
          aria-invalid={!START_ROLE.test(role)}
          className={FIELD}
        />
      </label>
    </div>
  )
}

export function TrustField(props: {
  folder: BorcaStartFolder | null
  account: string
  checked: boolean
  onChecked: (checked: boolean) => void
  disabled: boolean
  t: Translate
}): React.JSX.Element {
  const { folder, account, disabled, t } = props
  const trustable = folder?.trustable === true
  return (
    <label
      className={`flex items-start gap-1 ${trustable ? 'text-foreground' : 'text-muted-foreground'}`}
    >
      <input
        type="checkbox"
        data-borca-start-trust=""
        checked={props.checked && trustable}
        disabled={disabled || !trustable}
        onChange={(event) => props.onChecked(event.target.checked)}
        className="mt-px"
      />
      <span>
        {t('taskStages.start.trust', 'Trust this folder')}
        <span className="block text-muted-foreground">
          {folder && !trustable
            ? t(
                'taskStages.start.trustRoot',
                'Not for a root itself or a home folder: Claude would trust every folder below.'
              )
            : t(
                'taskStages.start.trustHint',
                "Pre-trusts only this folder, in {{account}}'s Claude config on this machine.",
                { account }
              )}
        </span>
      </span>
    </label>
  )
}

export function StartError({ busy, t }: { busy: Busy; t: Translate }): React.JSX.Element | null {
  if (busy.status !== 'error') {
    return null
  }
  const [key, fallback] = HEADLINES[busy.kind]
  return (
    <div role="alert" data-borca-start-error={busy.kind} className="space-y-0.5 text-destructive">
      <p className="font-medium">{t(key, fallback)}</p>
      <p className="break-words">{busy.message}</p>
      {busy.createdTask ? (
        <p>
          {t(
            'taskStages.start.createdTask',
            '{{id}} was created; its session did not start. Start again to retry.',
            { id: busy.createdTask }
          )}
        </p>
      ) : null}
    </div>
  )
}
