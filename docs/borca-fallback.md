# Borca: zero lock-in and fallback

Borca is an overlay on Ben's existing setup: Herdr, cswap, the DL repos and the Grok Bot. It reads that setup and starts nothing in it on its own. Quitting or uninstalling Borca leaves pure Herdr + cswap + Grok Bot working exactly as before, with nothing lost.

## What stays authoritative where

| Thing                                                     | Lives in                                                                   | What Borca does with it                                                                                                                                                                                          |
| --------------------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Herdr sessions, spaces, tabs, terminals                   | Herdr                                                                      | Polls them read-only (`herdr-app ls`, `hc get`, `hc read`). Card buttons type into a tab the way a person would (see below).                                                                                     |
| DL repos, worktrees, `<game>-dev-notes` (steps/decisions) | `DL/` on disk                                                              | Read-only. Checklists and decision files are read, never written. Git link runs only read-only git commands (`docs/task-stages.md` §7). Never fetches, checks out, or moves, creates or removes repos/worktrees. |
| `~/.claude` and cswap                                     | Your home folder, cswap                                                    | Never read or written by Borca's task-stages code. Account routing only sets `CLAUDE_CONFIG_DIR` on terminals Borca itself starts (below).                                                                       |
| Linear issues, GitHub PRs                                 | Linear, GitHub                                                             | Shown through Orca's own integrations. Borca's task-stages code writes nothing to them.                                                                                                                          |
| Grok Bot memory and chats                                 | Grok Bot                                                                   | Not touched.                                                                                                                                                                                                     |
| Task stage of a card                                      | Derived each poll from Herdr state, checklists, PRs; manual moves in Borca | Display state only. Deleting it loses only the board layout; the real work state stays in Herdr, DL and GitHub.                                                                                                  |

### Files Borca writes

All of them are in Borca's own profile folder, `<userData>/profiles/<id>/`. Packaged Borca uses the `borca` app-data folder (`extraMetadata.name: 'borca'` in `config/electron-builder.config.cjs`): `%APPDATA%\borca` on Windows and `~/Library/Application Support/borca` on macOS.

- `task-stages.json`: your config. Borca rewrites it only when you change a card's **Claude account** picker, and then only the `projectClaudeAccount` key; every other key is kept. A missing, broken or non-object file is never created or overwritten (`src/main/task-stages/task-stages-claude-account-file.ts`).
- `task-stages-overrides.json`: manual stage moves (dragging a card).
- Orca's normal profile data: settings, Workspace board statuses (the stage columns) and each Orca worktree card's status. This is the same data upstream Orca keeps.

Upstream Orca features can write outside the profile. Agent status hooks (**Settings → Agents → Agent status hooks**) are one example: Orca can add them to an agent's config when it launches that agent. Turning that setting off removes its managed hooks. Borca's task-stages code does not add any of these. Move any work you need from separate Claude account folders, or resume Claude there with `CLAUDE_CONFIG_DIR` pointing at the same folder; uninstalling Borca does not delete those folders.

## Fallback / uninstall (zero data loss)

**Immediate 1-step fallback: quit Borca.** No export, migration or config change is needed for sessions that run in Herdr.

**Borca-managed sessions (Phase 3 pilot, docs/borca-terminals-pilot.md) are the exception.** A Claude session that Borca started in its own terminal runs inside Borca, not in Herdr, so quitting Borca completely also ends it. Before quitting: let it reach idle, note its Claude session id (`orca borca-task session get <id>`), and if the work must go on, resume it in a Herdr tab with `claude --resume <id>` under the **same** `CLAUDE_CONFIG_DIR`. To stop new sessions from starting in Borca, switch the bot back to Herdr in `task-stages.json` (`"sessions": { "bots": { "mayou": "herdr" } }`) or turn the pilot off (`"sessions": { "enabled": false }`); Herdr tabs and the Herdr/wmux ping hooks are never touched by this feature.

**Satellites (Phase 4, docs/borca-rollout.md).** A mac-mini or MacBook Borca with `taskStore.central` keeps no task store: quitting it leaves the tasks on DR4BFHS untouched and ends only the sessions it started. If DR4BFHS is down, a satellite starts no new session (exit 11) but its running sessions go on; record changes are queued and sent later. To go back to plain Herdr on a satellite, remove `taskStore.central` there.

- **Windows (DESKTOP-DR4BFHS):** choose **File → Exit** in the app menu, or **Quit** from the Borca system tray icon if it is shown.
- **macOS (MacBook Pro):** choose **Borca → Quit Borca**, or press **Cmd+Q**.

Then continue working in Herdr, `cswap` and Grok Bot as before. Closing only the window is not always a quit. Plain quitting can leave terminals that Borca itself started running in its background process, so Borca can reattach later. Save any work in those Borca terminals first; **Quit Completely...** in the same menus stops Borca's own terminal sessions too. Herdr's terminal sessions are separate and keep running.

