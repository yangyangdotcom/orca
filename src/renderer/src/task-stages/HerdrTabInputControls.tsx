import React, { useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type {
  HerdrInputResult,
  HerdrPermissionDecision
} from '../../../shared/task-stages/task-stages-types'

/** Herdr redraws after a key press or a paste; read the tab again once it has had a moment. */
export const HERDR_INPUT_REFRESH_DELAY_MS = 600
const SENT_NOTICE_MS = 4_000

type SendState =
  | { status: 'idle' }
  | { status: 'sending' }
  | { status: 'sent' }
  | { status: 'error'; message: string }

const UNAVAILABLE: HerdrInputResult = { ok: false, error: 'Herdr is not available' }

/** Shared send lifecycle: Sending… → Sent (briefly) or the error, then a delayed refresh. */
function useHerdrSend(onSent: () => void): {
  state: SendState
  run: (send: () => Promise<HerdrInputResult>) => Promise<boolean>
} {
  const [state, setState] = useState<SendState>({ status: 'idle' })
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const mounted = useRef(true)
  const onSentRef = useRef(onSent)
  useEffect(() => {
    onSentRef.current = onSent
  })

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      timers.current.forEach(clearTimeout)
      timers.current = []
    }
  }, [])

  const later = (fn: () => void, ms: number): void => {
    timers.current.push(
      setTimeout(() => {
        if (mounted.current) {
          fn()
        }
      }, ms)
    )
  }

  const run = async (send: () => Promise<HerdrInputResult>): Promise<boolean> => {
    setState({ status: 'sending' })
    let res: HerdrInputResult
    try {
      res = await send()
    } catch (error) {
      res = { ok: false, error: String(error) }
    }
    if (!mounted.current) {
      return res.ok
    }
    if (!res.ok) {
      setState({ status: 'error', message: res.error ?? 'Could not send to Herdr' })
      return false
    }
    setState({ status: 'sent' })
    later(() => onSentRef.current(), HERDR_INPUT_REFRESH_DELAY_MS)
    later(() => setState((s) => (s.status === 'sent' ? { status: 'idle' } : s)), SENT_NOTICE_MS)
    return true
  }

  return { state, run }
}

const SMALL_BUTTON =
  'shrink-0 cursor-pointer rounded border border-worktree-sidebar-border px-1 text-3xs text-foreground hover:bg-foreground/8 disabled:cursor-default disabled:opacity-50'

/** Allow / Always / Deny for a tab showing a Claude Code permission dialog. */
export function HerdrPermissionButtons({
  terminal,
  tabName,
  onSent
}: {
  terminal: string
  tabName: string
  onSent: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { state, run } = useHerdrSend(onSent)

  const respond = (decision: HerdrPermissionDecision): void => {
    const api = window.api?.taskStages
    void run(() =>
      api ? api.respondHerdrPermission(terminal, decision) : Promise.resolve(UNAVAILABLE)
    )
  }

  if (state.status === 'sending' || state.status === 'sent') {
    return (
      <span role="status" className="basis-full pl-1 text-3xs text-muted-foreground">
        {state.status === 'sending'
          ? t('taskStages.herdrCard.sending', 'Sending…')
          : t('taskStages.herdrCard.sent', 'Sent')}
      </span>
    )
  }

  const buttons: { decision: HerdrPermissionDecision; label: string; hint: string }[] = [
    {
      decision: 'allow',
      label: t('taskStages.herdrCard.allow', 'Allow'),
      hint: t('taskStages.herdrCard.allowHint', 'Answer "Yes" in {{tab}} (presses 1)', {
        tab: tabName
      })
    },
    {
      decision: 'allow-session',
      label: t('taskStages.herdrCard.always', 'Always'),
      hint: t(
        'taskStages.herdrCard.alwaysHint',
        'Answer "Yes, don\'t ask again" in {{tab}} (presses 2)',
        { tab: tabName }
      )
    },
    {
      decision: 'deny',
      label: t('taskStages.herdrCard.deny', 'Deny'),
      hint: t('taskStages.herdrCard.denyHint', 'Decline in {{tab}} (presses Esc)', {
        tab: tabName
      })
    }
  ]

  return (
    <>
      <span
        className="flex basis-full items-center gap-0.5 pl-1"
        data-task-stages-permission-actions=""
      >
        {buttons.map((button) => (
          <button
            key={button.decision}
            type="button"
            data-task-stages-permission={button.decision}
            title={button.hint}
            onClick={(event) => {
              event.stopPropagation()
              respond(button.decision)
            }}
            className={`${SMALL_BUTTON} ${
              button.decision === 'deny' ? '' : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'
            }`}
          >
            {button.label}
          </button>
        ))}
      </span>
      {state.status === 'error' ? (
        // basis-full: the row wraps, so the buttons and the reason sit on their own lines under the tab.
        <span role="alert" className="basis-full px-1 text-3xs text-destructive">
          {t('taskStages.herdrCard.answerFailed', 'Answer failed: {{error}}', {
            error: state.message
          })}
        </span>
      ) : null}
    </>
  )
}

/** One-line reply / nudge for the selected tab: `hc send` pastes it and presses Enter. */
export function HerdrReplyBox({
  terminal,
  tabName,
  onSent,
  send
}: {
  terminal: string
  tabName: string
  onSent: () => void
  /** Borca session rows send through Borca's idle gate instead of `hc send`. */
  send?: (text: string) => Promise<HerdrInputResult>
}): React.JSX.Element {
  const t = useTranslate()
  const [text, setText] = useState('')
  const { state, run } = useHerdrSend(onSent)
  const sending = state.status === 'sending'
  const empty = text.trim() === ''

  const submit = (event: React.FormEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    if (sending || empty) {
      return
    }
    const api = window.api?.taskStages
    const value = text
    void run(() =>
      send
        ? send(value)
        : api
          ? api.sendHerdrInput(terminal, value, { submit: true })
          : Promise.resolve(UNAVAILABLE)
    ).then((ok) => {
      if (ok) {
        setText('')
      }
    })
  }

  const stop = (event: React.SyntheticEvent): void => event.stopPropagation()

  return (
    <form
      data-task-stages-herdr-reply=""
      onSubmit={submit}
      onClick={stop}
      onKeyDown={stop}
      onPointerDown={stop}
      className="mt-1"
    >
      <div className="flex min-w-0 items-center gap-1">
        <input
          type="text"
          value={text}
          maxLength={2000}
          disabled={sending}
          onChange={(event) => setText(event.target.value)}
          placeholder={t('taskStages.herdrCard.replyPlaceholder', 'Reply / nudge…')}
          aria-label={t('taskStages.herdrCard.replyLabel', 'Reply to {{tab}}', { tab: tabName })}
          className="min-w-0 flex-1 rounded border border-worktree-sidebar-border bg-background px-1 py-0.5 text-3xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
        />
        <button type="submit" disabled={sending || empty} className={SMALL_BUTTON}>
          {sending
            ? t('taskStages.herdrCard.sending', 'Sending…')
            : t('taskStages.herdrCard.send', 'Send')}
        </button>
      </div>
      {state.status === 'sent' ? (
        <div role="status" className="mt-0.5 text-3xs text-muted-foreground">
          {t('taskStages.herdrCard.sent', 'Sent')}
        </div>
      ) : state.status === 'error' ? (
        <div role="alert" className="mt-0.5 text-3xs text-destructive">
          {t('taskStages.herdrCard.sendFailed', 'Send failed: {{error}}', {
            error: state.message
          })}
        </div>
      ) : null}
    </form>
  )
}
