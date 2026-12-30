import React, { useState } from 'react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { TaskStageCardModel } from './task-stage-card-model'
import { claudeAccountPickerModel } from './task-stage-claude-account-model'
import { useTaskStagesStore } from './task-stages-store'

const DEFAULT_VALUE = ''

function usePickerModel(card: Pick<TaskStageCardModel, 'game' | 'repo'>) {
  const snapshot = useTaskStagesStore((state) => state.snapshot)
  return claudeAccountPickerModel(card, snapshot)
}

/** Collapsed-card hint, shown only when a project is routed away from Default. */
export function HerdrClaudeAccountPill({
  card
}: {
  card: Pick<TaskStageCardModel, 'game' | 'repo'>
}): React.JSX.Element | null {
  const t = useTranslate()
  const model = usePickerModel(card)
  if (!model?.current) {
    return null
  }
  return (
    <span
      data-task-stages-claude-account={model.current.key}
      title={model.current.configDir}
      className="inline-flex h-4 shrink-0 items-center rounded bg-foreground/8 px-1 text-3xs leading-none text-muted-foreground"
    >
      {t('taskStages.claudeAccount.pill', 'Claude · {{label}}', { label: model.current.label })}
    </span>
  )
}

/**
 * Which Claude account terminals Borca opens for this project use. Saving writes only
 * projectClaudeAccount in Borca's task-stages.json; Default removes the mapping.
 */
export function HerdrClaudeAccountPicker({
  card
}: {
  card: Pick<TaskStageCardModel, 'game' | 'repo'>
}): React.JSX.Element | null {
  const t = useTranslate()
  const model = usePickerModel(card)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!model) {
    return null
  }
  const value = model.current?.key ?? DEFAULT_VALUE

  const change = (next: string, force = false): void => {
    const api = window.api?.taskStages
    if (!api || (next === value && !force)) {
      return
    }
    setPending(true)
    setError(null)
    const account = next === DEFAULT_VALUE ? null : next
    api
      .setProjectClaudeAccount({
        key: model.writeKey,
        account,
        clear: account ? [] : model.matchingKeys
      })
      .then((res) => {
        if (!res.ok) {
          setError(res.error ?? 'Could not save')
        }
      })
      .catch((err: unknown) => setError(String(err)))
      .finally(() => setPending(false))
  }

  return (
    <div data-task-stages-claude-picker="" className="mb-1 flex min-w-0 flex-col gap-0.5">
      <label className="flex min-w-0 items-center gap-1.5 text-3xs text-muted-foreground">
        <span className="shrink-0">{t('taskStages.claudeAccount.label', 'Claude account')}</span>
        <select
          value={value}
          disabled={pending}
          onChange={(event) => change(event.target.value)}
          title={t(
            'taskStages.claudeAccount.hint',
            'Sets CLAUDE_CONFIG_DIR for terminals Borca opens for this project. Claude sessions started in Herdr are not changed.'
          )}
          className={cn(
            'min-w-0 flex-1 cursor-pointer truncate rounded border border-worktree-sidebar-border bg-background px-1 py-0.5 text-3xs text-foreground',
            'disabled:cursor-default disabled:opacity-50'
          )}
        >
          <option value={DEFAULT_VALUE}>
            {t('taskStages.claudeAccount.default', 'Default (~/.claude / cswap)')}
          </option>
          {model.options.map((option) => (
            <option key={option.key} value={option.key} title={option.configDir}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {model.brokenKey ? (
        <span role="alert" className="text-3xs text-amber-700 dark:text-amber-300">
          {t(
            'taskStages.claudeAccount.unknown',
            'Mapping "{{key}}" names an account that is not in claudeAccounts; Default is used.',
            { key: model.brokenKey }
          )}{' '}
          <button
            type="button"
            disabled={pending}
            onClick={() => change(DEFAULT_VALUE, true)}
            className="cursor-pointer underline disabled:cursor-default disabled:opacity-50"
          >
            {t('taskStages.claudeAccount.remove', 'Remove mapping')}
          </button>
        </span>
      ) : null}
      {error ? (
        <span role="alert" className="text-3xs text-destructive">
          {t('taskStages.claudeAccount.failed', 'Could not save: {{error}}', { error })}
        </span>
      ) : null}
    </div>
  )
}