**Optional uninstall**, each on either computer:

1. Before removing the app, save and close any unfinished work in Borca's own terminals. In Borca open **Settings → Advanced → Uninstall → Uninstall Orca** and click **Uninstall**. This removes the agent status hooks Borca added ("hooks in …"), its CLI and its `orca serve` server, and can stop its terminal background process. Its note says "Projects, worktrees and Orca settings stay." If another Orca build is installed, hooks shared with it stay.
2. Windows: click **Open uninstaller**, or uninstall **Borca** from Windows Settings → Apps → Installed apps. macOS: quit Borca, then drag **Borca** from Applications to the Trash.

To keep using Borca but turn off only these customizations, set `"enabled": false` in that profile's `task-stages.json`. To disable account routing for one project, pick **Default (~/.claude / cswap)** on its card.

The profile folder can be left, which makes reinstalling pick everything up again, or deleted. Nothing else changes: Herdr tabs keep running, cswap keeps switching `~/.claude`, the Grok Bot keeps its memory, and the DL repos are exactly as Herdr and git left them.

Why nothing else changes:

- **Reply / Allow / Always / Deny** on a Herdr card run `hc send` or `hc keys` against a tab seen in the latest poll. That is the same as typing in Herdr yourself. Borca keeps no record of it, and Herdr's history is the record.
- **Git link** is read-only (§7 of `docs/task-stages.md`). PR status comes from Orca's GitHub data. Auto-Done only moves a card on the board.
- **Claude account routing** affects only child processes Borca spawns. Nothing global is changed.

## Per-project Claude account (`CLAUDE_CONFIG_DIR`)

Add to `task-stages.json` (Windows paths; forward slashes or escaped backslashes both work):

```json
{
  "enabled": true,
  "claudeAccounts": {
    "zhy": { "label": "zhy", "configDir": "C:/Users/User/.claude-zhy" },
    "duricor": { "label": "duricor", "configDir": "C:/Users/User/.claude-duricor" },
    "personal": { "label": "personal", "configDir": "C:/Users/User/.claude-personal" }
  },
  "projectClaudeAccount": {
    "C:/Users/User/Documents/DL/mayou": "zhy",
    "xiaoyao": "duricor",
    "lele-client": "personal"
  }
}
```

In this example, a project that is not listed, such as `fanqie`, is unset and keeps the default environment: Claude uses `~/.claude` and its current `cswap` account, or an inherited `CLAUDE_CONFIG_DIR` if one exists. Removing a project's line has the same effect.

For the MacBook Pro, use macOS absolute paths such as `"/Users/<you>/code/orca"` for the project and `"configDir": "/Users/<you>/.claude-personal"`.

