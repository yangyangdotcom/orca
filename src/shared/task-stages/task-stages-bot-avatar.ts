import {
  BUNDLED_BOT_AVATAR_IMAGES,
  DEFAULT_BOT_AVATAR_IMAGES
} from './task-stages-bot-avatar-images'
import type { BotDefinition } from './task-stages-bots'

/**
 * Borca Bots view (docs/borca-bots-view.md): the avatar on each bot lane. A bot with a real Grok
 * Bot icon (bundled, or a PNG data URI from config) shows that icon; any other bot gets a round
 * badge with its initials, a per-bot colour and a small robot mark in the corner. Shared by the
 * desktop lane (BotAvatar.tsx) and the phone board (web-board-client.ts renders the same markup
 * from the lane data main computes here), so both sides always agree.
 *
 * Everything here ends up in HTML text, a style value or an image source, so overrides from
 * task-stages.json are validated to a short run of letters/digits, a #hex colour, a bundled icon
 * name or a self-contained PNG data URI; anything else is ignored.
 */

/** avatar.image "none": no icon, initials even where a bundled icon exists. */
export const NO_AVATAR_IMAGE = 'none'

/** task-stages.json bots.list[].avatar, after validation. */
export type BotAvatarOverride = {
  initials?: string
  /** Lower-case #rrggbb. */
  color?: string
  /** A BUNDLED_BOT_AVATAR_IMAGES name, NO_AVATAR_IMAGE, or a checked data:image/png;base64 URI. */
  image?: string
}

/** What a lane shows. Colours are always lower-case #rrggbb. */
export type BotAvatarLook = {
  initials: string
  background: string
  foreground: string
  /** Show the robot mark in the corner: initials badges of bots, not icons or Unassigned. */
  mark: boolean
  /**
   * The bot's real icon as a data:image/png;base64 URI, drawn instead of the initials badge.
   * Initials and colours stay filled in as the fallback.
   */
  image?: string
}

const WHITE = '#ffffff'
const INK = '#0f172a'

/**
 * Curated palette: Tailwind 700-level hues (plus amber-800 as a brown), each at least 4.5:1
 * against white initials, spread around the colour wheel so neighbouring lanes stay apart. The
 * same fill works on the light and the dark theme; the corner mark and a thin ring separate the
 * badge from the lane header.
 */
export const BOT_AVATAR_PALETTE: readonly string[] = [
  '#b91c1c', // red
  '#c2410c', // orange
  '#a16207', // yellow
  '#15803d', // green
  '#0f766e', // teal
  '#0e7490', // cyan
  '#1d4ed8', // blue
  '#4338ca', // indigo
  '#6d28d9', // violet
  '#a21caf', // fuchsia
  '#be185d', // pink
  '#92400e' // brown
]

/** The Unassigned lane: neutral slate, a question mark. */
export const UNASSIGNED_BOT_AVATAR: BotAvatarLook = {
  initials: '?',
  background: '#64748b',
  foreground: WHITE,
  mark: false
}

/**
 * The corner mark: a generic robot head (antenna spark, ears, two eyes), drawn for Borca. One
 * path, fill currentColor with fill-rule evenodd (the eyes are holes). Not a product logo.
 */
export const BOT_MARK_VIEWBOX = '0 0 16 16'
export const BOT_MARK_PATH = [
  // antenna spark and stem
  'M8 .8a1.4 1.4 0 1 1 0 2.8a1.4 1.4 0 1 1 0-2.8z',
  'M7.35 3.6h1.3V5h-1.3z',
  // head with two eye holes
  'M5 5h6a2.5 2.5 0 0 1 2.5 2.5V11a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 11V7.5A2.5 2.5 0 0 1 5 5z',
  'M7.2 9.2a1.3 1.3 0 1 1-2.6 0a1.3 1.3 0 1 1 2.6 0z',
  'M11.4 9.2a1.3 1.3 0 1 1-2.6 0a1.3 1.3 0 1 1 2.6 0z',
  // ears
  'M.9 8.1h1.2v3H.9z',
  'M13.9 8.1h1.2v3h-1.2z'
].join('')

