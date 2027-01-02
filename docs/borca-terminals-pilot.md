# Borca terminals pilot (Phase 3)

Phase 3 of the bot-centric board (spec `bot-centric-board-spec.md`, sections 2, 4.2, 6 and "Phase 3"). A bot can ask Borca to start a Claude session in one of **Borca's own terminals** instead of opening a Herdr tab, drive it with send-only-if-idle, wait on it, read it and close it. Borca shows it on the boards and pings the bot when a turn ends, when Claude needs input, or when it errors or exits.

- **Off by default.** Nothing changes until `sessions.enabled` is `true` and the task store is on (`taskStore.enabled`, docs/borca-task-store.md).
- **Herdr stays the default.** Even with sessions on, every bot keeps Herdr unless it is listed with `"borca"`. The pilot is `@zhy Mayou` on DESKTOP-DR4BFHS.
- **Local sessions.** Borca starts sessions on the machine it runs on. Since Phase 4 (docs/borca-rollout.md) the mac-mini and the MacBook run their own Borca as satellites of the DR4BFHS store: sessions still start and are driven on their own machine, their records and live state reach DR4BFHS, and a command for another machine's session answers exit 12.
- **Zero lock-in.** Borca adds no hooks, does not touch `~/.claude`, cswap or Herdr, never creates, checks out or removes repos or worktrees, and opens terminals only in folders that already exist.

## Spike: what Orca offers (from code, 1 Jan 2027)

