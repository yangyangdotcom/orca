import type { ChecklistStep, ChecklistStepState } from './task-stages-types'

const ITEM = /^\s*[-*+] \[([ xX~])\] (.+?)\s*$/
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/
const BUILD_HEADINGS = new Set(['build steps', '构建步骤'])
const MARK: Record<string, ChecklistStepState> = {
  ' ': 'todo',
  '~': 'in-progress',
  x: 'done',
  X: 'done'
}
const MAX_STEPS = 40
const MAX_LABEL = 80

function buildSectionLines(lines: string[]): string[] {
  const start = lines.findIndex((line) => {
    const m = HEADING.exec(line)
    return m ? BUILD_HEADINGS.has(m[2]!.trim().toLowerCase()) : false
  })
  if (start === -1) {
    return lines
  }
  const level = HEADING.exec(lines[start]!)![1]!.length
  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    const m = HEADING.exec(lines[i]!)
    if (m && m[1]!.length <= level) {
      end = i
      break
    }
  }
  return lines.slice(start + 1, end)
}

/** Unlike planDocumentChecklist, prose between items is allowed: planners write mixed notes. */
export function parseBuildChecklist(text: string): ChecklistStep[] | null {
  const steps: ChecklistStep[] = []
  for (const line of buildSectionLines(text.split(/\r?\n/))) {
    const m = ITEM.exec(line)
    if (!m) {
      continue
    }
    steps.push({ label: m[2]!.slice(0, MAX_LABEL), state: MARK[m[1]!]! })
    if (steps.length === MAX_STEPS) {
      break
    }
  }
  return steps.length > 0 ? steps : null
}