/** The bots' shared name prefix ("@zhy Mayou"); initials come from the rest of the name. */
const IGNORED_NAME_PREFIX = 'zhy'
const MAX_OVERRIDE_INITIALS = 3
const OVERRIDE_INITIALS = /^[\p{L}\p{N}]+$/u
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u
const ASCII_ALNUM = /^[A-Za-z0-9]$/
/** One CJK or Hangul character is already as wide as two Latin initials. */
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
const PNG_DATA_URI_PREFIX = 'data:image/png;base64,'
/** Base64 of the 8-byte PNG signature (and the first IHDR length byte). */
const PNG_SIGNATURE_BASE64 = 'iVBORw0KGgo'
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/
/** About 96 KB of PNG: a lane icon needs a few KB; this bounds the snapshot and SSE size. */
export const MAX_AVATAR_DATA_URI = 131_072

function alnum(word: string | undefined): string[] {
  return word ? Array.from(word).filter((c) => LETTER_OR_DIGIT.test(c)) : []
}

/**
 * 1–2 initials from a bot name: "@" and the "zhy " prefix are ignored, then the first two letters
 * ("@zhy Mayou" → "Ma", "@jinbaolai" → "Ji"), or the first letters of two Latin words
 * ("Ben Lee" → "BL"), or a single CJK character. The bare "@zhy" bot is "Z", so it does not read
 * as Zhangxin's "Zh". Falls back to the id, then "?".
 */
export function botInitials(name: string, id = ''): string {
  let base = name.trim().replace(/^@+/, '').trim()
  const prefix = new RegExp(`^${IGNORED_NAME_PREFIX}\\s+`, 'i')
  base = base.replace(prefix, '').trim()
  if (base.toLowerCase() === IGNORED_NAME_PREFIX) {
    return IGNORED_NAME_PREFIX.charAt(0).toUpperCase()
  }
  const words = base.split(/\s+/).filter((w) => alnum(w).length > 0)
  const first = alnum(words[0])
  if (first.length === 0) {
    return id && id !== name ? botInitials(id) : '?'
  }
  if (WIDE.test(first[0]!)) {
    return first[0]!
  }
  const second = alnum(words[1])[0]
  if (second && ASCII_ALNUM.test(second)) {
    return (first[0]! + second).toUpperCase()
  }
  return first[0]!.toUpperCase() + (first[1] ? first[1].toLowerCase() : '')
}

/** "#ABC" / "#aabbcc" → "#aabbcc"; anything else (names, rgb(), url(), …) → null. */
export function normalizeAvatarColor(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const v = value.trim()
  if (!HEX_COLOR.test(v)) {
    return null
  }
  const hex = v.slice(1).toLowerCase()
  return `#${hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex}`
}

/** Override initials: 1–3 letters or digits after trimming; anything else → null. */
export function normalizeAvatarInitials(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const v = value.trim()
  const length = Array.from(v).length
  return length >= 1 && length <= MAX_OVERRIDE_INITIALS && OVERRIDE_INITIALS.test(v) ? v : null
}

/** A self-contained PNG data URI (base64, PNG signature, size-capped), else false. */
export function isPngDataUri(value: unknown): boolean {
  if (
    typeof value !== 'string' ||
    value.length > MAX_AVATAR_DATA_URI ||
    !value.startsWith(PNG_DATA_URI_PREFIX)
  ) {
    return false
  }
  const body = value.slice(PNG_DATA_URI_PREFIX.length)
  return body.length % 4 === 0 && body.startsWith(PNG_SIGNATURE_BASE64) && BASE64.test(body)
}

/**
 * Override image: a bundled icon name (case-insensitive), "none", or a PNG data URI. File paths,
 * file: / http(s): URLs, SVG or other data URIs and anything else → null, so nothing is ever
 * loaded from disk or the network.
 */
export function normalizeAvatarImage(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const v = value.trim()
  if (isPngDataUri(v)) {
    return v
  }
  const name = v.toLowerCase()
  if (name === NO_AVATAR_IMAGE) {
    return name
  }
  return Object.hasOwn(BUNDLED_BOT_AVATAR_IMAGES, name) ? name : null
}

