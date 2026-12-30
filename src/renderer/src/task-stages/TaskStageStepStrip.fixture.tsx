import type React from 'react'
import { defineFixture } from '../component-fixtures/component-fixture'
import type {
  ChecklistStep,
  TaskFlag,
  TaskStage
} from '../../../shared/task-stages/task-stages-types'
import { TaskStageFlagBadge } from './TaskStageFlagBadge'
import { TaskStageStepStrip } from './TaskStageStepStrip'

const STEPS: ChecklistStep[] = [
  { label: 'Decode packet 0x3A', state: 'done' },
  { label: 'Wire server handler', state: 'done' },
  { label: 'Client UI', state: 'in-progress' },
  { label: 'Replay test', state: 'todo' },
  { label: '对账脚本', state: 'todo' }
]

// Stand-in for the board card shell, so the badge's overlap with the top edge is visible.
function CardShell(props: {
  title: string
  flag?: TaskFlag
  override?: TaskStage | null
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="relative rounded-lg border border-worktree-sidebar-border bg-card pt-1">
      <TaskStageFlagBadge
        flag={props.flag ?? null}
        override={props.override ?? null}
        onFollowAutomatic={() => {}}
      />
      <div className="truncate px-2.5 py-1.5 text-[12px] font-medium text-foreground">
        {props.title}
      </div>
      {props.children}
    </div>
  )
}

export const buildStrip = defineFixture({
  width: 280,
  render: () => (
    <div className="space-y-4 p-3">
      <CardShell title="xiaoyao-stats-sx-gap">
        <TaskStageStepStrip steps={STEPS} />
      </CardShell>
      <CardShell title="lele-rules" flag={{ kind: 'permission' }}>
        <TaskStageStepStrip steps={STEPS.slice(0, 3)} />
      </CardShell>
    </div>
  )
})

export const buildStripExpanded = defineFixture({
  width: 280,
  render: () => (
    <div className="p-3">
      <CardShell title="zhangxin-stats-align" flag={{ kind: 'stalled', minutes: 12 }}>
        <TaskStageStepStrip steps={STEPS} defaultExpanded />
      </CardShell>
    </div>
  )
})

export const reviewCountAndFlags = defineFixture({
  width: 280,
  render: () => (
    <div className="space-y-4 p-3">
      <CardShell title="mayou-mjstats-sx-parity">
        <TaskStageStepStrip steps={STEPS.map((s) => ({ ...s, state: 'done' }))} countOnly />
      </CardShell>
      <CardShell title="jinbaolai-rules" flag={{ kind: 'offline' }} />
      <CardShell title="fanqie-jx" override="review" />
      <CardShell title="lele-client" flag={{ kind: 'stalled', minutes: 47 }} override="build" />
    </div>
  )
})
