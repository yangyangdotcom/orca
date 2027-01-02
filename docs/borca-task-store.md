# Borca task store (Phase 2)

Phase 2 of the bot-centric board (spec `bot-centric-board-spec.md`, sections 1, 2.2, 3, 4, 5.1 and 6). Borca keeps its own tasks, so bots can stop creating Linear issues. **Sessions stay in Herdr**: Borca only records which Herdr tabs belong to a task and shows their live state from the Herdr data it already polls.

- Off by default. Until `taskStore.enabled` is `true`, nothing is created, no port is opened and every board looks exactly as before.
- When it is on, a project with no tasks in the store (or whose store cannot be read) still shows today's Herdr cards.
- One writer: the Borca app on the host (intended: DESKTOP-DR4BFHS). Bots write through its task API, never to the files.
- Nothing here talks to Linear. The Linear import reads an export file.

## Turn it on

In the active profile's `task-stages.json` (top-level `"enabled": true` is also required):

```json
"taskStore": { "enabled": true }
```

| Key                                  | Default | Meaning                                                                                                                                                                        |
| ------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `taskStore.enabled`                  | `false` | Open the store and show its tasks on the boards.                                                                                                                               |
| `taskStore.dir`                      | `null`  | Absolute folder for the store. Default `<profile>/borca-tasks`. Relative paths are ignored.                                                                                    |
| `taskStore.api.enabled`              | `true`  | Run the bots' task API while the store is on.                                                                                                                                  |
| `taskStore.api.port`                 | `6791`  | TCP port, 1024–65535. Separate from the phone board (6790).                                                                                                                    |
| `taskStore.api.tailscale`            | `false` | Also listen on this machine's Tailscale IPv4 (100.64.0.0/10), for bots on other machines. Loopback is always included.                                                         |
| `taskStore.satellites`               | `{}`    | Central store: machine → `{ "projects": [...] }` whose satellite Borca may use this store (docs/borca-rollout.md).                                                             |
| `taskStore.central`                  | `null`  | Satellite: `{ "url", "tokenFile", "pollSeconds" }` of the central store; this Borca then keeps no store of its own. Present but invalid: nothing runs (docs/borca-rollout.md). |
| `taskStore.prStatus.enabled`         | `true`  | Central store: ask this machine's `gh` for the status of the PRs linked on tasks (below, "PR status"). Ignored on a satellite.                                                 |
| `taskStore.prStatus.intervalSeconds` | `150`   | Seconds between rounds, clamped to 60–3600; anything that is not a number gives 150.                                                                                           |

Changes apply on the next config reload (within `pollSeconds`). Borca starts the store a few seconds after launch when `task-stages.json` mentions `"taskStore"`, even if the Workspace board is never opened. The log shows `task-store: open at …` and `task-store: task API listening on http://127.0.0.1:6791`.

If Tailscale is requested but absent, the API listens on 127.0.0.1 only and logs `Tailscale listener skipped`. `0.0.0.0`, LAN addresses and host names are never used.

## Files

