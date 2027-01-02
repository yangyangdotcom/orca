import React, { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  machineLabel,
  startButtonState,
  type StartButtonState
} from '#shared/task-stages/sessions/borca-desktop-start'
import type { StoreBoardTask } from '#shared/task-stages/task-store/task-store-board'
import { useTaskStagesStore } from './task-stages-store'
import { BorcaNewTaskButton } from './BorcaTaskActions'
import { BorcaStartSessionForm } from './BorcaStartSessionForm'
import { START_BUTTON, stopEvent, type StartDone } from './BorcaStartSessionFields'

/**
 * "▶ Start session" (docs/borca-terminals-pilot.md, "Desktop buttons"): Ben opens his own Claude
 * session for a bot's task, on a bot lane (a new task or one of the bot's open tasks) or on an
 * expanded store card (that task). Main starts it through the same path and policy as
 * `borca-task session start` and reveals the new Orca tab. Not shown while sessions are off;
 * disabled, with the machine to use, for a project whose sessions run on another machine.
 */

const LANE_BUTTON =
  'w-full cursor-pointer rounded border border-dashed border-worktree-sidebar-border px-1 py-0.5 text-left text-3xs text-muted-foreground hover:bg-foreground/5 disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent'

function useDisabledHint(): (
  state: StartButtonState,
  project: string,
  bot: string
) => string | null {
  const t = useTranslate()
  return (state, project, bot) => {
    switch (state.kind) {
      case 'elsewhere':
        return t('taskStages.start.elsewhere', "Start it from the {{machine}}'s Borca", {
          machine: state.machines.map(machineLabel).join(' or ')
        })
      case 'herdr':
        return t(
          'taskStages.start.herdr',
          "@{{bot}}'s sessions use Herdr on this machine (sessions.bots)",
          { bot }
        )
      case 'no-policy':
        return t(
          'taskStages.start.noPolicy',
          'No session policy for {{project}} on this machine (sessions.projects.{{project}})',
          { project }
        )
      case 'enabled':
        return null
    }
  }
}

function StartedLine({ done }: { done: StartDone }): React.JSX.Element {
  const t = useTranslate()
  return (
    <p data-borca-start-done="" className="mt-0.5 text-3xs text-muted-foreground">
      {t('taskStages.start.done', 'Started {{session}} ({{title}})', {
        session: done.session,
        title: done.title
      })}
      {done.focused ? '' : t('taskStages.start.notFocused', ' · open it with Jump on the card')}
      {done.warning ? <span className="block text-foreground">⚠ {done.warning}</span> : null}
    </p>
  )
}

export function BorcaStartSessionButton({
  project,
  bot,
  task,
  variant = 'card',
  open: openProp,
  onOpenChange,
  defaultOpen = false
}: {
  project: string
  bot: string
  /** On a card: that task. On a lane: omitted (a new task or one of the bot's open tasks). */
  task?: StoreBoardTask
  variant?: 'lane' | 'card'
  /** Controlled open state (the lane shows one form at a time). */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  defaultOpen?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const hintOf = useDisabledHint()
  const board = useTaskStagesStore((s) => s.snapshot?.taskStore?.sessionStart)
  const state = startButtonState(board, project, bot)
  const [ownOpen, setOwnOpen] = useState(defaultOpen)
  const [done, setDone] = useState<StartDone | null>(null)
  const open = openProp ?? ownOpen
  const setOpen = (next: boolean): void => {
    setOwnOpen(next)
    onOpenChange?.(next)
  }
  if (!state || (task && task.state !== 'open')) {
    return null
  }
  if (state.kind === 'enabled' && open) {
    return (
      <BorcaStartSessionForm
        project={project}
        bot={bot}
        task={task}
        models={state.models}
        onClose={() => setOpen(false)}
        onStarted={(d) => {
          setDone(d)
          setOpen(false)
        }}
      />
    )
  }
  // borca.16: no config message under every lane; the reason is the button's tooltip. A lane
  // whose project has no session policy on this machine shows no button at all.
  if (variant === 'lane' && state.kind === 'no-policy') {
    return null
  }
  const hint = hintOf(state, project, bot)
  return (
    <div
      data-borca-start={task ? task.id : bot}
      data-borca-start-state={state.kind}
      onClick={stopEvent}
      onKeyDown={stopEvent}
      onPointerDown={stopEvent}
      className={variant === 'lane' ? 'mb-1 min-w-[7rem] flex-1' : 'mb-1.5 text-3xs'}
    >
      <button
        type="button"
        data-borca-start-button=""
        disabled={state.kind !== 'enabled'}
        title={hint ?? undefined}
        {...(hint ? { 'data-borca-start-hint': hint } : {})}
        onClick={() => {
          setDone(null)
          setOpen(true)
        }}
        className={variant === 'lane' ? LANE_BUTTON : START_BUTTON}
      >
        {t('taskStages.start.button', '▶ Start session')}
      </button>
      {done ? <StartedLine done={done} /> : null}
    </div>
  )
}

/**
 * The buttons at the top of a bot lane: + New task (not on a mirror) and ▶ Start session (while
 * sessions are on). One form at a time takes the lane's width.
 */
export function BorcaLaneActions({
  project,
  bot,
  canCreate,
  defaultOpen = 'none'
}: {
  project: string
  bot: string
  canCreate: boolean
  /** Fixtures open a form on mount. */
  defaultOpen?: 'none' | 'new' | 'start'
}): React.JSX.Element | null {
  const board = useTaskStagesStore((s) => s.snapshot?.taskStore?.sessionStart)
  const [open, setOpen] = useState<'none' | 'new' | 'start'>(defaultOpen)
  const startState = startButtonState(board, project, bot)
  const canStart = startState !== null && startState.kind !== 'no-policy'
  if (!canCreate && !canStart) {
    return null
  }
  const toggle = (which: 'new' | 'start') => (next: boolean) => setOpen(next ? which : 'none')
  return (
    <div data-borca-lane-actions={bot} className="mb-1 flex flex-wrap items-start gap-x-1">
      {canCreate && open !== 'start' ? (
        <div className={open === 'new' ? 'w-full' : 'min-w-[7rem] flex-1'}>
          <BorcaNewTaskButton
            project={project}
            bot={bot}
            open={open === 'new'}
            onOpenChange={toggle('new')}
          />
        </div>
      ) : null}
      {canStart && open !== 'new' ? (
        <BorcaStartSessionButton
          project={project}
          bot={bot}
          variant="lane"
          open={open === 'start'}
          onOpenChange={toggle('start')}
        />
      ) : null}
    </div>
  )
}