/** bots.list[].avatar from task-stages.json; invalid fields are dropped one by one. */
export function parseBotAvatarOverride(value: unknown): BotAvatarOverride | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const raw = value as Record<string, unknown>
  const initials = normalizeAvatarInitials(raw.initials)
  const color = normalizeAvatarColor(raw.color)
  const image = normalizeAvatarImage(raw.image)
  if (!initials && !color && !image) {
    return null
  }
  return {
    ...(initials ? { initials } : {}),
    ...(color ? { color } : {}),
    ...(image ? { image } : {})
  }
}

/**
 * The icon a bot shows, as a PNG data URI, or null (initials badge): its avatar.image (a bundled
 * name or a data URI, "none" = no icon), else the bundled icon for its id.
 */
export function botAvatarImage(bot: { id: string; avatar?: BotAvatarOverride }): string | null {
  const chosen = bot.avatar?.image
  if (chosen === NO_AVATAR_IMAGE) {
    return null
  }
  if (chosen && isPngDataUri(chosen)) {
    return chosen
  }
  const name = chosen ?? DEFAULT_BOT_AVATAR_IMAGES[bot.id]
  return name && Object.hasOwn(BUNDLED_BOT_AVATAR_IMAGES, name)
    ? BUNDLED_BOT_AVATAR_IMAGES[name]!
    : null
}

function luminance(hex: string): number {
  const channel = (i: number): number => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

/** WCAG contrast ratio of two #rrggbb colours. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** White or dark initials, whichever reads better on the fill (for override colours). */
export function avatarForeground(background: string): string {
  return contrastRatio(background, WHITE) >= contrastRatio(background, INK) ? WHITE : INK
}

/** FNV-1a (32-bit) of the lower-case id: a bot's preferred palette slot. */
export function botColorHash(id: string): number {
  let h = 0x811c9dc5
  for (const ch of id.toLowerCase()) {
    h ^= ch.codePointAt(0)!
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

type AvatarBot = Pick<BotDefinition, 'id' | 'name' | 'project'> & {
  avatar?: BotAvatarOverride
}

/**
 * Avatars for a whole registry. Each bot starts at hash(id) mod palette size. Within a project
 * (lanes shown side by side), a slot already taken by an earlier bot, or by an override colour,
 * moves the later bot to the next free slot. With more bots than colours in one project, slots
 * are shared again. Deterministic for a given registry; an override colour pins a bot.
 */
export function botAvatarLooks(bots: readonly AvatarBot[]): Map<string, BotAvatarLook> {
  const size = BOT_AVATAR_PALETTE.length
  const taken = new Map<string, Set<number>>()
  const takenIn = (project: string): Set<number> => {
    let set = taken.get(project)
    if (!set) {
      set = new Set()
      taken.set(project, set)
    }
    return set
  }
  for (const bot of bots) {
    const at = bot.avatar?.color ? BOT_AVATAR_PALETTE.indexOf(bot.avatar.color) : -1
    if (at !== -1) {
      takenIn(bot.project).add(at)
    }
  }
  const out = new Map<string, BotAvatarLook>()
  for (const bot of bots) {
    const initials = bot.avatar?.initials ?? botInitials(bot.name, bot.id)
    const image = botAvatarImage(bot)
    const icon = image ? { mark: false, image } : { mark: true }
    const override = bot.avatar?.color
    if (override) {
      out.set(bot.id, {
        initials,
        background: override,
        foreground: avatarForeground(override),
        ...icon
      })
      continue
    }
    const used = takenIn(bot.project)
    const start = botColorHash(bot.id) % size
    let slot = start
    for (let step = 0; step < size; step += 1) {
      const probe = (start + step) % size
      if (!used.has(probe)) {
        slot = probe
        break
      }
    }
    used.add(slot)
    out.set(bot.id, {
      initials,
      background: BOT_AVATAR_PALETTE[slot]!,
      foreground: WHITE,
      ...icon
    })
  }
  return out
}