Packaged Borca on Windows: `%APPDATA%\borca\profiles\<profile>\borca-tasks\`; macOS: `~/Library/Application Support/borca/profiles/<profile>/borca-tasks/`.

```text
borca-tasks/
  host.json                  schema version, last open time
  api.json                   {"url": "http://127.0.0.1:6791", "urls": [...], "pid": …} while the API listens
  pr-status.json             last known PR status (central store; "PR status" below)
  tokens/
    admin.token              Ben: every project, accepted on 127.0.0.1 only
    bots/<bot id>.token      one per registered bot
  projects/
    zhy/ duricor/ ditlo/ whippets/
      registry.json          the project and its bots (seeded once from the Bots registry, then Ben's to edit)
      tasks.json             snapshot: counter, idempotency keys, import keys, tasks
      events.jsonl           append-only history, one JSON event per line
      backups/tasks-YYYYMMDD.json   one copy per day, newest 7 kept
```

- Plain JSON (UTF-8), readable without Borca. Times are ISO 8601 UTC strings.
- **Writes:** each project has its own write queue. A change appends its event to `events.jsonl` (flushed to disk) and then replaces `tasks.json` through a temp file and rename. A crash leaves the old or the new `tasks.json`, never a half-written one. On the next start, events newer than `tasks.json` (`seq > lastEventSeq`) are replayed. A torn last line in `events.jsonl` is ignored; an unreadable line in the middle keeps the project offline.
- **Unreadable project:** a project whose `registry.json`, `tasks.json` or `events.jsonl` cannot be read is marked unavailable. Its API calls answer `503 unavailable`, its board falls back to Herdr cards, and Borca never overwrites its files. The other projects keep working.
- Files are created with mode 0600 and folders 0700 (Unix). Nothing is written outside this folder.

### registry.json

```json
{
  "schemaVersion": 1,
  "project": { "id": "zhy", "name": "zhy", "prefix": "ZHY", "leadBot": "zhy" },
  "bots": [
    {
      "id": "mayou",
      "name": "@zhy Mayou",
      "spaces": [{ "machine": "desktop", "space": "mayou" }],
      "herdrPrefix": "mayou"
    }
  ]
}
```

Seeded from the Bots view registry (`docs/borca-bots-view.md`: defaults plus `task-stages.json` `bots`) the first time the project opens. After that the file is authoritative for tokens and link checks. Prefixes: zhy `ZHY`, duricor `DUR`, ditlo `DIT`, whippets `WHI`; a configured project may set its own (`bots.projects[].prefix`, else the first three letters of its id). Lead bots: `zhy`, `duricor`, `ditlo`, `whippets`; a configured project may set `bots.projects[].leadBot`, else its first bot leads.

Optional per bot since borca.14: `avatar` (`initials`, `color`, `image`, validated exactly like `bots.list[].avatar` in docs/borca-bots-view.md; an invalid field is dropped) and `grokBotId` (the Grok Bot UUID when `id` is a slug; metadata).

**Changes apply without a restart** (since borca.14). On every config reload (within `pollSeconds`) Borca re-reads each `registry.json` whose modification time changed and loads any new `projects/<id>/` folder that has a valid `registry.json`, then writes any missing bot token. A registry that became unreadable, or that changes the project's id prefix, is refused (logged) and the one in memory is kept. The easiest way to add a bot or a project is `orca borca-task admin add-bot` (below).

### Task

| Field                                | Meaning                                                                                                                      |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `id`                                 | `ZHY-241`: project prefix + number. Imported tasks keep their Linear key.                                                    |
| `project`, `ownerBot`                | The project and the bot whose lane shows it.                                                                                 |
| `unassigned`                         | Imported without a known bot: shown in the lead bot's lane, marked "unassigned", until someone sets `ownerBot`.              |
| `title`, `description`               | Title (≤ 300 chars, one line) and description (≤ 50 000 chars).                                                              |
| `state`                              | `open`, `done` or `cancelled`.                                                                                               |
| `stage`                              | `plan`, `build`, `review` or `needs-you` (for open tasks).                                                                   |
| `pinned`                             | Never hidden by "hide finished".                                                                                             |
| `needsYou`                           | `{ question, raisedAt, by }` or null. Shown as **Needs you** until cleared. Closing clears it.                               |
| `notes`                              | `[{ at, by, text }]`, appended with a timestamp.                                                                             |
| `prs`                                | `[{ url, addedAt, by }]`, http(s) URLs, at most 50.                                                                          |
| `aliases`                            | Other keys that find this task (an old Linear key that is not the id).                                                       |
| `links`                              | Herdr tabs: `{ backend: "herdr", machine, space, terminal, tab, role, linkedAt, by }`.                                       |
| `sessions`                           | Borca-managed Claude sessions (Phase 3, docs/borca-terminals-pilot.md); absent = none.                                       |
| `createdAt`, `updatedAt`, `closedAt` | ISO times.                                                                                                                   |
| `closingSummary`                     | Set by close/cancel.                                                                                                         |
| `revision`                           | Starts at 1, +1 on every change. `ifRevision` refuses a stale write.                                                         |
| `import`                             | For imported tasks: `{ source: "linear", workspace, issueId, key, url, linearState, importedAt, importedRevision, labels }`. |

Counter: `tasks.json` `nextNumber` only grows. Closing, cancelling or an import never frees a number, and a number already used (for example by an imported key) is skipped.

### Event (one line of events.jsonl)

```json
{"seq":7,"at":"2027-01-02T03:04:05.000Z","actor":"bot:mayou","project":"zhy","task":"ZHY-241","type":"updated","revision":3,"detail":{"stage":"review","note":"ready for review"},"after":{…the whole task…},"nextNumber":242}
```

Types: `created`, `updated`, `closed`, `cancelled`, `reopened`, `linked`, `unlinked`, `imported`, `import-updated`, and for Borca-managed sessions `session-started`, `session-updated`, `session-closed` (actor `borca` for Borca's own changes). `after` is the whole task after the change, which is what replay uses. Actors: `bot:<id>`, `admin` (Ben), `import:linear`.

## Tokens and scopes

On first start Borca creates `tokens/admin.token` and one `tokens/bots/<bot id>.token` per registered bot (256 random bits, mode 0600). The store keeps only their SHA-256 digests in memory for the lookup.

| Token                | Can do                                                                                                                                                                           |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a bot (`mayou`)      | Its own project only. Sees and changes the tasks it owns. Creates tasks for itself. Links tabs of its own Herdr spaces. Can hand one of its tasks to another bot of the project. |
| the lead bot (`zhy`) | Every task of its project; creates tasks for any bot of the project; links tabs of any space of the project.                                                                     |
| `admin` (Ben)        | Every project; the Linear import. Accepted only from 127.0.0.1.                                                                                                                  |

- Another project's task id, an unknown id and another bot's task all answer **404 not-found**, with no detail.
- `--project` other than the token's project on create is refused (403).
- `X-Borca-As` (sent by the CLI from `--as`) must match the token's bot, so a bot cannot use another bot's token by mistake.
- Requests that carry an `Origin` header (browsers) are refused, so a web page cannot drive the API.
- **Rotate a token:** delete its file; a new one is written on the next config reload (within `pollSeconds`). Revoke by deleting and restarting Borca.
- For a bot on another machine (mac-mini, MacBook): turn on `taskStore.api.tailscale`, copy that bot's token file to the machine (outside any repo), and pass `--url http://<desktop Tailscale IP>:6791 --token-file <path>`. Since Phase 4 the Borca on that machine can also be a **satellite** of this store (`taskStore.central` there, `taskStore.satellites` here, one machine token per satellite in `tokens/machines/`): its local API forwards task commands here with the bot's token and runs the bot's sessions locally. See docs/borca-rollout.md.

This is application-level separation. Processes of the same OS user can read the token files; separate OS accounts would be needed for a hard boundary.

## For bots: the CLI

The command is the bundled Orca CLI with the `borca-task` subcommand. It needs no Orca runtime, only the task API:

- Windows (Borca installed): `"<Borca install dir>\resources\bin\orca.cmd" borca-task …`
- macOS: `/Applications/Borca.app/Contents/Resources/bin/orca borca-task …`
- From this repo (development): `node out/cli/index.js borca-task …` after `pnpm run build:cli`.

It finds the store folder of the active profile (`%APPDATA%\borca\profiles\<active>\borca-tasks`), reads the API address from `api.json` and the token from `tokens/bots/<--as>.token`. Overrides, in order of precedence:

| What         | Flag                  | Environment                                                         | Default                                                            |
| ------------ | --------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------ |
| identity     | `--as <bot>`          | `BORCA_BOT`                                                         | required                                                           |
| token        | `--token-file <path>` | `BORCA_TASK_TOKEN_FILE`, then `BORCA_TASK_TOKEN` (the token itself) | `<store>/tokens/bots/<bot>.token` (`admin.token` for `--as admin`) |
| API address  | `--url <url>`         | `BORCA_TASK_URL`                                                    | `<store>/api.json`, else `http://127.0.0.1:6791`                   |
| store folder | `--store-dir <dir>`   | `BORCA_TASKS_DIR`                                                   | the active profile's `borca-tasks`                                 |

Text that may hold quotes, newlines or Chinese goes in UTF-8 files: `--desc-file`, `--note-file`, `--needs-you-file`, `--summary-file`, `--title-file`, `--text-file`. `-` reads stdin. A BOM is stripped. Every command takes `--json`.

```sh
# Register a task (idempotent: the same --key returns the same task)
orca borca-task start --as mayou --title "Align brade results" --key mayou-20270101-brade --desc-file ./brief.md --json
# → {"id":"ZHY-241","project":"zhy","ownerBot":"mayou","state":"open","stage":"plan","revision":1,…,"created":true}

orca borca-task get ZHY-241 --as mayou --json
orca borca-task list --as mayou --state open --json              # open | done | cancelled | all
orca borca-task list --as zhy --search ZHY-81 --state all        # lead bot: whole project; search finds old keys

orca borca-task update ZHY-241 --as mayou --stage review --note-file ./note.md --if-revision 3
orca borca-task update ZHY-241 --as mayou --pr https://github.com/org/repo/pull/12
orca borca-task needs-you ZHY-241 --as mayou --text-file ./question.md
orca borca-task update ZHY-241 --as mayou --clear-needs-you
orca borca-task update ZHY-241 --as mayou --owner lele           # hand off (lead bot: any task)
orca borca-task update ZHY-241 --as mayou --pin                  # --unpin

orca borca-task link ZHY-241 --as mayou --machine desktop --space mayou --terminal t3w --tab mayou-brade-client --role client
orca borca-task unlink ZHY-241 --as mayou --terminal t3w

orca borca-task close ZHY-241 --as mayou --summary-file ./summary.md
orca borca-task cancel ZHY-241 --as mayou --summary-file ./reason.md
orca borca-task reopen ZHY-241 --as mayou
orca borca-task events ZHY-241 --as mayou                        # the task's timeline
orca borca-task whoami --as mayou
```

Text output is one line per task, for example `ZHY-241 [open/review] @mayou r4 Align brade results`. With `--json` the task object is printed as returned by the API. Errors go to stderr; with `--json` as `{"ok":false,"error":{"code":"revision-conflict","message":"…","exitCode":4}}`.

| Exit code | Meaning                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------- |
| 0         | OK                                                                                                            |
| 1         | Other error                                                                                                   |
| 2         | Invalid command, option or value (`invalid`, `too-large`)                                                     |
| 3         | Not found (also another project's or another bot's task)                                                      |
| 4         | Conflict: `revision-conflict` (read again and retry), `invalid-state` (e.g. already closed), `key-conflict`   |
| 5         | Auth: missing/unknown token, `--as` does not match the token, a refused `--project` or space                  |
| 6         | Borca unavailable: the API is not reachable (including a timeout), or the project's store cannot be read      |
| 7         | `session` commands: refused, Claude is not idle; nothing typed (docs/borca-terminals-pilot.md)                |
| 8         | `session` commands: this bot's new sessions use Herdr                                                         |
| 9         | `session wait`: timed out                                                                                     |
| 10        | `session start`/`send`/`close`: outcome unknown, it may have happened; **do not fall back to Herdr**          |
| 11        | Satellite only (docs/borca-rollout.md): the central store on DR4BFHS is unreachable from this machine's Borca |
| 12        | `session` commands: the session runs on another machine; run the command there (nothing was done)             |

**When exit 6 happens** the command recorded nothing and does not retry. For task commands exit 6 also covers a request that timed out or lost its connection (unchanged since Phase 2). Keep working in Herdr directly (`hc ls`, `hc read`, `herdr-app do tab.new`), name new tabs without inventing a numbered id (for example `mayou-brade-client`), and register/link them once Borca is back (`docs/borca-fallback.md`).

**Exit 10 is never a Herdr fallback.** It is used only by `session start`, `send` and `close`, when the request may have reached Borca but no usable answer came back (a timeout, a dropped or reset connection, an unreadable reply after a success status), and when a Borca terminal failed part-way through starting. Those commands give exit 6 only when no connection was made at all (connection refused, host not found) or Borca answered that nothing was started (sessions off, terminal backend unavailable before the start). What to do on exit 10 is in docs/borca-terminals-pilot.md, "Exit codes".

Closing or cancelling a task never closes its terminals. Linking only records a tab; Borca does not start, type into or close anything in Herdr.

Phase 3 adds `orca borca-task session …` for Claude sessions that Borca itself starts (docs/borca-terminals-pilot.md). The Ben-side buttons **+ New task**, **Mark done** and **Assign to bot** act through this store as admin.

## Adding a bot or a project (one step)

Since borca.14 a new bot, and its project when it is new, needs **no code change**: one command on the machine that holds the central store (DR4BFHS), then paste the printed `task-stages.json` snippets on the machines that need them. Borca does not have to be stopped and does not have to be restarted.

```sh
orca borca-task admin add-bot --bot <id> --name <name> --project <project> --prefix <ABC> \
  --machine <machine> --account <claude account> [--grokbot-id <uuid>] [--avatar <png|icon|none>] \
  [--project-name <name>] [--roots <dir>]... [--initials <AB>] [--color <#rrggbb>] \
  [--space <machine/space>]... [--herdr-prefix <p>] [--lead] [--models opus,fable] \
  [--central-machine desktop] [--token-file <path on the bot's machine>] [--token-dir <dir>] \
  [--config <DR4BFHS task-stages.json>] [--store-dir <dir> | --data-dir <dir>] [--json]
```

What it does (it talks to no API and needs no token; whoever can write the store folder is Ben):

1. Validates everything first and writes nothing on a refusal: safe ids (`--bot` letters, digits, `_ . -`; `--project` letters, digits, `_ -`), a `--prefix` of 2–10 upper-case letters or digits that no other project uses (the store's projects, the four default projects, and `bots.projects[].prefix` in the profile's `task-stages.json`), a bot id no other project has (store, seeded bots, config), a machine name, a `claudeAccounts` key, a Grok Bot UUID, absolute `--roots`.
2. Mints `tokens/bots/<bot>.token` when it is missing (256 random bits, mode 0600; an existing valid token is kept). The token is never printed; its path is.
3. Writes `projects/<project>/registry.json` atomically: for a new project with `--prefix`, the project name (`--project-name`, else the bot name without `@`) and the new bot as lead; for an existing project, the bot is added (or updated in place on a re-run; `--lead` makes it the lead bot). A different `--prefix` for an existing project is refused (ids never change prefix).
4. The bot's avatar goes into its registry entry: `--initials` (else derived from the name) on `--color` (else a palette colour **no other bot shows**, in any project, pinned so it never moves), or `--avatar`: a PNG file (PNG signature checked, at most 1024×1024 and about 96 KB, stored as a `data:image/png;base64` URI), a bundled icon name, or `none`.
5. Prints, for the central machine, the satellite's new project list (`taskStore.satellites.<machine>.projects`, read from DR4BFHS's `task-stages.json` when it is at `<store>/../task-stages.json` or given with `--config`), and for the bot's machine the session policy (`sessions.bots`, `sessions.projects.<project>` with `--roots`, the account and models) and the account's project list. When the bot runs on the central machine there is one snippet. `--json` prints the same as data.

