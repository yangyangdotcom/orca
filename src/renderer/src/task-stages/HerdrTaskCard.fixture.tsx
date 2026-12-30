import { defineFixture } from '../component-fixtures/component-fixture'
import type { TaskStageCardModel } from './task-stage-card-model'
import { HerdrTaskCardList } from './HerdrTaskCard'

const base: TaskStageCardModel = {
  key: 'xiaoyao/xiaoyao-stats-sx-gap',
  worktreeId: null,
  game: 'xiaoyao',
  task: 'stats-sx-gap',
  tabNames: ['xiaoyao-stats-sx-gap', 'xiaoyao-stats-sx-gap-review'],
  tabs: [
    { terminal: 't45', tab: 'xiaoyao-stats-sx-gap', role: 'build', state: 'working' },
    {
      terminal: 'mac-mini/t6',
      tab: 'xiaoyao-stats-sx-gap-review',
      role: 'review',
      state: 'done',
      lastMessage: 'Review complete'
    }
  ],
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

const MOCK_OUTPUT = [
  '● Read(src/stats/sx-gap.ts)',
  '  ⎿  Read 142 lines',
  '',
  '● Update(src/stats/sx-gap.ts)',
  '  ⎿  Updated with 6 additions',
  '',
  '✻ Worked for 1m 9s'
].join('\n')

/** Stubs the Herdr calls so the expanded card renders without the real backend. */
function stubHerdrApi(): void {
  Reflect.set(window.api, 'taskStages', {
    snapshot: async () => ({}),
    setOverride: async () => undefined,
    setWorktrees: async () => undefined,
    onChanged: () => () => undefined,
    readHerdrTab: async () => ({ ok: true, output: MOCK_OUTPUT }),
    focusHerdrTab: async () => ({ ok: true }),
    sendHerdrInput: async () => ({ ok: true }),
    respondHerdrPermission: async () => ({ ok: true })
  })
}

export const herdrCards = defineFixture({
  width: 300,
  setup: stubHerdrApi,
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
            tabs: [
              { terminal: 't1', tab: 'lele-plan', role: 'plan', state: 'idle' },
              { terminal: 't2', tab: 'lele-client', role: 'build', state: 'permission' },
              { terminal: 't3', tab: 'lele-server', role: 'build', state: 'unknown' }
            ],
            flag: { kind: 'permission' },
            steps: null
          },
          {
            ...base,
            key: 'zhangxin/zhangxin-stats',
            game: 'zhangxin',
            task: 'stats',
            tabNames: ['zhangxin-stats-align'],
            tabs: [{ terminal: 't7', tab: 'zhangxin-stats-align', role: 'plan', state: 'working' }],
            flag: { kind: 'stalled', minutes: 15 }
          },
          {
            ...base,
            key: 'jinbaolai/jinbaolai-rules',
            game: 'jinbaolai',
            task: 'rules',
            tabNames: ['jinbaolai-rules'],
            tabs: [{ terminal: 't8', tab: 'jinbaolai-rules', role: 'build', state: 'done' }],
            stage: 'review',
            flag: { kind: 'offline' }
          }
        ]}
      />
    </div>
  )
})

export const herdrCardExpanded = defineFixture({
  width: 300,
  setup: stubHerdrApi,
  render: () => (
    <div className="p-3">
      <HerdrTaskCardList cards={[base]} />
    </div>
  ),
  interact: (frame) => {
    frame.querySelector<HTMLButtonElement>('[data-task-stages-herdr-card] > button')?.click()
  }
})

export const herdrCardPermissionExpanded = defineFixture({
  width: 300,
  setup: stubHerdrApi,
  render: () => (
    <div className="p-3">
      <HerdrTaskCardList
        cards={[
          {
            ...base,
            tabs: [
              { terminal: 't2', tab: 'lele-client', role: 'build', state: 'permission' },
              { terminal: 't3', tab: 'lele-client-review', role: 'review', state: 'idle' }
            ],
            flag: { kind: 'permission' }
          }
        ]}
      />
    </div>
  ),
  interact: (frame) => {
    frame.querySelector<HTMLButtonElement>('[data-task-stages-herdr-card] > button')?.click()
  }
})
