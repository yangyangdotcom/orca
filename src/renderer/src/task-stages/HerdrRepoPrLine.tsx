import React from 'react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type {
  TaskStagePrLink,
  TaskStageRepoStatus
} from '../../../shared/task-stages/task-stages-types'

const PILL = 'inline-flex h-4 shrink-0 items-center rounded px-1 text-3xs leading-none'

export type PrPillKind = 'merged' | 'closed' | 'failing' | 'passing' | 'draft' | 'open'

export function prPillKind(pr: TaskStagePrLink): PrPillKind {
  if (pr.state === 'merged' || pr.state === 'closed') {
    return pr.state
  }
  if (pr.checks === 'failing' || pr.checks === 'passing') {
    return pr.checks
  }
  return pr.state === 'draft' ? 'draft' : 'open'
}

const PR_PILL: Record<PrPillKind, string> = {
  merged: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  closed: 'bg-foreground/8 text-muted-foreground',
  failing: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  passing: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  draft: 'bg-foreground/8 text-muted-foreground',
  open: 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
}

export function HerdrPrPill({ pr }: { pr: TaskStagePrLink }): React.JSX.Element {
  const t = useTranslate()
  const kind = prPillKind(pr)
  const label =
    kind === 'merged'
      ? t('taskStages.pr.merged', 'Merged')
      : kind === 'closed'
        ? t('taskStages.pr.closed', 'Closed')
        : kind === 'failing'
          ? t('taskStages.pr.checksFailing', 'Checks failing')
          : kind === 'passing'
            ? t('taskStages.pr.checksPassing', 'Checks passing')
            : kind === 'draft'
              ? t('taskStages.pr.draft', 'Draft')
              : t('taskStages.pr.open', 'Open')
  return (
    <span
      data-task-stages-pr={kind}
      title={t('taskStages.pr.hint', 'PR #{{number}}: {{title}}', {
        number: pr.number,
        title: pr.title
      })}
      className={cn(PILL, 'gap-1 font-medium tabular-nums', PR_PILL[kind])}
    >
      <span>#{pr.number}</span>
      <span>{label}</span>
    </span>
  )
}

function RepoBadges({ repo }: { repo: TaskStageRepoStatus }): React.JSX.Element {
  const t = useTranslate()
  const hasLines = repo.insertions > 0 || repo.deletions > 0
  return (
    <>
      <span
        data-task-stages-repo-dirty={repo.dirty}
        className={cn(
          PILL,
          'tabular-nums',
          repo.dirty > 0
            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
            : 'bg-foreground/8 text-muted-foreground'
        )}
      >
        {repo.dirty > 0
          ? t('taskStages.git.dirty', '{{count}} changed', { count: repo.dirty })
          : t('taskStages.git.clean', 'clean')}
      </span>
      {hasLines ? (
        <span className={cn(PILL, 'gap-1 bg-foreground/8 font-mono tabular-nums')}>
          <span className="text-emerald-700 dark:text-emerald-300">+{repo.insertions}</span>
          <span className="text-rose-700 dark:text-rose-300">-{repo.deletions}</span>
        </span>
      ) : null}
      {(repo.ahead ?? 0) > 0 || (repo.behind ?? 0) > 0 ? (
        <span
          title={t('taskStages.git.aheadBehind', '{{ahead}} ahead, {{behind}} behind upstream', {
            ahead: repo.ahead ?? 0,
            behind: repo.behind ?? 0
          })}
          className={cn(PILL, 'bg-foreground/8 tabular-nums text-muted-foreground')}
        >
          {[
            (repo.ahead ?? 0) > 0 ? `↑${repo.ahead}` : '',
            (repo.behind ?? 0) > 0 ? `↓${repo.behind}` : ''
          ]
            .filter(Boolean)
            .join(' ')}
        </span>
      ) : null}
    </>
  )
}

/**
 * Branch, working-tree changes and PR status of a Herdr task. Compact on the collapsed card;
 * `detailed` adds the checkout path and the PR title for the expanded view.
 */
export function HerdrRepoPrLine({
  repo,
  pr,
  detailed = false
}: {
  repo?: TaskStageRepoStatus
  pr?: TaskStagePrLink
  detailed?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!repo && !pr) {
    return null
  }
  const branch = repo ? (repo.branch ?? t('taskStages.git.detached', 'detached')) : null
  return (
    <span
      data-task-stages-repo-line={detailed ? 'detailed' : 'summary'}
      className="flex min-w-0 flex-col gap-0.5"
    >
      <span className="flex min-w-0 items-center gap-1">
        {branch !== null ? (
          <span
            data-task-stages-repo-branch=""
            title={repo!.path}
            className="min-w-0 flex-1 truncate font-mono text-3xs text-foreground/80"
          >
            {branch}
          </span>
        ) : null}
        {pr ? <HerdrPrPill pr={pr} /> : null}
      </span>
      {repo ? (
        <span className="flex min-w-0 flex-wrap items-center gap-1">
          <RepoBadges repo={repo} />
        </span>
      ) : null}
      {detailed && repo ? (
        <span className="truncate text-3xs text-muted-foreground" title={repo.path}>
          {t('taskStages.git.path', 'Repo {{path}} (read-only)', { path: repo.path })}
        </span>
      ) : null}
      {detailed && pr ? (
        <span className="truncate text-3xs text-muted-foreground" title={pr.url}>
          {t('taskStages.pr.title', 'PR #{{number}} {{title}}', {
            number: pr.number,
            title: pr.title
          })}
        </span>
      ) : null}
    </span>
  )
}
