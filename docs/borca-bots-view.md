# Borca Bots view

Phase 1 of the bot-centric board (spec: `bot-centric-board-spec.md`, sections 3.1, 3.3, 4.1 and 7). The Workspace board and the phone board can show Herdr tasks **per Grok bot, grouped by project**, as well as by stage.

- No task store, no migration. Cards are the same Herdr task cards as the Stages view, regrouped.
- Read-only towards Herdr. It adds no Herdr command and does not change bots, Linear or terminals.
- The Stages view is unchanged and stays one click away.

## Overview (borca.16)

Ben's ask (2 Jan 2027): see at a glance where every bot's task is, which stage, whether it is working, idle, blocked or needs him, and which PR it is on, without asking the bots. The Bots view now opens on an attention-first **Overview**; the lanes below are one click away as **Detailed**.

- **Overview | Detailed** switch in the header, next to the project filter. Overview is the default; the choice is remembered per Orca profile (localStorage `borca.taskStages.board.botsMode:<profile>`). The Stages | Bots switch is unchanged.
- **Project filter:** `All projects` first, then one button per project (both modes, and the phone). Everything below follows it.
- **Summary strip**, four counts: **Need you** (questions, permission and trust prompts, plus blocked sessions), **Working now** (tasks with a working session, e.g. "ZHY-97 on DR4BFHS"), **Check session** (tasks whose open sessions all report no live state) and **Bots with no open session** (with their open tasks and how many are older than 24 h).
- **Needs you right now**, across the selected projects, first on the page:
  - every task with a question for Ben or the Needs-you stage, and every session on a question, permission or trust prompt, oldest wait first; then **Blocked** items (usage limit, login/account screen, error), in red. Each shows the bot, task id and title, the question or what the session waits on, project, machine and how long it has waited. **Reply** (or **Open**, when no session on this machine can take a reply) opens the task's usual card in place: reply box, permission answers, Jump, Mark done, Assign, ▶ Start session.
  - sessions that report no live state are listed apart as **Check · PAR-2 sessions are unknown**, never as needs-you.
  - when nothing waits: "Nothing is waiting for your answer."
