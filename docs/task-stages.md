# Task-stage board (local customization)

Shows every task on the Workspace Board in one of five stages (Plan, Build, Review, Needs you, Done), moves cards automatically from session signals, puts a red flag on cards that need permission or have stalled, and shows a Build task's own checklist as a progress strip.

The feature is off unless `task-stages.json` exists in the Orca profile folder with `"enabled": true`. Without it the board behaves exactly as upstream.

## 1. Zero-code stage setup (columns only)

Statuses are stored per Orca profile (`ui.workspaceStatuses`), not per repo. Open the Workspace Board, then **Board settings → Statuses**:

1. Rename **Todo** to **Plan** (id stays `todo`).
2. Rename **In progress** to **Build** (id stays `in-progress`).
3. Rename **In review** to **Review** (id stays `in-review`).
4. **Add status** and rename it **Needs you**. Move it left until it sits between Review and Done.
5. **Done** stays (id `completed`).

Renaming keeps a status id. A newly added status gets an id seeded from its default label (`Status 5` → `status-5`), not from the name you type later, so the Needs you column usually has id `status-5`. Either put that id in `stageIds["needs-you"]`, or leave the default `needs-you`: when a configured id does not exist, the board falls back to the status whose label is the stage name (`Plan`, `Build`, `Review`, `Needs you`, `Done`, case-insensitive). If neither is found, that stage is never written.

This gives the columns only. Moving cards automatically needs the config file below.
