# Borca live board and phone board

Two Borca-only additions to the Workspace task-stage board ([task-stages.md](task-stages.md)):

1. **Live desktop board**: cards update about a second after something changes in Herdr. They also show what each agent is doing right now.
2. **Phone board**: a read-only web page with the same board, served by Borca over Tailscale. **Off by default.**

Both can also show Herdr tasks per bot and project instead of per stage: see [borca-bots-view.md](borca-bots-view.md) (Stages | Bots switch, project filter, bot mapping). Since borca.16 Bots opens on an attention-first **Overview** (needs you first, active bots, the others as tiles) on the desktop and the phone, with **Detailed** for the lanes: [borca-bots-view.md](borca-bots-view.md), "Overview".

Both only read from Herdr. Borca runs only `herdr-app ls`, `hc get <t> --json`, `hc read <t> --lines N` and, new here, `hc events --json`. Nothing here sends to, kills, labels or otherwise changes a Herdr terminal. The read-only guard in `src/main/task-stages/herdr-commands.ts` refuses any other command.

## 1. Live desktop board

### What changed

- **Herdr events.** While task-stages and the Herdr bridge are on, Borca runs one `hc events --json`. It is mesh-wide: one stream covers this machine and every connected machine. It goes through `herdr.commandPrefix` like the other hc commands, so `["ssh", "desktop"]` runs it on the desktop. These trigger a re-poll:
  - `status`, `turn`, `created`, `removed`, `finished`, `title`, `lost` and `restarted` events;
  - the snapshot line sent on (re)connect, and `missed`;
  - any line Borca cannot classify.

  The re-poll starts 250 ms after the first event. A burst becomes one poll, and event-triggered polls start at most once a second. Heartbeats and `keep` / `size` / `doc` / `labels` facts are ignored.

- **Full re-poll, not a partial one.** A poll costs about 0.3 s, and stages depend on the whole task (grouped tabs, checklists, decisions, repo). Re-reading everything keeps a single code path.
- **Polling stays.** The `pollSeconds` interval poll keeps running underneath as a safety net. If the stream is down, the board simply falls back to interval polling.
- **Supervision.** If the stream exits, fails to start, or prints nothing for 45 s (Herdr sends a heartbeat every 15 s), Borca kills it and restarts it. The wait starts at 1 s and doubles up to 60 s. It goes back to 1 s after a run that lasted at least a minute and printed something. Each restart logs one line: `task-stages: hc events stopped (…); polling continues, retrying in N s`. The stream follows config reloads: it stops when the feature is turned off, and restarts when `hc` or `commandPrefix` changes. It is killed when the service stops and on app quit.
- **Live sub-progress on Herdr cards.** Each session in the snapshot now carries `activity` (Herdr `status.msg`), `stateSince` (`status_ms`) and `turns` (`turn`). These fields are optional and additive. The card shows one compact line, for example `Editing src/app.ts · working 3m 05s · turn 12`. The time in state ticks every second. Build steps done/total appear in that line when the card has no step strip; Build and Review cards already show it in their strip. The line describes the tab waiting on permission if there is one, else a working tab, else the most recently changed tab.
- **Last output auto-refresh.** An expanded card re-reads its selected tab's output every 2.5 s while the card is open and the window is visible. It pauses when the card is collapsed, the window is hidden, or the card unmounts. Reads never overlap.

### Config

In the profile's `task-stages.json`:

| Key            | Default | Meaning                                                                                  |
| -------------- | ------- | ---------------------------------------------------------------------------------------- |
| `herdr.events` | `true`  | Run `hc events --json` and re-poll on changes. `false` leaves only the interval polling. |

The stream runs only when `enabled`, `herdr.enabled` and `herdr.events` are all true.

## 2. Phone board

A mobile-first, read-only page with the same board.

- **Needs you** at the top: cards with a permission prompt, a stall, or in the Needs-you stage.
- Below that, the other cards grouped by stage: Plan, Build, Review, Done.
- Each card shows its machine, space and task, current activity, time in state (ticking), turn, steps and flag.
- It updates live over Server-Sent Events from the same snapshot broadcast the desktop window gets.
- Tap a card to see its tabs and the last output lines of one tab. Reads are limited to one per terminal per 2 s and five per 10 s overall.
- **Show hidden** / **Hide finished** uses the desktop board's hide rules: Done cards, and cards idle for `board.hideFinishedAfterHours`. The choice is remembered on the phone (localStorage).
- There are **no write actions**: no send, no stage moves, no close, no jump. The server answers only `GET`.

Stages on the phone come from the same engine as desktop Herdr-only cards. A Herdr card linked to an Orca worktree can briefly differ from the desktop column, because the desktop also uses that worktree's stored status. Orca-only worktree cards (no Herdr terminals) are not shown.

### Config

In the profile's `task-stages.json` (`enabled` must be true too):

```json
"webBoard": { "enabled": false, "port": 6790, "bind": "tailscale" }
```

| Key                | Default     | Meaning                                                                                                                                                    |
| ------------------ | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `webBoard.enabled` | `false`     | Nothing listens until this is `true`.                                                                                                                      |
| `webBoard.port`    | `6790`      | TCP port, 1024–65535.                                                                                                                                      |
| `webBoard.bind`    | `tailscale` | `"tailscale"`: this machine's Tailscale IPv4 (100.64.0.0/10), found automatically. Or an explicit IPv4 that is itself a Tailscale address of this machine. |

