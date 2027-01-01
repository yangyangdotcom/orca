// The hide rules are shared with the phone board (main/task-stages/web-board); re-exported here.
export {
  boardHideAfterHours,
  boardHideReason,
  herdrCardPinned,
  latestActivityAt,
  type BoardHideCardInput,
  type BoardHideOptions,
  type BoardHideReason
} from '../../../shared/task-stages/task-stages-board-hide'

/** What the board would hide, by worktree id and by Herdr-only card key; computed every tick. */
export type BoardHiddenCards = {
  worktreeIds: readonly string[]
  herdrKeys: readonly string[]
}

export const NO_HIDDEN_CARDS: BoardHiddenCards = { worktreeIds: [], herdrKeys: [] }

export function sameHiddenCards(a: BoardHiddenCards, b: BoardHiddenCards): boolean {
  const same = (x: readonly string[], y: readonly string[]): boolean =>
    x.length === y.length && x.every((v, i) => v === y[i])
  return same(a.worktreeIds, b.worktreeIds) && same(a.herdrKeys, b.herdrKeys)
}

/**
 * Board visibility after the filter: drops hidden worktree cards from the upstream visible set
 * (host identities), except the active worktree. Returns the input set when nothing changes.
 */
export function filterBoardVisibleIds(args: {
  visibleIds: ReadonlySet<string>
  hiddenIdentities: ReadonlySet<string>
  keepIdentity: string | null
}): { visibleIds: ReadonlySet<string>; hiddenCount: number } {
  let hiddenCount = 0
  for (const identity of args.hiddenIdentities) {
    if (identity !== args.keepIdentity && args.visibleIds.has(identity)) {
      hiddenCount += 1
    }
  }
  if (hiddenCount === 0) {
    return { visibleIds: args.visibleIds, hiddenCount }
  }
  const next = new Set<string>()
  for (const identity of args.visibleIds) {
    if (identity === args.keepIdentity || !args.hiddenIdentities.has(identity)) {
      next.add(identity)
    }
  }
  return { visibleIds: next, hiddenCount }
}

export function showHiddenStorageKey(profileId: string | null): string {
  return `borca.taskStages.board.showHidden:${profileId ?? 'default'}`
}

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>

export function readShowHidden(storage: KeyValueStorage | null, profileId: string | null): boolean {
  try {
    return storage?.getItem(showHiddenStorageKey(profileId)) === '1'
  } catch {
    return false
  }
}

export function writeShowHidden(
  storage: KeyValueStorage | null,
  profileId: string | null,
  showHidden: boolean
): void {
  try {
    storage?.setItem(showHiddenStorageKey(profileId), showHidden ? '1' : '0')
  } catch {
    // Storage full or blocked: the toggle still works for this session.
  }
}

/** Herdr-only cards the lanes should mount: all of them while showing hidden, else the rest. */
export function visibleHerdrCards<T extends { key: string }>(
  cards: readonly T[],
  hidden: BoardHiddenCards,
  showHidden: boolean
): readonly T[] {
  if (showHidden || hidden.herdrKeys.length === 0) {
    return cards
  }
  const keys = new Set(hidden.herdrKeys)
  return cards.filter((card) => !keys.has(card.key))
}

/** "Show N hidden" counts what the filter is hiding right now, worktree and Herdr-only cards. */
export function hiddenCardCount(args: {
  enabled: boolean
  hidden: BoardHiddenCards
  hiddenWorktreeCount: number
}): number {
  return args.enabled ? args.hiddenWorktreeCount + args.hidden.herdrKeys.length : 0
}
