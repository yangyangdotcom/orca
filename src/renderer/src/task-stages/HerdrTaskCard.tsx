import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { HerdrTabSummary, SessionState } from '../../../shared/task-stages/task-stages-types'
import type { TaskStageCardModel } from './task-stage-card-model'
import { HerdrPermissionButtons, HerdrReplyBox } from './HerdrTabInputControls'
import { HerdrRepoPrLine } from './HerdrRepoPrLine'
import { HerdrClaudeAccountPicker, HerdrClaudeAccountPill } from './HerdrClaudeAccountPicker'
import { HerdrLinearIssueCreate } from './HerdrLinearIssueCreate'
import { TaskStageFlagBadge } from './TaskStageFlagBadge'
import { TaskStageStepStrip } from './TaskStageStepStrip'
import { HerdrCardLiveLine } from './HerdrCardLiveLine'
import { documentVisibility, startOutputAutoRefresh } from './herdr-output-auto-refresh'
import { BorcaTaskDetails, BorcaTaskSummary } from './BorcaTaskCardInfo'
import { BorcaTaskActions } from './BorcaTaskActions'
import { BorcaStartSessionButton } from './BorcaStartSession'
import { useBorcaTaskStoreOn } from './use-borca-task-providers'
import { useTaskStagesStore } from './task-stages-store'
import { isBorcaTab } from '#shared/task-stages/sessions/borca-session-tabs'
import { useStageLabel } from './use-stage-label'

const STATE_PILL: Record<SessionState, string> = {
  working: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
  done: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
  permission: 'bg-amber-500/20 text-amber-700 dark:text-amber-300',
  idle: 'bg-foreground/8 text-muted-foreground',
  exited: 'bg-foreground/8 text-muted-foreground',
  unknown: 'bg-foreground/8 text-muted-foreground'
}

const OUTPUT_LINES = 15

/** "borca:ZHY-241-s1" → "ZHY-241-s1" (a Borca-managed session row). */
function borcaSessionOf(terminal: string): string | null {
  return terminal.startsWith('borca:') ? terminal.slice('borca:'.length) : null
}

/** "Herdr · a, b", "Borca · c" or both, for the collapsed card's second line. */
function tabsLine(tabs: HerdrTabSummary[]): { herdr: string[]; borca: string[] } {
  return {
    herdr: tabs.filter((tab) => !isBorcaTab(tab)).map((tab) => tab.tab),
    borca: tabs.filter((tab) => isBorcaTab(tab)).map((tab) => tab.tab)
  }
}

type TabOutput =
  | { terminal: string; status: 'loading' }
  | { terminal: string; status: 'ready'; text: string }
  | { terminal: string; status: 'error'; message: string }

function initialTab(tabs: HerdrTabSummary[]): string | null {
  return (
    (tabs.find((tab) => tab.state === 'working' || tab.state === 'permission') ?? tabs[0])
      ?.terminal ?? null
  )
}

