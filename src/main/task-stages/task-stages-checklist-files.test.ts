import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { normalizeTaskStagesConfig } from './task-stages-config'
import {
  checklistCandidates,
  isUnderAllowedRoot,
  readTaskChecklist
} from './task-stages-checklist-files'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('checklist files', () => {
  it('expands patterns before the worktree default', () => {
    const config = normalizeTaskStagesConfig({
      enabled: true,
      dlRoot: '/dl',
      checklist: {
        default: '.orca/steps.md',
        patterns: ['{dlRoot}/{game}-dev-notes/steps-{task}.md', '{worktree}/notes/{stem}.md']
      }
    })
    expect(
      checklistCandidates({
        config,
        game: 'lele',
        task: 'rules',
        stem: 'lele-rules',
        worktreePath: '/dl/lele-wt'
      })
    ).toEqual([
      '/dl/lele-dev-notes/steps-rules.md',
      '/dl/lele-wt/notes/lele-rules.md',
      '/dl/lele-wt/.orca/steps.md'
    ])
  })
  it('skips patterns whose placeholders have no value', () => {
    const config = normalizeTaskStagesConfig({
      enabled: true,
      checklist: { patterns: ['{dlRoot}/{game}-dev-notes/steps-{task}.md'] }
    })
    expect(
      checklistCandidates({ config, game: 'lele', task: 'rules', worktreePath: null })
    ).toEqual([])
  })
  it('rejects paths outside allowed roots', () => {
    expect(isUnderAllowedRoot('/etc/passwd', ['/dl'])).toBe(false)
    expect(isUnderAllowedRoot('/dl/../etc/passwd', ['/dl'])).toBe(false)
    expect(isUnderAllowedRoot('/dl-other/x.md', ['/dl'])).toBe(false)
    expect(isUnderAllowedRoot('/dl/lele-dev-notes/steps.md', ['/dl'])).toBe(true)
  })
  it('refuses a pattern that escapes the notes root', async () => {
    const root = await mkdtemp(join(tmpdir(), 'task-stages-'))
    roots.push(root)
    await writeFile(join(root, 'outside.md'), '- [x] secret\n')
    await mkdir(join(root, 'dl'))
    const config = normalizeTaskStagesConfig({
      enabled: true,
      dlRoot: join(root, 'dl'),
      checklist: { patterns: ['{dlRoot}/../outside.md'] }
    })
    expect(await readTaskChecklist({ config, game: 'g', task: 't', worktreePath: null })).toBeNull()
  })
  it('reads the first existing candidate', async () => {
    const root = await mkdtemp(join(tmpdir(), 'task-stages-'))
    roots.push(root)
    await mkdir(join(root, 'lele-dev-notes'))
    await writeFile(
      join(root, 'lele-dev-notes', 'steps-rules.md'),
      '## Build steps\n- [x] a\n- [ ] b\n'
    )
    const config = normalizeTaskStagesConfig({
      enabled: true,
      dlRoot: root,
      checklist: {
        default: '.orca/steps.md',
        patterns: [
          '{dlRoot}/{game}-dev-notes/missing.md',
          '{dlRoot}/{game}-dev-notes/steps-{task}.md'
        ]
      }
    })
    const result = await readTaskChecklist({
      config,
      game: 'lele',
      task: 'rules',
      worktreePath: null
    })
    expect(result?.steps).toEqual([
      { label: 'a', state: 'done' },
      { label: 'b', state: 'todo' }
    ])
  })
})
