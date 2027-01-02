import {
  BUNDLED_BOT_AVATAR_IMAGES,
  DEFAULT_BOT_AVATAR_IMAGES
} from './task-stages-bot-avatar-images'
import type { BotDefinition } from './task-stages-bots'
import {
  NO_AVATAR_IMAGE,
  avatarForeground,
  botAvatarColors,
  botInitials,
  isPngDataUri,
  type BotAvatarOverride
} from './task-stages-bot-avatar-core'

export * from './task-stages-bot-avatar-core'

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

type AvatarBot = Pick<BotDefinition, 'id' | 'name' | 'project'> & {
  avatar?: BotAvatarOverride
}

/**
 * Avatars for a whole registry. Colours come from botAvatarColors (task-stages-bot-avatar-core.ts):
 * hash(id) mod palette size, moved to the next free slot within a project; an override pins a bot.
 */
export function botAvatarLooks(bots: readonly AvatarBot[]): Map<string, BotAvatarLook> {
  const colors = botAvatarColors(bots)
  const out = new Map<string, BotAvatarLook>()
  for (const bot of bots) {
    const initials = bot.avatar?.initials ?? botInitials(bot.name, bot.id)
    const image = botAvatarImage(bot)
    const icon = image ? { mark: false, image } : { mark: true }
    const background = colors.get(bot.id)!
    out.set(bot.id, {
      initials,
      background,
      foreground: bot.avatar?.color ? avatarForeground(background) : WHITE,
      ...icon
    })
  }
  return out
}