What Borca then does on its next config reload (within `pollSeconds`, no restart):

- The store loads the new project folder (or re-reads the changed registry) and accepts the bot's token; `orca borca-task start --as <bot>` works at once on DR4BFHS.
- Both boards (desktop and phone, on DR4BFHS and on satellites mirroring the project) get the project button, the bot's lane and its avatar from the registry (docs/borca-bots-view.md, "Projects and bots from the store"). No `bots` entry is needed in any `task-stages.json`.
- The satellite can mirror the project and the bot can start sessions on its machine once the printed snippets are merged there (that is per-machine policy, kept explicit on purpose). Copy the token file to the path in the output (`--token-file`, default `~/.borca/<bot>.token`) on that machine.

Exit codes: 0 done, 2 invalid option (nothing written), 4 conflict (prefix or bot id already used, a `--token-dir` copy that holds another token), 5 the folder is a satellite's (it mirrors the central store; run it on DR4BFHS). Example with real values: Paratant in docs/borca-rollout.md, "Adding a bot".

Projects and bots can still be added through `task-stages.json` `bots` alone (with `bots.projects[].prefix`): the store seeds the registry from it the first time, and mints the tokens, also without a restart.

## For bots: the HTTP API

Base URL `http://127.0.0.1:6791` (and `http://<Tailscale IPv4>:6791` with `api.tailscale`). JSON in and out (`Content-Type: application/json`, UTF-8, at most 1 MiB; the import 32 MiB).