Read at `ben/task-stages` 953012e1. Nothing here ran on a real machine; see [Unverified](#unverified).

| Question                             | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Where                                                                                                                                                                                                   |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How does main create a terminal?     | `runtime.parts.launches.createTerminal(selector, opts)` spawns a PTY from the main process through the pty host/daemon. No renderer window is needed. `orca terminal create` (RPC `terminal.create`) ends there too, but the RPC drops `cwd` in its non-window branch, so Borca calls the runtime directly.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `src/main/runtime/terminal/launch/terminal-launches-part.ts`, `terminal-creation.ts`, `rpc/methods/terminal/terminal-lifecycle-methods.ts`                                                              |
| Reaching the runtime from Borca code | `mainProcessState.core.runtime` (null under `ORCA_DESKTOP_CORE_OWNER=backend`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `src/main/startup/main-process-state.ts`, `startup/runtime-startup/main-process-runtime-service.ts`                                                                                                     |
| Existing folders without worktrees   | The floating workspace selector `id:global-floating-terminal` needs no repo row, and `cwd` may be any existing folder (`resolveTerminalStartupCwd` allows a cwd outside the workspace root). Nothing in creation creates, lists or checks out a worktree; a _worktree_ selector would run a read-only `git worktree list`, which Borca avoids. `orca repo add --kind folder` only writes metadata (`--kind git` also runs read-only git and `mkdir`s the worktree root), so Borca does not need it.                                                                                                                                                                                                                                                                                                                                       | `terminal-workspace-targets.ts`, `shared/shell/launch/terminal-startup-cwd.ts`, `workspaces/paths/floating-workspace-directory.ts`, `rpc/methods/projects/repo.ts`                                      |
| Starting Claude with a prompt        | `startupAgent: 'claude'` plus `startupPrompt`; with `startupPromptCarry: 'force-line'` the prompt rides the launch command, else `startupPrompts.deliverStartupFollowup()` pastes it once Claude's composer is up (≤ 60 s). `extraAgentArgs` carries `--model`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `shared/agent-launch/startup/tui-agent-startup.ts`, `workspaces/startup/startup-prompts-part.ts`, `automations/launch/automation-terminal-launch.ts` (same pattern)                                     |
| Per-child Claude account             | With `startupAgent`, Orca **refuses** `opts.env` as a caller-supplied launch (borca.11 sent both and every start failed with `startupAgent claude cannot combine with a caller-supplied launch.`); `accountEnv` is merged over the launch plan's env and over the Claude account selected in Orca. Borca passes `CLAUDE_CONFIG_DIR` (and `BORCA_*`) in `accountEnv` only; `envToDelete` is not a caller-supplied launch and reaches the spawn as is. Borca's existing routing (`routeTaskStagesClaudeAccount`, called from `spawn-options-assembly.ts`) can still overwrite `CLAUDE_CONFIG_DIR` when `projectClaudeAccount` maps the folder, and backs off when Orca owns the account (`orcaOwnsClaudeConfigDir`). Borca therefore refuses a start when that mapping names another folder, or an Orca-managed Claude account is selected. | `runtime-agent-terminal-startup.ts` (`env = opts.accountEnv ? {...plan.env, ...opts.accountEnv} : plan.env`), `task-stages-claude-account-spawn.ts`, `shared/task-stages/task-stages-claude-account.ts` |
| Agent state                          | Orca's `agentHookServer` keeps one row per pane key: `working`, `waiting` (permission, AskUserQuestion, elicitation), `blocked` (auth/sign-in via OSC 7501), `done`. Rows carry `stateStartedAt`, `toolName`, `interactivePrompt`, `lastAssistantMessage`, `mainAgent.failure` (usage limit, API error), `providerSession.id` (Claude session id), `restoredUnconfirmed` after a restart, `agentEnded`. `subscribeEnrichedStatus()` notifies on change; `getStatusSnapshotForPane()` reads.                                                                                                                                                                                                                                                                                                                                               | `src/main/agent-hooks/server/agent-hook-server.ts`, `shared/agent-status/contracts/agent-status-ipc-payload.ts`, `shared/agent-status/lifecycle/main-agent-status.ts`                                   |
| How hooks reach Claude               | Orca's managed hooks are installed in the user's default config dir's `settings.json` at startup (gated by _Agent status hooks_, on by default). For a pane with its own `CLAUDE_CONFIG_DIR`, Orca's `claude` shell function adds Orca's hook **plugin** (`<userData>/claude-hook-plugin/orca-status-hooks`) through `CLAUDE_CODE_PLUGIN_DIRS`, so nothing is written into that account folder. Notification is not a managed event.                                                                                                                                                                                                                                                                                                                                                                                                      | `src/main/claude/hook-service.ts`, `claude/hooks/claude-hook-plugin.ts`, `shared/shell/launch/agents/claude-shell-function.ts`                                                                          |
| Reading the screen                   | Main keeps a headless xterm per PTY: `queries.readTerminal(handle, {screen: true, limit})` returns the rendered rows and `draft` (unsent composer text).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `terminal/query/terminal-queries-part.ts`, `terminal/output/terminal-reads.ts`                                                                                                                          |
| Writing                              | `input.sendTerminalAgentPrompt(handle, text, {inputKind: 'driving', onPermission: 'refuse', beforeWrite})`: Orca's own dialog guards run, and `beforeWrite` is called before each write: the paste, then Enter (two writes for Claude on every platform; only OMP joins them).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `terminal/input/terminal-input-part.ts`, `agent-prompt-write-options.ts`, `runtime-terminal-writer.ts`                                                                                                  |
| Human typing                         | `records.terminalRunFacts.readLastDrivingInputAt(ptyId)` (includes Borca's own writes).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `terminal/lifecycle/terminal-run-facts.ts`                                                                                                                                                              |
| Exit, close, focus                   | `ptyHost.subscribeToPtyExit(ptyId, cb)`, `tabClose.closeTerminal(handle)`, `queries.terminalFocus.focus(handle, {navigateHost: true})`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `terminal/lifecycle/pty-host-part.ts`, `session-lifecycle/close/session-tab-closing-part.ts`, `terminal/focus/terminal-focus.ts`                                                                        |

Limits found in the spike:

- A Borca terminal is a real Orca tab in the floating workspace. `presentation: 'background'` only skips reveal and focus, so Ben sees it in Orca's floating terminal tabs (this is also what Jump opens).
- Orca persists terminals in the workspace session and may restore them after a restart. Borca does not restart anything; after a restart a session whose terminal is gone shows `unknown`/`exited` and refuses sends until Ben closes it.
- Hooks are needed for a reliable state. With _Agent status hooks_ off, or if Claude is not started through Orca's `claude` function, rows are missing and Borca refuses every send (`unknown`). Orca's title/OSC status is display-only and not used for the gate.

## Turn it on (pilot)

In the active profile's `task-stages.json` (top-level `"enabled": true` and `"taskStore": {"enabled": true}` are required):

```json
"claudeAccounts": {
  "zhy": { "label": "zhy", "configDir": "C:/Users/User/.claude-zhy" }
},
"sessions": {
  "enabled": true,
  "bots": { "mayou": "borca" },
  "machine": "desktop",
  "projects": {
    "zhy": {
      "machines": ["desktop", "mac-mini"],
      "roots": { "desktop": ["C:/Users/User/Documents/DL"] },
      "claudeAccount": "zhy",
      "models": ["opus", "fable"]
    }
  },
  "pings": {
    "enabled": false,
    "host": "win-pc-dr4bfhs",
    "routes": {
      "zhy": { "url": "<zhy routine webhook URL>", "secretFile": "C:/Users/User/.../zhy-ping.secret", "header": "X-Zhy-Signature" }
    }
  }
}
```

The folder names above are examples; use the real zhy account folder and the real routine URL and secret file. Only the secret's **path** goes in config.

| Key                                     | Default           | Meaning                                                                                                              |
| --------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| `sessions.enabled`                      | `false`           | Turn Borca sessions on. Also needs `taskStore.enabled`.                                                              |
| `sessions.defaultBackend`               | `"herdr"`         | Backend of a bot not listed in `bots`.                                                                               |
| `sessions.bots`                         | `{}`              | Bot id → `"borca"` (or `"orca"`) / `"herdr"`.                                                                        |
| `sessions.machine`                      | `null`            | This computer's machine name for the checks; else `bots.localMachine`, else the host name (docs/borca-bots-view.md). |
| `sessions.projects.<p>.machines`        | `[]`              | Machines the project may run sessions on. zhy: `desktop`, `mac-mini` (never `macbook`).                              |
| `sessions.projects.<p>.roots`           | `{}`              | Machine → absolute folders; a session's cwd must resolve (symlinks followed) inside one of them.                     |
| `sessions.projects.<p>.claudeAccount`   | `null`            | `claudeAccounts` key every session of the project runs under. Missing → every start is refused.                      |
| `sessions.projects.<p>.allowedAccounts` | `[claudeAccount]` | Accounts the project may use.                                                                                        |
| `sessions.projects.<p>.models`          | `[]`              | Allowed `--model` values; empty = `--model` refused (Claude's default is used).                                      |
| `sessions.pings.enabled`                | `false`           | Post pings.                                                                                                          |
| `sessions.pings.routes.<p>`             | —                 | `url`, `secretFile` (absolute), `header` (default `X-Zhy-Signature`). A project without a route gets no pings.       |
| `sessions.pings.host`                   | host name         | The `host` field, like the Herdr hook's `win-pc-dr4bfhs`.                                                            |
| `sessions.pings.dryRun`                 | `false`           | Write signed requests to `<store>/projects/<p>/pings-dryrun.jsonl` instead of posting.                               |
| `sessions.userInputGuardMs`             | `15000`           | A bot send is refused this long after a person typed.                                                                |
| `sessions.staleStateMs`                 | 6 h               | An agent row older than this counts as stale for send.                                                               |

Changes apply on the next config reload. Bad entries are dropped one by one; nothing throws.

## Rules the adapter enforces

**Start** (`session start`), in this order; every refusal records nothing and starts nothing:

1. Sessions on, store open (else exit 6 `unavailable`, with the Herdr hint).
2. The caller sees the task (its own, or the lead bot / Ben); another project's or bot's task is 404.
3. A known `--key` on that task answers with the recorded session (`reused: true`) without any other check.
4. Backend: the task owner's configured backend. `--backend herdr` always steps down to Herdr; `--backend borca` is only honoured for a bot already set to `borca` (Ben's admin token may force it). Herdr → exit 8 `use-herdr`.
5. Orca's terminal runtime is running in this Borca process (else exit 6).
6. The project has a `sessions.projects` entry; this machine is in its `machines`; `--machine`, if given, is this machine (no remote start in the pilot).
7. `--cwd` exists and is a folder (Borca never creates one), and its real path is inside a real root.
8. Claude account: the project's `claudeAccount`, in `allowedAccounts`, defined in `claudeAccounts`, and its folder exists. Refused as well when an Orca-managed Claude account is selected, or `projectClaudeAccount` maps this folder to a different folder. Never a fallback to Default, and Borca never runs cswap.
9. `--model` is in `models`.
10. The session record (`<task>-s<n>`, status `starting`) is written **before** the terminal starts; a concurrent retry with the same key finds it. Then the terminal starts with `CLAUDE_CONFIG_DIR`, `BORCA_PROJECT`, `BORCA_TASK`, `BORCA_SESSION`, `BORCA_BOT`, and without `HC_TERMINAL_ID`, `WMUX_*`, `GH_TOKEN`, `GITHUB_TOKEN` (so the Herdr/wmux ping hook stays silent inside Borca terminals). If the spawn fails the record becomes `failed`. Exit 6 (use Herdr) only when Borca knows no terminal was created (Orca's runtime was not running, so Orca was never asked). Any other spawn error may come after Orca created a PTY or tab, so it is exit 10 `outcome-unknown`, with `closeReason` `terminal start failed, outcome unknown …`: do not open a Herdr tab and do not retry with a new key; tell Ben, who looks for the terminal (its title is in the message) and closes it. A retry with the same key returns the `failed` record and starts nothing. If the terminal started but its handle could not be saved, the reply carries a warning and the handle — do not retry.

Terminal title: `<task-id>-<bot>-<slug>-<role>`, e.g. `ZHY-241-mayou-brade-client` (`--slug`, else from the task title; `task` when nothing ASCII is left).

**Send** (`session send`, always only-if-idle, no force): per session, one request at a time. Borca reads the screen and the agent row, and refuses (exit 7, nothing typed) on:

| reason              | when                                                                                    |
| ------------------- | --------------------------------------------------------------------------------------- |
| `working`           | Claude is in a turn                                                                     |
| `trust`             | Claude's folder-trust prompt ("Trust this folder?"); Ben answers it (Phase 4)           |
| `permission`        | a permission prompt (hook `waiting`, or the dialog on screen)                           |
| `question`          | an AskUserQuestion menu                                                                 |
| `usage-limit`       | the turn ended in a usage limit, or the limit dialog is on screen                       |
| `account`           | a login / account-switch / credit screen                                                |
| `error`             | the last turn ended in an API or other error                                            |
| `shell`             | Claude exited; a plain shell prompt is left                                             |
| `exited` / `closed` | the terminal is gone / the session is closed                                            |
| `unknown`           | Orca has no agent row for the pane                                                      |
| `stale`             | the row is restored-unconfirmed after a restart, or older than `staleStateMs`           |
| `starting`          | Claude has not come up yet                                                              |
| `pending-send`      | an earlier send has not been picked up (cleared by Claude's next state, or after 2 min) |
| `user-input`        | a person typed in the last `userInputGuardMs`                                           |
| `unsent-text`       | Claude's input box holds text nobody sent                                               |

Then it writes through Orca's writer, which pastes the text and presses Enter as two writes and calls Borca back (`beforeWrite`) before each (`borca-send-guard.ts`):

- **Before the paste** Borca compares the agent row and the last-input time with what it decided on, synchronously, and cancels if either moved: refused, exit 7, nothing typed.
- **Before Enter** the paste has already been recorded as input, so the input time has moved by Borca's own paste. Borca still compares the agent row (a permission dialog, a question, a new turn, Claude exiting or the row vanishing all move it), and allows exactly one new typed input since the previous check, as long as it is the newest input (Orca's `readTypedInputRevision` / `readLastTypedInputAt`). More typed input, or a click after the paste, is someone else's. Then Enter is not pressed, and the error is **exit 10 `outcome-unknown`** (`reason: not-submitted`, `typed: true`): the text sits in Claude's input box unsent. The send stays pending (until Claude reports a new state, or 2 min), and a later send is refused while the text sits there (`unsent-text`).
- If Orca fails after the paste for its own reasons, the error is exit 10 as well: `not-submitted` (`typed: "maybe"` when only the first check ran and input was recorded after it), or `not-confirmed` (`entered: true`) when Enter was written but Orca did not see Claude take it. Only a failure with no input recorded after the first check says "nothing was typed".

**This is as close as the runtime allows, not a hard lock:** a hook event or a key press can still land in the instant between a check and its write, a click between the first check and the paste is not told apart, and input within 1.5 s after Borca's own last write is attributed to Borca. After writing, Borca reads the screen once and returns `delivered` (Claude reported a new state, or the first line of the text is on screen).

**Wait** (`session wait --until idle-or-blocked`): returns once the session is not `working`/`starting` and no send is pending. The server answers in slices of ≤ 50 s; the CLI repeats until `--timeout` (exit 9 when it runs out).

**Close** (`session close`): only when idle, or when Claude already exited (shell prompt / terminal gone); otherwise exit 7 with the reason. The record becomes `closed` with `closeReason: closed by bot:<id>`. Closing a _task_ still never closes its sessions.

**Exit**: when the terminal's PTY exits, the record becomes `closed` (`terminal exited`).

**After a Borca restart** open sessions are re-attached by terminal handle; a session left `starting` without a terminal for over 2 minutes becomes `failed`. States restored from the last run never ping and refuse sends (`stale`) until Claude reports again.

## For bots: commands

Same binary, token, `--as` and discovery as `orca borca-task` (docs/borca-task-store.md). Text comes from UTF-8 files (`--prompt-file`, `--text-file`; `-` is stdin).

```sh
# Which backend my new sessions use
orca borca-task session backend --as mayou
# → @mayou new sessions: borca

# Start Claude for a stored task (idempotent by --key)
orca borca-task session start ZHY-241 --as mayou \
  --cwd "C:/Users/User/Documents/DL/mayou_apk-brade-checklist" \
  --role client --model opus --prompt-file ./prompt-client.md \
  --key mayou-20270101-brade-client --json
# → {"id":"ZHY-241-s1","task":"ZHY-241","backend":"borca","title":"ZHY-241-mayou-brade-client",
#    "status":"running","terminal":"…","account":"zhy","live":{"state":"starting",…},"reused":false}

orca borca-task session list --as mayou                 # open sessions I can see (--all: closed too, --task ZHY-241)
orca borca-task session get ZHY-241-s1 --as mayou
orca borca-task session read ZHY-241-s1 --as mayou --lines 40
orca borca-task session send ZHY-241-s1 --as mayou --text-file ./reply.md      # --if idle is implied
orca borca-task session wait ZHY-241-s1 --as mayou --until idle-or-blocked --timeout 600
orca borca-task session close ZHY-241-s1 --as mayou
```

Text output, one line per session: `ZHY-241-s1 [working] running ZHY-241-mayou-brade-client (client) desktop · Borca · Edit`.

| Exit | Meaning                                                                    | What the bot does                                |
| ---- | -------------------------------------------------------------------------- | ------------------------------------------------ |
| 0    | OK (wait: idle or blocked)                                                 |                                                  |
| 1    | Other error                                                                | tell Ben                                         |
| 2    | Invalid option or value                                                    | fix the command                                  |
| 3    | Not found (also another bot's or project's)                                | check the id                                     |
| 4    | Conflict (`key-conflict`, `invalid-state`, e.g. the task is closed)        | use a new key / reopen                           |
| 5    | Refused by policy: machine, folder, Claude account, model; or auth         | do not retry; tell Ben                           |
| 6    | Borca or its terminal backend unavailable; nothing was started             | **use Herdr as today** (below)                   |
| 7    | Refused: not idle (reason in the message / `--json` error) — nothing typed | wait, read, try again later; Ben answers prompts |
| 8    | This bot's new sessions use Herdr                                          | use Herdr as today                               |
| 9    | `wait` timed out                                                           | read the screen, decide                          |
| 10   | `start`/`send`/`close`: outcome unknown (see below)                        | **do not use Herdr**; check first (below)        |

With `--json` an error is `{"ok":false,"error":{"code":"refused","message":"…","reason":"permission","state":"permission","exitCode":7}}`.

**Exit 6 or 8: use Herdr.** Open a tab in your space with `herdr-app` named `<task-id>-<bot>-<slug>-<role>`, drive it with `hc` (`hc send … --if idle`), and record it with `orca borca-task link <task> --machine … --space … --terminal …`. Nothing was started in Borca, so there is no duplicate. For `start`, `send` and `close` the CLI gives exit 6 only when it never connected (connection refused, host not found) or Borca answered that nothing was started (sessions off, store closed, terminal backend unavailable before the start). Exit 8 always comes before anything is recorded.

**Exit 10: outcome unknown, never use Herdr.** The request may have taken effect: it timed out (30 s), the connection dropped or reset after it was sent, the reply after a success status was unreadable, or the terminal failed part-way through starting. A Herdr tab now could run a second Claude on the same task.

- `start`: run the same command again with the **same `--key`**. If a session was started you get it back (`exists …`), never a second one. Or check `orca borca-task session list --task <task> --all`. If the record is `failed` with `outcome unknown` in its close reason, tell Ben; do not start with a new key until he has checked for the terminal.
- `send`: do not send again. Run `orca borca-task session read <session>` first and see whether the text arrived. Borca also answers exit 10 itself when the text was typed but Enter was kept back or not confirmed (`reason` `not-submitted` / `not-confirmed`, see Send above); if the text sits unsent in Claude's input box, tell Ben.
- `close`: run `orca borca-task session get <session>` before trying again.

`wait`, `list`, `get`, `read` and `backend` change nothing, so a timeout there stays exit 6. With `--json` the error is `{"code":"outcome-unknown","operation":"start"|"send"|"close","exitCode":10,…}`.

## HTTP API (same listener and tokens as the task API)

| Method and path                           | Body                                                           | Answer                                                                                                     |
| ----------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `GET /v1/backend[?bot=]`                  | —                                                              | `{ok, bot, backend, sessionsEnabled}` (a bot asks about itself; the lead bot about any bot of its project) |
| `POST /v1/tasks/<id>/sessions`            | `{key, role, cwd, model?, prompt?, slug?, machine?, backend?}` | 201 `{ok, session, reused:false}`; 200 `{reused:true}` for a known key; optional `warning`                 |
| `GET /v1/tasks/<id>/sessions`             | —                                                              | `{ok, sessions}` (all, closed included)                                                                    |
| `GET /v1/sessions?task=&project=&all=1`   | —                                                              | `{ok, sessions}` (Ben: `project` or `task` required)                                                       |
| `GET /v1/sessions/<session>`              | —                                                              | `{ok, session}`                                                                                            |
| `GET /v1/sessions/<session>/read?lines=N` | — (1–500)                                                      | `{ok, session, lines, output, state}`                                                                      |
| `POST /v1/sessions/<session>/send`        | `{text, if?: "idle"}`                                          | `{ok, session, sent:true, delivered, state}`                                                               |
| `POST /v1/sessions/<session>/wait`        | `{until?: "idle-or-blocked", timeoutMs?}` (≤ 50 000)           | `{ok, session, reached, state}`                                                                            |
| `POST /v1/sessions/<session>/close`       | `{}`                                                           | `{ok, session}`                                                                                            |

A session object: `id, task, project, backend, bot, title, role, machine, cwd, model, account, status (starting|running|closed|failed), terminal, claudeSessionId, startedAt, closedAt, closeReason, live {state, activity, stateSince, lastMessage}`. Live states: `starting, working, idle, trust, permission, question, usage-limit, account, error, shell, exited, unknown`, and on the board `offline` (another machine stopped reporting). While the state is `trust`, get/read/wait replies carry `blocked: {reason: "trust", message}`.

New error codes: `409 refused` (with `reason`, `state`), `409 use-herdr`; policy refusals are `403 forbidden` with `reason` `machine-not-allowed`, `cwd-not-allowed`, `account-refused`, `model-not-allowed` or `no-policy`; sessions off or Orca unavailable is `503 unavailable` (nothing was started); a terminal that failed part-way through starting is `500 outcome-unknown` (it may exist; the session is recorded `failed`). Unknown fields are refused (400).

## Where sessions are stored

On their task in `tasks.json` (`sessions: [...]`), with events `session-started`, `session-updated`, `session-closed` in `events.jsonl` (actor `bot:<id>`, `admin`, or `borca` for Borca's own changes such as an exit or the Claude session id). So replay, backups, project isolation and the not-found rule apply unchanged. A session change bumps the task's `revision`; a bot that uses `--if-revision` rereads after one. Older files without `sessions` read as none. Live state (working/idle/…) is kept in memory only.

## Board

- **Bots view and Stages view:** an open store task lists its open Borca sessions first, then its linked Herdr tabs. A session row shows its title, role, a **Borca** badge, the exact live state (`working`, `permission`, `usage-limit`, `shell`, …) and Jump. The collapsed card reads `Borca · ZHY-241-mayou-brade-client · Herdr · …` and its live line includes the session's activity and time in state.
- A session waiting on a prompt, question, usage limit, login screen or error flags the card **Needs permission** / Needs you. A session Borca has not seen since a restart shows `unknown`, never idle.
- Expanded: Last output reads the Borca terminal (`borcaReadSession`), Jump reveals its Orca tab, Reply goes through the same send-if-idle gate as bots. Permission prompts of Borca sessions are answered in the terminal (the card says so); the Herdr Allow/Always/Deny buttons stay for Herdr tabs.
- The phone board lists Borca sessions on store cards since Phase 4 (docs/borca-rollout.md).

## Desktop buttons (Phase 2 gaps)

Shown only while the task store is on, and act as Ben (admin) through the store:

- **+ New task** at the top of each bot lane whose project store is readable: title and optional description; the task is owned by that bot (`ben-desktop-<uuid>` idempotency key, stage plan).
- **Mark done** on an expanded store card: a confirm step with an optional closing summary; the task moves to History. Its terminals keep running.
- **Assign to bot…** on an expanded store card: the project's bots from its `registry.json`. Both send the card's revision, so a stale card is refused instead of overwriting a newer change.
- **▶ Start session** (borca.15) at the top of each bot lane, next to + New task, and on an expanded open store card. Since borca.16 a button that cannot start here is disabled with the reason as its tooltip only ("Start it from the MacBook's Borca", "@zhy's sessions use Herdr on this machine"), and a lane whose project has no session policy on this machine shows no button at all (no repeated config message under every lane). Ben opens his own Claude session on a bot's task (for when the bot is not getting there). Shown only while sessions are on (`sessions.enabled` and the task store); gone when they are off.
  - **Form.** Task: on a card, that card's task; on a lane, one of that bot's open tasks, or **New task…** with a title (created as Ben, owned by the lane's bot, stage plan). Folder: the existing folders inside the project's roots on this machine, from the same root matching as the start check (a folder root and its direct subfolders; a `name*` root's matching folders, never the parent; hidden folders skipped; at most 400), the first folder inside a root preselected. Model: the project's `models`, or Claude's default. Role: `ben` by default. **Trust this folder**: the `--trust-folder` writer and its rules (only that folder, strictly inside the roots, never a root or a home folder, in the project's account's Claude config); the box is off for a folder it would refuse. The form names the account the session runs on.
  - **Start.** Main calls the runtime's `start`, the same path and checks as `borca-task session start` (backend of the bot, machine, folder, account, model, trust), for the task's bot. The record is `<task>-s<n>` with the project's Claude account, shows on the desktop and phone boards, and takes Jump / Reply / Close like any session. The idempotency key is made per form (`ben-desktop-<uuid>`, a new task gets its own): a retry or a double click never starts or creates twice; after a failed record with that key the form moves to a new key. After the start Borca reveals the new Orca terminal tab.
  - **Who is recorded.** Ben at that machine's desktop board: `admin@<machine>` on both kinds of board (`admin@desktop` on DR4BFHS, `admin@macbook` on the MacBook), in a new task's `createdBy` and `created` event, the session's `by` and `session-started` event, and the folder-trust record. Plain `admin` stays Ben's admin token (CLI, task API); `admin@…` is always Ben too, the suffix says which desktop board he used. On the central store (DR4BFHS, or a standalone store) it runs with the admin identity and records that actor. On a satellite the central store reserves for bots only, so it runs for the task's bot and the satellite sends `by: "admin@<machine>"` (the reservation route accepts only `admin@` the token's own machine).
  - **Machines.** A session starts only on the machine whose Borca shows the button, and only for a project whose `sessions.projects.<p>.machines` include it. On a satellite it reserves through the central store exactly like the CLI (exit 11 when DR4BFHS is away: nothing started). There a lane offers the bot's open tasks and **New task…** too: the satellite asks the central store to make the task (`POST /v1/machine/create` with its machine token; docs/borca-rollout.md, "Remote store"), which gives it its id, in a project that machine serves, owned by a bot of that project, recorded as `admin@<machine>`, with the form's task key, so pressing Start again never makes a second task. Ben's admin token never goes to a satellite. With DR4BFHS away it answers exit 11 and makes nothing (nothing is queued to be made later; a request that may have arrived is found by the same key on the next Start). The mirror itself still writes no tasks: **+ New task** stays off there. On DR4BFHS a project that runs on another machine (its satellite's projects, or its policy's machines) shows the button off with "Start it from the MacBook's Borca" (or the mac-mini's); a bot whose sessions use Herdr on this machine shows it off with that reason; a project without a policy here says so.
  - **Errors** in the form, with the CLI's exit code: account refused (5), folder not inside the roots (5), trust refused (5), machine / model / no policy (5), central store unreachable (11), sessions off or Orca's terminal backend unavailable (6), bot on Herdr (8), outcome unknown (10: press Start again, same key, to check). When a new task was created but its session did not start, the form says which task.
- **Stages view duplicate:** a Herdr task that Orca matched to one of its worktrees is an upstream worktree card. When a store task links **all** of that card's Herdr tabs, the worktree card is removed from the Stages view (not "hidden": _Show hidden_ does not bring it back) and its tabs appear on the store card. A worktree card that still holds a tab no store task took, or an Orca terminal, stays. The active worktree always stays.

## Pings

Opt-in (`sessions.pings.enabled` and a route for the project), and only for sessions Borca started. Source: Orca's agent rows for the session's pane, plus the screen (usage limit, exit).

- **turn-finished** (`event: stopped`, `hook: Stop`): `working → idle`, not a session boundary (start/resume/clear).
- **needs-input** (`event: waiting`, `hook: Notification`): a permission prompt or question appears.
- **errored** (`event: stopped`, `hook: StopFailure`): usage limit, login screen, API error.
- **exited** (`event: stopped`, `hook: SessionEnd`): Claude exits to the shell or the terminal exits, unless a `session close` did it.
- Not pinged: the first look at a session after a restart, restored states, a repeated state.

The body has the Herdr hook's fields in its order — `event, hook, notification, session_id, cwd, transcript_path, wmux_workspace, wmux_workspace_name, wmux_pty, wmux_surface, host, time_sgt, last_message, mux, herdr_tab` — with `wmux_workspace_name` = the bot's usual space name (`mayou`), `wmux_pty` = the session id, `wmux_surface` = the Orca terminal handle, `mux: "borca"`, `herdr_tab` = the terminal title, `last_message` trimmed to its last 1500 characters, then `borca_reason, borca_project, borca_task, borca_session, borca_bot, borca_event_id`. Signature header (default `X-Zhy-Signature`): `t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>." + body)>`, exactly as `wmux-ping.ps1`.

Delivery: each project has `projects/<p>/outbox.json`; a failed post retries after 5 s, 30 s, 2 min, 10 min, 30 min and is then dropped (logged). Pending pings survive a restart. The event id lets the receiver drop duplicates. The secret file is read at send time and never logged or copied. The Herdr and wmux hooks are not touched and keep sending their own pings for Herdr/wmux sessions.

## Fallback and rollback

- **Switch the pilot bot back to Herdr:** in `task-stages.json` set `"sessions": { "bots": { "mayou": "herdr" } }` (or remove the entry). From the next config reload `session start` answers exit 8 and Mayou opens Herdr tabs as today. `session backend --as mayou` shows the change.
- **Existing Borca sessions keep their backend:** list, read, send, wait and close still work on them after the switch, until they are closed.
- **Turn everything off:** `"sessions": { "enabled": false }`. Session commands answer exit 6; Borca stops tracking, and terminals it started keep running in Orca's floating workspace until closed there or Borca quits completely (docs/borca-fallback.md).
- Herdr stays installed and usable throughout, and existing Herdr sessions are untouched: Borca never starts, types into or closes a Herdr tab from this feature.
- Rollback drill before wider use: start one disposable session, switch the bot to Herdr, confirm exit 8, close the disposable session, switch back.

## Code map

Borca-only:

- `src/shared/task-stages/sessions/`: `borca-session-gate.ts` (live state, send/close decisions, screen signals), `borca-session-policy.ts` (machine, roots, account, model, naming), `borca-session-ping.ts` (payload and signature), `borca-session-input.ts` (API bodies), `borca-session-tabs.ts` (board rows), `borca-desktop-actions.ts` (desktop button arguments), `borca-desktop-start.ts` (▶ Start session: arguments, where a project's sessions start, error kinds).
- `src/shared/task-stages/task-store/task-store-sessions.ts` (records), `task-store-types.ts` (`StoreSession`, codes), `task-store-board.ts` (`sessions` on board tasks).
- `src/main/task-stages/sessions/`: `borca-sessions-config.ts`, `borca-session-runtime.ts` (requests: start, send, wait, close, …), `borca-session-start.ts` (start checks), `borca-session-tracker.ts` (live state, exits, pings), `borca-session-ping-rules.ts`, `borca-session-errors.ts`, `borca-session-types.ts`, `borca-session-runtime-config.ts`, `borca-terminal-port.ts` (interface), `borca-terminal-port-orca.ts` (the only caller of Orca's runtime), `borca-send-guard.ts` (the checks before the paste and before Enter), `borca-ping-outbox.ts`, `borca-sessions-wiring.ts`, `borca-desktop-ipc.ts`, `borca-desktop-start.ts` (▶ Start session: folder list, start as Ben, the board's `sessionStart`).
- `src/main/task-stages/task-store/`: session routes in `task-store-api-server.ts`, session methods in `task-store.ts`, live lookup in `task-store-controller.ts`; `task-stages-config.ts` (`sessions`), `task-stages-ipc.ts` (wiring).
- `src/cli/borca-tasks/borca-session-cli.ts` (+ flags, exit codes in `borca-task-cli.ts` / `borca-task-client.ts`).
- Renderer: `BorcaTaskActions.tsx`, `BorcaStartSession.tsx` (▶ Start session, lane row; fixtures `BorcaStartSession:startSessionLane`, `:startSessionForm`, `:startSessionCard`, `:startSessionDisabledDr4bfhs`), session rows in `HerdrTaskCard.tsx` and `HerdrTabInputControls.tsx`, `store-board-cards.ts` (`storeClaimedWorktreeIds`, linked cards in `stagesViewCards`), `use-board-hide-finished.ts` and `use-herdr-lane-cards.tsx`, lane button in `TaskStageBotsBoard.tsx`, fixtures `TaskStageBotsBoard:zhyBorcaSessions`, `:borcaDesktopButtons`, `TaskStageLaneCards:stagesNoDuplicateWorktree`, `:stagesWorktreeStoreOff`.

Upstream hook-ins: `src/preload/index.ts` (eight more entries in the existing Borca `taskStages` block; borca.15 added `borcaStartOptions` and `borcaStartSession`). `src/shared/task-stages/task-stages-api.ts` (channels and types) and `task-stages-ipc.ts` (which passes Orca's runtime and `agentHookServer` in) are Borca's own files. No other upstream file is touched; `orca borca-task session` rides the existing `borca-task` dispatch in `src/cli/index.ts`.

## Unverified

Built and tested on a Linux dev box with unit tests, a fake terminal port and component fixtures. **Not run** against a live Orca runtime, in the packaged app, on DESKTOP-DR4BFHS, or with Claude, Herdr or a bot. In particular:

- `createTerminal('id:global-floating-terminal', {cwd, startupAgent: 'claude', accountEnv, …})` actually spawning Claude in that folder under the zhy `CLAUDE_CONFIG_DIR` on Windows, and whether the floating workspace checks a trusted-folder list for an arbitrary cwd. Since borca.12, `borca-terminal-port-orca-launch.test.ts` runs Borca's real `create()` through Orca's real `createTerminal` (launch planner, its caller-supplied-launch guard, host account env merge; only the PTY spawn and the launch scope are faked) with `process.platform` set to linux and win32: the spawn gets `claude … --model opus`, the account env and the deletions, and long or Chinese prompts ride the launch line or go to follow-up delivery (cmd.exe, multi-line). No real shell, PTY or Claude was run.
- Orca's hook plugin reaching a Claude started with a per-pane `CLAUDE_CONFIG_DIR`, and coexisting with `wmux-ping.ps1` (which stays silent in Borca terminals because `HC_TERMINAL_ID`/`WMUX_*` are removed) and with cswap.
- The agent-row mapping: `waiting` + `AskUserQuestion` as a question, `mainAgent.failure` as usage limit / error, `sessionBoundary` on start, `agentEnded` on exit; and the screen patterns for the usage-limit, login and shell-prompt screens on a real Windows terminal.
- `beforeWrite` before the paste and again before Enter is checked against Orca's real prompt writer in a unit test (`borca-terminal-port-orca.test.ts`, with `process.platform` set to linux and win32), not in a live app; nor is `readLastDrivingInputAt` / `readTypedInputRevision` reflecting keys typed in Orca's UI.
- Borca passes `acceptQueued` without a `requestId`, so Orca's writer does not return at once but waits (up to 30 s) to see Claude take the prompt; not measured against the CLI's 30 s timeout.
- Prompt delivery for long or Chinese prompts in a real Windows terminal: the planner's choice is tested (see above), but a ~40 KB prompt typed as one PowerShell launch line (`force-line` carries any size) and Chinese text through ConPTY are not.
- Handles after a Borca restart (whether a restored pane keeps its handle).
- Pings reaching the zhy routine and the routine accepting the added fields; real webhook URL and secret not available here (dry-run mode provided).
- The desktop buttons and session rows were checked as component fixtures only, not clicked in the Electron app. ▶ Start session was tested with a real store, a real central store and mac-mini satellite over HTTP and fake terminals (`borca-desktop-start.test.ts`, `borca-desktop-start-satellite.test.ts`), and as components; not with Orca's real terminal runtime, a real folder listing on Windows or macOS, or the tab reveal in the app.
- Cross-machine sessions (mac-mini `orca serve`), Claude resume in Herdr, and the rollback drill.
