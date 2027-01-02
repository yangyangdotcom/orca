# Borca rollout: sessions and the single task list on every bot (Phase 4)

Phase 4 of the bot-centric board (spec `bot-centric-board-spec.md`, sections 1.3, 2, 3.3, 4, 5.3, 6 and "Phase 4"). Every bot can start its Claude sessions in Borca and keep its tasks in the one Borca task store on DESKTOP-DR4BFHS. Herdr stays installed and is the fallback.

- **Everything new is off by default.** A Borca whose `task-stages.json` has no `taskStore.satellites`, no `taskStore.central`, no new `claudeAccounts` fields and no new `sessions.bots` entries behaves exactly as borca.12 (the DR4BFHS Mayou pilot included).
- **One store, one writer.** The Borca on DR4BFHS keeps the store and makes every task id and session id. The Borcas on the mac-mini and the MacBook are **satellites**: they keep no store, send every task write and session record to DR4BFHS over Tailscale, and run their own sessions locally.
- **Zero lock-in** is unchanged: no hooks, no cswap, no change to `~/.claude` except the opt-in `--trust-folder` write (below), no repo or worktree is created, checked out or removed, Herdr is never driven by Borca.

Related: [borca-task-store.md](borca-task-store.md) (tasks, tokens, API), [borca-terminals-pilot.md](borca-terminals-pilot.md) (sessions), [borca-fallback.md](borca-fallback.md) (quit, uninstall), [borca-bots-view.md](borca-bots-view.md) (board).

## Design

### Remote store

Chosen: **the satellite's local task API forwards, sessions run where they start.**