Every request: `Authorization: Bearer <contents of the token file>`. Optional `X-Borca-As: <bot id>` must match the token. No `Origin` header.

| Method and path                           | Body                                                                                                                 | Answer                                                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `GET /v1/whoami`                          | —                                                                                                                    | `{ok, identity:{kind, bot, project, lead}}`                           |
| `GET /v1/tasks?state=&owner=&q=&project=` | — (`state`: open (default), done, cancelled, all; `project`: admin only)                                             | `{ok, tasks:[…]}`                                                     |
| `POST /v1/tasks`                          | `{key, title, description?, ownerBot?, stage?, pinned?, project?}`                                                   | 201 `{ok, created:true, task}`; 200 `{created:false}` for a known key |
| `GET /v1/tasks/<id>`                      | — (`<id>` may be an alias such as an old Linear key)                                                                 | `{ok, task}`                                                          |
| `PATCH /v1/tasks/<id>`                    | any of `{ifRevision, title, description, stage, note, addPrs, removePrs, needsYou, clearNeedsYou, ownerBot, pinned}` | `{ok, task}`                                                          |
| `POST /v1/tasks/<id>/close`               | `{summary?, ifRevision?}`                                                                                            | `{ok, task}` (state `done`)                                           |
| `POST /v1/tasks/<id>/cancel`              | `{summary?, ifRevision?}`                                                                                            | `{ok, task}` (state `cancelled`)                                      |
| `POST /v1/tasks/<id>/reopen`              | `{ifRevision?}`                                                                                                      | `{ok, task}`                                                          |
| `POST /v1/tasks/<id>/links`               | `{machine, space, terminal, tab?, role?, ifRevision?}` (`terminal` may be `desktop/t3w`)                             | `{ok, task}`                                                          |
| `POST /v1/tasks/<id>/unlink`              | `{terminal, machine?, ifRevision?}`                                                                                  | `{ok, task}`                                                          |
| `GET /v1/tasks/<id>/events`               | —                                                                                                                    | `{ok, events:[…]}`                                                    |
| `POST /v1/import[?dryRun=1]`              | `{export:<export file>, dryRun?}` (admin only)                                                                       | `{ok, report}`                                                        |