/** Board card for a Herdr task with no Orca worktree: click to expand live tabs and output. */
export function HerdrTaskCard({
  card,
  defaultExpanded = false,
  linearCreate = true
}: {
  card: TaskStageCardModel
  /** Open on mount and read the most active tab (Tasks-tab detail pane); the board starts closed. */
  defaultExpanded?: boolean
  /** Offer "+ Linear issue"; off when the card is shown for a Linear issue it already matches. */
  linearCreate?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const stageLabel = useStageLabel()
  const panelId = useId()
  // Linear creation is retired while the Borca store is on (spec 5.3); a satellite's mirror is read-only.
  const storeOn = useBorcaTaskStoreOn()
  const mirror = useTaskStagesStore((s) => Boolean(s.snapshot?.taskStore?.mirror))
  const [expanded, setExpanded] = useState(defaultExpanded)
  const [selected, setSelected] = useState<string | null>(null)
  const [output, setOutput] = useState<TabOutput | null>(null)
  const [jumpError, setJumpError] = useState<string | null>(null)
  const requestRef = useRef(0)
  const inFlightRef = useRef(0)
  const tabs = card.tabs
  // Borca task store card (docs/borca-task-store.md): the store task's id and title, its tabs.
  const store = card.storeTask ?? null
  const showStrip = card.steps !== null && (card.stage === 'build' || card.stage === 'review')

  /** quiet: a background refresh keeps the shown text (no "Loading…") and skips while busy. */
  const load = useCallback((terminal: string, quiet = false): Promise<void> => {
    if (quiet && inFlightRef.current > 0) {
      return Promise.resolve()
    }
    const request = (requestRef.current += 1)
    if (!quiet) {
      setOutput({ terminal, status: 'loading' })
    }
    const api = window.api?.taskStages
    const borcaSession = borcaSessionOf(terminal)
    const result = !api
      ? Promise.resolve({ ok: false, output: '', error: 'Herdr is not available' })
      : borcaSession
        ? api.borcaReadSession(borcaSession)
        : api.readHerdrTab(terminal)
    inFlightRef.current += 1
    return result
      .then((res) => {
        // A slower, older read must not overwrite the tab the user switched to.
        if (request !== requestRef.current) {
          return
        }
        const lines = res.output.split('\n').slice(-OUTPUT_LINES).join('\n')
        setOutput(
          res.ok
            ? { terminal, status: 'ready', text: lines }
            : { terminal, status: 'error', message: res.error ?? 'Could not read the tab' }
        )
      })
      .catch((error: unknown) => {
        if (request === requestRef.current) {
          setOutput({ terminal, status: 'error', message: String(error) })
        }
      })
      .finally(() => {
        inFlightRef.current -= 1
      })
  }, [])

  // Borca live board: keep "Last output" current while the card is open and the window visible.
  useEffect(() => {
    if (!expanded || !selected) {
      return
    }
    return startOutputAutoRefresh({
      refresh: () => load(selected, true),
      visibility: documentVisibility()
    })
  }, [expanded, selected, load])

  const select = (terminal: string): void => {
    setSelected(terminal)
    void load(terminal)
  }

  const toggle = (): void => {
    const next = !expanded
    setExpanded(next)
    setJumpError(null)
    if (next) {
      const terminal =
        selected && tabs.some((tab) => tab.terminal === selected) ? selected : initialTab(tabs)
      if (terminal) {
        select(terminal)
      }
    } else {
      requestRef.current += 1
    }
  }

  useEffect(() => {
    const terminal = defaultExpanded ? initialTab(tabs) : null
    if (terminal) {
      setSelected(terminal)
      void load(terminal)
    }
    return () => {
      requestRef.current += 1
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- Why: the first tab is read once on mount; later picks are the user's.
  }, [])

  const jump = (terminal: string): void => {
    setJumpError(null)
    const api = window.api?.taskStages
    const borcaSession = borcaSessionOf(terminal)
    const result = !api
      ? Promise.resolve({ ok: false, error: 'Herdr is not available' })
      : borcaSession
        ? api.borcaFocusSession(borcaSession)
        : api.focusHerdrTab(terminal)
    result
      .then((res) => {
        if (!res.ok) {
          setJumpError(res.error ?? 'Could not jump to Herdr')
        }
      })
      .catch((error: unknown) => setJumpError(String(error)))
  }

  const current = output && output.terminal === selected ? output : null
  const names = tabsLine(tabs)
  const selectedBorca = selected ? borcaSessionOf(selected) : null

  return (
    <div
      data-task-stages-herdr-card={card.key}
      {...(store ? { 'data-task-store-card': store.id } : {})}
      data-expanded={expanded ? 'true' : 'false'}
      className="mb-2 rounded-lg border border-dashed border-worktree-sidebar-border bg-background/60"
      title={t('taskStages.herdrCard.hint', 'Herdr task {{key}}: {{reason}}', {
        key: card.key,
        reason: card.reason
      })}
    >
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={toggle}
        className="block w-full cursor-pointer rounded-lg text-left hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 items-center gap-1.5 px-2.5 pt-1.5">
          <span className="shrink-0 rounded bg-foreground/8 px-1 text-3xs font-medium text-foreground/75">
            {store ? store.id : card.game}
          </span>
          <span className="min-w-0 truncate text-[12px] font-medium text-foreground">
            {card.task}
          </span>
          {store ? (
            // borca.16: the stage, like the compact rows (it said "Borca" on the lane's first card).
            <span
              data-task-store-stage={card.stage}
              title={t('taskStages.store.badgeHint', 'Borca task')}
              className="shrink-0 rounded border border-worktree-sidebar-border px-1 text-3xs text-muted-foreground"
            >
              {stageLabel(card.stage)}
            </span>
          ) : null}
          {card.machine !== undefined && !store ? (
            <span
              data-task-stages-machine={card.machine ?? ''}
              className="shrink-0 rounded border border-worktree-sidebar-border px-1 text-3xs text-muted-foreground"
            >
              {card.machine ?? t('taskStages.herdrCard.localMachine', 'local')}
            </span>
          ) : null}
          <span className="ml-auto shrink-0">
            <TaskStageFlagBadge flag={card.flag} override={null} floating={false} />
          </span>
        </span>
        {/* borca.16: a store task with no tab says so only in its expanded details. */}
        {store && tabs.length === 0 ? (
          <span className="block pb-1" />
        ) : (
          <span className="flex min-w-0 items-center gap-1 px-2.5 pb-1.5 pt-0.5 text-3xs text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">
              {[
                names.borca.length > 0
                  ? t('taskStages.sessions.tabs', 'Borca · {{tabs}}', {
                      tabs: names.borca.join(', ')
                    })
                  : null,
                names.herdr.length > 0 || names.borca.length === 0
                  ? t('taskStages.herdrCard.tabs', 'Herdr · {{tabs}}', {
                      tabs: names.herdr.join(', ')
                    })
                  : null
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            {!expanded ? <HerdrClaudeAccountPill card={card} /> : null}
          </span>
        )}
        {store ? <BorcaTaskSummary task={store} /> : null}
        <HerdrCardLiveLine tabs={tabs} steps={card.steps} showSteps={!showStrip} />
        {!expanded && (card.repo || card.pr) ? (
          <span className="-mt-1 block px-2.5 pb-1.5">
            <HerdrRepoPrLine repo={card.repo} pr={card.pr} />
          </span>
        ) : null}
      </button>
      {showStrip ? (
        <div className="-mt-1">
          <TaskStageStepStrip steps={card.steps!} countOnly={card.stage !== 'build'} />
        </div>
      ) : null}
      {expanded ? (
        <div
          id={panelId}
          data-task-stages-herdr-details=""
          className="border-t border-dashed border-worktree-sidebar-border px-2.5 py-1.5"
        >
          {card.repo || card.pr ? (
            <div className="mb-1">
              <HerdrRepoPrLine repo={card.repo} pr={card.pr} detailed />
            </div>
          ) : null}
          {store ? <BorcaTaskDetails task={store} /> : null}
          {store && !mirror ? <BorcaTaskActions task={store} /> : null}
          {store && !store.unassigned ? (
            <BorcaStartSessionButton project={store.project} bot={store.ownerBot} task={store} />
          ) : null}
          {store && tabs.length === 0 ? (
            <p data-task-store-no-tabs="" className="mb-1 text-3xs text-muted-foreground">
              {t('taskStages.store.noTabs', 'No Herdr tab linked yet')}
            </p>
          ) : null}
          <HerdrClaudeAccountPicker card={card} />
          {linearCreate && !store && !storeOn ? <HerdrLinearIssueCreate card={card} /> : null}
          <ul className="space-y-0.5">
            {tabs.map((tab) => (
              <li
                key={tab.terminal}
                className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5"
              >
                <button
                  type="button"
                  aria-pressed={tab.terminal === selected}
                  title={tab.tab}
                  onClick={() => select(tab.terminal)}
                  className={`flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 text-left text-3xs hover:bg-foreground/8 ${
                    tab.terminal === selected ? 'bg-foreground/8' : ''
                  }`}
                >
                  <span className="min-w-0 truncate text-foreground">{tab.tab}</span>
                  <span className="shrink-0 text-muted-foreground">{tab.role}</span>
                  {tab.borca ? (
                    <span
                      data-task-stages-backend="borca"
                      className="shrink-0 rounded border border-worktree-sidebar-border px-1 font-medium text-foreground"
                    >
                      {t('taskStages.sessions.badge', 'Borca')}
                    </span>
                  ) : null}
                  {tab.borca?.machine ? (
                    <span
                      data-task-stages-session-machine={tab.borca.machine}
                      className="shrink-0 text-muted-foreground"
                    >
                      {tab.borca.machine}
                    </span>
                  ) : null}
                  <span
                    data-task-stages-tab-state={tab.borca?.state ?? tab.state}
                    className={`ml-auto shrink-0 rounded px-1 ${STATE_PILL[tab.state]}`}
                  >
                    {tab.borca?.state ?? tab.state}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => jump(tab.terminal)}
                  title={
                    tab.borca
                      ? t('taskStages.sessions.jumpHint', 'Show {{tab}} in Borca', { tab: tab.tab })
                      : t('taskStages.herdrCard.jumpHint', 'Jump to {{tab}} in Herdr', {
                          tab: tab.tab
                        })
                  }
                  className="shrink-0 cursor-pointer rounded border border-worktree-sidebar-border px-1 text-3xs text-foreground hover:bg-foreground/8"
                >
                  {t('taskStages.herdrCard.jump', 'Jump')}
                </button>
                {tab.borca?.state === 'trust' ? (
                  <span
                    data-task-stages-trust-prompt=""
                    className="text-3xs text-status-warning-text"
                  >
                    {t(
                      'taskStages.sessions.trustPrompt',
                      'Claude asks whether to trust this folder: answer it in the terminal (Jump). Bots never answer it.'
                    )}
                  </span>
                ) : tab.state === 'permission' && tab.borca ? (
                  <span className="text-3xs text-status-warning-text">
                    {t('taskStages.sessions.answerInTerminal', 'Answer it in the terminal (Jump)')}
                  </span>
                ) : tab.state === 'permission' ? (
                  <HerdrPermissionButtons
                    terminal={tab.terminal}
                    tabName={tab.tab}
                    onSent={() => select(tab.terminal)}
                  />
                ) : null}
              </li>
            ))}
          </ul>
          {jumpError ? (
            <div role="alert" className="mt-1 text-3xs text-destructive">
              {t('taskStages.herdrCard.jumpFailed', 'Jump failed: {{error}}', { error: jumpError })}
            </div>
          ) : null}
          {selected ? (
            <div className="mt-1.5">
              <div className="mb-0.5 flex items-center justify-between text-3xs text-muted-foreground">
                <span>{t('taskStages.herdrCard.output', 'Last output')}</span>
                <button
                  type="button"
                  onClick={() => void load(selected)}
                  disabled={current?.status === 'loading'}
                  className="cursor-pointer rounded px-1 hover:bg-foreground/8 disabled:cursor-default disabled:opacity-50"
                >
                  {t('taskStages.herdrCard.refresh', 'Refresh')}
                </button>
              </div>
              {current?.status === 'error' ? (
                <div role="alert" className="text-3xs text-destructive">
                  {current.message}
                </div>
              ) : (
                <pre
                  data-task-stages-herdr-output=""
                  aria-busy={current?.status !== 'ready'}
                  className="scrollbar-sleek max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-foreground/5 p-1.5 font-mono text-3xs leading-snug text-foreground/90"
                >
                  {current?.status === 'ready'
                    ? current.text || t('taskStages.herdrCard.noOutput', '(no output)')
                    : t('taskStages.herdrCard.loading', 'Loading…')}
                </pre>
              )}
              <HerdrReplyBox
                key={selected}
                terminal={selected}
                tabName={tabs.find((tab) => tab.terminal === selected)?.tab ?? selected}
                onSent={() => void load(selected)}
                {...(selectedBorca
                  ? {
                      // Borca sessions: typed only if Claude is idle (the same gate as bots).
                      send: (text: string) =>
                        window.api?.taskStages?.borcaSendSession(selectedBorca, text) ??
                        Promise.resolve({
                          ok: false,
                          error: t('taskStages.store.unavailable', 'Borca is not available')
                        })
                    }
                  : {})}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export function HerdrTaskCardList({ cards }: { cards: TaskStageCardModel[] }): React.JSX.Element {
  return (
    <div data-task-stages-herdr-cards="" className="mt-2">
      {cards.map((card) => (
        <HerdrTaskCard key={card.key} card={card} />
      ))}
    </div>
  )
}
