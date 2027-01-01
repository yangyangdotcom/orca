# Task-stage board (local customization)

Shows every task on the Workspace Board in one of five stages (Plan, Build, Review, Needs you, Done), moves cards automatically from session signals, puts a red flag on cards that need permission or have stalled, and shows a Build task's own checklist as a progress strip.

The feature is off unless `task-stages.json` exists in the Orca profile folder with `"enabled": true`. Without it the board behaves exactly as upstream.

**Before anything else: the board must exist in the profile.** Upstream freezes `workspaceBoardAvailable` on a profile's first load: profiles saved before the rollout keep the Workspace board, new profiles never get it (`new-profile-cohort-seeds.ts`). If Orca on the MacBook is a fresh install, its profile has no board, and this feature has nothing to draw on. Check that the rail shows the **Workspace board** button while the Workspaces list is open. If it is missing, Ben has to decide what to do; this patch does not change the rollout gate.

## 1. Zero-code stage setup (columns only)

Statuses are stored per Orca profile (`ui.workspaceStatuses`), not per repo. Open the Workspace Board, then **Board settings → Statuses**:

1. Rename **Todo** to **Plan** (id stays `todo`).
2. Rename **In progress** to **Build** (id stays `in-progress`).
3. Rename **In review** to **Review** (id stays `in-review`).
4. **Add status** and rename it **Needs you**. Move it left until it sits between Review and Done.
5. **Done** stays (id `completed`).

Renaming keeps a status id. A newly added status gets an id seeded from its default label (`Status 5` → `status-5`), not from the name you type later, so the Needs you column usually has id `status-5`. Either put that id in `stageIds["needs-you"]`, or leave the default `needs-you`: when a configured id does not exist, the board falls back to the status whose label is the stage name (`Plan`, `Build`, `Review`, `Needs you`, `Done`, case-insensitive). If neither is found, that stage is never written.

Cards in any other column (a status you added for something else) are never moved automatically.

## 2. Config file

`<userData>/profiles/<id>/task-stages.json` (`userData` is `%APPDATA%\orca` on Windows, `~/Library/Application Support/orca` on macOS; dev builds use their own profile). The file is re-read when it changes; no restart is needed.

```json
{
  "enabled": true,
  "stallMinutes": 10,
  "pollSeconds": 10,
  "stageIds": {
    "plan": "todo",
    "build": "in-progress",
    "review": "in-review",
    "needs-you": "needs-you",
    "done": "completed"
  },
  "dlRoot": "C:/Users/User/Documents/DL",
  "checklist": {
    "default": ".orca/steps.md",
    "patterns": [
      "{dlRoot}/{game}-dev-notes/steps-{task}.md",
      "{dlRoot}/{game}-dev-notes/steps-{stem}.md"
    ]
  },
  "decisions": { "patterns": ["{dlRoot}/{game}-dev-notes/decisions-for-ben.md"] },
  "roles": {
    "plan": ["-plan", "-planner"],
    "review": ["-review"],
    "build": ["-client", "-server", "-align", "-parity"]
  },
  "approvalPhrases": [],
  "herdr": {
    "enabled": true,
    "herdrApp": "herdr-app",
    "hc": "hc",
    "commandPrefix": [],
    "machine": null,
    "spaces": ["fanqie", "xiaoyao", "zhangxin", "mayou", "lele", "jinbaolai"],
    "taskWorktrees": {},
    "pins": {},
    "permissionPatterns": [],
    "screenLines": 25
  },
  "git": { "enabled": true, "repoPaths": {} }
}
```