Unknown fields are refused (`400 invalid`), so a typo never silently does nothing. An update that changes nothing returns the task without a new revision. Notes and PR links may be added to a closed task; every other change needs it open (`409 invalid-state`).

Example:

```http
POST /v1/tasks HTTP/1.1
Host: 127.0.0.1:6791
Authorization: Bearer 3q2-…(43 characters)
X-Borca-As: mayou
Content-Type: application/json; charset=utf-8

{"key":"mayou-20270101-brade","title":"Align brade results","description":"对齐 brade 结果"}
```

```http
HTTP/1.1 201 Created
Content-Type: application/json; charset=utf-8

{"ok":true,"created":true,"task":{"id":"ZHY-241","project":"zhy","ownerBot":"mayou","unassigned":false,"title":"Align brade results","description":"对齐 brade 结果","state":"open","stage":"plan","pinned":false,"needsYou":null,"notes":[],"prs":[],"aliases":[],"links":[],"createdAt":"2027-01-02T03:04:05.000Z","updatedAt":"2027-01-02T03:04:05.000Z","closedAt":null,"closingSummary":null,"createdBy":"bot:mayou","revision":1,"import":null}}
```

Errors: `{"ok":false,"error":{"code":"…","message":"…"}}` (`revision-conflict` also carries the current `revision`).

| HTTP | code                | When                                                                                                                                                                 |
| ---- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400  | `invalid`           | Bad JSON, unknown field, bad value, missing key or title, not `application/json`                                                                                     |
| 401  | `unauthorized`      | Missing or unknown token; admin token from a non-loopback address                                                                                                    |
| 403  | `forbidden`         | `X-Borca-As` mismatch, `Origin` present, another `--project`, a space of another bot or project, creating for another bot (non-lead), import without the admin token |
| 404  | `not-found`         | Unknown route; unknown id; another project's or another bot's task                                                                                                   |
| 409  | `revision-conflict` | `ifRevision` is not the current revision                                                                                                                             |
| 409  | `invalid-state`     | Closing a closed task, reopening an open one, changing a closed task, moving a tab off a task the caller cannot see                                                  |
| 409  | `key-conflict`      | The idempotency key was used by a task the caller cannot see                                                                                                         |
| 413  | `too-large`         | Body or a field over its limit                                                                                                                                       |
| 503  | `unavailable`       | The project's store cannot be read or written                                                                                                                        |
| 500  | `outcome-unknown`   | Sessions only: a Borca terminal failed part-way through starting and may still exist (docs/borca-terminals-pilot.md)                                                 |

