/**
 * Send-if-idle and close-if-idle for Borca-managed sessions (spec 2.4 gap 1). Pure: the caller
 * gathers the live facts of one terminal inside the app process, right before writing, and this
 * decides. Anything not positively idle is refused; there is no force option.
 */

/** Live state of one Borca session as the board and the API report it. */
export type BorcaSessionLiveState =
  | 'starting'
  | 'working'
  | 'idle'
  | 'permission'
  | 'question'
  | 'usage-limit'
  | 'account'
  | 'error'
  | 'shell'
  | 'exited'
  | 'unknown'
  /** Claude asks whether to trust the folder (before it starts); only Ben answers it. */
  | 'trust'
  /** The session runs on another machine that has not reported for a while (board only). */
  | 'offline'

export type BorcaRefusalReason =
  | 'working'
  | 'trust'
  | 'permission'
  | 'question'
  | 'usage-limit'
  | 'account'
  | 'error'
  | 'shell'
  | 'exited'
  | 'unknown'
  | 'stale'
  | 'starting'
  | 'pending-send'
  | 'user-input'
  | 'unsent-text'
  | 'closed'

/** Orca's agent row for the pane, reduced to what the gate needs (null = no row at all). */
export type GateAgentRow = {
  state: 'working' | 'blocked' | 'waiting' | 'done'
  /** Epoch ms of the last hook evidence for this row. */
  updatedAt: number
  /** Restored from the last run and not yet confirmed by a live event. */
  restoredUnconfirmed: boolean
  /** The pending interaction is an AskUserQuestion menu (not a tool permission). */
  question: boolean
  /** The last turn ended in a usage limit (Orca's mainAgent failure). */
  usageLimit: boolean
  /** The last turn ended in another error (API error, auth, crash). */
  failed: boolean
}

export type GateFacts = {
  /** The session is closed in the store. */
  closed: boolean
  /** The PTY is gone. */
  ptyExited: boolean
  /** Orca has not yet seen Claude come up in the terminal. */
  starting: boolean
  row: GateAgentRow | null
  /** Screen text (plain, last lines) read in the same tick as the decision. */
  screen: string
  now: number
  staleStateMs: number
  /** A bot send went in and Claude has not reported the next turn yet. */
  pendingSendSince: number | null
  /** Last time a person typed into this terminal (epoch ms), if known. */
  lastUserInputAt: number | null
  userInputGuardMs: number
  /** Orca saw text in Claude's input box that nobody sent. */
  unsentText: boolean
  /** Orca proved the Claude process in the terminal has exited (shell remains). */
  agentExited: boolean
}

export type GateDecision =
  | { ok: true; state: 'idle' }
  | { ok: false; reason: BorcaRefusalReason; state: BorcaSessionLiveState; message: string }

const PERMISSION_SCREEN: readonly RegExp[] = [
  /Do you want to (proceed|make this edit|create|allow)/i,
  /needs your permission/i,
  /^\s*❯?\s*1\.\s*Yes/im,
  /Allow .*(once|always)/i,
  /automatically block this request in/i
]
/**
 * Claude's folder-trust dialog, shown before Claude starts in a folder its account has not
 * trusted yet. Current text (DESKTOP-DR4BFHS smoke, Claude Code 2.1.358): "Trust this folder?" …
 * "❯ No, exit" / "Yes, I trust this folder"; older builds: "Do you trust the files in this folder?"
 * … "Yes, proceed". Matched on the title or the "yes" option, so a half-drawn dialog counts.
 */
const TRUST_SCREEN: readonly RegExp[] = [
  /^\s*Trust this folder\?\s*$/im,
  /Yes, I trust this folder/i,
  /Do you trust the files in this folder\?/i
]
const QUESTION_SCREEN = /Enter to select.*(navigate|Esc to cancel)|↑\/↓ to navigate/i
const USAGE_LIMIT_SCREEN =
  /(usage limit|limit reached|5-hour limit|weekly limit|rate-limit-options|out of extra usage|resets? (at|in) \d)/i
const ACCOUNT_SCREEN =
  /(please run \/login|\/login to|invalid api key|oauth token (has )?expired|not logged in|switch(ing)? account|select login method|credit balance is too low)/i
