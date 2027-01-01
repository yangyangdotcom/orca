import type { LinkTabInput, UnlinkTabInput } from './task-store-input'
import {
  bump,
  canSeeTask,
  checkRevision,
  commit,
  isoTime,
  requireOpen,
  requireVisibleTask,
  type ChangedTask,
  type Mutation,
  type ProjectState
} from './task-store-mutations'
import { registryBotForSpace } from './task-store-registry'
import { STORE_LIMITS, TaskStoreError, actorOf, type StoreIdentity } from './task-store-types'

/**
 * Herdr tab links of a task (spec 2.2 "attach"). A link is only a record: nothing here opens,
 * types into or closes a terminal. A bot may link tabs of its own Herdr spaces; the lead bot any
 * space of its project; Ben any space. A terminal belongs to one open task at a time.
 */

const sameTerminal = (
  link: { machine: string; terminal: string },
  machine: string,
  terminal: string
): boolean => link.machine === machine && link.terminal.toLowerCase() === terminal.toLowerCase()

export function linkStoreTab(
  state: ProjectState,
  identity: StoreIdentity,
  id: string,
  input: LinkTabInput,
  now: number
): Mutation {
  const task = requireVisibleTask(state, identity, id)
  checkRevision(task, input.ifRevision)
  requireOpen(task, 'link a tab')
  const owner = registryBotForSpace(state.registry, input.machine, input.space)
  if (!owner && identity.kind !== 'admin') {
    throw new TaskStoreError(
      'forbidden',
      `Herdr space ${input.machine}/${input.space} belongs to no bot of project ${state.registry.project.id}`
    )
  }
  if (owner && identity.kind === 'bot' && !identity.lead && owner.id !== identity.bot) {
    throw new TaskStoreError(
      'forbidden',
      `Herdr space ${input.machine}/${input.space} belongs to another bot`
    )
  }
  const at = isoTime(now)
  const changed: ChangedTask[] = []
  // A terminal belongs to one open task at a time: linking it here moves it from the other task.
  for (const other of state.file.tasks) {
    if (
      other.id === task.id ||
      other.state !== 'open' ||
      !other.links.some((l) => sameTerminal(l, input.machine, input.terminal))
    ) {
      continue
    }
    if (!canSeeTask(identity, other)) {
      throw new TaskStoreError(
        'invalid-state',
        `terminal ${input.machine}/${input.terminal} is linked to a task of another bot; ask the lead bot to move it`
      )
    }
    changed.push({
      type: 'unlinked',
      task: bump(
        {
          ...other,
          links: other.links.filter((l) => !sameTerminal(l, input.machine, input.terminal))
        },
        at
      ),
      detail: { machine: input.machine, terminal: input.terminal, movedTo: task.id }
    })
  }
  const link = {
    backend: 'herdr' as const,
    machine: input.machine,
    space: input.space,
    terminal: input.terminal,
    tab: input.tab,
    role: input.role,
    linkedAt: at,
    by: actorOf(identity)
  }
  const existing = task.links.find((l) => sameTerminal(l, input.machine, input.terminal))
  if (
    existing &&
    existing.space === link.space &&
    existing.tab === link.tab &&
    existing.role === link.role &&
    changed.length === 0
  ) {
    return { file: state.file, events: [], task }
  }
  const others = task.links.filter((l) => !sameTerminal(l, input.machine, input.terminal))
  if (others.length + 1 > STORE_LIMITS.linksPerTask) {
    throw new TaskStoreError('too-large', `a task holds at most ${STORE_LIMITS.linksPerTask} links`)
  }
  changed.push({
    task: bump({ ...task, links: [...others, link] }, at),
    detail: { machine: link.machine, space: link.space, terminal: link.terminal, role: link.role }
  })
  return commit(state, identity, 'linked', changed, at)
}

export function unlinkStoreTab(
  state: ProjectState,
  identity: StoreIdentity,
  id: string,
  input: UnlinkTabInput,
  now: number
): Mutation {
  const task = requireVisibleTask(state, identity, id)
  checkRevision(task, input.ifRevision)
  const matches = task.links.filter(
    (l) =>
      l.terminal.toLowerCase() === input.terminal.toLowerCase() &&
      (input.machine === null || l.machine === input.machine)
  )
  if (matches.length === 0) {
    throw new TaskStoreError('not-found', `terminal ${input.terminal} is not linked to ${task.id}`)
  }
  if (input.machine === null && new Set(matches.map((l) => l.machine)).size > 1) {
    throw new TaskStoreError(
      'invalid',
      `terminal ${input.terminal} is linked on several machines; pass machine`
    )
  }
  const at = isoTime(now)
  const next = bump({ ...task, links: task.links.filter((l) => !matches.includes(l)) }, at)
  const detail = { machine: matches[0]!.machine, terminal: matches[0]!.terminal }
  return commit(state, identity, 'unlinked', [{ task: next, detail }], at)
}