## Board

With the store on, each project that has at least one task in the store (open or in History) takes its board from the store. Other projects, and every project while the store is off, empty or unavailable, show exactly today's Herdr cards.

**Desktop Bots view** (`docs/borca-bots-view.md`):

- An open store task is a card in its owner bot's lane (the lead bot's lane if that bot is not on the board, marked **unassigned** for imported tasks without a bot). The card header shows the task id and title, a Borca badge, the stage, and the needs-you question.
- Its tabs are the Herdr tabs it is linked to, with their live state from the Herdr poll. A tab matches a link by machine + terminal id, or by machine + space + tab name. A Herdr card of that project whose task name starts with the task id or an alias (`ZHY-81-longyan01-rules`) joins the task as a whole, so tabs not renamed since Linear keep working. Matching is limited to the spaces of that project's bots.
- Tabs a store task took leave their Herdr card. Herdr cards with no store task stay in their lane as before.
- Expanding the card shows the description, last note, PR links and the usual tab list: last output, Jump, reply and permission answers work as on Herdr cards. "+ Linear issue" is not offered on a store card.
- Needs you: a question on the task, the Needs-you stage, or a permission/stall flag on one of its tabs.
- Hide finished and idle: **open store tasks are never hidden**, with or without tabs. Most imported Linear backlog has no tab and an old update time and would otherwise vanish at once. A lane shows its current task as a full card and the rest as compact rows. Finished (done or cancelled) tasks are in History. Herdr cards keep their own hide rule.
- A Herdr card that gives some of its tabs to a store task keeps the rest; its permission or stall flag is dropped when no remaining tab still has that state, so Ben is not asked twice.
- **Live | History** switch beside the project filter (single project only). History lists done and cancelled tasks of that project, newest first, with id, old Linear key, bot, closed date, outcome, summary and PRs. The search box matches id, old key, title, summary and bot.

**Desktop Stages view** (the project board): open store tasks join the column of their stage (Plan, Build, Review, Needs you; the same stage → column mapping as Herdr cards, `stageIds`). Cards are mounted by the same Borca hook that already places Herdr-only cards in the lanes (`use-herdr-lane-cards.tsx`), so no upstream board code changed.

- A store task with a linked tab or a question for Ben is a full card; one with neither is a compact row (click to open). Tabs a store task took leave their Herdr card, so a task never shows twice.
- Store cards are not draggable and write no Orca status: the stage comes from the store (bots set it).
- With the store off, empty or unreadable, the lanes get exactly the Herdr-only cards as before.
- Herdr tasks that Orca matched to one of its own worktrees are upstream worktree cards in the Stages view. Since Phase 3, when a store task links **all** Herdr tabs of such a card, the worktree card is removed from the Stages view and its tabs show on the store card (docs/borca-terminals-pilot.md, "Desktop buttons"). A worktree card that still holds another tab stays.

**PR status**: a store card's PR links show the PR's state, for example `PR #11 · merged`, `PR #11 · open · CI failing` or `PR #12 · draft`, coloured by state (merged purple, open green, CI failing red, CI running amber, draft gray, closed muted red). The Overview's active cards (docs/borca-bots-view.md, "Overview"), the expanded desktop card and the phone show them; each chip links to the PR. Without a status the chip shows just `#11`, and hovering it says why: not a GitHub pull request link, gh not installed or not logged in on the central store machine, gh cannot see the repo, not known yet, or a passing error (retried). See "PR status" below.

**Phone Bots view**: the same cards (id, title, stage, bot lane, linked tabs with live state, needs-you question) and a History list per project with the same search, fetched read-only from `GET /api/history?project=<id>&q=<text>`. The phone board stays read-only: it has no write route, and the task API is a separate listener.

## PR status

The central (or standalone) store asks the `gh` CLI of its own machine about the PRs linked on tasks. Satellites never run gh: they get the statuses in their mirror (docs/borca-rollout.md).

