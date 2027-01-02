import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  agoText,
  type BotOverview,
  type OverviewAttention
} from '#shared/task-stages/task-stages-bot-overview'
import { BotAvatar } from './BotAvatar'
import { HerdrTaskCard } from './HerdrTaskCard'
import type { TaskStageCardModel } from './task-stage-card-model'
import { useTaskStagesStore } from './task-stages-store'

/**
 * The Overview's top (borca.16): the four-count summary strip and the "Needs you right now" box
 * (questions, prompts, trust and blocked sessions across the selected projects, then sessions to
 * check). An item opens the task's usual card in place, where Reply, Jump and the rest live.
 */

type Card = TaskStageCardModel
type Overview = BotOverview<Card>

/** "@zhy Fanqie" → "zhy Fanqie": the overview names bots without the handle's @. */
export const shownBotName = (name: string): string => name.replace(/^@/, '')
const shown = shownBotName

const SUMMARY_TONE = {
  needs: 'text-amber-600 dark:text-amber-400',
  working: 'text-emerald-600 dark:text-emerald-400',
  check: 'text-foreground',
  quiet: 'text-foreground'
} as const

function SummaryCard({
  count,
  title,
  detail,
  tone,
  kind
}: {
  count: number
  title: string
  detail: string
  tone: keyof typeof SUMMARY_TONE
  kind: string
}): React.JSX.Element {
  return (
    <div
      data-task-stages-summary={kind}
      data-count={count}
      className="flex min-w-0 items-center gap-3 rounded-lg border border-worktree-sidebar-border bg-background px-4 py-3"
    >
      <span
        className={`text-[26px] font-semibold tabular-nums leading-none ${count > 0 ? SUMMARY_TONE[tone] : 'text-foreground'}`}
      >
        {count}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-semibold text-foreground">{title}</span>
        <span className="block truncate text-3xs text-muted-foreground">{detail}</span>
      </span>
    </div>
  )
}

export function SummaryStrip({ overview }: { overview: Overview }): React.JSX.Element {
  const t = useTranslate()
  const s = overview.summary
  const first = overview.attention[0]
  const place = (x: { id: string | null; machines: string[] } | null, extra = ''): string =>
    x
      ? [x.id, x.machines.length > 0 ? `on ${x.machines.join(', ')}` : null]
          .filter(Boolean)
          .join(' ') + extra
      : ''
  return (
    <div data-task-stages-summary-strip="" className="grid grid-cols-4 gap-3">
      <SummaryCard
        kind="needs-you"
        count={s.needsYou}
        tone="needs"
        title={t('taskStages.overview.needYou', 'Need you')}
        detail={
          first
            ? `${first.task.facts.id ?? first.task.facts.title} · ${shown(first.bot.name)}${
                s.needsYou > 1
                  ? t('taskStages.overview.andMore', ' and {{count}} more', {
                      count: s.needsYou - 1
                    })
                  : ''
              }`
            : t('taskStages.overview.needYouHint', 'Questions, approvals, trust')
        }
      />
      <SummaryCard
        kind="working"
        count={s.working}
        tone="working"
        title={t('taskStages.overview.workingNow', 'Working now')}
        detail={
          s.workingFirst
            ? place(s.workingFirst, s.working > 1 ? ` +${s.working - 1}` : '')
            : t('taskStages.overview.nothingWorking', 'No session is working')
        }
      />
      <SummaryCard
        kind="check"
        count={s.check}
        tone="check"
        title={t('taskStages.overview.checkSession', 'Check session')}
        detail={
          s.checkFirst
            ? `${place(s.checkFirst)} · ${t('taskStages.overview.unknown', 'unknown')}`
            : t('taskStages.overview.allReport', 'Every open session reports its state')
        }
      />
      <SummaryCard
        kind="no-session"
        count={s.noSession}
        tone="quiet"
        title={t('taskStages.overview.botsNoSession', 'Bots with no open session')}
        detail={t(
          'taskStages.overview.botsNoSessionDetail',
          '{{open}} open tasks · {{stale}} older than 24h',
          { open: s.noSessionOpen, stale: s.noSessionStale }
        )}
      />
    </div>
  )
}

/** The task's usual card, expanded, inside an overview item (Reply, Jump, Mark done, …). */
export function TaskDetail({ card }: { card: Card }): React.JSX.Element {
  return (
    <div data-task-stages-overview-detail={card.key} className="mt-2">
      <HerdrTaskCard card={card} defaultExpanded />
    </div>
  )
}

