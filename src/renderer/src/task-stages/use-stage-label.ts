import { useTranslate } from '@/i18n/use-translate'
import type { TaskStage } from '#shared/task-stages/task-stages-types'

/** Plan / Build / Review / Needs you / Done, as the Bots view's rows and store cards say it. */
export function useStageLabel(): (stage: TaskStage) => string {
  const t = useTranslate()
  return (stage) =>
    stage === 'plan'
      ? t('taskStages.bots.stagePlan', 'Plan')
      : stage === 'build'
        ? t('taskStages.bots.stageBuild', 'Build')
        : stage === 'review'
          ? t('taskStages.bots.stageReview', 'Review')
          : stage === 'needs-you'
            ? t('taskStages.bots.stageNeedsYou', 'Needs you')
            : t('taskStages.bots.stageDone', 'Done')
}