| Key                          | Meaning                                                                                                                                                                                                                                                                                  |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stallMinutes`               | A `working` session with no activity this long gets the red "Stalled Nm" flag (1–240, default 10).                                                                                                                                                                                       |
| `pollSeconds`                | How often main polls Herdr and the notes files (2–120, default 10; over the Tailscale mesh slower is kinder).                                                                                                                                                                            |
| `stageIds`                   | Status id per stage. `needsYou` is accepted as a spelling of `needs-you`.                                                                                                                                                                                                                |
| `dlRoot`                     | Folder that holds the `<game>-dev-notes` folders. Notes files are only read under `dlRoot`, the task worktree, or the worktree's parent folder.                                                                                                                                          |
| `checklist.patterns`         | Tried in order. Placeholders: `{dlRoot}`, `{game}` (Herdr space), `{stem}` (tab name without the role suffix, e.g. `xiaoyao-stats-sx-gap`), `{task}` (stem without `<game>-`, e.g. `stats-sx-gap`), `{worktree}`, `{repoParent}`. A pattern whose placeholder has no value is skipped.   |
| `checklist.default`          | Tried last, relative to the task worktree.                                                                                                                                                                                                                                               |
| `decisions.patterns`         | An unchecked `- [ ]` line in this file that names the task (its `{task}` or `{stem}`) means a decision is waiting for Ben. If the game has only one open task, any unchecked line counts.                                                                                                |
| `roles`                      | Tab-name suffixes per role. Any tab that is not Plan or Review counts as Build.                                                                                                                                                                                                          |
| `approvalPhrases`            | Regular expressions (case-insensitive). A session whose turn has finished and whose last screen text matches one is asking Ben to approve a push/PR/merge, which puts the task in Needs you. Empty uses the built-ins (English and Chinese, e.g. "May I push…", "等 Ben", "要不要合并"). |
| `herdr.herdrApp`, `herdr.hc` | Commands for Herdr. A bare name is looked up on PATH; on Windows use the full paths, e.g. `C:/Users/User/AppData/Local/Programs/herdr-core/hc.exe`.                                                                                                                                      |
| `herdr.commandPrefix`        | Argv put in front of every Herdr command, e.g. `["ssh", "desktop"]` to run them on the desktop. Empty runs them locally.                                                                                                                                                                 |
| `herdr.machine`              | Only spaces on this Herdr machine. `null` accepts every machine, `""` only this computer, `"desktop"` only spaces whose `machine` is `desktop`.                                                                                                                                          |
| `herdr.spaces`               | Space names to read. Empty reads every space.                                                                                                                                                                                                                                            |
| `herdr.taskWorktrees`        | Task key (`"<space>/<stem>"`) → worktree path, when the sessions' cwd does not identify the Orca worktree.                                                                                                                                                                               |
| `herdr.pins`                 | `"<space>/<tab>"` → task key, for game-level tabs (`"lele/lele-client": "lele/lele-ui"`). Unpinned game-level tabs join the game's only task, or form a task named after the game.                                                                                                       |
| `herdr.permissionPatterns`   | Regular expressions matched against the last screen lines; empty uses the built-ins.                                                                                                                                                                                                     |
| `git.enabled`                | Read-only repo links on Herdr cards (section 7). On unless set to `false`.                                                                                                                                                                                                               |
| `git.repoPaths`              | Task key (`"mayou/mayou-brade"`, `"mac-mini:mayou/mayou-brade"`), `"<space>/<task>"` or space (`"mayou"`) → local repo or worktree path. Wins over the automatic lookup.                                                                                                                 |

Manual stage changes (dragging a card) are saved in `task-stages-overrides.json` next to the config, not in worktree metadata. A card with a manual stage shows a **Manual** chip; click it to follow the automatic stage again.

## 3. How stages and flags are decided

The engine (`src/shared/task-stages/task-stages-engine.ts`) runs for each card; first match wins:

1. Manual override.
2. **Done**: PR merged (Orca's review cache), or the task's matched GitHub PR (section 7) is merged while none of its tabs is working or waiting on a permission prompt (reason `PR #123 merged`), or every checklist step done and every session closed while the card was in Review or Needs you. Done never moves back automatically.
3. **Needs you** (only while no build or review session is working): an open decision for Ben in the decisions file, or a finished session asking Ben to approve a push/PR/merge/deploy, or every step done with the review finished.
4. **Review**: a review session is working, or one has started after Build.
5. **Build**: a build session has started, or a checklist step is ticked or in progress.
6. **Plan**: a planner session exists.
7. Otherwise the card keeps its stage. Going back is allowed only Review → Build and Needs you → Build/Review, and only while a session of that earlier stage is actually working.

Tool permission prompts never change the stage. Flags (red badge on the card, highest first):

- **Needs permission**: a session is `blocked` (Herdr) or `blocked`/`waiting` (Orca), or the Herdr screen shows a permission dialog.
- **Desktop offline** (grey): Herdr did not answer. Cards keep their last stage and sessions, and stalls are not computed from the stale times.
- **Stalled Nm**: a `working` session with no activity for `stallMinutes`. Activity is the latest of the agent status time, Herdr's `status_ms`, and the last real change of the Herdr screen. Working screens are sampled once a minute, with digits and spinner glyphs ignored so a ticking timer does not count. A Herdr `error` status counts as working, so it turns into a stall after the threshold.