- **Keys in `projectClaudeAccount`**: a key containing `/` or `\` (or a drive letter) is a folder path, matched exactly against the terminal's worktree folder first, then its Orca repo root. Separators and trailing slashes don't matter, and Windows paths match case-insensitively. Any other key is a Herdr space, then an Orca repo name, matched case-insensitively. A space only applies to folders listed for it in `git.repoPaths` or `herdr.taskWorktrees`.
- **Precedence**: path, then space, then project name. The first mapping that matches decides. If it names an account missing from `claudeAccounts`, nothing is routed: Default is used, and the card says so.
- **Invalid entries are ignored**: an account needs a key of letters, digits, `.`, `_` or `-` and an absolute `configDir`. `~` is not accepted, because env vars don't expand it.
- **Picker**: an expanded Herdr card (board or Tasks-tab detail pane) shows **Claude account** with **Default (~/.claude / cswap)** plus your accounts. A pick saves under the card's repo path, or its space when it has no repo. **Default** removes every mapping that applies to that card. A collapsed card shows a small `Claude · <label>` pill when routed. The picker is hidden when `claudeAccounts` is empty.

What routing does, exactly (`src/main/task-stages/task-stages-claude-account-spawn.ts`, called from `src/main/ipc/pty/spawn/spawn-options-assembly.ts`):

- When Borca opens a terminal or agent pane for a mapped project, `CLAUDE_CONFIG_DIR=<configDir>` goes into that child's environment. This needs `"enabled": true` and a local shell: not SSH, WSL or a remote runtime. `claude` started in that terminal uses that account.
- An unmapped project's terminal gets its environment exactly as inherited. An inherited `CLAUDE_CONFIG_DIR` (for example from cswap) is neither changed nor removed.
- **Orca's own choice wins.** Borca does not route a launch when Orca already chose for it: an Orca-managed Claude account is selected, Orca injected a `CLAUDE_CONFIG_DIR` for the pane, or the project's Orca environment variables or Orca's Claude default env set `CLAUDE_CONFIG_DIR`. With Orca on its system default account, Borca's mapping applies. If you later select an Orca account, newly opened terminals follow Orca. Terminals already open keep the folder they were started with, because Orca's `claude` shell function treats a pane's own `CLAUDE_CONFIG_DIR` as an override.
- **Not covered:** Claude sessions that the Grok Bot starts inside Herdr are not spawned by Borca, so this routing never reaches them. They keep using whatever `~/.claude` / cswap selects. Borca does not inject anything into Herdr.
- Orca's folder-trust write for a new Claude pane targets the account Orca prepared, not the routed folder. A routed account may ask "trust this folder?" once per repo.

**Back to Default:** pick **Default (~/.claude / cswap)** on the card, or delete the entry (or the whole `projectClaudeAccount`) from `task-stages.json`. The file is re-read on change. Only terminals opened afterwards are affected; close and reopen a routed terminal to drop its `CLAUDE_CONFIG_DIR`.

## Phone over Tailscale (built into Orca, no Orca Cloud)

Pairing is upstream Orca. Labels are quoted from `src/renderer/src/i18n/locales/en.json` and the components named.

1. Desktop: open **Settings → Mobile** ("Control terminals and agents from your phone."; hidden on web clients, `settings-navigation-capability-sections.ts`). The sidebar's **Orca Mobile** page has the same flow as a 2-step wizard.
2. Connect both the computer and the phone to the same Tailscale network first.
   Under **Pair a phone**, **Connection**, choose **LAN**: "Phone must be on this Wi‑Fi or connected through Tailscale. No account needed." The other option, **Orca Relay**, is the cloud path and needs sign-in (`MobilePairingConnectionOptions.tsx`).
3. **This computer’s address**: select your computer's Tailscale address (100.64.0.0/10). An adapter named `tailscale*` or holding an `fd7a:115c:a1e0:` IPv6 address counts as Tailscale, and its 100.64.0.0/10 IPv4 address is picked first automatically (`pairing/network/pairing-network-interfaces.ts`, `tailnet-address.ts`, `pairing-address-auto-selection.ts`). To advertise a MagicDNS name instead, use **Add custom address…** ("for example a Tailscale hostname, IP address, or reverse-proxy URL"). The hint reads: "The phone must be able to reach this address on Tailscale or Wi‑Fi."
4. Click **Generate QR code** (or use the code already shown). On the phone (Tailscale connected), open Orca Mobile. On first use tap **Scan code**, or **Paste code** to paste the desktop's **Copy pairing code** value (`orca://pair?code=…`). If a computer is already paired, use **Pair a computer** in the phone app's computer list. Confirm with **Pair**. "A copied code works for up to 10 minutes." Each code makes its own device token.
5. To revoke a phone: **Paired phones**, then the trash button (**Remove**). "Removing a phone disconnects it immediately."

Transport: `ws://<address>:6768`. That is `DEFAULT_WS_PORT` in `src/main/runtime/rpc/server/runtime-rpc-pairing-types.ts`. If 6768 is busy, Orca picks a free port in 6770–6799 and remembers it (`ws-fallback-port-store.ts`). The desktop UI has no port setting (`orca serve --port` only). The socket is plain `ws`. Each phone authenticates with its device token, and traffic is end-to-end encrypted with the desktop key pinned in the QR code. The listener stays on `127.0.0.1` until the first network pairing, then binds all interfaces (`websocket-listener.ts`). No Orca Cloud is involved in LAN mode.

Platform differences:

- **Windows (packaged builds):** a notice may appear: "Allow phone connections through Windows Firewall", or "Windows marks this network as public". Its buttons are **Allow phone connections**, **Repair firewall access** and **Open network settings**. They add an elevated private-profile TCP rule for the port (`pairing/network/windows-mobile-firewall.ts`, `WindowsFirewallNotice.tsx`). If the Tailscale adapter's network is marked Public, Windows may still block the port. Allow it in the notice, or set that network to Private.
- **macOS:** the pairing code has no firewall handling of its own. If the macOS firewall is on, allow Borca when macOS asks. The phone app's troubleshooting text says "macOS: System Settings → Network → Firewall — allow Orca." A MagicDNS diagnostic hint exists for macOS (`macos-tailscale-dns-diagnostic.ts`).
- One mismatch: the desktop text says to scan "under Pair Desktop" in the phone app, but that label is not in the mobile app's English strings. The closest are "Pair a computer to view and run automations." and **Scan code** (`mobile/src/i18n/locales/en.json`).

Treat the QR code and copied pairing code as secrets: a paired phone can read workspace files, send terminal input and control agents. The phone connects only while Borca is open. Pairing gives access to Orca's own workspaces; it is not a separate connection to Herdr.

Fallback: pairing is Orca's own state in the profile. Removing the phone under **Paired phones**, or uninstalling, ends it. Herdr and Tailscale are unaffected.