- **What:** every PR of an open task, and of a task closed in the last 7 days, in every readable project. Only `https://github.com/<owner>/<repo>/pull/<n>` links are asked about; other links show `#n` with "not a GitHub pull request link" and never run gh.
- **How:** `gh pr view <url> --json number,state,isDraft,mergedAt,reviewDecision,statusCheckRollup`, without a shell, with gh as it is installed and logged in (Borca reads, stores and passes no GitHub token and changes nothing in gh's config), read-only, 20 s timeout, at most 3 at a time. Every 150 s by default (`taskStore.prStatus.intervalSeconds`); the first round runs 10 s after the store opens. Rounds never overlap.
- **Read as:** state merged, closed, draft or open; CI from the checks and commit statuses: failing (any failure, timeout, cancel, action required), else running (anything not finished), else passing, or none; review approved, changes requested, review required.
- **Errors and backoff:** a PR gh cannot see (404/403) shows "gh cannot see this repo"; a timeout or other failure keeps the last known status (or shows "will retry"). A PR that failed is asked again after 2, 4, 8 … rounds, at most every 30 min; a success resets it. gh not installed or not logged in stops every call on that machine: one probe is tried with the same backoff until gh answers again. The log says so once (`task-store: PR status off: gh is not installed …`, `… PR status on again: gh answers`), never per poll.
- **Cache:** `pr-status.json` in the store folder (`{schemaVersion, savedAt, statuses}`, mode 0600), written only when a status changes and read at start, so the board shows the last known status right after a restart. Statuses of PRs no longer linked are dropped. Delete it any time.
- **Off:** `"prStatus": { "enabled": false }` inside `taskStore`: no gh call, and the boards show `#n` chips as before.

## Linear import (read-only)

Nothing calls Linear. Whoever exports writes one JSON file per project, then Ben imports it.

### Export file format

```json
{
  "format": "borca-linear-export",
  "version": 1,
  "project": "zhy",
  "workspace": { "id": "<Linear workspace id>", "name": "…" },
  "exportedAt": "2027-01-02T00:00:00Z",
  "gaps": ["archived issues before … were not returned"],
  "issues": [
    {
      "id": "<Linear issue id>",
      "identifier": "ZHY-81",
      "title": "…",
      "description": "…",
      "state": { "name": "In Review", "type": "started" },
      "labels": [{ "name": "mayou" }],
      "createdAt": "…",
      "updatedAt": "…",
      "completedAt": null,
      "canceledAt": null,
      "url": "https://linear.app/…",
      "project": { "name": "…" },
      "comments": [{ "body": "…", "createdAt": "…", "user": { "name": "…" } }],
      "attachments": [{ "url": "https://github.com/org/repo/pull/12" }],
      "bot": "mayou"
    }
  ]
}
```

- `workspace` may be a string. `issues`, `labels`, `comments` and `attachments` may be plain lists or GraphQL connections (`{ "nodes": [...] }`). `state` may be a plain name. `bot` is optional (the exporter's own assignment).
- Required per issue: `id`, `identifier` (a key like `ZHY-81`), `title`. Bad issues are listed in the report and skipped; the rest import.

### Rules

- **State:** Linear type `backlog`, `unstarted`, `triage`, `started` → open task; `completed` → done; `canceled` → cancelled (History). Without a type, the state name decides. Stage of an open task: name containing "review" → review; `started`/"progress" → build; else plan.
- **Id:** the Linear key stays the id when it has the project's prefix and is free. Otherwise (another prefix, or the id is already taken) the task gets the next number and the Linear key becomes an alias, listed as "renamed" in the report.
- **Counter:** one above the highest imported number with the project's prefix, closed issues included, and never lower than before.
- **Idempotent** by workspace + issue id (`tasks.json` `imports`). A second run updates a task that nobody changed in Borca since the last import, leaves identical ones alone, and skips (reports) tasks changed in Borca.
- **Owner bot**, first match: the issue's `bot`; `herdr.workItemLinks` (key → Herdr task → space → bot); a current Herdr tab named `<key>-…`; a label equal to a bot id, name, `herdrPrefix` or space name; a title starting `<bot>:`, `[bot]` or `bot -`; a **game name** in the title, then in the Linear project name. Otherwise, in a project with a single bot (Ditlo, Whippets), that bot; else the lead bot, marked **unassigned**.
- **Game names** (`src/shared/task-stages/task-store/task-store-bot-aliases.ts`, or `aliases` per bot in `registry.json`), matched only against the registered bots of the project being imported. An alias of a bot that is not registered matches nothing; no bot is invented.

  | Project | Names                                                        | Bot                                        |
  | ------- | ------------------------------------------------------------ | ------------------------------------------ |
  | zhy     | 番茄, 貴州番茄, 贵州番茄, 贵州捉鸡, 貴州捉鸡                 | fanqie                                     |
  | zhy     | 逍遥, 逍遥龙岩                                               | xiaoyao                                    |
  | zhy     | 掌心                                                         | zhangxin                                   |
  | zhy     | 麻友圈                                                       | mayou                                      |
  | zhy     | 乐乐                                                         | lele                                       |
  | zhy     | 金宝来                                                       | jinbaolai                                  |
  | zhy     | 雀魂, DL Vision, majsoul                                     | vision                                     |
  | zhy     | MS 雀姬, PAS PokerAssistorService, PokerAssistorService, PAS | zhy (PokerAssistorService belongs to @zhy) |
  | duricor | WPT                                                          | @Duricor WPT & 5G                          |
  | duricor | EMC                                                          | @Duricor EMC Tool                          |

  Latin names match as whole words, case-insensitive (`PAS` does not match `PASSWORD`); Chinese names as substrings. Spacing inside a name is ignored.
  **Several bots in one title: the first one mentioned wins** (`番茄 fix, then port to 逍遥` → fanqie). Two different bots starting at the same position (one name inside another) is ambiguous: no owner from that text, and the Linear project name is tried next.

- Re-import keeps manual work: a task whose owner was set in Borca is never reassigned, and any task changed in Borca since the last import is skipped. An untouched task imported as unassigned gets its owner on the next import if a rule now matches.
- Kept: title, description, created/closed times, Linear state name, labels, URL, the 3 newest comments as notes (`by: linear:<name>`), GitHub PR attachments as PR links.

### Run it

```sh
# Counts only, Borca not needed, nothing written anywhere:
orca borca-task import --file /path/zhy.json --dry-run --offline   # without registry.json: the default bots and game names, no Herdr tabs/links
# Counts against the live store (Borca running, admin token, 127.0.0.1):
orca borca-task import --file /path/zhy.json --dry-run --as admin
# The import:
orca borca-task import --file /path/zhy.json --as admin --json
```

The report: `total, open, done, cancelled, unassigned, highestKey, nextNumber, create, update, unchanged, skipped, renamed, byBot, invalid, gaps` plus one item per issue.

Cutover order per project (spec 5.2): dry run → review unassigned → pause the project's bots → import → switch the bots' rule to `orca borca-task start` → confirm. Import **before** bots create store tasks in that project, so new numbers start above the Linear keys.

## Zero lock-in

- The store is one folder in Borca's profile. It writes nothing to `~/.claude`, cswap, Herdr, repos or Linear, and adds no hooks.
- Turn it off with `"taskStore": { "enabled": false }`: the API closes, `api.json` is removed, and the boards show Herdr cards again. The folder stays for later or can be deleted.
- Export: the files are the export (copy `projects/<project>/`).

## Code map

Borca-only:

- `src/shared/task-stages/task-store/`: `task-store-types.ts` (schema, error codes, limits), `task-store-registry.ts` (ids, prefixes, registries), `task-store-input.ts` (request validation), `task-store-mutations.ts` and `task-store-links.ts` (pure changes and scopes), `task-store-linear-export.ts` (export file parsing), `task-store-bot-aliases.ts` (game names), `task-store-linear-import.ts` (plan, dry run, apply), `task-store-board.ts` (board data, tab matching, history search).
- `src/main/task-stages/task-store/`: `task-store.ts` (the store), `task-store-files.ts` (atomic writes, event log, backups), `task-store-tokens.ts`, `task-store-api-server.ts`, `task-store-controller.ts` (follows config), `task-store-config.ts`, `task-store-sync.ts`, `task-store-pr-poller.ts` (PR status rounds, backoff, cache) and `task-store-pr-status-gh.ts` (runs and reads gh).
- PR status types, chip labels and validators: `src/shared/task-stages/task-store/task-store-pr-status.ts`; the mirror carries it (`central-machine-api.ts`, `central-link.ts`).
- `src/cli/borca-tasks/`: `borca-task-cli.ts`, `borca-task-client.ts`, `borca-task-format.ts`, `borca-task-offline-import.ts`, `borca-admin-add-bot.ts` (`admin add-bot`).
- `src/shared/task-stages/task-store/task-store-roster.ts`: store-only projects and bots joining the board's bots; `TaskStore.refreshRegistries` in `task-store.ts` (registry changes without a restart).
- Board: `src/renderer/src/task-stages/` (`store-board-cards.ts` incl. `stagesViewCards`, `use-herdr-lane-cards.tsx` + `StageLaneCardList.tsx` for the Stages view, `BotTaskRow.tsx`, the `TaskStageLaneCards` fixtures, `TaskStageBotsBoard.tsx` with the Live | History switch, `BorcaTaskHistory.tsx`, `BorcaTaskCardInfo.tsx`, store details in `HerdrTaskCard.tsx`, `storeTask`/`laneBot` on `task-stage-card-model.ts`, the `zhyTaskStore*` fixtures) and `src/main/task-stages/web-board/` (`web-board-store.ts`, `web-board-client-history.ts`, `/api/history` in `web-board-server.ts`, store cards in `web-board-model.ts` and `web-board-client.ts`).
- Wiring in Borca files: `task-stages-config.ts` (`taskStore`), `task-stages-ipc.ts` (controller and snapshot merge), `task-stages-web-board-startup.ts` (start at launch), `src/shared/task-stages/task-stages-types.ts` (`snapshot.taskStore`), `task-stages-bot-board.ts` (`laneBot`).

Upstream hook-in: `src/cli/index.ts`, a few lines dispatching `orca borca-task` before the general CLI loads.

## Not verified

- Not run on DESKTOP-DR4BFHS, in the packaged app, or with real bots. Tested with unit tests, fixtures and local HTTP on a Linux dev box. The desktop Bots view was checked as a component fixture (`TaskStageBotsBoard:zhyTaskStore`, `:zhyTaskStoreHistory`); the phone page in headless Chrome at 390 px against a fake snapshot on 127.0.0.1 (store card, History, search by old key).
- The Stages view was checked in a component fixture with stand-in lanes carrying the upstream lane's data attributes (`TaskStageLaneCards:stagesWithTaskStore`, `:stagesEmptyStoreFallback`), not on the real Workspace board.
- Not clicked through in the real Electron app: the Live | History switch, and Jump / reply / permission answers on a store card (they reuse the Herdr card's code paths unchanged).
- The Windows `orca.cmd` launcher path was not exercised with `borca-task`.
- No real Linear export was available while building the importer; it was built against fixtures in the format above.