## 4. Checklist format (planner and builder briefs)

Add this paragraph to the planner brief:

> When you write the plan, also write the build steps for this task to `<game>-dev-notes/steps-<task>.md` (or `.orca/steps.md` in the task worktree) as a markdown task list under a `## Build steps` heading: one line per step, `- [ ] step`. Keep each step under 80 characters and at most 40 steps.

And this to each builder brief:

> When you start a step in `steps-<task>.md`, change its mark to `- [~]`. When it is done and verified, change it to `- [x]`. Do not edit other lines.

Rules: only lines under `## Build steps` (or `## 构建步骤`) count, up to the next heading of the same or higher level; with no such heading every checklist line in the file counts. Nested items count. `- [X]` counts as done. Prose between items is fine.

On the board, Build cards show one segment per step (filled done, striped in progress, empty todo) and `done/total`; hover lists the steps, click expands them. Review cards show only the count.

Claude's own todo list is **not** used as a fallback yet (see the report's "left undone").

## 5. Herdr bridge

**Several machines.** Each terminal keeps its Herdr `machine` (`null` = this computer), and cards show it as a small pill (`local`, `mac-mini`, …). Task keys on this computer stay `"<space>/<stem>"`; tasks on another machine are `"<machine>:<space>/<stem>"` (e.g. `mac-mini:cloud_poker_ai/lele-ui`), so the same space name on two machines gives two tasks. Use those keys in `taskWorktrees` and, for pins, `"<machine>:<space>/<tab>"` (the plain `"<space>/<tab>"` still works). A machine is unreachable when `ls` marks its space (`unreachable`/`offline: true`, `reachable`/`online: false` or a `status` of `unreachable`/`offline`/`disconnected`; this marker is an assumption, no sample has it) or when every `hc get` on it fails. Its terminals are kept and flagged, its tasks show the offline flag, and other machines are unaffected; the host stays online.

Main polls Herdr read-only. The only commands it can run are `herdr-app ls`, `hc get <terminal> --json` and `hc read <terminal> --lines <N>`; `src/main/task-stages/herdr-commands.ts` builds exactly these and refuses anything else (`send`, `--force`, other verbs, odd terminal ids) before spawning. Polling never types into Herdr; only the clicks below do.

**Answering and replying from a card.** An expanded Herdr card (on the board and in the Tasks-tab detail pane) can type into the tab you clicked, exactly as if you typed in Herdr yourself. Borca stores nothing about it.