| Request from a bot on a satellite                                        | Where it runs                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `whoami`, `start`, `get`, `list`, `update`, `link`, `close`, `events`, … | Passed unchanged to DR4BFHS with the **bot's own token**; DR4BFHS enforces the bot's scope exactly as for a bot on the desktop.                                                                                                                      |
| `session start`                                                          | The satellite checks its own policy (machine, folder, account, model), asks DR4BFHS to **reserve** the record (DR4BFHS makes the id `<task>-s<n>` and records the satellite's machine), starts the terminal locally, then sends the terminal handle. |
| `session read / send / wait / close / get / list`, `session backend`     | On the satellite that owns the terminal.                                                                                                                                                                                                             |

- The satellite authenticates itself with a **machine token** (`tokens/machines/<machine>.token` on DR4BFHS). It can only read a mirror of the projects its machine serves, reserve records for bots of those projects (always on its own machine), create a task for Ben at its own desktop board (▶ Start session with a new title: `POST /v1/machine/create`, in a project it serves, owned by a bot of that project, title and key only, recorded as `admin@<its machine>`), update its own sessions' records (terminal, status, Claude session id, folder trust; never a task; never reopening a closed record) and report their live state. A machine token is never accepted as a bot or admin token, and bot tokens are never accepted on the machine routes.
- The bot's token is checked with DR4BFHS (`/v1/whoami`) and remembered for 5 minutes; with DR4BFHS away, a token it accepted in the last 24 hours still works for **this machine's running sessions** (read, send, wait, close). Ben's admin token is never accepted on a satellite.
- **Sessions are driven on the machine that owns them.** DR4BFHS does not reach into satellites. `read/send/wait/close` of another machine's session answers **exit 12** (`wrong-machine`, nothing done) and names the machine. `session get` and `session list` work anywhere (with the last reported state).
- Ids never collide: DR4BFHS is the only place that makes task and session ids; a satellite that cannot reach it starts nothing.

### When DR4BFHS is unreachable

| Situation on a satellite            | What happens                                                                                                                                                                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| task command (`start`, `update`, …) | **Exit 11** `central-unreachable`. The message says whether nothing was recorded (no connection made) or it may have been (reply lost: run `get`/`list` when back; `start` with the same `--key` is always safe). Never invent an id. |
| `session start`                     | **Exit 11**, and **nothing was started on this machine** (the check comes before any terminal). If the reservation reply was lost, the record is marked `failed` ("nothing was started on <machine>") once DR4BFHS is back.           |
| a session already running here      | Keeps working: read, send, wait, close. Its record changes (exit, close, Claude session id) are **queued** in `<store>/central-pending.json` and replayed in order once DR4BFHS answers; replay is idempotent.                        |
| the board                           | Shows the last mirror (saved in `<store>/central-mirror.json`, so it survives a restart), marked **stale since <time>**, with the number of queued changes.                                                                           |

There is no second store and no local id: a satellite never writes tasks of its own.

### Board on each machine

- **DR4BFHS:** the store, all projects, sessions of every machine. A satellite's session shows its reported state; when the satellite stops reporting for 30 s it shows **offline** with its last state ("mac-mini offline; last working"), never idle or finished. The header lists each satellite: `Mac mini online · 1 session(s)` (its open sessions in the last report) or `MacBook offline since <time>` (friendly machine names since borca.16).
  - Since borca.14 a satellite's report **republishes the board** when it changes something (a session appears, leaves or changes state, a machine is seen for the first time or again), and once more when a silent machine passes the 30 s mark. The central store decides online/offline (`machines[].online`). Before, the board only moved on a Herdr change, a store write or a local session change, which caused the 2 Jan rollout bug below.
- **Satellites:** a **read-only mirror** of the projects that machine serves (mac-mini: zhy; MacBook: Duricor, Ditlo, Whippets). Header (since borca.16, in friendly words; the store URL is only in the tooltip): "MacBook · mirror synced 19:07" / "Read-only view of the central store", amber "MacBook · mirror from 18:40 · central store unreachable since 18:41" while DR4BFHS is away, plus "N change(s) waiting to send". **+ New task**, **Mark done** and **Assign to bot** are off on a mirror. Jump and Reply still work for sessions running on that machine. **▶ Start session** (borca.15) works there: it starts Ben's own session on that machine for one of the bot's open tasks, or for a new task that DR4BFHS makes through the machine token, reserving through DR4BFHS like the CLI (docs/borca-terminals-pilot.md, "Desktop buttons"); on DR4BFHS the button is off for these projects ("Start it from the MacBook's Borca").
- **PR status** (docs/borca-task-store.md, "PR status"): only DR4BFHS asks GitHub, through its own `gh` (read-only, as logged in there). The mirror carries the status of the PRs of the projects that machine serves, and `central-mirror.json` keeps it with the rest, so satellite boards show `PR #11 · merged` too. **Satellites never run gh** and need no gh login. A mirror from a DR4BFHS without PR status (older Borca, or `taskStore.prStatus.enabled: false`) shows plain `#11` chips.
- **Phone board:** store cards list their Borca sessions (title, **Borca** badge, exact live state, machine), read-only. A session on a prompt (trust included) puts the card and its bot lane in Needs you, with the same badge as the desktop.
- **Badge:** a store card with a Borca session on a prompt shows **Needs permission**; when every blocked session is on the folder-trust prompt it shows **Trust folder?** instead (desktop card, compact row and phone card), and the card's live line says `trust 1m 30s` (desktop and phone).

### The 2 Jan 2027 board bug (fixed in borca.14)

Seen on DR4BFHS during the rollout: the MacBook started `DIT-56-s1` for @ditlo, Claude waited on its trust prompt, the Stages view listed the session, but the Bots view showed DIT-56 at the bottom of an **Idle** @Ditlo lane (session state `unknown`), and the header said `macbook ● 0 session(s)`.

Root cause: the central Borca published its board only when the Herdr poll produced a different snapshot, a store write happened, or a session running on DR4BFHS itself changed. A satellite's live report (`POST /v1/machine/live`) updated the central store's in-memory live states (`RemoteLiveBoard`) without publishing. The last publish was the session record's own write (terminal, `running`), made a moment **before** the MacBook's first report about that session, so the board kept "no live state yet" (`unknown`: not working, not needing Ben, no time, so sorted last and the lane Idle) and the machine's previous report (0 sessions). With no Herdr change afterwards, it never moved. The data path itself (reserve, record machine, report, acceptance) was correct.

Fix: `RemoteLiveBoard` asks the controller to publish when a report changes what the board shows and when a machine goes offline; closed sessions are not counted; the pill uses the central store's `online`. Regression test: `src/cli/borca-tasks/borca-satellite-board.test.ts` (real central store + real MacBook satellite + @ditlo's CLI, the published board through the desktop Bots view and the phone board; it fails without the fix with the lane `idle`).

### Trust prompt