const ERROR_SCREEN = /(API Error[: ]|Connection lost mid-response|The response stopped arriving)/i
/** A plain shell prompt as the last line: PowerShell, cmd, bash/zsh. */
const SHELL_PROMPT =
  /^(PS [A-Za-z]:\\[^>]*>|[A-Za-z]:\\[^>]*>|[\w.@-]+[:@][^$#%]*[$#%]|[$#%❯>])\s*$/

function tail(screen: string, lines: number): string[] {
  return screen
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => l.trim() !== '')
    .slice(-lines)
}

export type ScreenSignals = {
  trust: boolean
  permission: boolean
  question: boolean
  usageLimit: boolean
  account: boolean
  error: boolean
  shell: boolean
}

/** What the last screen lines show; a blocked dialog always sits at the bottom of the screen. */
export function screenSignals(screen: string): ScreenSignals {
  const last = tail(screen, 25)
  const text = last.join('\n')
  const bottom = last.slice(-8).join('\n')
  const lastLine = last.at(-1) ?? ''
  return {
    // The trust dialog is taller than the others (about 7 rows with its rule line).
    trust: TRUST_SCREEN.some((re) => re.test(last.slice(-12).join('\n'))),
    permission: PERMISSION_SCREEN.some((re) => re.test(bottom)),
    question: QUESTION_SCREEN.test(bottom),
    usageLimit: USAGE_LIMIT_SCREEN.test(bottom),
    account: ACCOUNT_SCREEN.test(bottom),
    error: ERROR_SCREEN.test(last.slice(-6).join('\n')),
    // Claude's own prompt line ("> " in its box) never matches: it is drawn inside "│".
    shell: SHELL_PROMPT.test(lastLine) && !/[│╰╭]/.test(text.slice(-400))
  }
}

const MESSAGES: Record<BorcaRefusalReason, string> = {
  working: 'Claude is working on a turn',
  trust:
    'Claude is asking whether to trust this folder; Ben answers it in the terminal (bots must not)',
  permission: 'Claude is waiting on a permission prompt (Ben answers it)',
  question: 'Claude is asking a question (a menu is open)',
  'usage-limit': 'Claude hit a usage limit',
  account: 'Claude shows a login or account-switch screen',
  error: 'the last turn ended in an error',
  shell: 'Claude has exited; the terminal is at a shell prompt',
  exited: 'the terminal has exited',
  unknown: "Claude's state is unknown",
  stale: "Claude's state is stale (restored or too old)",
  starting: 'the session is still starting',
  'pending-send': 'an earlier send has not been picked up yet',
  'user-input': 'someone typed into this terminal moments ago',
  'unsent-text': "Claude's input box holds text nobody sent",
  closed: 'the session is closed'
}

function refuse(reason: BorcaRefusalReason, state: BorcaSessionLiveState): GateDecision {
  return { ok: false, reason, state, message: MESSAGES[reason] }
}

/** Live state from the same facts, for the board and `session get` (no refusal attached). */
export function liveStateOf(
  facts: Omit<GateFacts, 'pendingSendSince' | 'lastUserInputAt' | 'unsentText' | 'userInputGuardMs'>
): BorcaSessionLiveState {
  if (facts.closed || facts.ptyExited) {
    return 'exited'
  }
  const s = screenSignals(facts.screen)
  if (facts.agentExited || (s.shell && facts.row?.state !== 'working')) {
    return 'shell'
  }
  // Before "starting": the dialog comes up before Claude does, and no hook runs until it is answered.
  if (s.trust && facts.row?.state !== 'working') {
    return 'trust'
  }
  if (facts.starting && !facts.row) {
    return 'starting'
  }
  const row = facts.row
  if (row?.usageLimit || s.usageLimit) {
    return 'usage-limit'
  }
  if (s.account) {
    return 'account'
  }
  if (row?.state === 'waiting' || row?.state === 'blocked' || s.permission || s.question) {
    return row?.question || s.question ? 'question' : 'permission'
  }
  if (!row) {
    return 'unknown'
  }
  if (row.state === 'working') {
    return 'working'
  }
  if (row.failed || s.error) {
    return 'error'
  }
  return row.state === 'done' ? 'idle' : 'unknown'
}

/**
 * Order matters: the most specific blocked reason first, then idle checks. Idle means: a fresh,
 * confirmed `done` row, a clean screen, no earlier send in flight and nobody typing.
 */
export function decideSend(facts: GateFacts): GateDecision {
  if (facts.closed) {
    return refuse('closed', 'exited')
  }
  if (facts.ptyExited) {
    return refuse('exited', 'exited')
  }
  const state = liveStateOf(facts)
  switch (state) {
    case 'shell':
      return refuse('shell', state)
    case 'starting':
      return refuse('starting', state)
    case 'trust':
      return refuse('trust', state)
    case 'usage-limit':
      return refuse('usage-limit', state)
    case 'account':
      return refuse('account', state)
    case 'permission':
      return refuse('permission', state)
    case 'question':
      return refuse('question', state)
    case 'working':
      return refuse('working', state)
    case 'error':
      return refuse('error', state)
    case 'unknown':
    case 'exited':
    case 'offline':
      return refuse('unknown', state)
    case 'idle':
      break
  }
  const row = facts.row!
  if (row.restoredUnconfirmed || facts.now - row.updatedAt > facts.staleStateMs) {
    return refuse('stale', 'unknown')
  }
  if (facts.pendingSendSince !== null) {
    return refuse('pending-send', 'working')
  }
  if (
    facts.lastUserInputAt !== null &&
    facts.now - facts.lastUserInputAt < facts.userInputGuardMs
  ) {
    return refuse('user-input', 'idle')
  }
  if (facts.unsentText) {
    return refuse('unsent-text', 'idle')
  }
  return { ok: true, state: 'idle' }
}

/** Closing a session follows the same rule: only an idle (or already exited) session closes. */
export function decideClose(facts: GateFacts): GateDecision | { ok: true; state: 'exited' } {
  if (facts.closed) {
    return refuse('closed', 'exited')
  }
  if (facts.ptyExited) {
    return { ok: true, state: 'exited' }
  }
  return decideSend({ ...facts, lastUserInputAt: null, unsentText: false })
}

/** Why a session is blocked on Ben, for `session get/read/wait` and the board; null = not blocked. */
export function blockedReasonOf(
  state: BorcaSessionLiveState
): { reason: 'trust'; message: string } | null {
  return state === 'trust' ? { reason: 'trust', message: MESSAGES.trust } : null
}

/** `session wait --until idle-or-blocked`: true once the session is no longer working/starting. */
export function waitSatisfied(state: BorcaSessionLiveState): boolean {
  return state !== 'working' && state !== 'starting'
}
