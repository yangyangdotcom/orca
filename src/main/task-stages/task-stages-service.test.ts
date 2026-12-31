import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TaskStagesSnapshot } from '../../shared/task-stages/task-stages-types'
import type { CommandRunner } from './herdr-bridge'
import { shouldHideRaiseConsole, tailHerdrOutput } from './herdr-tab-actions'
import type { HerdrInvocation } from './herdr-commands'
import { hasOpenDecisionForTask } from './task-stages-checklist-files'
import { TaskStagesService } from './task-stages-service'
import { herdrTaskLookup } from './task-stages-linear-create'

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

  it('attaches read-only repo state to local Herdr tasks without blocking the poll', async () => {
    const root = await mkdtemp(join(tmpdir(), 'task-stages-svc-'))
    roots.push(root)
    const dl = join(root, 'DL')
    const repo = join(dl, 'mayou-client')
    await mkdir(join(repo, '.git'), { recursive: true })
    await mkdir(join(dl, 'mayou-dev-notes'), { recursive: true })
    await writeFile(
      join(root, 'task-stages.json'),
      JSON.stringify({ enabled: true, dlRoot: dl, herdr: { enabled: true, spaces: ['mayou'] } })
    )
    const tab = (name: string, terminal: string) => ({
      name,
      terminals: [{ terminal, status: 'idle', app: 'claude-code' }]
    })
    const run: CommandRunner = async ({ args }) => {
      if (args[0] === 'ls') {
        return JSON.stringify({
          spaces: [
            { name: 'mayou', machine: null, tabs: [tab('mayou-brade', 't1')] },
            { name: 'mayou', machine: 'mac-mini', tabs: [tab('mayou-brade', 'mac-mini/t2')] }
          ]
        })
      }
      if (args[0] === 'get') {
        return JSON.stringify({ state: 'live', status: { state: 'idle' }, status_ms: 1, cwd: dl })
      }
      return ''
    }
    const gitCalls: { cwd: string; args: string[] }[] = []
    const service = new TaskStagesService({
      profileDir: root,
      broadcast: () => {},
      writeFile: () => {},
      run,
      git: async (cwd, args) => {
        gitCalls.push({ cwd, args })
        switch (args.join(' ')) {
          case 'worktree list --porcelain':
            return `worktree ${repo}\nbranch refs/heads/feature/brade\n`
          case 'rev-parse --abbrev-ref HEAD':
            return 'feature/brade\n'
          case 'status --porcelain':
            return ' M a.ts\n'
          case 'diff --shortstat':
            return ' 1 file changed, 4 insertions(+), 1 deletion(-)\n'
          default:
            throw new Error('no upstream')
        }
      }
    })
    service.stop()
    // The first poll answers before git finishes: no repo yet.
    const first = await service.getSnapshot()
    service.stop()
    expect(first.tasks.map((t) => t.key)).toEqual([
      'mayou/mayou-brade',
      'mac-mini:mayou/mayou-brade'
    ])
    expect(first.tasks[0]!.repo).toBeUndefined()
    await vi.waitFor(async () => {
      await service.pollNow()
      service.stop()
      const snap = await service.getSnapshot()
      service.stop()
      expect(snap.tasks.find((t) => t.key === 'mayou/mayou-brade')?.repo).toMatchObject({
        path: repo,
        branch: 'feature/brade',
        dirty: 1,
        insertions: 4,
        deletions: 1,
        ahead: null,
        source: 'folder'
      })
    })
    const snap = await service.getSnapshot()
    service.stop()
    // The mac-mini task's repos are not on this computer: no repo, and git never ran for it.
    const remote = snap.tasks.find((t) => t.key === 'mac-mini:mayou/mayou-brade')
    expect(remote).toBeDefined()
    expect(remote!.repo).toBeUndefined()
    expect(gitCalls.every((c) => c.cwd === repo)).toBe(true)
  })

  it('runs no git when git.enabled is false', async () => {
    const root = await mkdtemp(join(tmpdir(), 'task-stages-svc-'))
    roots.push(root)
    await writeFile(
      join(root, 'task-stages.json'),
      JSON.stringify({
        enabled: true,
        git: { enabled: false, repoPaths: { mayou: root } },
        herdr: { enabled: true, spaces: ['xiaoyao'] }
      })
    )
    const fake = herdrFake([{ tab: 'xiaoyao-a', terminal: 't1', status: 'idle', cwd: root }])
    let gitRuns = 0
    const service = new TaskStagesService({
      profileDir: root,
      broadcast: () => {},
      writeFile: () => {},
      run: fake.run,
      git: async () => {
        gitRuns += 1
        return ''
      }
    })
    service.stop()
    await service.getSnapshot()
    await service.pollNow()
    service.stop()
    expect(gitRuns).toBe(0)
  })

  it('publishes herdr.workItemLinks for the Tasks-tab matcher', async () => {
    const root = await mkdtemp(join(tmpdir(), 'task-stages-svc-'))
    roots.push(root)
    await writeFile(
      join(root, 'task-stages.json'),
      JSON.stringify({
        enabled: true,
        herdr: {
          workItemLinks: { 'ZHY-144': 'mayou/144', bad: 3 },
          linearTargets: { mayou: { teamKey: 'ZHY' }, bad: {} }
        }
      })
    )
    const service = new TaskStagesService({
      profileDir: root,
      broadcast: () => {},
      writeFile: () => {}
    })
    const snap = await service.getSnapshot()
    service.stop()
    expect(snap.workItemLinks).toEqual({ 'ZHY-144': 'mayou/144' })
    expect(snap.linearTargets).toEqual({ mayou: { teamKey: 'ZHY' } })
    // Herdr is off here, so the Linear-link lookup reports disabled and no task.
    expect(await herdrTaskLookup(() => service.current())('mayou/144')).toEqual({
      enabled: false,
      task: null,
      workItemLinks: { 'ZHY-144': 'mayou/144' },
      linearTargets: { mayou: { teamKey: 'ZHY' } }
    })
  })

  it('publishes board.hideFinishedAfterHours for the board filter', async () => {
    const root = await mkdtemp(join(tmpdir(), 'task-stages-svc-'))
    roots.push(root)
    await writeFile(
      join(root, 'task-stages.json'),
      JSON.stringify({ enabled: true, board: { hideFinishedAfterHours: 6 } })
    )
    const service = new TaskStagesService({
      profileDir: root,
      broadcast: () => {},
      writeFile: () => {}
    })
    const snap = await service.getSnapshot()
    service.stop()
    expect(snap.board).toEqual({ hideFinishedAfterHours: 6 })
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

describe('Herdr tab actions', () => {
  async function setup(config: object, run?: CommandRunner) {
    const root = await mkdtemp(join(tmpdir(), 'task-stages-act-'))
    roots.push(root)
    await writeFile(join(root, 'task-stages.json'), JSON.stringify(config))
    const calls: HerdrInvocation[] = []
    const raised: HerdrInvocation[] = []
    const service = new TaskStagesService({
      profileDir: root,
      broadcast: () => {},
      writeFile: () => {},
      run: async (invocation, timeout) => {
        calls.push(invocation)
        return run ? run(invocation, timeout) : 'line one\nline two\n\n   \n'
      },
      raise: async (invocation) => {
        raised.push(invocation)
      }
    })
    service.stop()
    return { service, calls, raised }
  }
  const enabled = { enabled: true, herdr: { enabled: true, spaces: ['xiaoyao'] } }

  it('reads the tab tail with hc read and trims trailing blanks', async () => {
    const { service, calls } = await setup(enabled)
    expect(await service.readHerdrTab('mac-mini/t6')).toEqual({
      ok: true,
      output: 'line one\nline two'
    })
    expect(calls).toEqual([{ command: 'hc', args: ['read', 'mac-mini/t6', '--lines', '25'] }])
  })

  it('applies the configured executable and command prefix', async () => {
    const { service, calls, raised } = await setup({
      enabled: true,
      herdr: {
        enabled: true,
        hc: '/opt/hc',
        herdrApp: '/opt/herdr-app',
        commandPrefix: ['ssh', 'desk']
      }
    })
    await service.readHerdrTab('t1')
    await service.focusHerdrTab('t1')
    expect(calls[0]).toEqual({
      command: 'ssh',
      args: ['desk', '/opt/hc', 'read', 't1', '--lines', '25']
    })
    expect(calls[1]).toEqual({
      command: 'ssh',
      args: ['desk', '/opt/herdr-app', 'do', 'pane.focus', '--terminal', 't1']
    })
    expect(raised).toEqual([{ command: 'ssh', args: ['desk', '/opt/herdr-app'] }])
  })

  it('focuses the pane then raises the window', async () => {
    const { service, calls, raised } = await setup(enabled)
    expect(await service.focusHerdrTab('t45')).toEqual({ ok: true })
    expect(calls).toEqual([
      { command: 'herdr-app', args: ['do', 'pane.focus', '--terminal', 't45'] }
    ])
    expect(raised).toEqual([{ command: 'herdr-app', args: [] }])
  })

  it('rejects invalid terminal ids without running anything', async () => {
    const { service, calls, raised } = await setup(enabled)
    for (const bad of ['', 't1;rm -rf', '--terminal', 't1 t2', '../x', 'a/b/c']) {
      expect(await service.readHerdrTab(bad)).toMatchObject({ ok: false, output: '' })
      expect(await service.focusHerdrTab(bad)).toMatchObject({ ok: false })
    }
    expect(await service.readHerdrTab(42 as unknown as string)).toMatchObject({ ok: false })
    expect(calls).toEqual([])
    expect(raised).toEqual([])
  })

  it('runs nothing when the bridge or the feature is disabled', async () => {
    for (const config of [{ enabled: true, herdr: { enabled: false } }, { enabled: false }, {}]) {
      const { service, calls, raised } = await setup(config)
      expect(await service.readHerdrTab('t1')).toMatchObject({ ok: false })
      expect(await service.focusHerdrTab('t1')).toMatchObject({ ok: false })
      expect(calls).toEqual([])
      expect(raised).toEqual([])
    }
  })

  it('returns ok:false on runner errors and skips the raise after a failed focus', async () => {
    const { service, raised } = await setup(enabled, async () => {
      throw new Error('hc: no such terminal')
    })
    expect(await service.readHerdrTab('t9')).toEqual({
      ok: false,
      output: '',
      error: 'hc: no such terminal'
    })
    expect(await service.focusHerdrTab('t9')).toEqual({ ok: false, error: 'hc: no such terminal' })
    expect(raised).toEqual([])
  })

  it('reports a failed raise', async () => {
    const root = await mkdtemp(join(tmpdir(), 'task-stages-act-'))
    roots.push(root)
    await writeFile(join(root, 'task-stages.json'), JSON.stringify(enabled))
    const service = new TaskStagesService({
      profileDir: root,
      broadcast: () => {},
      writeFile: () => {},
      run: async () => '',
      raise: async () => {
        throw new Error('spawn herdr-app ENOENT')
      }
    })
    service.stop()
    expect(await service.focusHerdrTab('t1')).toEqual({
      ok: false,
      error: 'spawn herdr-app ENOENT'
    })
  })
})

describe('tailHerdrOutput', () => {
  it('keeps the most recent tail when over the cap', () => {
    expect(tailHerdrOutput('abcdefghij\n\n', 4)).toBe('ghij')
    expect(tailHerdrOutput('a  \r\nb\r\n\r\n')).toBe('a\nb')
  })
})

describe('shouldHideRaiseConsole', () => {
  it('hides consoles except for absolute Windows GUI executables', async () => {
    expect(await shouldHideRaiseConsole('herdr-app', 'win32')).toBe(true)
    expect(await shouldHideRaiseConsole('ssh', 'win32')).toBe(true)
    // Absolute but not an inspectable GUI .exe (missing file) keeps the hidden console.
    expect(await shouldHideRaiseConsole('C:\\nope\\herdr-app.exe', 'win32')).toBe(true)
    expect(await shouldHideRaiseConsole('/usr/bin/herdr-app', 'linux')).toBe(true)
  })

  it('shows the window of a GUI-subsystem exe', async () => {
    const root = await mkdtemp(join(tmpdir(), 'task-stages-gui-'))
    roots.push(root)
    const image = Buffer.alloc(0x200)
    image.writeUInt16LE(0x5a4d, 0)
    image.writeUInt32LE(0x80, 0x3c)
    image.writeUInt32LE(0x4550, 0x80)
    image.writeUInt16LE(2, 0x80 + 24 + 68)
    const path = join(root, 'herdr-app.exe')
    await writeFile(path, image)
    // win32.isAbsolute rejects POSIX paths, so only check the inspector directly here.
    const { isWindowsGuiExecutable } = await import('../external-editors/windows-gui-executable')
    expect(await isWindowsGuiExecutable(path)).toBe(true)
  })
})