- **Active bots**: bots with an open Borca session (starting or running), a live Herdr tab, or a needs-you/blocked item, as big cards, most urgent first: avatar, name, project, live status pill, the current task (what needs Ben, else what runs, else the pinned task, else the newest) with its full title, a **stage bar** Plan / Build / Review / Done from the recorded stage (amber when the task needs Ben; it is not a completion percentage), **PR chips** with status (docs/borca-task-store.md, "PR status"), the machine the sessions run on, one chip per session (`s1 · build · idle`), "updated 3m ago" and "Also open: …" or "+N other open ›". Clicking the task opens its card in place.
- **Other bots**: one compact tile per bot: its pinned open task, else its newest; a mini stage bar, age, "N open" (and "N unassigned"). Older tasks stay collapsed. **Clicking a tile opens that bot's full lane** (the Detailed lane, with + New task and ▶ Start session); "← Back to overview" returns.
- **Search** ("Search tasks or bots…") finds every open task of the selection, collapsed ones included, by id, old Linear key, title or bot; a result opens its card.
- **Liveness words**, the same everywhere (Overview, Detailed lane pills, phone): **Working** (green), **Idle** (open sessions, all idle), **Needs you** (amber), **Blocked** (red), **Check session** (open sessions, none reports a live state) and **No open session** (hollow dot). A bot with tasks but no open session is never "Idle". Its lane's `data-state` stays the task-based state; `data-liveness` carries the pill.
- **Less noise:** no disabled ▶ Start session with a config message under every lane (the reason is the button's tooltip; no button where the project has no session policy here), no "No Herdr tab linked yet" on collapsed cards (only in the opened card), and no store URL in the header: a satellite says "MacBook · mirror synced 19:07" / "Read-only view of the central store" (amber and "central store unreachable since …" when stale); the central store lists "MacBook online · 1 session(s)".
- **Fallback:** with the task store off or a project unavailable, the Overview is built from the same Herdr cards as the lanes (a Herdr tab counts as a session), and Detailed shows today's Herdr lanes.
- **Phone:** the same Overview under Bots (Overview | Detailed, remembered as `borca.board.botsMode`): the four counts, Needs you right now, Check items, active cards (PR chips link to the PR; "5 idle, 1 working · view sessions ›"), other bots as tiles that open the bot's lane, and search. Borca computes it (`WebBoardBots.overview`, per project); the page only renders it. Still read-only.

## Desktop (Detailed)

The board header has a **Stages | Bots** switch, placed left of "Show N hidden". It only appears while task-stages is enabled. **Bots is the default.** The choice is remembered per Orca profile in localStorage (`borca.taskStages.board.view:<profile>`).

In Bots view, a Borca-only panel covers the stage lanes. The upstream lanes stay mounted underneath, untouched.

- **Project filter:** one button per project in registry order (`zhy | Duricor | Ditlo | Whippets`, then any project from config or the task store, e.g. `Paratant`), then `All projects`, plus `Unassigned N` when there are any. A number beside a project counts the tasks there that need you. One project at a time is the default, and the last choice is remembered (`borca.taskStages.board.botsProject:<profile>`).
  - A single project shows only that project's lanes. Other projects' cards and Unassigned cards never appear there.
  - **All projects** stacks one labelled section per project, then an **Unassigned** section when it has cards. Sections never share lanes.
  - **Unassigned** shows only the Unassigned lane.
- **Header strip:** an "N need you" count for the current selection. On the right, "This computer: <machine>", or "unknown (set bots.localMachine)".
- **One lane per registered bot**, in registry order. Every bot shows even with no terminals (Herdr removes empty spaces). Bots with no task get a narrow lane.
- **Lane header:**
  - the bot's avatar (see [Bot avatars](#bot-avatars));
  - bot name;
  - state: **Needs you** / **Working** / **Idle** / **No task**;
  - a ticking time in state of the current task's primary tab;
  - the number of visible tasks.
- **Current task(s):**
  - Every task in the lane that needs you is shown as a full card. Needs you means a permission prompt, a stall, or the Needs-you stage. A Borca session on a prompt counts too; on Claude's folder-trust prompt its badge reads **Trust folder?** (docs/borca-rollout.md).
  - If none need you, the most recently active working task is shown.
  - If nothing is working, the most recently active task is shown.
  - Recency is the newest Herdr `status_ms` across the task's tabs.
- **Full cards** reuse `HerdrTaskCard`, so the following behave as in the Stages view:
  - expand;
  - tabs with role and state;
  - the live line (activity, ticking time in state, turn, steps);
  - the step strip, repo/PR line and flags;
  - self-refreshing last output;
  - Jump, reply, permission answers, the Claude account picker and "+ Linear issue".
  - The title keeps the Linear key, because it is the tab stem (`ZHY-81-longyan01-rules`).
- **Other open tasks** in the lane are compact rows: Linear key chip, title, stage, state with ticking time, and flag. Click a row to open the full card in place.
- **Hide finished and idle:** the existing header toggle and rules apply. Hidden cards leave the lane. The lane notes "+N hidden", and a lane that has only hidden tasks stays **Idle**, not No task. Needs-you and working cards are never hidden (same rules as the Stages view).
- The header search field, the sidebar filter and the lane settings menu act on the Stages view only.

Which cards it shows:

- Herdr-only task cards.
- Herdr tasks linked to an Orca worktree. In the Stages view these are upstream worktree cards. In the Bots view they show as Herdr cards with only their Herdr tabs, so read and Jump go to Herdr terminals.
- Orca-only worktrees have no Herdr space and no bot, so they appear only in the Stages view.

## Phone

The phone board (docs/borca-live-board.md) has the same **Stages | Bots** switch under its title, and in Bots view the project filter row, which scrolls sideways. Both choices are remembered on the phone (localStorage `borca.board.view`, `borca.board.project`). Bots is the default.

- Each lane header starts with the same bot avatar as on the desktop, also on collapsed lanes.
- Lanes stack vertically. Within a project the order is: bots that need you first, then working, then idle, then no task; registry order is kept within each group.
- Lanes that need you or are working start open. Idle and no-task lanes start collapsed to one header line; tap to open.
- A lane shows its current card(s) full size and the other tasks as compact cards. Tap a card to see its tabs and last output, as in the Stages view.
- **Show hidden / Hide finished** works in both views.
- Still read-only: only `GET`, no actions, no Jump.

The grouping is computed on Borca's side by the same shared model the desktop uses (`WebBoardView.bots`). Each lane carries both the "hiding" and the "showing all" card lists, so the page itself does no grouping.

## Bot mapping

The mapping is keyed by **Herdr machine + space name**, compared case-insensitively. A space with the same name on another machine never joins a bot.

### Seeded defaults (in code: `src/shared/task-stages/task-stages-bots.ts`)

| Project  | Bot (`id`)                                                 | Herdr spaces                                                                                                | herdrPrefix |
| -------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------- |
| zhy      | @zhy (`zhy`)                                               | mac-mini `cloud_poker_ai`, mac-mini `queji`, mac-mini `PokerAssistorService`, desktop `zhy`, mac-mini `zhy` | zhy         |
| zhy      | @zhy Fanqie (`fanqie`)                                     | desktop `fanqie`                                                                                            | fanqie      |
| zhy      | @zhy Xiaoyao (`xiaoyao`)                                   | desktop `xiaoyao`                                                                                           | xiaoyao     |
| zhy      | @zhy Zhangxin (`zhangxin`)                                 | desktop `zhangxin`                                                                                          | zhangxin    |
| zhy      | @zhy Mayou (`mayou`)                                       | desktop `mayou`                                                                                             | mayou       |
| zhy      | @zhy Lele (`lele`)                                         | desktop `lele`                                                                                              | lele        |
| zhy      | @jinbaolai (`jinbaolai`)                                   | desktop `jinbaolai`                                                                                         | jinbaolai   |
| zhy      | @zhy Vision (`vision`)                                     | mac-mini `majsoul`                                                                                          | majsoul     |
| duricor  | @Duricor (`duricor`)                                       | macbook `duricor`                                                                                           | duricor     |
| duricor  | @Duricor WPT & 5G (`78de0b09-f5e2-41a2-9e43-a5413ae7ac77`) | none yet                                                                                                    | —           |
| duricor  | @Duricor EMC Tool (`dc4cbd99-dc2c-4768-8a5c-9c7283029de0`) | none yet                                                                                                    | —           |
| ditlo    | @Ditlo (`ditlo`)                                           | macbook `ditlo`                                                                                             | ditlo       |
| whippets | @Whippets (`whippets`)                                     | macbook `whippets`                                                                                          | whippets    |

Projects: `zhy` (zhy), `duricor` (Duricor), `ditlo` (Ditlo), `whippets` (Whippets).

Sources:

- Ben's approved defaults of 1 Jan 2027: the mac-mini zhy spaces belong to @zhy, and duricor to @Duricor.
- The Duricor sub-bots @Duricor WPT & 5G and @Duricor EMC Tool (Ben's Grok sidebar, 1 Jan 2027) use their real Grok bot ids. They have no Herdr spaces yet, so their lanes show **No task** until their sessions are mapped. MacBook `duricor` stays with @Duricor; tasks there named `emc-…` or `wpt-…` still go to @Duricor.
- Spec section 4.1.
- The live Herdr machine names: `desktop` = DESKTOP-DR4BFHS, `mac-mini`, `macbook` = MacBook Pro, `laptop` = DESKTOP-LRKEDIB.

The "zhy" space is listed on both desktop and mac-mini, because the spec only says "a zhy space if one exists".

**Unmapped on purpose:** every `laptop` space (the work PC is excluded from the rollout) and desktop `User` (Ben's own). Their cards go to **Unassigned**, as do any other spaces no bot lists. Note that only spaces in `herdr.spaces` are read at all, if that list is set.

Claude accounts per project (zhy→zhy, Duricor→duricor, Ditlo/Whippets→personal) are context only. Phase 1 launches nothing.

### Config: `task-stages.json` → `"bots"` (optional)

```json
"bots": {
  "localMachine": "macbook",
  "projects": [{ "id": "zhy", "name": "zhy" }],
  "list": [
    {
      "id": "mayou",
      "name": "@zhy Mayou 麻友圈",
      "project": "zhy",
      "spaces": ["desktop/mayou", { "machine": "desktop", "space": "mayou-old" }],
      "herdrPrefix": "mayou"
    },
    { "id": "vision", "remove": true }
  ]
}
```

| Key               | Meaning                                                                                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `localMachine`    | This computer's Herdr machine name (`desktop`, `macbook`, `mac-mini`, `laptop`, …). Optional; see below.                                                                   |
| `projects`        | Projects to add, or to rename by `id`. Defaults stay.                                                                                                                      |
| `list`            | Bots. **Same `id` as a seeded bot replaces that whole bot** (spaces and prefix included). New ids are added after the defaults. `{ "id": …, "remove": true }` drops a bot. |
| `replaceDefaults` | `true` ignores the seeded projects and bots; only the config's entries count.                                                                                              |
| `fromStore`       | `false` stops adding the task store's projects and bots (below). Default `true`.                                                                                           |

Project fields: `id`, `name`, and since borca.14 `prefix` (task id prefix for a new store project, 2–10 upper-case letters/digits; invalid ones are ignored) and `leadBot` (the lead bot of a new store project). Bot fields gain `grokBotId` (the Grok Bot UUID when `id` is a slug; metadata).

Bot fields:

- `id`: letters, digits, `_ . -`. Stored lower-case.
- `name`: defaults to the id.
- `project`: must be a known project id.
- `spaces`: `"machine/space"` strings or `{ "machine", "space" }` objects. Machine names are lower-cased.
- `herdrPrefix` (optional): the tab-name prefix the ping relay routes by. In Phase 1 it only decides between several bots that list the same machine + space. The bot whose prefix starts the task name wins; otherwise the first listed wins. This is how a shared space such as MacBook `duricor` could later be split between the Duricor sub-bots.

Validation is defensive. Bad entries are ignored one at a time: a non-object, a bad id, an unknown project, a missing `spaces` array, or an unparsable space. A missing or broken block gives the defaults. Nothing throws. Each bot belongs to exactly one project.

Changes apply on the next config reload, within `pollSeconds`.

### Projects and bots from the store (since borca.14)

With the task store on, every project and bot in a `registry.json` that `task-stages.json` `bots` does not list is added to the board's registry, after the configured ones: a project button, one lane per bot, the bot's name, Herdr spaces and avatar from its registry entry. This is what `orca borca-task admin add-bot` relies on (docs/borca-task-store.md, "Adding a bot or a project"), so a new bot needs **no code change and no `bots` entry**.

- It works on DR4BFHS and on satellites: a satellite's mirror carries the registries of the projects it serves.
- The config stays in charge: a configured project or bot keeps its config entry (name, spaces, avatar), a bot the config removes (`"remove": true`) is not added back, and `"fromStore": false` turns this off. Unavailable projects add nothing.
- It follows the store, so a bot added with `add-bot` appears on the next config reload (within `pollSeconds`). **No restart is needed**, for the board or for the bot's token.
- Code: `withTaskStore` in `src/main/task-stages/task-store/task-store-sync.ts` merges it into every snapshot (desktop and phone); the merge is `src/shared/task-stages/task-store/task-store-roster.ts`.

## Bot avatars

Each lane header starts with the bot's avatar. The desktop lane and the phone lane draw the same avatar from the same data.

- **Real icon:** a bot with an icon shows its Grok Bot sidebar icon (the coloured blob with eyes) as is: no round disc behind it and no robot mark. All 13 seeded bots have one (see [Bundled icons](#bundled-icons)).
- **Fallback badge:** any other bot (for example a new bot from config or from `admin add-bot`) gets a round badge: its initials on its colour, with a small robot mark in the bottom-right corner. On the phone, an icon that fails to load is replaced by this badge.
- **From the store:** a bot's `registry.json` entry may carry the same `avatar` object as `bots.list[].avatar` (validated the same way). `admin add-bot` writes one: the initials, a colour no other bot shows (pinned), or a checked PNG.

Badge details:

- **Initials:** 1–2 characters from the bot name. A leading `@` and the `zhy ` prefix are ignored, then the first two letters are used: Mayou **Ma**, Fanqie **Fa**, Xiaoyao **Xi**, Zhangxin **Zh**, Lele **Le**, jinbaolai **Ji**, Vision **Vi**, Duricor **Du**, Ditlo **Di**, Whippets **Wh**.
  - The bare `@zhy` bot is **Z**, so it does not read as Zhangxin's Zh.
  - Two Latin words give their first letters ("Ben Lee" → BL). A CJK name gives its first character.
  - The **Unassigned** lane shows a grey **?** and no robot mark.
- **Colour:** from a fixed palette of 12 colours (Tailwind 700-level red, orange, yellow, green, teal, cyan, blue, indigo, violet, fuchsia, pink and a brown). Every one of them gives white initials at least 4.5:1 contrast, and the same fill is used in the light and the dark theme.
  - Each bot starts at a hash of its id (FNV-1a, lower-case) modulo 12.
  - Within one project (lanes shown side by side), a colour already taken by an earlier bot in registry order moves the later bot to the next free colour. Bots share a colour only when a project has more than 12 of them. Other projects do not affect each other.
  - So a bot's colour is stable as long as the bots before it in its project stay the same. Adding or removing an earlier bot can move a later bot that had been pushed off a taken colour. To pin a colour, set `avatar.color`.
- **Mark:** a generic robot head (antenna spark, ears, two eyes), drawn for Borca as one SVG path in `task-stages-bot-avatar.ts`. It is not the Grok logo. The repo's `src/shared/agent-icons/grok.png` is the Grok model logo.

Seeded colours (used by the fallback badge; every seeded bot shows its icon):

| Project  | Bot               | Initials | Colour            |
| -------- | ----------------- | -------- | ----------------- |
| zhy      | @zhy              | Z        | `#be185d` pink    |
| zhy      | @zhy Fanqie       | Fa       | `#15803d` green   |
| zhy      | @zhy Xiaoyao      | Xi       | `#a21caf` fuchsia |
| zhy      | @zhy Zhangxin     | Zh       | `#0f766e` teal    |
| zhy      | @zhy Mayou        | Ma       | `#92400e` brown   |
| zhy      | @zhy Lele         | Le       | `#c2410c` orange  |
| zhy      | @jinbaolai        | Ji       | `#b91c1c` red     |
| zhy      | @zhy Vision       | Vi       | `#a16207` yellow  |
| duricor  | @Duricor          | Du       | `#0e7490` cyan    |
| duricor  | @Duricor WPT & 5G | DW       | `#6d28d9` violet  |
| duricor  | @Duricor EMC Tool | DE       | `#15803d` green   |
| ditlo    | @Ditlo            | Di       | `#15803d` green   |
| whippets | @Whippets         | Wh       | `#c2410c` orange  |
| —        | Unassigned        | ?        | `#64748b` slate   |

### Bundled icons

The icons of Ben's 13 work bots, cropped from his Grok Bot sidebar screenshots of 1 Jan 2027, live in `resources/borca/bot-avatars/` as 96x96 PNGs with a transparent background. Paratant's icon (added 2 Jan 2027, cut from a phone screenshot) is a 14th file; that bot is not seeded, so it is named by `--avatar paratant` or `avatar.image`. Only work bots are included; Borca, Finance Planner, English Coach, Email, Knowledge Vault, Project Status, Claims and the grouped "+N" entries are not.

| Bot               | Icon file (`avatar.image` name)                                                         |
| ----------------- | --------------------------------------------------------------------------------------- |
| @zhy              | `zhy`                                                                                   |
| @zhy Fanqie       | `fanqie`                                                                                |
| @zhy Xiaoyao      | `xiaoyao`                                                                               |
| @zhy Zhangxin     | `zhangxin`                                                                              |
| @zhy Mayou        | `mayou`                                                                                 |
| @zhy Lele         | `lele`                                                                                  |
| @jinbaolai        | `jinbaolai`                                                                             |
| @zhy Vision       | `vision`                                                                                |
| @Duricor          | `duricor`                                                                               |
| @Duricor WPT & 5G | `duricor-wpt-5g`                                                                        |
| @Duricor EMC Tool | `duricor-emc-tool`                                                                      |
| @Ditlo            | `ditlo`                                                                                 |
| @Whippets         | `whippets`                                                                              |
| @Paratant         | `paratant` (not seeded: named with `admin add-bot --avatar paratant` or `avatar.image`) |

In Grok, @jinbaolai and @zhy Vision have the same icon (same shape and brown, pixel-identical in the screenshot), so their lanes look alike apart from the name.

A bot gets the icon listed for its id. A config entry that replaces a seeded bot keeps that icon unless it sets `avatar.image`.

How they are built and served:

- `src/shared/task-stages/task-stages-bot-avatar-images.ts` imports each PNG with Vite's `?inline`, so the renderer and main bundles carry them as `data:image/png;base64` strings. Nothing is read from disk at run time, and `pnpm build:electron-vite` includes them.
- Desktop: the `<img>` uses the data URI directly (the renderer CSP allows `data:` images).
- Phone: the board data carries `/bot-avatar/<bot id>.png?v=<hash>` instead of the data URI. The board's own server answers that route with the PNG bytes, behind the same token as every other route. The page CSP stays `img-src 'self'`. `v` changes when the image changes, so the phone may cache an icon for a day.

### Override: `bots.list[].avatar`

```json
{
  "id": "zhy",
  "name": "@zhy",
  "project": "zhy",
  "spaces": ["desktop/zhy"],
  "avatar": { "initials": "zhy", "color": "#0f766e", "image": "none" }
}
```

- `initials`: 1–3 letters or digits (any script), after trimming. Anything else (spaces, punctuation, markup, emoji, longer text) is ignored and the derived initials are used.
- `color`: `#rgb` or `#rrggbb` only, stored as lower-case `#rrggbb`. Colour names, `rgb()`, `url()` or anything else are ignored and the palette colour is used. The initials turn dark on a light override colour. An override colour that is also a palette colour keeps other bots in that project off it.
- `image`: one of the bundled icon names above (any case), `"none"` for the initials badge even where an icon exists, or a self-contained `data:image/png;base64,…` URI (PNG signature checked, at most 128 KiB of text). Anything else is ignored and the bot keeps its default: file paths, `file:` or `http(s):` URLs, SVG and other data URIs. So no icon is ever loaded from disk or the network.
- Each field is checked on its own. A bad `avatar` never drops the bot.
- Because a bot entry with a seeded id replaces the whole bot, an override on a seeded bot repeats its `name`, `project` and `spaces`.

Safety: initials are rendered as text only, on the desktop by React and on the phone with `textContent`. The phone sets the colours through CSSOM (`element.style`), never as a `style` attribute, and only after checking them against `#rrggbb` again. Icons reach the phone only as `/bot-avatar/…` URLs on its own server (the page checks the URL shape again), and the server decodes only a checked PNG data URI. So the phone's CSP (`style-src 'self'`, `img-src 'self'`, no inline styles) stays unchanged.

## This computer (null machine)

Herdr reports spaces on the computer running Borca with an empty machine. From the MacBook, desktop spaces are `desktop` and laptop spaces are `laptop`. From the desktop, its own spaces are empty and the MacBook is `macbook`. So an empty machine means "this computer", and Borca needs this computer's Herdr name:

1. `bots.localMachine` in config, if set.
2. Otherwise the host name, case-insensitive, with `.local` stripped:
   - `DESKTOP-DR4BFHS` → `desktop`;
   - anything containing `macbook` → `macbook`;
   - anything containing `mac-mini` / `macmini`, or starting with `MAC02` → `mac-mini`;
   - `DESKTOP-LRKEDIB` → `laptop`.
3. Otherwise unknown. A local space then matches a bot by space name only if exactly one bot lists a space with that name, on any machine. If not, it is Unassigned.

The board header shows the result ("This computer: macbook"). If the host name does not match, set `bots.localMachine`.

## Code map

All Borca-only:

- `src/shared/task-stages/task-stages-bots.ts`: registry, defaults, config parsing, host-name inference, machine + space resolution.
- `src/shared/task-stages/task-stages-bot-avatar-core.ts`: palette, initials, colour assignment (`botAvatarColors`, `freeAvatarColor`) and `avatar` override validation, without the bundled icons (the plain Node CLI loads it).
- `src/shared/task-stages/task-stages-bot-avatar.ts`: re-exports the core; icon choice, lane looks, the robot mark path.
- `src/shared/task-stages/task-stages-bot-avatar-images.ts` and `resources/borca/bot-avatars/`: the bundled icons and which bot id gets which.
- `src/shared/task-stages/task-stages-bot-board.ts`: grouping into projects and lanes, lane state, current-task choice, project selection, phone lane order, Linear key split.
- `src/main/task-stages/task-stages-config.ts` (`bots`, `snapshotBots`) and `task-stages-service.ts`: put `bots` in the snapshot.
- `src/main/task-stages/web-board/`: `web-board-model.ts` (`WebBoardView.bots`, icon URLs), `web-board-server.ts` (`/bot-avatar/` route), `web-board-client.ts`, `web-board-assets.ts`.
- Overview (borca.16): `src/shared/task-stages/task-stages-bot-overview.ts` (summary, needs-you items, active and other bots, liveness, search), `src/renderer/src/task-stages/` `TaskStageBotsView.tsx` (Overview | Detailed), `TaskStageBotsOverview.tsx`, `BotsOverviewAttention.tsx`, `BotsOverviewCards.tsx`, `BotsOverviewParts.tsx`, `bots-overview-model.ts` (card adapter, remembered mode), `use-desktop-bot-board.ts`, fixtures `TaskStageBotsOverview:*` (`bots-overview-fixtures.ts`); phone: `web-board-overview.ts`, `web-board-client-overview.ts`.
- `src/renderer/src/task-stages/`:
  - `TaskStageBoardViewToggle.tsx`: header switch.
  - `TaskStageBotsBoard.tsx`: the view, plus `TaskStageBotsBoard.fixture.tsx`.
  - `BotAvatar.tsx`: the lane avatar. The phone draws the same markup in `web-board-client.ts`, with the mark path passed in from the shared module.
  - `bots-board-model.ts`: card adapter and preferences.
  - `use-board-view.ts`.
  - `use-bots-board-overlay.tsx`: a separate React root over the lane area (it mounts `TaskStageBotsView`). It stops pointer events so the upstream area selection does not start under it.

Upstream hook-in: one import and one JSX line in `src/renderer/src/components/sidebar/workspace-board/surface/WorkspaceKanbanDrawerHeader.tsx` for the switch. The overlay and preference hooks start from the Borca-only `use-task-stage-auto-write.ts`, which the board already calls.

## Not verified

- Not run in the real Electron app against live Herdr. The desktop view was checked as a component fixture and in tests. The phone page was checked in headless Chrome at 390 px against a fake snapshot on 127.0.0.1.
- Host names of the MacBook and mac-mini are guessed from the patterns above. If the header says "unknown", set `bots.localMachine`.
- The overlay's pointer isolation was reasoned from the upstream selection and drag code, not clicked through in the app.
- Bot icons: checked in the desktop component fixture, in headless Chrome against a fake snapshot, and in the built bundles. Not seen on Ben's phone or in the packaged app.
- Overview (borca.16): checked as component fixtures (real MacBook mirror data of 2 Jan 2027 19:07 and made-up needs-you data), in tests, and the phone page in headless Chrome at 390 px; not clicked through in the Electron app. PR status was tested against a stand-in gh, not the real gh on DR4BFHS.