function AttentionItem({
  item,
  now,
  open,
  onToggle
}: {
  item: OverviewAttention<Card>
  now: number
  open: boolean
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const f = item.task.facts
  const tone =
    item.kind === 'needs-you'
      ? 'border-amber-500/50 bg-amber-500/8'
      : item.kind === 'blocked'
        ? 'border-rose-500/50 bg-rose-500/8'
        : 'border-worktree-sidebar-border bg-foreground/[0.03]'
  const localMachine = useTaskStagesStore((s) => s.snapshot?.bots?.localMachine ?? null)
  // Reply (and permission answers) live on the card's tabs: only for a session on this machine.
  const canReply =
    item.kind === 'needs-you' &&
    item.task.card.tabs.some(
      (tab) => !tab.borca || !tab.borca.machine || tab.borca.machine === localMachine
    )
  const action =
    item.kind === 'check'
      ? t('taskStages.overview.view', 'View {{id}}', { id: f.id ?? '' }).trim()
      : canReply
        ? t('taskStages.overview.reply', 'Reply')
        : t('taskStages.overview.open', 'Open')
  const meta = [
    item.bot.projectName,
    item.machines.join(', ') || null,
    item.kind === 'check' ? item.text : item.since !== null ? agoText(now, item.since) : null
  ].filter(Boolean)
  return (
    <div
      data-task-stages-attention={item.kind}
      data-task-stages-attention-task={f.id ?? f.key}
      className={`rounded-lg border px-3 py-2.5 ${tone}`}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <BotAvatar look={item.bot.avatar} />
        <div className="min-w-0 flex-1">
          <div className="text-[12px] font-semibold text-foreground">
            {item.kind === 'check' ? (
              t('taskStages.overview.checkTitle', 'Check · {{id}} sessions are unknown', {
                id: f.id ?? f.title
              })
            ) : (
              <>
                {item.kind === 'blocked' ? (
                  <span className="mr-1 rounded bg-rose-500/20 px-1 text-3xs font-semibold text-rose-700 dark:text-rose-300">
                    {t('taskStages.overview.blocked', 'Blocked')}
                  </span>
                ) : null}
                <span>{shown(item.bot.name)}</span>
                <span className="text-muted-foreground"> · </span>
                {f.id ? <span className="font-mono text-muted-foreground">{f.id} </span> : null}
                <span>{f.title}</span>
              </>
            )}
          </div>
          {item.kind !== 'check' ? (
            <p
              data-task-stages-attention-text=""
              className={`mt-0.5 line-clamp-3 whitespace-pre-wrap text-[11px] ${
                item.kind === 'blocked'
                  ? 'text-rose-800 dark:text-rose-200'
                  : 'text-amber-900 dark:text-amber-100'
              }`}
            >
              {item.text}
            </p>
          ) : null}
          <div className="mt-0.5 text-3xs text-muted-foreground">{meta.join(' · ')}</div>
        </div>
        <button
          type="button"
          data-task-stages-attention-action={
            item.kind === 'check' ? 'view' : canReply ? 'reply' : 'open'
          }
          aria-expanded={open}
          onClick={onToggle}
          className="shrink-0 cursor-pointer rounded-full border border-worktree-sidebar-border bg-background px-2.5 py-0.5 text-3xs font-medium text-foreground hover:bg-foreground/5"
        >
          {open ? t('taskStages.overview.close', 'Close') : action}
        </button>
      </div>
      {open ? <TaskDetail card={item.task.card} /> : null}
    </div>
  )
}

export function NeedsYouBox({
  overview,
  now,
  openKey,
  toggle
}: {
  overview: Overview
  now: number
  openKey: string | null
  toggle: (key: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { attention, check } = overview
  const split = check.length > 0
  return (
    <section
      data-task-stages-needs-you-box=""
      className="rounded-xl border border-worktree-sidebar-border bg-background px-4 pb-4 pt-3"
    >
      <h3 className="mb-2.5 text-[14px] font-semibold text-foreground">
        {t('taskStages.overview.needsYouNow', 'Needs you right now')}
      </h3>
      <div className={`grid gap-3 ${split ? 'grid-cols-2' : 'grid-cols-1'}`}>
        <div className="flex min-w-0 flex-col gap-2">
          {attention.length === 0 ? (
            <div
              data-task-stages-needs-you-empty=""
              className="flex items-center gap-3 rounded-lg bg-foreground/[0.03] px-3 py-2.5"
            >
              <span
                aria-hidden
                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-[13px] text-emerald-600 dark:text-emerald-400"
              >
                ✓
              </span>
              <span>
                <span className="block text-[12px] font-semibold text-foreground">
                  {t('taskStages.overview.nothingWaiting', 'Nothing is waiting for your answer.')}
                </span>
                <span className="block text-3xs text-muted-foreground">
                  {t(
                    'taskStages.overview.nothingWaitingHint',
                    'Questions, permissions and trust prompts appear here first.'
                  )}
                </span>
              </span>
            </div>
          ) : (
            attention.map((item) => (
              <AttentionItem
                key={`${item.kind}:${item.task.card.key}`}
                item={item}
                now={now}
                open={openKey === `a:${item.task.card.key}`}
                onToggle={() => toggle(`a:${item.task.card.key}`)}
              />
            ))
          )}
        </div>
        {split ? (
          <div className="flex min-w-0 flex-col gap-2">
            {check.map((item) => (
              <AttentionItem
                key={`check:${item.task.card.key}`}
                item={item}
                now={now}
                open={openKey === `a:${item.task.card.key}`}
                onToggle={() => toggle(`a:${item.task.card.key}`)}
              />
            ))}
          </div>
        ) : null}
      </div>
    </section>
  )
}