- A tab in **Needs permission** shows **Allow**, **Always** and **Deny**. They run `hc keys <terminal> 1`, `2` or `esc` (Claude Code's menu: `1. Yes`, `2. Yes, and don't ask again …`, Esc = No). `hc send` is not used here because Herdr refuses it on a blocked tab.
- The selected tab has a one-line **Reply / nudge** box. Send (or Enter) runs `hc send <terminal> <text>`, which pastes the text and presses Enter.

Safety rules, enforced in main (`src/main/task-stages/herdr-input-actions.ts` and `herdr-input-commands.ts`, with its own allowlist `assertHerdrInputInvocation`; the polling and click allowlists still refuse `send`/`keys`):

- `--force` is never passed, so `hc send` still refuses a tab that is blocked on a dialog.
- The terminal must be one seen in the latest successful poll. Allow/Always/Deny also need that poll to have shown the tab as Needs permission, and the screen read again at click time must still show the dialog. **Always** also needs option 2 to be a `Yes`, so it can never pick `No` on a two-option dialog.
- Reply text is one argv element (no shell), at most 2000 characters, one line, with no control characters (no newlines, tabs or escape sequences). It cannot start with `-`, because hc's help documents no `--` end-of-options marker for `send`.
- Only when Herdr runs locally: with `herdr.commandPrefix` set (e.g. `["ssh", "desktop"]`), ssh re-joins the argv and the remote shell re-parses it, so both actions are refused there. Read and Jump still work.

Each Herdr task becomes a card. If a session's working folder (`foreground.cwd`, else `cwd`) is inside an Orca worktree, or `herdr.taskWorktrees` maps the task to one, the task drives that worktree's card. Otherwise it gets a read-only **Herdr card** in the lane of its stage (dashed border, no drag, selection or menu). Closed tabs keep their card for 15 minutes.

### MacBook reading DESKTOP-DR4BFHS

Two ways, both config-only:

1. **Herdr mesh (preferred).** If the Mac's Herdr has the desktop added as a machine, the Mac's own `herdr-app ls` lists the desktop's spaces with `"machine": "<name>"` and terminal ids `<name>/t3v`, and the Mac's `hc get desktop/t3v --json` reaches them. Config: `"herdrApp": "herdr-app"`, `"hc": "hc"` (or their full macOS paths), `"machine": "<desktop machine name from hc machine ls>"`.
2. **SSH wrapper.** `"commandPrefix": ["ssh", "desktop"]`, with `herdrApp`/`hc` set to the Windows paths (no spaces in them). Every command then runs on the desktop.

Notes files (`steps-*.md`, `decisions-for-ben.md`) live on the desktop. The Mac reads them only if `dlRoot` points at a local copy or mount of `C:\Users\User\Documents\DL`. Otherwise the strip and the decisions signal are simply absent; stages still move from session state.

## 6. Herdr assumptions to verify against real data

Everything below was modeled on `/workspace/herdr-migrate/app.txt`, `hc-help.txt` and `hc-skill.txt` (herdr-app 0.1.21); nothing was run against a real Herdr. All of it lives in `src/main/task-stages/herdr-commands.ts` (and the screen patterns in `herdr-permission-screen.ts`), so a mismatch is a change to those two files only.

1. **`herdr-app ls` output** is one JSON object `{ spaces: [{ id, name, folder, machine, active, tabs: [{ id, name, active, settled, terminals: [{ terminal, pane, status, app, name, sub_agents }] }] }], recent: [] }`. In the captured sample the section headers were shifted (the `ls` section was empty and this JSON appeared under `home`), so the parser also accepts several concatenated JSON documents and takes the first one with a `spaces` array. A different shape shows the host as offline and logs one warning.
2. **`herdr-app ls` needs the Herdr window open** ("in the open window"). With the window closed the command is expected to fail, and the board shows "Desktop offline". Verify what it really does when the window is closed or minimized.
3. **Remote spaces on the Mac** appear with `machine` set to the machine name and ids prefixed `machine/` (seen for `laptop` and `mac-mini` in the sample). The desktop's machine name on Ben's Mac is unknown; `hc machine ls` shows it.
4. **`hc get <machine>/<t> --json`** works from the Mac across the mesh and returns `cwd`, `state` (`live`/`finished`), `status: { app, state }`, `status_ms` (epoch ms) and `foreground: { cwd }`, as in the `t1` sample.
5. **`hc read <t> --lines N`** prints plain text when piped (the hc manual says `read` is text, not JSON), and returns just the screen while the status is `working`/`blocked`/`error`.
6. **Status words** are `idle`, `working`, `done`, `blocked`, `error`, or null for plain programs, both in `hc get` (`status.state`) and in `herdr-app ls` (`terminals[].status`; the sample only had null there). `blocked` means a person is needed (permission or a question) and is shown as Needs permission.
7. **`status_ms`** is the time of the last status change, not of the last output, so a long `working` turn keeps an old `status_ms`. That is why working screens are also sampled for changes.
8. **Terminal ids** match `[A-Za-z0-9][A-Za-z0-9._-]*` with an optional `machine/` prefix. Ids outside that are skipped, because the SSH wrapper re-joins argv into a remote command line.
9. **SSH wrapper**: Windows OpenSSH runs the joined command through the default shell; binary paths with spaces would need quoting and are not supported.
10. **Working folder**: `foreground.cwd` is where Claude runs (the task worktree), `cwd` where the terminal started. On the Mac these are desktop paths (`C:\…`) that never match a Mac worktree, so tasks show as Herdr cards unless `taskWorktrees` maps them.
11. **Tab names** are the session names (`zhangxin-stats-align`); a tab whose name is blank or only a number (Herdr's `1`, `2`) takes its terminal's own `name` (`terminals[].name`, e.g. `xiaoyao-checklist-backend`), and is ignored only when the terminal has none; tabs named exactly the space name are ignored too.
12. **Permission dialog text**: Claude Code's dialog contains "Do you want to…", "needs your permission", a `❯ 1. Yes` option or "Allow … once/always". Only the last 25 lines are checked, and only for terminals that are not working.
13. **Command cost**: each command has a 5 s timeout; `hc get` runs for every terminal (4 at a time) and `hc read` for every non-working terminal on every poll, except idle plain shells: when `ls` gives `app`/`status` and the app is empty or a shell (`pwsh`, `powershell`, `cmd`, `sh`, `bash`, `zsh`, `fish`), the status is empty or `idle`, and the tab is unnamed (numeric or the space name), neither command runs. Agent apps, any other status, named tabs, and legacy `ls` output without `app`/`status` keys are still polled. Skipped shells are not counted as failed calls, so they never mark a machine offline, and a machine with only skipped shells stays reachable unless `ls` marks it down. With many tabs over the mesh, raise `pollSeconds`.
14. **Answering from a card** (not run against a real hc): `hc keys <t> 1` / `2` picks that option of Claude Code's numbered dialog and `esc` declines it; `hc keys` works on a blocked terminal (the hc manual uses it for a trust dialog); `hc send` pastes, presses Enter and exits without waiting, within 15 s; its exit codes are 9 blocked, 10 status mismatch, 11 finished.
15. **Windows execution**: `herdr-app.exe` and `hc.exe` are real executables (Orca's command runner also handles `.cmd` shims).
16. **`hc events --json`** (live board): one mesh-wide stream of JSON lines (snapshot, 15 s heartbeats, fact events). See [borca-live-board.md](borca-live-board.md); only the snapshot and heartbeat shapes were seen.

## 7. Repo links and PR status on Herdr cards

Herdr cards (board and Tasks-tab detail pane) show the task's local checkout on the collapsed card and in the expanded view: branch, `N changed` (lines of `git status --porcelain`) or `clean`, `+ins -del` (staged plus unstaged `git diff --shortstat`), `↑ahead ↓behind` when the branch has an upstream, and a PR pill: **Open**, **Draft**, **Checks passing**, **Checks failing**, **Merged** or **Closed**.

**Git access is read-only.** Main (`src/main/task-stages/task-stages-git-link.ts`) only runs `git status --porcelain`, `git rev-parse --abbrev-ref HEAD`, `git diff --shortstat`, `git diff --cached --shortstat`, `git rev-list --left-right --count @{upstream}...HEAD` and `git worktree list --porcelain`; any other argv is refused before spawning. It uses Orca's git runner (argv, no shell, fsmonitor off) with optional locks off, so `status` never rewrites the index; it never fetches, checks out, or creates, moves or removes worktrees. Each read has a 4 s timeout, at most two git processes run at once, and results are cached for 20 s (folder discovery 30 s). Polls never wait for git: a card shows the last result and picks up a new one on the next poll.

Which checkout belongs to a task, first match wins:

1. `git.repoPaths` (full task key, then `<space>/<task>`, then the space).
2. The Orca worktree the task drives (or its `herdr.taskWorktrees` path), if it is a git checkout.
3. Folders directly under `dlRoot` named after the space or `<space>-…` (`mayou`, `mayou-client`) that hold `.git`, plus every worktree `git worktree list` reports for them. Among those: one containing a session's working folder; else the single one whose branch names the task (e.g. `feature/20261201-brade-v0.1` for task `brade`); else the only checkout of the game. Several matches, or several checkouts and no match, link nothing rather than guess.

Tasks on another Herdr machine (`mac-mini`, …), and every task when `herdr.commandPrefix` runs Herdr elsewhere, have their folders on that computer, so steps 2–3 are skipped for them. Only a `git.repoPaths` entry links them, and for another machine it must use a machine-qualified key (`"mac-mini:mayou"`), so a plain `"mayou"` never points a mac-mini task at this computer's clone.

**PR status** comes only from data Orca already has; nothing new is requested from GitHub. The renderer (`src/renderer/src/task-stages/task-stage-pr-links.ts`, rules in `src/shared/task-stages/task-stages-pr-link.ts`) uses the PR that the task's Orca worktree card shows, else the cached GitHub PR lists of the Tasks tab: a PR whose head branch is the branch checked out in the linked repo (not `main`/`master`/…), else the PR the Tasks-tab matcher assigns to the task (`herdr.workItemLinks`, number, branch stem). With several matches an open or draft PR wins over a merged one, then the newest. PRs Orca has never listed (e.g. merged PRs when the Tasks tab only lists open ones) are unknown, so their task is not auto-Done.

## 8. Claude account per project

`claudeAccounts` and `projectClaudeAccount` in `task-stages.json` set `CLAUDE_CONFIG_DIR` for terminals Borca itself opens for a mapped project. Herdr and Grok Bot sessions are never touched, and unmapped projects keep the inherited value, so cswap keeps working. Pick an account on an expanded Herdr card, or choose **Default (~/.claude / cswap)** to go back. See `docs/borca-fallback.md` for the config, precedence and how it interacts with Orca's own Claude accounts.
