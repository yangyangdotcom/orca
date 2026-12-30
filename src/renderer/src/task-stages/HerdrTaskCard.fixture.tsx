import { defineFixture } from '../component-fixtures/component-fixture'
import type { TaskStageCardModel } from './task-stage-card-model'
import { HerdrTaskCardList } from './HerdrTaskCard'

const base: TaskStageCardModel = {
  key: 'xiaoyao/xiaoyao-stats-sx-gap',
  worktreeId: null,
  game: 'xiaoyao',
  task: 'stats-sx-gap',
  tabNames: ['xiaoyao-stats-sx-gap', 'xiaoyao-stats-sx-gap-review'],
  stage: 'build',
  reason: 'build started',
  statusId: 'in-progress',
  writable: false,
  flag: null,
  steps: [
    { label: 'Decode packet 0x3A', state: 'done' },
    { label: 'Wire server handler', state: 'in-progress' },
    { label: 'Client UI', state: 'todo' }
  ],
  override: null
}

export const herdrCards = defineFixture({
  width: 300,
  render: () => (
    <div className="p-3">
      <HerdrTaskCardList
        cards={[
          base,
          {
            ...base,
            key: 'lele/lele',
            game: 'lele',
            task: 'lele',
            tabNames: ['lele-plan', 'lele-client', 'lele-server'],
            flag: { kind: 'permission' },
            steps: null
          },
          {
            ...base,
            key: 'zhangxin/zhangxin-stats',
            game: 'zhangxin',
            task: 'stats',
            tabNames: ['zhangxin-stats-align'],
            flag: { kind: 'stalled', minutes: 15 }
          },
          {
            ...base,
            key: 'jinbaolai/jinbaolai-rules',
            game: 'jinbaolai',
            task: 'rules',
            tabNames: ['jinbaolai-rules'],
            stage: 'review',
            flag: { kind: 'offline' }
          }
        ]}
      />
    </div>
  )
})
