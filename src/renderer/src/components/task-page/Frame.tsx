import type { TaskPageGroups } from './task-page-groups'
import { TaskPageListChrome } from './ListChrome'
import { TaskPageContent } from './Content'
import { RailPage, RailPageBody } from '@/components/rail-page/RailPage'
import { TaskPageHerdrSection } from '@/task-stages/TaskPageHerdrSection'
import { githubDetailHerdrInput } from '@/task-stages/task-page-herdr-model'
export function TaskPageFrame({ groups }: { groups: TaskPageGroups }): React.JSX.Element | null {
  return (
    <RailPage>
      <TaskPageListChrome groups={groups} />
      <RailPageBody>
        <TaskPageHerdrSection item={githubDetailHerdrInput(groups)} placement="page-top" />
        <TaskPageContent groups={groups} />
      </RailPageBody>
    </RailPage>
  )
}
