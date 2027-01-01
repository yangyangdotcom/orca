import React from 'react'
import {
  BOT_MARK_PATH,
  BOT_MARK_VIEWBOX,
  type BotAvatarLook
} from '../../../shared/task-stages/task-stages-bot-avatar'

/**
 * Round bot avatar on a Bots-view lane: initials on the bot's colour, with the robot mark in the
 * corner (docs/borca-bots-view.md). Initials and colours come from the shared model
 * (task-stages-bot-avatar.ts), already validated; the phone board draws the same markup.
 * Decorative: the lane name next to it is the accessible label.
 */
export function BotAvatar({ look }: { look: BotAvatarLook }): React.JSX.Element {
  const long = Array.from(look.initials).length > 2
  return (
    <span
      aria-hidden="true"
      data-task-stages-bot-avatar={look.initials}
      className={`relative inline-flex size-[22px] shrink-0 select-none items-center justify-center rounded-full font-bold leading-none ring-1 ring-black/10 dark:ring-white/25 ${
        long ? 'text-[7px]' : 'text-[9px]'
      }`}
      style={{ backgroundColor: look.background, color: look.foreground }}
    >
      {look.initials}
      {look.mark ? (
        <span className="absolute -bottom-[3px] -right-[3px] flex size-[10px] items-center justify-center rounded-full bg-foreground text-background ring-[1.5px] ring-worktree-sidebar">
          <svg viewBox={BOT_MARK_VIEWBOX} width="7" height="7" fill="currentColor">
            <path fillRule="evenodd" d={BOT_MARK_PATH} />
          </svg>
        </span>
      ) : null}
    </span>
  )
}
