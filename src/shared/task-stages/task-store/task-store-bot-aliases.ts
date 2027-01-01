import type { StoreRegistry, StoreRegistryBot } from './task-store-types'

/**
 * Game names and aliases that identify a bot in free text (docs/borca-task-store.md, "Owner
 * bot"). Used by the Linear import on issue titles and Linear project names, only against the
 * bots of the project being imported: an alias of a bot that is not registered matches nothing.
 *
 * Keyed by bot id. registry.json may override a bot's list with its own "aliases".
 */
export const DEFAULT_BOT_ALIASES: Readonly<Record<string, readonly string[]>> = {
  // zhy: PokerAssistorService ("MS 雀姬", "PAS") belongs to the lead bot @zhy.
  zhy: ['MS 雀姬', 'PAS PokerAssistorService', 'PokerAssistorService', 'PAS'],
  fanqie: ['番茄', '貴州番茄', '贵州番茄', '贵州捉鸡', '貴州捉鸡'],
  xiaoyao: ['逍遥', '逍遥龙岩'],
  zhangxin: ['掌心'],
  mayou: ['麻友圈'],
  lele: ['乐乐'],
  jinbaolai: ['金宝来'],
  vision: ['雀魂', 'DL Vision', 'majsoul'],
  // Duricor sub-bots (their real Grok bot ids).
  '78de0b09-f5e2-41a2-9e43-a5413ae7ac77': ['WPT'],
  'dc4cbd99-dc2c-4768-8a5c-9c7283029de0': ['EMC']
}

export function botAliases(bot: StoreRegistryBot): readonly string[] {
  return bot.aliases ?? DEFAULT_BOT_ALIASES[bot.id] ?? []
}

const ASCII_ONLY = /^[\x20-\x7e]+$/

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Where an alias first occurs in text, or -1. Latin aliases ("PAS", "EMC", "DL Vision") match as
 * whole words, case-insensitive, with any spacing between their words, so "PAS" never matches
 * "PASSWORD". Other aliases (Chinese game names) match as substrings, spaces ignored likewise.
 */
function aliasIndex(text: string, alias: string): number {
  const words = alias.trim().split(/\s+/).map(escapeRegex)
  if (words.length === 0 || words[0] === '') {
    return -1
  }
  const body = words.join('\\s*')
  const pattern = ASCII_ONLY.test(alias)
    ? new RegExp(`(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])`, 'i')
    : new RegExp(body)
  return text.search(pattern)
}

export type GameNameMatch = { bot: string } | { ambiguous: string[] } | null

/**
 * The bot whose alias is mentioned first in text. Several bots mentioned: the first one wins
 * ("番茄 fix, then port to 逍遥" → fanqie). Two different bots starting at the same position (an
 * alias of one inside an alias of the other) is ambiguous: no owner.
 */
export function botByGameName(registry: StoreRegistry, text: string | null): GameNameMatch {
  if (!text || text.trim() === '') {
    return null
  }
  let best: { index: number; bots: Set<string> } | null = null
  for (const bot of registry.bots) {
    for (const alias of botAliases(bot)) {
      const index = aliasIndex(text, alias)
      if (index === -1) {
        continue
      }
      if (!best || index < best.index) {
        best = { index, bots: new Set([bot.id]) }
      } else if (index === best.index) {
        best.bots.add(bot.id)
      }
    }
  }
  if (!best) {
    return null
  }
  return best.bots.size === 1 ? { bot: [...best.bots][0]! } : { ambiguous: [...best.bots] }
}
