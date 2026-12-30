import React, { useState } from 'react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import type { TaskStagesLinearTeam } from '../../../shared/task-stages/task-stages-types'
import {
  defaultLinearIssueTitle,
  linearKeysInCardNames,
  linearTargetTeamKeys,
  linkedLinearKeysForCard,
  MAX_LINEAR_TITLE_LENGTH,
  resolveDefaultLinearTeam
} from '../../../shared/task-stages/task-stages-linear-targets'
import type { TaskStageCardModel } from './task-stage-card-model'
import { useTaskStagesStore } from './task-stages-store'

type CardFields = Pick<TaskStageCardModel, 'key' | 'game' | 'machine' | 'task' | 'tabNames'>
type Created = { identifier: string; url?: string; warning?: string }
type Teams = { status: 'loading' } | { status: 'ready'; teams: TaskStagesLinearTeam[] }

const BUTTON =
  'shrink-0 cursor-pointer rounded border border-worktree-sidebar-border px-1 text-3xs text-foreground hover:bg-foreground/8 disabled:cursor-default disabled:opacity-50'

const teamValue = (team: Pick<TaskStagesLinearTeam, 'workspaceId' | 'teamId'>): string =>
  `${team.workspaceId}\u0000${team.teamId}`

function LinearKeyBadge({ identifier, url }: { identifier: string; url?: string }) {
  const t = useTranslate()
  const className =
    'inline-flex h-4 shrink-0 items-center rounded bg-indigo-500/15 px-1 text-3xs font-medium leading-none text-indigo-700 dark:text-indigo-300'
  if (!url) {
    return (
      <span data-task-stages-linear-key={identifier} className={className}>
        {identifier}
      </span>
    )
  }
  return (
    <button
      type="button"
      data-task-stages-linear-key={identifier}
      title={t('taskStages.linearIssue.open', 'Open {{key}} in Linear', { key: identifier })}
      onClick={() => void window.api?.shell?.openUrl(url).catch(() => {})}
      className={cn(className, 'cursor-pointer hover:underline')}
    >
      {identifier}
    </button>
  )
}

/**
 * "+ Linear issue" for a Herdr card that no Linear issue is linked to yet. Creating makes one
 * ordinary Linear issue and writes herdr.workItemLinks in Borca's task-stages.json; nothing else.
 * "Linked" means a workItemLinks entry for this card or a configured team key in a tab/task name;
 * Tasks-tab auto-matches by number or branch need the issue list and are not known here.
 */
