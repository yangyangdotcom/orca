import { parseTaskGroupKey } from './task-stages-roles'
import type { SessionState } from './task-stages-types'

/** A Tasks-tab row or detail pane, reduced to what can identify its Herdr task. */
export type WorkItemMatchInput = {
  kind: 'linear-issue' | 'github-pr' | 'github-issue'
  /** Linear key, e.g. "ZHY-144". */
  identifier?: string
  /** GitHub number; for Linear it is read from the identifier. */
  number?: number
  title: string
  /** PR head branch or Linear's suggested branch. */
  branchName?: string
  /** GitHub repository name ("mayou_apk-client" or "owner/mayou_apk-client"). */
  repoName?: string
  /** Linear project name. */
  projectName?: string
}

/** The fields of a live Herdr card the matcher reads (TaskStageCardModel satisfies it). */
export type WorkItemMatchCard = {
  /** "<game>/<stem>" or "<machine>:<game>/<stem>". */
  key: string
  game: string
  machine?: string | null
  task: string
  tabNames: readonly string[]
  tabs?: readonly { state: SessionState }[]
}

export type WorkItemMatchRule = 'link' | 'linear-key' | 'number' | 'branch'
export type WorkItemMatch<C extends WorkItemMatchCard> = { card: C; rule: WorkItemMatchRule }

const MIN_STEM_LENGTH = 3
const MIN_GAME_LENGTH = 3
/** Trailing words that name a tab's role or a code side, not the task itself. */
const ROLE_TOKENS = new Set([
  'plan',
  'planner',
  'review',
  'reviewer',
  'client',
  'server',
  'backend',
  'frontend',
  'be',
  'fe',
  'code',
  'align',
  'parity',
  'impl'
])
const DATE_TOKEN = /^(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/
const VERSION_TOKEN = /^v\d+$/
const LINEAR_KEY = /^([a-z][a-z0-9]*)-(\d+)$/i

export function tokenize(text: string | undefined | null): string[] {
  if (!text) {
    return []
  }
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

function indexOfRun(haystack: readonly string[], needle: readonly string[]): number {
  if (needle.length === 0 || needle.length > haystack.length) {
    return -1
  }
  outer: for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) {
        continue outer
      }
    }
    return i
  }
  return -1
}

function containsRun(haystack: readonly string[], needle: readonly string[]): boolean {
  return indexOfRun(haystack, needle) !== -1
}

function sameRun(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((token, i) => token === b[i])
}

const isDigits = (token: string): boolean => /^\d+$/.test(token)

/** 8-digit YYYYMMDD tokens are dates (branch and task prefixes), never issue numbers. */
export function isDateToken(token: string): boolean {
  return DATE_TOKEN.test(token)
}

/** Task words of a branch or task name: no prefix path, leading dates, version or role suffixes. */
export function stemTokens(name: string | undefined | null): string[] {
  if (!name) {
    return []
  }
  const lastSegment = name.slice(name.lastIndexOf('/') + 1)
  const tokens = tokenize(lastSegment)
  while (tokens.length > 0 && isDateToken(tokens[0]!)) {
    tokens.shift()
  }
  // A trailing "-v0.1" splits into "v0", "1".
  const version = tokens.findIndex(
    (token, i) => i > 0 && VERSION_TOKEN.test(token) && tokens.slice(i + 1).every(isDigits)
  )
  if (version !== -1) {
    tokens.length = version
  }
  while (tokens.length > 1 && ROLE_TOKENS.has(tokens.at(-1)!)) {
    tokens.pop()
  }
  return tokens
}

function linearNumber(identifier: string | undefined): number | null {
  const match = identifier ? LINEAR_KEY.exec(identifier.trim()) : null
  return match ? Number(match[2]) : null
}

function itemNumber(item: WorkItemMatchInput): number | null {
  const value =
    item.kind === 'linear-issue' ? (linearNumber(item.identifier) ?? item.number) : item.number
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null
}

function repoTail(repoName: string): string {
  return repoName.slice(repoName.lastIndexOf('/') + 1)
}

/** Keys a workItemLinks entry may use for this item, lower-cased. */
export function workItemLinkKeys(item: WorkItemMatchInput): string[] {
  const keys: string[] = []
  if (item.identifier) {
    keys.push(item.identifier.trim().toLowerCase())
  }
  const number = itemNumber(item)
  if (number !== null && item.kind !== 'linear-issue') {
    if (item.repoName) {
      keys.push(`${item.repoName.toLowerCase()}#${number}`)
      const tail = repoTail(item.repoName).toLowerCase()
      if (tail !== item.repoName.toLowerCase()) {
        keys.push(`${tail}#${number}`)
      }
    }
    keys.push(`${item.kind === 'github-pr' ? 'pr' : 'issue'}#${number}`)
  }
  return keys
}

