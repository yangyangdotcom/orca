import type { BotDefinition, BotProject, TaskStagesBots } from '../task-stages-bots'
import type { StoreBoardData } from './task-store-board'

/**
 * The board's bots plus the task store's (docs/borca-task-store.md, "Adding a bot"): a project
 * or bot that is in a registry.json but not in task-stages.json `bots` is added, after the
 * configured ones, so `orca borca-task admin add-bot` alone gives it a project button, a lane
 * and its avatar on the desktop and phone boards (central store and satellite mirrors alike).
 *
 * task-stages.json stays in charge: a configured project or bot keeps its config entry, a bot the
 * config removes (`"remove": true`) never comes back, and `"bots": { "fromStore": false }` turns
 * this off. Unavailable projects add nothing.
 */
export function withStoreRoster(
  bots: TaskStagesBots,
  store: StoreBoardData | undefined
): TaskStagesBots {
  if (!store || bots.fromStore === false) {
    return bots
  }
  const removed = new Set(bots.removed ?? [])
  const projects: BotProject[] = [...bots.projects]
  const list: BotDefinition[] = [...bots.bots]
  let changed = false
  for (const p of store.projects) {
    if (p.status !== 'ok' || !p.roster) {
      continue
    }
    if (!projects.some((x) => x.id === p.project)) {
      projects.push({ id: p.project, name: p.name, ...(p.prefix ? { prefix: p.prefix } : {}) })
      changed = true
    }
    for (const b of p.roster) {
      if (removed.has(b.id) || list.some((x) => x.id === b.id)) {
        continue
      }
      list.push({
        id: b.id,
        name: b.name,
        project: p.project,
        spaces: b.spaces.map((s) => ({ machine: s.machine, space: s.space })),
        ...(b.herdrPrefix ? { herdrPrefix: b.herdrPrefix } : {}),
        ...(b.avatar ? { avatar: { ...b.avatar } } : {}),
        ...(b.grokBotId ? { grokBotId: b.grokBotId } : {})
      })
      changed = true
    }
  }
  return changed ? { ...bots, projects, bots: list } : bots
}
