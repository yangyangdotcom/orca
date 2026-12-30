import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { TaskStagesSnapshot } from '../../shared/task-stages/task-stages-types'
import type { CommandRunner } from './herdr-bridge'
import { hasOpenDecisionForTask, TaskStagesService } from './task-stages-service'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

function herdrFake(tabs: { tab: string; terminal: string; status: string; cwd: string }[]) {
  let online = true
  const run: CommandRunner = async ({ args }) => {
    if (!online) {
      throw new Error('ssh: connect to host desktop: Connection timed out')
    }
    if (args[0] === 'ls') {
      return JSON.stringify({
        spaces: [
          {
            name: 'xiaoyao',
            machine: null,
            tabs: tabs.map((t) => ({
              name: t.tab,
              terminals: [{ terminal: t.terminal, status: t.status, app: 'claude-code' }]
            }))
          }
        ]
      })
    }
    const t = tabs.find((x) => x.terminal === args[1])!
    if (args[0] === 'get') {
      return JSON.stringify({
        state: 'live',
        status: { state: t.status },
        status_ms: 1000,
        foreground: { cwd: t.cwd }
      })
    }
    return '✻ Worked for 1m 9s'
  }
  return { run, setOnline: (value: boolean) => (online = value) }
}

describe('TaskStagesService', () => {
  it('builds Herdr tasks with worktree match, checklist and open decision', async () => {
    const root = await mkdtemp(join(tmpdir(), 'task-stages-svc-'))
    roots.push(root)
    const dl = join(root, 'DL')
    const worktree = join(dl, 'xiaoyao-wt', 'sx-gap')
    await mkdir(join(dl, 'xiaoyao-dev-notes'), { recursive: true })
    await mkdir(join(worktree, 'src'), { recursive: true })
    await writeFile(
      join(dl, 'xiaoyao-dev-notes', 'steps-stats-sx-gap.md'),
      '## Build steps\n- [x] a\n- [~] b\n'
    )
    await writeFile(
      join(dl, 'xiaoyao-dev-notes', 'decisions-for-ben.md'),
      '- [ ] stats-sx-gap: keep the old field?\n- [x] other: done\n'
    )
    await writeFile(
      join(root, 'task-stages.json'),
      JSON.stringify({ enabled: true, dlRoot: dl, herdr: { enabled: true, spaces: ['xiaoyao'] } })
    )
    const fake = herdrFake([
      {
        tab: 'xiaoyao-stats-sx-gap',
        terminal: 't3x',
        status: 'working',
        cwd: join(worktree, 'src')
      },
      { tab: 'xiaoyao-stats-sx-gap-review', terminal: 't3y', status: 'done', cwd: worktree },
      { tab: 'xiaoyao-misc', terminal: 't3z', status: 'idle', cwd: dl }
    ])
    let now = 10_000
    const published: TaskStagesSnapshot[] = []
    const service = new TaskStagesService({
      profileDir: root,
      broadcast: (s) => published.push(s),
      writeFile: () => {},
      run: fake.run,
      now: () => now
    })
    service.stop()
    await service.setWorktrees([
      { id: 'repo::main', path: dl, name: 'main' },
      { id: 'repo::wt', path: worktree, name: 'sx-gap' }
    ])
    const snap = await service.getSnapshot()
    service.stop()
    const task = snap.tasks.find((t) => t.key === 'xiaoyao/xiaoyao-stats-sx-gap')!
    expect(task).toMatchObject({
      game: 'xiaoyao',
      task: 'stats-sx-gap',
      worktreeId: 'repo::wt',
      checklistSource: 'file',
      openDecisionForBen: true
    })
    expect(task.sessions.map((s) => [s.name, s.role, s.state])).toEqual([
      ['xiaoyao-stats-sx-gap', 'build', 'working'],
      ['xiaoyao-stats-sx-gap-review', 'review', 'done']
    ])
    // Longest worktree path wins; worktrees claimed by a Herdr task are not listed twice.
    expect(snap.tasks.map((t) => [t.key, t.worktreeId])).toEqual([
      ['xiaoyao/xiaoyao-stats-sx-gap', 'repo::wt'],
      ['xiaoyao/xiaoyao-misc', 'repo::main']
    ])
    expect(published).toHaveLength(1)

    fake.setOnline(false)
    now += 60_000
    await service.pollNow()
    service.stop()
    const offline = (await service.getSnapshot()).tasks.find((t) => t.key === task.key)!
    service.stop()
    expect(offline.hostOnline).toBe(false)
    expect(offline.sessions[0]!.state).toBe('working')
  })
})

describe('hasOpenDecisionForTask', () => {
  it('needs an open item naming the task unless the game has one task', () => {
    const text = '- [ ] rules: which payout table?\n- [x] stats: done'
    expect(hasOpenDecisionForTask(text, ['stats'], false)).toBe(false)
    expect(hasOpenDecisionForTask(text, ['rules'], false)).toBe(true)
    expect(hasOpenDecisionForTask(text, ['stats'], true)).toBe(true)
  })
})