- Claude asks "Trust this folder?" the first time an account starts in a folder. Borca now reports it as its own state **`trust`** (it was `permission` in the borca.12 smoke). `session get/read/wait` carry `blocked: {reason: "trust", message}` and the text output prints `blocked: trust — …`. `send` and `close` refuse with reason `trust` (exit 7, nothing typed). `wait` stops on it like any blocked state. The board shows "Claude asks whether to trust this folder: answer it in the terminal (Jump). Bots never answer it." The bot is pinged (needs-input, "tell Ben").
- **Ben answers trust prompts; bots never do.**
- **`--trust-folder` (opt-in)** on `session start` pre-trusts exactly the `--cwd` the bot passed, through Orca's own Claude trust writer (config-file lock, atomic replace, sets only `projects[<folder>].hasTrustDialogAccepted`), in the Claude config file of **the project's account on this machine** (the folder account's `.claude.json`, or `~/.claude.json` for the default login). It is refused (exit 5, `trust-not-allowed`, nothing recorded or started) unless the real cwd is **strictly inside** the project's roots on this machine, or in a folder a `name*` root matches, and is not a home folder or a parent of one: Claude extends trust to every folder below, so a root is never trusted. The write is recorded on the session (`folderTrust`: folder, account, config file, outcome, actor) and so appears in the task's events. If the write does not take, the session still starts with a warning and Claude shows its prompt (state `trust`).
  - Why it is safe enough to offer: it is the same entry Claude writes when Ben clicks "Yes, I trust this folder", through the writer Orca already uses for its own panes, limited to one folder that passed the launch checks, and never another account's file. Residual risk: Claude does not take Orca's lock, so a Claude process writing the same file at the same instant can lose one of the two writes (at worst the prompt shows again).

### Claude accounts

Each machine has its own `task-stages.json`, so "the zhy account folder differs between DR4BFHS and the mac-mini" needs no new schema: each machine names its own folder. New, session-only fields on `claudeAccounts` entries (routing and the account picker ignore them):

| Field             | Meaning                                                                                                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `configDir`       | Absolute folder Claude runs with (`CLAUDE_CONFIG_DIR`). Must exist, else every start is refused.                                                                                                                                           |
| `"default": true` | Instead of `configDir`: the default `~/.claude` login, the one cswap switches. Borca sets no `CLAUDE_CONFIG_DIR` and removes an inherited one. Requires `email`.                                                                           |
| `email`           | The login Borca expects. Before every start it reads `oauthAccount.emailAddress` from that account's Claude config (never credentials) and refuses on a mismatch or no login. Required for a default account (cswap may have switched it). |
| `projects`        | Projects this account may serve. A task of a project the account does not list is refused (for example a zhy task on the MacBook's personal account).                                                                                      |

Also refused: two accounts on one folder (or two default logins), an Orca-managed Claude account selected in Orca (as in borca.12), for a default-login account also any `CLAUDE_CONFIG_DIR` in Orca's own host account env (a real-path test found Orca merges it into a launch that sets none; a folder account's own value still wins, as before), a `projectClaudeAccount` mapping to another folder. Never a fallback to Default; Borca never runs cswap.

Roots may end in `name*`: `/Users/bnai/Documents/duricor*` allows the folders of `Documents` starting with `duricor` and what is inside them, never `Documents` itself. That keeps projects that share a parent folder apart.

## Config per machine

The blocks below are the ones the tests start sessions with (`src/main/task-stages/sessions/borca-rollout-configs.test-support.ts`, with the placeholders filled by fictional folders). Merge them into the machine's existing `task-stages.json` (top-level `"enabled": true` is required; keep every other key). Placeholders in `<…>` must be replaced; only **paths** to token files go in config, never a token.

### DESKTOP-DR4BFHS (Windows, central store)

```json
"taskStore": {
  "enabled": true,
  "api": { "tailscale": true },
  "satellites": {
    "mac-mini": { "projects": ["zhy"] },
    "macbook": { "projects": ["duricor", "ditlo", "whippets", "paratant"] }
  }
},
"claudeAccounts": {
  "zhy": {
    "label": "zhy",
    "configDir": "C:/Users/User/.claude-swap-backup/sessions/<zhy account folder: keep the value already in this config>",
    "projects": ["zhy"]
  }
},
"sessions": {
  "enabled": true,
  "machine": "desktop",
  "bots": {
    "mayou": "borca", "fanqie": "borca", "xiaoyao": "borca",
    "zhangxin": "borca", "lele": "borca", "jinbaolai": "borca"
  },
  "projects": {
    "zhy": {
      "machines": ["desktop", "mac-mini"],
      "roots": { "desktop": ["C:/Users/User/Documents/DL"] },
      "claudeAccount": "zhy",
      "models": ["opus", "fable"]
    }
  }
}
```

- `api.tailscale: true` is new for DR4BFHS: the API then also listens on its Tailscale IPv4 (100.64.0.0/10), port 6791. Admin stays 127.0.0.1-only. Allow TCP 6791 on the Tailscale interface in Windows Firewall if Windows asks.
- PR status is on by default (`taskStore.prStatus`: `enabled` true, `intervalSeconds` 150), so it needs no key here. It uses the `gh` already logged in on DR4BFHS; without gh, or logged out, the chips show `#11` and the log says so once.
- `satellites` makes Borca write `tokens/machines/mac-mini.token` and `tokens/machines/macbook.token` in `%APPDATA%\borca\profiles\<profile>\borca-tasks\` on the next config reload.
- Fanqie, Xiaoyao, Zhangxin, Lele and jinbaolai use the same zhy policy as Mayou (tested for each: folder inside `DL`, zhy account folder, no other account). Roll out one bot at a time by adding it to `sessions.bots`; a bot not listed keeps Herdr.
- `@zhy` and `@zhy Vision` are **not** listed here: their sessions run on the mac-mini.

### mac-mini (macOS, user `mac2.02`, satellite)

Borca is not installed on the mac-mini today: install the signed Borca (Ben). Sessions need the Borca app running (its terminal runtime); `orca serve` alone is not enough.

```json
"taskStore": {
  "enabled": true,
  "central": {
    "url": "http://<DR4BFHS Tailscale IPv4>:6791",
    "tokenFile": "/Users/mac2.02/.borca/mac-mini.machine.token"
  }
},
"claudeAccounts": {
  "zhy": { "label": "zhy", "configDir": "<mac-mini zhy account folder>", "projects": ["zhy"] }
},
"sessions": {
  "enabled": true,
  "machine": "mac-mini",
  "bots": { "zhy": "borca", "vision": "borca" },
  "projects": {
    "zhy": {
      "machines": ["desktop", "mac-mini"],
      "roots": { "mac-mini": ["/Users/mac2.02/Documents/zhy", "/Users/mac2.02/Documents/DL"] },
      "claudeAccount": "zhy",
      "models": ["opus", "fable"]
    }
  }
}
```

- If the mac-mini's zhy login is the default `~/.claude` (cswap) rather than a folder, use `"zhy": { "label": "zhy", "default": true, "email": "<zhy login e-mail>", "projects": ["zhy"] }` instead.
- `taskStore.central.pollSeconds` (default 5, 2–300) sets how often the mirror refreshes and live states are reported.
- **An invalid `central` block fails closed.** If `taskStore.central` is present and not `null` but invalid (missing or non-string `url`, a `<…>` placeholder left in the url, no port, a path after the port, a relative or missing `tokenFile`, or `central` not an object), this Borca runs **no task store and no central link**: it does not fall back to a store of its own (that would hand out ids the central store never sees), it closes a store or link that was running, and it logs `task-store: ERROR taskStore.central… No task store and no central link run on this machine until taskStore.central is fixed`. The board shows today's Herdr cards and bots there get exit 6 (no local API). Fix the block, or remove it (or set it to `null`) for a standalone store.
- The local task API listens on `127.0.0.1:6791` only and writes `api.json` in the local store folder, so the CLI finds it without `--url`.

### MacBook (macOS arm64, user `bnai`, satellite)

Borca borca.8 is installed; update it to the Phase 4 build first (Ben).

```json
"taskStore": {
  "enabled": true,
  "central": {
    "url": "http://<DR4BFHS Tailscale IPv4>:6791",
    "tokenFile": "/Users/bnai/.borca/macbook.machine.token"
  }
},
"claudeAccounts": {
  "personal": {
    "label": "personal",
    "default": true,
    "email": "<personal Claude login e-mail>",
    "projects": ["duricor", "ditlo", "whippets", "paratant"]
  }
},
"sessions": {
  "enabled": true,
  "machine": "macbook",
  "bots": { "duricor": "borca", "ditlo": "borca", "whippets": "borca", "paratant": "borca" },
  "projects": {
    "duricor": {
      "machines": ["macbook"],
      "roots": { "macbook": ["/Users/bnai/Documents/duricor*"] },
      "claudeAccount": "personal",
      "models": ["opus", "fable"]
    },
    "ditlo": {
      "machines": ["macbook"],
      "roots": { "macbook": ["/Users/bnai/Documents/ditlo*"] },
      "claudeAccount": "personal",
      "models": ["opus", "fable"]
    },
    "whippets": {
      "machines": ["macbook"],
      "roots": { "macbook": ["/Users/bnai/Documents/whippets*"] },
      "claudeAccount": "personal",
      "models": ["opus", "fable"]
    },
    "paratant": {
      "machines": ["macbook"],
      "roots": { "macbook": ["/Users/bnai/Documents/paratant*"] },
      "claudeAccount": "personal",
      "models": ["opus", "fable"]
    }
  }
}
```

- **Duricor uses Ben's personal Claude account**, not an account of its own (the MacBook config since 2 Jan 2027): there is no `duricor` entry in `claudeAccounts`, `personal.projects` lists `duricor`, `sessions.projects.duricor.claudeAccount` is `"personal"` and `sessions.bots.duricor` is `"borca"`. Duricor, Ditlo, Whippets and Paratant share that login and never each other's folders (the `name*` roots keep them apart).
- The personal account is the default `~/.claude` login (Ben's own). If cswap has switched it to another account, Duricor, Ditlo, Whippets and Paratant starts are refused ("signed in to another Claude account"); switch back yourself, Borca never does.
- No `zhy` policy on the MacBook: zhy bots never run there (and the MacBook mirror holds no zhy data).
- Models: the same `opus`/`fable` labels as zhy; change per project if Duricor/Ditlo/Whippets use others.

### Tokens to copy (Ben)

From DR4BFHS `%APPDATA%\borca\profiles\<profile>\borca-tasks\tokens\` to each machine, outside any repo (for example `~/.borca/`, `chmod 700 ~/.borca`, `chmod 600` each file):

| Machine  | Machine token                                        | Bot tokens                                                                                                            |
| -------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| mac-mini | `machines\mac-mini.token` → `mac-mini.machine.token` | `bots\zhy.token`, `bots\vision.token`                                                                                 |
| MacBook  | `machines\macbook.token` → `macbook.machine.token`   | `bots\duricor.token`, `bots\ditlo.token`, `bots\whippets.token`, `bots\paratant.token` (after `admin add-bot`, below) |

Desktop bots keep using the token files in the store folder (the CLI's default). Rotate a token by deleting it on DR4BFHS (a new one is written on the next reload) and copying it again.

## Adding a bot

Since borca.14 adding a bot or a project is one command on DR4BFHS plus pasting the snippets it prints; no code change, no restart (details: docs/borca-task-store.md, "Adding a bot or a project").

1. On DR4BFHS: `"C:/Users/User/AppData/Local/Programs/Orca/resources/bin/orca.cmd" borca-task admin add-bot --bot <id> --name "<@Name>" --project <project> --prefix <ABC> --machine <machine> --account <claude account> --roots "<folder root on that machine>" [--grokbot-id <uuid>] [--initials <AB> | --avatar <png>] --token-file <path on that machine>`. It creates the project's `registry.json` (or adds the bot to it), mints `tokens\bots\<bot>.token`, picks a badge colour no other bot shows, and prints the snippets.
2. Within `pollSeconds` the DR4BFHS board shows the project button and the bot's lane (desktop and phone), and the bot's token works there.
3. Bot on a satellite: merge the printed DR4BFHS snippet (`taskStore.satellites.<machine>.projects` gains the project) and, on that machine, the printed session snippet (`sessions.bots`, `sessions.projects.<project>`, the project added to `claudeAccounts.<account>.projects`). Copy the token file to the printed path (`chmod 600`). The satellite's board shows the lane from its next mirror; sessions start there from then on.
4. Send the bot its rules block (same shape as the others, below).

Borca never needs restarting for this: the store re-reads registries and loads new project folders on every config reload, and `task-stages.json` changes apply on the next reload as before.

### Paratant (MacBook, project Paratant)

Ben's personal map-centric social app (iPhone and Android), Grok Bot `2b015486-52ab-4d43-9986-25b1920c76bc`. Bot and project id `paratant`, display name `@Paratant`, project `Paratant`, prefix `PAR`, runs on the MacBook on the personal Claude account (as Ditlo and Whippets), folders `/Users/bnai/Documents/paratant*`, real Grok Bot icon (orange blob, bundled as `paratant`, `--avatar paratant`), with the badge **PA** on blue `#1d4ed8` as fallback (no seeded bot shows blue). Paratant is **not** in the code's seeded bots (`DEFAULT_BOTS`): it comes from the store registry alone, which is the point.

1. On DR4BFHS (Borca running, nothing to stop):

   ```sh
   "C:/Users/User/AppData/Local/Programs/Orca/resources/bin/orca.cmd" borca-task admin add-bot --bot paratant --name "@Paratant" --project paratant --project-name Paratant --prefix PAR --machine macbook --account personal --roots "/Users/bnai/Documents/paratant*" --grokbot-id 2b015486-52ab-4d43-9986-25b1920c76bc --initials PA --color "#1d4ed8" --avatar paratant --token-file /Users/bnai/.borca/paratant.token
   ```

   `--avatar paratant` stores the bundled icon's name in the registry, so the icon shows on every machine whose Borca build includes `resources/borca/bot-avatars/paratant.png` (an older build falls back to the PA badge). Without `--avatar` the lane keeps the PA badge.

   It writes `%APPDATA%\borca\profiles\<profile>\borca-tasks\projects\paratant\registry.json` and `tokens\bots\paratant.token`, and prints the two snippets below (it reads the current satellites from the profile's `task-stages.json`).

2. DR4BFHS `task-stages.json`: add `"paratant"` to the MacBook satellite (the full DR4BFHS block above already has it):

   ```json
   "taskStore": {
     "satellites": {
       "macbook": { "projects": ["duricor", "ditlo", "whippets", "paratant"] }
     }
   }
   ```

3. MacBook `task-stages.json` (the full MacBook block above already has it):

   ```json
   "claudeAccounts": {
     "personal": { "label": "personal", "default": true, "email": "<personal Claude login e-mail>", "projects": ["duricor", "ditlo", "whippets", "paratant"] }
   },
   "sessions": {
     "bots": { "paratant": "borca" },
     "projects": {
       "paratant": {
         "machines": ["macbook"],
         "roots": { "macbook": ["/Users/bnai/Documents/paratant*"] },
         "claudeAccount": "personal",
         "models": ["opus", "fable"]
       }
     }
   }
   ```

4. Copy `tokens\bots\paratant.token` to `/Users/bnai/.borca/paratant.token` on the MacBook (`chmod 600`).
5. Send @Paratant its rules block (below, and in [borca-rollout-bot-rules.md](borca-rollout-bot-rules.md)).

No `bots` entry is needed on either machine: the Paratant button, the @Paratant lane and its icon come from the registry (and from the mirror on the MacBook). To list it in config anyway (for example before running `add-bot`), the equivalent is `"bots": { "projects": [{ "id": "paratant", "name": "Paratant", "prefix": "PAR" }], "list": [{ "id": "paratant", "name": "@Paratant", "project": "paratant", "spaces": ["macbook/paratant"], "herdrPrefix": "paratant", "grokBotId": "2b015486-52ab-4d43-9986-25b1920c76bc", "avatar": { "initials": "PA", "color": "#1d4ed8", "image": "paratant" } }] }`, then the store seeds the registry from it (and mints the token) on the next reload.

Checked in tests: `borca-add-bot-board.test.ts` (this flow against a real central store and MacBook satellite, with fixture folders), `borca-session-accounts-launch.test.ts` (Paratant starts through Orca's real `createTerminal` on the MacBook block above, on the default login without `CLAUDE_CONFIG_DIR`, and is refused in Ditlo's folders and Ditlo in Paratant's).

## CLI

| OS      | Path                                                               |
| ------- | ------------------------------------------------------------------ |
| Windows | `"<Borca install dir>\resources\bin\orca.cmd" borca-task …`        |
| macOS   | `/Applications/Borca.app/Contents/Resources/bin/orca borca-task …` |

- On DR4BFHS: `--as <bot>` is enough (token and URL come from the store folder).
- On a satellite: `--as <bot> --token-file ~/.borca/<bot>.token`. The URL comes from the local `api.json` (`http://127.0.0.1:6791`); pass `--url` only to override.
- Remote flags: `--url http://<host>:6791` and `--token-file <path>` (or `BORCA_TASK_URL`, `BORCA_TASK_TOKEN_FILE`). Pointing a satellite bot's **task** commands straight at DR4BFHS (`--url http://<DR4BFHS Tailscale IPv4>:6791`) also works; **session** commands must go to the Borca on the machine where the session runs (DR4BFHS answers exit 12 for a satellite's session).
- New flag: `session start … --trust-folder` (see Trust prompt).

### Exit codes

| Exit | Meaning                                                                            | What the bot does                                                                                 |
| ---- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 0    | OK (`wait`: idle or blocked — check `state`; `trust` means tell Ben)               |                                                                                                   |
| 1    | Other error                                                                        | tell Ben                                                                                          |
| 2    | Invalid option or value                                                            | fix the command                                                                                   |
| 3    | Not found (also another bot's or project's)                                        | check the id                                                                                      |
| 4    | Conflict                                                                           | reread / new key / reopen                                                                         |
| 5    | Refused by policy (machine, folder, account, model, trust-folder) or auth          | do not retry; tell Ben                                                                            |
| 6    | This machine's Borca (or its terminal backend) is unavailable; nothing was started | **use Herdr as today**                                                                            |
| 7    | Session refused: not idle (`reason`: working, permission, trust, …); nothing typed | wait and read; on `trust` or `permission` tell Ben                                                |
| 8    | This bot's new sessions use Herdr                                                  | **use Herdr as today**                                                                            |
| 9    | `wait` timed out                                                                   | read, decide                                                                                      |
| 10   | `start`/`send`/`close`: outcome unknown                                            | **never Herdr**; check first (same `--key`, `session list --task … --all`, `session read`)        |
| 11   | Satellite: the central store on DR4BFHS is unreachable                             | read the message: nothing started on this machine; retry later; Herdr only if nothing runs for it |
| 12   | The session runs on another machine                                                | run the same command on that machine                                                              |

## Fallback and rollback

- **One bot back to Herdr:** remove it from `sessions.bots` (or set `"herdr"`) on the machine where it runs. Its next `session start` answers exit 8; existing Borca sessions keep working until closed.
- **A satellite back to standalone Herdr:** set `taskStore.enabled: false` on it. (Removing `taskStore.central`, or setting it to `null`, instead makes that Borca a standalone store with ids of its own, not the central store's; an invalid `central` block runs nothing, see "Config per machine".) Its local API stops; `central-mirror.json` and `central-pending.json` stay (deletable). Bots there use Herdr and, if DR4BFHS is reachable, can still record tasks with `--url http://<DR4BFHS Tailscale IPv4>:6791 --token-file …`. Pending changes are replayed when the satellite is turned on again.
- **DR4BFHS without satellites:** remove `taskStore.satellites` (machine routes answer 404, machine tokens are no longer accepted; delete `tokens/machines/` to be sure) and set `api.tailscale` back to `false`.
- **Accounts:** removing the new fields (`projects`, `email`, `default`) returns to borca.12 behaviour for folder accounts; a `default` account without a folder then no longer exists, so its projects refuse to start (never a fallback).
- **Linear in the Tasks tab:** comes back as soon as `taskStore.enabled` is `false`. Nothing was deleted; Linear settings were never written.
- Herdr, the Herdr/wmux ping hooks, cswap, `~/.claude` and the repos are untouched throughout. Quitting Borca ends only sessions Borca itself started (borca-fallback.md).
- Rollback drill per machine before the wider rollout: start one disposable session, switch the bot to Herdr, confirm exit 8, close the disposable session, switch back.

## Rules for the bots (ready to send)

Send each bot its block at cutover, after its machine's config is in place. `<CLI>` is the path for that machine (table above).

**Ready-to-send text:** [borca-rollout-bot-rules.md](borca-rollout-bot-rules.md) has all twelve blocks fully expanded (shared core included, each bot's CLI path, `--as` id and token flags filled in; DR4BFHS uses `"C:/Users/User/AppData/Local/Programs/Orca/resources/bin/orca.cmd"`). Send from there; the blocks below are the template it was written from.

### Shared core (goes into every block below)

> **Borca sessions and tasks.** Register substantial work as a Borca task (`<CLI> borca-task start --as <you> --title … --key <you>-<yyyymmdd>-<slug> --desc-file … --json`) and reuse an existing task when there is one. Start Claude sessions with `<CLI> borca-task session start <task> --as <you> --cwd <existing folder> --role <role> --key <unique key> [--model opus|fable] [--prompt-file f] --json`. Prompts, notes and replies go in UTF-8 files. Drive sessions only with `session send` (it sends only when Claude is idle), `session wait --until idle-or-blocked`, `session read`, `session close`.
> **Exit codes.** 6 or 8: use Herdr as today (open the tab with herdr-app named `<task>-<you>-<slug>-<role>`, drive it with `hc … --if idle`, then `borca-task link`). **10: never Herdr** — the session may already exist; run the same start with the same `--key`, or `session list --task <task> --all`, or `session read`, and tell Ben if unsure. 11: the desktop's task store is unreachable; the message says whether anything was recorded or started; nothing was started on your machine, so retry later (Herdr only if the work cannot wait, with no numbered id, and link it later). 12: the session runs on another machine; run the command there. 7: not idle — wait and read, never force.
> **Trust prompt.** If a session shows `trust` ("Trust this folder?"), tell Ben and wait; never answer it, never send keys to it. Use `--trust-folder` only when Ben has told you to, and only with the exact folder you start in.
> **Accounts.** Borca picks your project's Claude account; never set CLAUDE_CONFIG_DIR yourself, never run cswap, never start a session for another project's task. An `account-refused` error (exit 5) means tell Ben.

### Fanqie, Xiaoyao, Zhangxin, Mayou, Lele, jinbaolai (DR4BFHS, project zhy)

> You run on DESKTOP-DR4BFHS. `<CLI>` = `"<Borca install dir>\resources\bin\orca.cmd"`; `--as fanqie|xiaoyao|zhangxin|mayou|lele|jinbaolai` (your own id). Your sessions run on the desktop only, in folders under `C:\Users\User\Documents\DL`, on the zhy Claude account. [shared core]

(Send each of the six bots the block with its own id. Mayou already runs in Borca since the pilot; the others switch when they are added to `sessions.bots`.)

### @zhy (mac-mini, project zhy, lead bot)

> You run on the mac-mini. `<CLI>` = `/Applications/Borca.app/Contents/Resources/bin/orca`; always `--as zhy --token-file ~/.borca/zhy.token`. You may create tasks for any zhy bot (`--owner <bot>`) and see every zhy task. Your own sessions run on the mac-mini in `~/Documents/zhy` or `~/Documents/DL`. You still only route game work: the game bot starts its own sessions on its own machine. A desktop bot's session answers exit 12 from the mac-mini: ask that bot, or read it with `session get`. [shared core]

### @zhy Vision (mac-mini, project zhy)

> You run on the mac-mini. `<CLI>` = `/Applications/Borca.app/Contents/Resources/bin/orca`; always `--as vision --token-file ~/.borca/vision.token`. Your sessions run on the mac-mini in `~/Documents/DL/cloud_poker_ai-majsoul-*` or `~/Documents/zhy`, on the zhy Claude account. [shared core]

### @Duricor (MacBook, project Duricor)

> You run on the MacBook. `<CLI>` = `/Applications/Borca.app/Contents/Resources/bin/orca`; always `--as duricor --token-file ~/.borca/duricor.token`. Your sessions run on the MacBook in `~/Documents/duricor*` folders, on Ben's personal Claude account (the default login, tanciyoung99@gmail.com). If Borca says the default login is signed in to another account, tell Ben; never switch it. Never touch Ben's VS Code Claude sessions. [shared core]

### @Ditlo (MacBook, project Ditlo)

> You run on the MacBook. `<CLI>` = `/Applications/Borca.app/Contents/Resources/bin/orca`; always `--as ditlo --token-file ~/.borca/ditlo.token`. Your sessions run on the MacBook in `~/Documents/ditlo*` folders, on Ben's personal Claude account (the default login). If Borca says the default login is signed in to another account, tell Ben; never switch it. Never touch Ben's VS Code Claude sessions. [shared core]

### @Whippets (MacBook, project Whippets)

> You run on the MacBook. `<CLI>` = `/Applications/Borca.app/Contents/Resources/bin/orca`; always `--as whippets --token-file ~/.borca/whippets.token`. Your sessions run on the MacBook in `~/Documents/whippets*` folders, on Ben's personal Claude account (the default login). If Borca says the default login is signed in to another account, tell Ben; never switch it. Never touch Ben's VS Code Claude sessions. [shared core]

### @Paratant (MacBook, project Paratant)

> You run on the MacBook. `<CLI>` = `/Applications/Borca.app/Contents/Resources/bin/orca`; always `--as paratant --token-file ~/.borca/paratant.token`. Your sessions run on the MacBook in `~/Documents/paratant*` folders, on Ben's personal Claude account (the default login). If Borca says the default login is signed in to another account, tell Ben; never switch it. Never touch Ben's VS Code Claude sessions. [shared core]

## Isolation

What the tests check (fixture data only):

- `borca-isolation.test.ts`: tasks in all four projects on a real central store, a real MacBook satellite, every bot token through the CLI. Each bot sees its own tasks (a lead bot its project); another project's or bot's id is not found; a foreign `--project` is refused; the MacBook mirror (memory, saved file, board) holds no zhy data; a zhy bot can start nothing there; Duricor cannot start in a Ditlo folder; the admin token is refused on a satellite.
- `borca-remote-store.test.ts`: a real central store and a real mac-mini satellite in one process, driven by the CLI over HTTP: ids, machine on the record, exit 11 and 12, the pending queue, a lost reservation reply, machine token scopes (MacBook token sees no zhy data, mac-mini cannot touch a desktop session, reports for other machines' sessions are ignored, machine tokens refused on bot routes and the other way round).
- `borca-session-accounts-launch.test.ts`: every rollout bot started through Orca's real `createTerminal` on win32 and darwin with the config blocks above; cross-account and cross-folder refusals; cswap-switched default login refused.

This is application-level separation (spec 4.2): processes of the same OS user can read each other's files and tokens.

## Code map

borca.14: `src/cli/borca-tasks/borca-admin-add-bot.ts` (`admin add-bot`), `src/shared/task-stages/task-store/task-store-roster.ts`, `src/shared/task-stages/task-stages-bot-avatar-core.ts`, `RemoteLiveBoard` publishing (`remote-live.ts`), tests `borca-satellite-board.test.ts`, `borca-add-bot-board.test.ts`, `borca-admin-add-bot.test.ts`.

Borca-only, new: `src/main/task-stages/remote/` (`central-machine-api.ts`, `remote-live.ts`, `central-client.ts`, `central-link.ts`, `satellite-session-store.ts`, `satellite-api-server.ts`, `satellite-controller.ts`), `src/main/task-stages/task-store/task-store-session-routes.ts`, `src/main/task-stages/sessions/` (`borca-session-account.ts`, `borca-session-trust.ts`, `borca-session-view.ts`, `borca-session-checks.ts`), `src/shared/task-stages/task-store/task-api-transport.ts`, `src/renderer/src/task-stages/` (`BorcaStoreSource.tsx`, `use-borca-task-providers.ts`, `bots-board-remote-fixtures.ts`).

Upstream files touched: `src/renderer/src/components/task-page/use-task-page-repo-selection.ts` (one hook call: no Linear source while the store is on). Upstream code used, not changed: `grantClaudeWorkspaceTrust` and `resolveLocalClaudeTrustConfigAsync` (Claude config trust), `isTooBroadToPreTrust`.

## Unverified

Built and tested on the Linux dev box only (unit tests, real HTTP servers in one process, Orca's real `createTerminal` with a faked PTY spawn, component fixtures, the phone page in headless Chrome against fixture data). **Not run** on DR4BFHS, the mac-mini or the MacBook, in the packaged app, over real Tailscale, or with a real Claude, Herdr or bot. In particular:

- Tailscale reachability of DR4BFHS:6791 from both Macs (Windows Firewall on the Tailscale interface) and the mac-mini Borca install.
- The trust prompt's screen text on macOS, and Claude's behaviour with a pre-trusted folder (`--trust-folder`) in a real account folder and in the default `~/.claude.json`.
- `oauthAccount.emailAddress` as the login marker after a cswap switch (cswap's exact behaviour was not inspected); the real mac-mini zhy folder.
- Orca's hook plugin and status rows for Claude started with the default login (no `CLAUDE_CONFIG_DIR`) on macOS.
- Live-state reports every 5 s and the 30 s offline threshold over a real network; long DR4BFHS outages (the pending queue has no size cap).
- The board mirror, machines strip and phone session rows in the real Electron app (checked as component fixtures and fixture data only).
