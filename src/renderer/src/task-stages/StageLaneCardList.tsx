import React from 'react'
import { BotTaskRow } from './BotTaskRow'
import { HerdrTaskCard } from './HerdrTaskCard'
import type { TaskStageCardModel } from './task-stage-card-model'

/**
 * One Stages view lane's Borca cards (use-herdr-lane-cards.tsx). Herdr cards, and store tasks
 * with a linked tab or a question for Ben, are full cards. A store task with neither (most of
 * the imported Linear backlog) is a compact row, so a long backlog stays visible but short.
 */
export function StageLaneCardList({
  cards
}: {
  cards: readonly TaskStageCardModel[]
}): React.JSX.Element {
  const full = cards.filter((c) => !c.storeTask || c.tabs.length > 0 || c.storeTask.needsYou)
  const rows = cards.filter((c) => !full.includes(c))
  return (
    <div data-task-stages-herdr-cards="" className="mt-2">
      {full.map((card) => (
        <HerdrTaskCard key={card.key} card={card} />
      ))}
      {rows.length > 0 ? (
        <div data-task-store-lane-rows="">
          {rows.map((card) => (
            <BotTaskRow key={card.key} card={card} />
          ))}
        </div>
      ) : null}
    </div>
  )
}