`"127.0.0.1"` is also accepted, **for local testing only**. A phone cannot reach it, and Borca logs a reminder.

`0.0.0.0`, `::`, LAN addresses (192.168.x, 10.x, …) and host names are **always refused**. Borca logs `task-stages: phone board not listening: refusing to bind …` and does not listen.

Changes apply on the next config reload, within `pollSeconds`: turning it on or off, or changing the port or address, starts, stops or rebinds the server. If there is no Tailscale address (Tailscale not running), Borca does not listen. It logs that once and checks again on every reload, so it starts by itself once Tailscale comes up.

When `webBoard.enabled` is on, Borca starts polling Herdr about 5 s after launch, even if the Workspace board was never opened.

### Turn it on

1. Make sure Tailscale is running on the computer with Borca and on the phone, signed in to the same tailnet.
2. In the active Borca profile folder, edit `task-stages.json` and add `"webBoard": { "enabled": true }`. Keep `"enabled": true` at the top level.
3. Within one poll, Borca's main log shows the phone link once:

   ```
   task-stages: phone board listening; open http://100.x.y.z:6790/?token=<token>
   ```

   The token is also saved in the profile folder as `task-stages-web-token` (mode 0600). To rebuild the link from it: `http://<Tailscale IPv4>:6790/?token=<contents of that file>`. `tailscale ip -4` prints the address. There is no settings screen for it, because task-stages has no settings UI.

### Open it on the phone

1. Send yourself the link (for example through a notes app synced only to you) and open it on the phone.
2. The first visit turns the token into a cookie (HttpOnly, SameSite=Strict, one year) and redirects to the clean address, so the token leaves the address bar.
3. **Add to Home Screen**:
   - iPhone: Safari → Share → Add to Home Screen.
   - Android: Chrome → menu → Add to Home screen / Install app.

   It opens full screen as **Borca Board**. The home-screen app keeps its own cookies. The manifest's start address therefore carries the token, so the installed app signs itself in.

4. If the page ever says "signed out", open the full link with the token again.

### Security

- **Tailscale-only bind.** The server listens on this machine's Tailscale address only, so only devices on your tailnet can reach it. Tailscale encrypts the traffic (WireGuard). The page is plain HTTP, which is also why the cookie has no `Secure` flag.
- **Token.** 256 random bits, kept in the profile folder, never in a repo.
  - Every path needs it: the page, script, manifest, icons, stream and output reads. It can come as `?token=` (the first visit only), the cookie, or `Authorization: Bearer <token>`. Anything else gets 401.
  - It is compared in constant time (SHA-256 digests, `timingSafeEqual`).
  - The token appears in Borca's log when the server starts, and in the web manifest served to signed-in clients.
  - To revoke it, quit Borca, delete `task-stages-web-token`, and start Borca again. A new token and link are generated, and old links and cookies stop working.
- **Read-only.** Only `GET` is served. Output reads go through the same read-only `hc read` path the desktop card uses, and only for terminals currently on the board.
- **Headers.** The page is fully self-contained: no CDN, no inline script or style. Every response has:
  - `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; … frame-ancestors 'none'`
  - `Cache-Control: no-store`
  - `Referrer-Policy: no-referrer`
  - `X-Frame-Options: DENY`
  - `X-Content-Type-Options: nosniff`

### Turn it off

Set `"webBoard": { "enabled": false }` (or remove the block). The server closes at the next config reload and logs `task-stages: phone board stopped`. Turning task-stages off (`"enabled": false`) closes it too, and it always closes when Borca quits.

## Code map

All of it is Borca-only:

- `src/main/task-stages/`:
  - `herdr-events.ts`: stream and line parsing.
  - `task-stages-live-poll.ts`: debounce.
  - `task-stages-live.ts`: wiring.
  - `task-stages-web-board-startup.ts`
  - `web-board/`: config, bind, token, model, server, page assets.
- `src/shared/task-stages/task-stages-live-progress.ts` and `task-stages-board-hide.ts`.
- `src/renderer/src/task-stages/HerdrCardLiveLine.tsx`, `herdr-output-auto-refresh.ts` and `use-second-clock.ts`.

The only upstream hook-in is one line in `src/main/ipc/register-core-handlers/lazy-secondary-ipc-handlers.ts`, which starts the phone board at launch.

## Not verified against real Herdr

- The exact field layout of `hc events` event lines was never observed. The parser accepts JSON-RPC notifications (`method` with `params`) and plain objects with a `kind` / `type` field. It re-polls on anything else, which is safe but could poll more than needed if Herdr prints an unexpected line often.
- `status.msg` and `turn` in `hc get` are read as a string and a number.
- On Windows the stream is spawned directly, so `hc` must be a real `.exe` on PATH or an absolute path. A `.cmd` shim does not start; the stream keeps retrying and the board falls back to polling.
- The phone board was checked only on 127.0.0.1 with a fake snapshot (no Tailscale on the dev box). Still to try on a real phone:
  - Add to Home Screen, on iOS and Android;
  - the home-screen app signing itself in through the manifest start address.