export function HerdrLinearIssueCreate({ card }: { card: CardFields }): React.JSX.Element | null {
  const t = useTranslate()
  const snapshot = useTaskStagesStore((state) => state.snapshot)
  const [open, setOpen] = useState(false)
  const [teams, setTeams] = useState<Teams | null>(null)
  const [selected, setSelected] = useState('')
  const [title, setTitle] = useState(() => defaultLinearIssueTitle(card))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<Created | null>(null)
  const api = window.api?.taskStages

  if (card.machine === undefined || !api) {
    return null
  }
  if (created) {
    return (
      <div data-task-stages-linear-create="" className="mb-1 flex min-w-0 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5 text-3xs text-muted-foreground">
          <span className="shrink-0">{t('taskStages.linearIssue.linked', 'Linear')}</span>
          <LinearKeyBadge identifier={created.identifier} url={created.url} />
        </span>
        {created.warning ? (
          <span role="alert" className="text-3xs text-destructive">
            {created.warning}
          </span>
        ) : null}
      </div>
    )
  }
  const linked = [
    ...new Set([
      ...linkedLinearKeysForCard(card, snapshot?.workItemLinks),
      ...linearKeysInCardNames(card, linearTargetTeamKeys(snapshot?.linearTargets))
    ])
  ]
  if (linked.length > 0) {
    return (
      <div
        data-task-stages-linear-create=""
        className="mb-1 flex min-w-0 items-center gap-1.5 text-3xs text-muted-foreground"
      >
        <span className="shrink-0">{t('taskStages.linearIssue.linked', 'Linear')}</span>
        {linked.map((key) => (
          <LinearKeyBadge key={key} identifier={key} />
        ))}
      </div>
    )
  }

  const loadTeams = (): void => {
    setTeams({ status: 'loading' })
    api
      .listLinearTeams()
      .catch(() => [] as TaskStagesLinearTeam[])
      .then((list) => {
        setTeams({ status: 'ready', teams: list })
        const picked = resolveDefaultLinearTeam(list, snapshot?.linearTargets, card.game)
        setSelected(picked ? teamValue(picked.team) : '')
      })
  }

  const toggle = (): void => {
    const next = !open
    setOpen(next)
    setError(null)
    if (next && teams?.status !== 'ready') {
      loadTeams()
    }
  }

  const list = teams?.status === 'ready' ? teams.teams : []
  const team = list.find((candidate) => teamValue(candidate) === selected) ?? null
  const trimmed = title.trim()

  const create = (): void => {
    if (!team || !trimmed || pending) {
      return
    }
    setPending(true)
    setError(null)
    api
      .createLinearIssueForTask({
        taskKey: card.key,
        space: card.game,
        title: trimmed,
        workspaceId: team.workspaceId,
        teamId: team.teamId
      })
      .then((res) => {
        if (res.ok) {
          setCreated({ identifier: res.identifier, url: res.url })
          setOpen(false)
        } else if (res.code === 'link-failed' && res.identifier) {
          // The issue exists: show it, never offer to create it again.
          setCreated({ identifier: res.identifier, url: res.url, warning: res.error })
          setOpen(false)
        } else {
          setError(res.error)
        }
      })
      .catch((err: unknown) => setError(String(err)))
      .finally(() => setPending(false))
  }

  return (
    <div data-task-stages-linear-create="" className="mb-1 flex min-w-0 flex-col gap-0.5">
      <span className="flex min-w-0 items-center gap-1.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={toggle}
          title={t(
            'taskStages.linearIssue.hint',
            'Create a Linear issue for this task and link it in task-stages.json'
          )}
          className={BUTTON}
        >
          {t('taskStages.linearIssue.toggle', '+ Linear issue')}
        </button>
      </span>
      {open ? (
        <div
          data-task-stages-linear-form=""
          className="flex min-w-0 flex-col gap-1 rounded border border-worktree-sidebar-border p-1"
        >
          <input
            type="text"
            value={title}
            maxLength={MAX_LINEAR_TITLE_LENGTH}
            disabled={pending}
            aria-label={t('taskStages.linearIssue.title', 'Issue title')}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !isImeOwnedKeyboardEvent(event)) {
                event.preventDefault()
                create()
              }
            }}
            className="min-w-0 rounded border border-worktree-sidebar-border bg-background px-1 py-0.5 text-3xs text-foreground disabled:opacity-50"
          />
          {teams?.status === 'loading' ? (
            <span className="text-3xs text-muted-foreground">
              {t('taskStages.linearIssue.loadingTeams', 'Loading Linear teams…')}
            </span>
          ) : list.length === 0 ? (
            <span role="alert" className="text-3xs text-destructive">
              {t(
                'taskStages.linearIssue.noTeams',
                'No Linear workspace is connected (or its teams could not be loaded). Connect Linear in Settings.'
              )}{' '}
              <button
                type="button"
                onClick={loadTeams}
                className="cursor-pointer underline text-foreground"
              >
                {t('taskStages.linearIssue.retry', 'Retry')}
              </button>
            </span>
          ) : (
            <span className="flex min-w-0 items-center gap-1">
              <select
                value={selected}
                disabled={pending}
                aria-label={t('taskStages.linearIssue.team', 'Linear team')}
                onChange={(event) => setSelected(event.target.value)}
                className="min-w-0 flex-1 cursor-pointer truncate rounded border border-worktree-sidebar-border bg-background px-1 py-0.5 text-3xs text-foreground disabled:cursor-default disabled:opacity-50"
              >
                {list.map((candidate) => (
                  <option key={teamValue(candidate)} value={teamValue(candidate)}>
                    {`${candidate.teamKey} · ${candidate.teamName} (${candidate.workspaceName})`}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={create}
                disabled={pending || !team || !trimmed}
                aria-busy={pending}
                className={BUTTON}
              >
                {pending
                  ? t('taskStages.linearIssue.creating', 'Creating…')
                  : t('taskStages.linearIssue.create', 'Create & link')}
              </button>
            </span>
          )}
          {error ? (
            <span role="alert" className="text-3xs text-destructive">
              {t('taskStages.linearIssue.failed', 'Could not create: {{error}}', { error })}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