/** Every way a link value may name this card, lower-cased. */
export function cardLinkAliases(card: WorkItemMatchCard): string[] {
  const { stem } = parseTaskGroupKey(card.key)
  const game = card.game.toLowerCase()
  const names = [...new Set([stem.toLowerCase(), card.task.toLowerCase()])].filter(Boolean)
  const machine = (card.machine ?? 'local').toLowerCase()
  const aliases = new Set([card.key.toLowerCase()])
  for (const name of names) {
    aliases.add(`${game}/${name}`)
    aliases.add(`${machine}/${game}/${name}`)
    aliases.add(`${machine}:${game}/${name}`)
  }
  return [...aliases]
}

type CardTokens = {
  card: WorkItemMatchCard
  game: string[]
  /** Token lists of the task, its stem and every tab name. */
  names: string[][]
  /** Task words with the game prefix and role suffixes removed. */
  core: string[]
}

function cardTokens(card: WorkItemMatchCard): CardTokens {
  const { stem } = parseTaskGroupKey(card.key)
  const game = tokenize(card.game)
  const names = [card.task, stem, ...card.tabNames].map(tokenize).filter((t) => t.length > 0)
  let core = stemTokens(card.task)
  if (game.length > 0 && indexOfRun(core, game) === 0 && core.length > game.length) {
    core = core.slice(game.length)
  }
  return { card, game, names, core }
}

function gameSignal(game: readonly string[], fields: readonly string[][]): boolean {
  return game.join('').length >= MIN_GAME_LENGTH && fields.some((f) => containsRun(f, game))
}

function activity(card: WorkItemMatchCard): number {
  const states = card.tabs?.map((tab) => tab.state) ?? []
  if (states.includes('permission')) {
    return 2
  }
  return states.includes('working') ? 1 : 0
}

function pickBest<C extends WorkItemMatchCard>(cards: C[]): C | null {
  if (cards.length === 0) {
    return null
  }
  return [...cards].sort(
    (a, b) => activity(b) - activity(a) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  )[0]!
}

/**
 * The live Herdr card a work item belongs to, or null. Rules, strongest first; the first rule
 * with any hit wins, ties go to the more active card, then the smaller key:
 *   1. herdr.workItemLinks entry for the item (identifier, repo#number, pr#n / issue#n);
 *   2. the full Linear key ("zhy-144") as a run of tokens in the task or a tab name;
 *   3. the item number as a whole token in the task or a tab, plus the card's game named by the
 *      repo, project, branch or title (a bare number never matches; dates are not numbers);
 *   4. the branch stem (prefix path, date, version and role words removed, >= 3 chars) equal to
 *      the card's task, with the game named somewhere when live cards span several games.
 */
export function matchWorkItemToHerdrCard<C extends WorkItemMatchCard>(
  item: WorkItemMatchInput,
  cards: readonly C[],
  workItemLinks: Readonly<Record<string, string>> = {}
): WorkItemMatch<C> | null {
  if (cards.length === 0) {
    return null
  }
  const linked = linkedCard(item, cards, workItemLinks)
  if (linked) {
    return { card: linked, rule: 'link' }
  }
  const all = cards.map(cardTokens)
  const signalFields = [item.repoName, item.projectName, item.branchName, item.title].map(tokenize)

  const identifier = item.kind === 'linear-issue' ? item.identifier?.trim() : undefined
  if (identifier && LINEAR_KEY.test(identifier)) {
    const key = tokenize(identifier)
    const hits = all.filter((c) => c.names.some((name) => containsRun(name, key)))
    const best = pickBest(hits.map((c) => c.card as C))
    if (best) {
      return { card: best, rule: 'linear-key' }
    }
  }

  const number = itemNumber(item)
  if (number !== null && !isDateToken(String(number))) {
    const token = String(number)
    const hits = all.filter(
      (c) => gameSignal(c.game, signalFields) && c.names.some((name) => name.includes(token))
    )
    const best = pickBest(hits.map((c) => c.card as C))
    if (best) {
      return { card: best, rule: 'number' }
    }
  }

  const branch = stemTokens(item.branchName)
  if (branch.length > 0) {
    const games = new Set(all.map((c) => c.game.join('-')))
    const hits = all.filter((c) => {
      if (c.core.join('').length < MIN_STEM_LENGTH || c.core.every(isDigits)) {
        return false
      }
      const branchCore =
        c.game.length > 0 && indexOfRun(branch, c.game) === 0 ? branch.slice(c.game.length) : branch
      if (!sameRun(branchCore, c.core)) {
        return false
      }
      return games.size === 1 || gameSignal(c.game, signalFields)
    })
    const best = pickBest(hits.map((c) => c.card as C))
    if (best) {
      return { card: best, rule: 'branch' }
    }
  }
  return null
}

function linkedCard<C extends WorkItemMatchCard>(
  item: WorkItemMatchInput,
  cards: readonly C[],
  workItemLinks: Readonly<Record<string, string>>
): C | null {
  const entries = Object.entries(workItemLinks)
  if (entries.length === 0) {
    return null
  }
  const links = new Map(entries.map(([k, v]) => [k.trim().toLowerCase(), v.trim().toLowerCase()]))
  for (const key of workItemLinkKeys(item)) {
    const target = links.get(key)
    if (!target) {
      continue
    }
    const best = pickBest(cards.filter((card) => cardLinkAliases(card).includes(target)))
    if (best) {
      return best
    }
  }
  return null
}
