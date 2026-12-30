import { describe, expect, it, vi } from 'vitest'
import {
  assertGitLinkCommand,
  branchMatchesTask,
  countPorcelainLines,
  explicitRepoPath,
  gameRepoFolders,
  gitPathKey,
  GIT_LINK_COMMANDS,
  GIT_STATUS_TTL_MS,
  parseLeftRightCount,
  parseShortstat,
  parseWorktreeList,
  pickRepoCandidate,
  TaskStagesGitLink,
  type GitLinkSettings,
  type GitLinkTask,
  type GitRunner
} from './task-stages-git-link'

const DL = 'C:/Users/User/Documents/DL'

function task(over: Partial<GitLinkTask> = {}): GitLinkTask {
  return {
    key: 'mayou/brade',
    game: 'mayou',
    task: 'brade',
    stem: 'brade',
    machine: null,
    worktreePath: null,
    cwds: [],
    ...over
  }
}

const settings = (over: Partial<GitLinkSettings> = {}): GitLinkSettings => ({
  dlRoot: DL,
  repoPaths: {},
  herdrIsLocal: true,
  ...over
})

describe('git output parsers', () => {
  it('counts porcelain entries, ignoring blank and CRLF lines', () => {
    expect(countPorcelainLines('')).toBe(0)
    expect(countPorcelainLines(' M a.ts\r\n?? b.ts\r\nA  c.ts\n\n')).toBe(3)
  })

  it('reads shortstat with any part missing', () => {
    expect(parseShortstat(' 3 files changed, 10 insertions(+), 2 deletions(-)\n')).toEqual({
      files: 3,
      insertions: 10,
      deletions: 2
    })
    expect(parseShortstat(' 1 file changed, 1 insertion(+)')).toEqual({
      files: 1,
      insertions: 1,
      deletions: 0
    })
    expect(parseShortstat(' 1 file changed, 4 deletions(-)').deletions).toBe(4)
    expect(parseShortstat('')).toEqual({ files: 0, insertions: 0, deletions: 0 })
  })

  it('reads left-right counts as behind/ahead', () => {
    expect(parseLeftRightCount('1\t4\n')).toEqual({ behind: 1, ahead: 4 })
    expect(parseLeftRightCount('0 0')).toEqual({ behind: 0, ahead: 0 })
    expect(parseLeftRightCount('fatal: no upstream')).toBeNull()
  })

  it('parses worktree list porcelain blocks', () => {
    const out = [
      'worktree C:/Users/User/Documents/DL/mayou-client',
      'HEAD 1111111111111111111111111111111111111111',
      'branch refs/heads/main',
      '',
      'worktree C:/Users/User/Documents/DL/mayou-wt/brade',
      'HEAD 2222222222222222222222222222222222222222',
      'branch refs/heads/feature/20261201-brade-v0.1',
      '',
      'worktree C:/tmp/detached',
      'HEAD 3333333333333333333333333333333333333333',
      'detached',
      '',
      'worktree C:/tmp/gone',
      'HEAD 4444444444444444444444444444444444444444',
      'branch refs/heads/old',
      'prunable gitdir file points to non-existent location',
      ''
    ].join('\r\n')
    expect(parseWorktreeList(out)).toEqual([
      { path: `${DL}/mayou-client`, branch: 'main', bare: false, prunable: false },
      {
        path: `${DL}/mayou-wt/brade`,
        branch: 'feature/20261201-brade-v0.1',
        bare: false,
        prunable: false
      },
      { path: 'C:/tmp/detached', branch: null, bare: false, prunable: false },
      { path: 'C:/tmp/gone', branch: 'old', bare: false, prunable: true }
    ])
    expect(parseWorktreeList('worktree /srv/repo.git\nbare\n')[0]!.bare).toBe(true)
  })
})

describe('allowlist', () => {
  it('accepts only the read commands and refuses anything else', () => {
    for (const cmd of GIT_LINK_COMMANDS) {
      expect(() => assertGitLinkCommand([...cmd])).not.toThrow()
    }
    for (const bad of [
      ['fetch'],
      ['checkout', 'main'],
      ['worktree', 'add', 'x'],
      ['worktree', 'remove', 'x'],
      ['status'],
      ['status', '--porcelain', '--', 'x'],
      ['-c', 'core.hooksPath=x', 'status', '--porcelain']
    ]) {
      expect(() => assertGitLinkCommand(bad)).toThrow(/refused/)
    }
  })
})

describe('resolver rules', () => {
  it('normalizes Windows and POSIX paths', () => {
    expect(gitPathKey('C:\\Users\\User\\DL\\Mayou\\')).toBe('c:/users/user/dl/mayou')
    expect(gitPathKey('/home/u/dl/mayou/')).toBe('/home/u/dl/mayou')
  })

  it('looks up repoPaths by key, game/task, then game; remote tasks need machine keys', () => {
    const paths = { MAYOU: 'D:/repos/mayou', 'mayou/brade': 'D:/repos/brade' }
    expect(explicitRepoPath(task(), paths)).toBe('D:/repos/brade')
    expect(explicitRepoPath(task({ key: 'mayou/x', task: 'x' }), paths)).toBe('D:/repos/mayou')
    const remote = task({ key: 'mac-mini:mayou/brade', machine: 'mac-mini' })
    expect(explicitRepoPath(remote, paths)).toBeNull()
    expect(explicitRepoPath(remote, { 'mac-mini:mayou': '/Users/me/mayou' })).toBe(
      '/Users/me/mayou'
    )
  })

  it('selects game folders by exact name or "<game>-" prefix', () => {
    expect(
      gameRepoFolders(
        ['mayou', 'Mayou-Client', 'mayou-dev-notes', 'mayoux', 'mayou-', 'lele'],
        'mayou'
      )
    ).toEqual(['mayou', 'Mayou-Client', 'mayou-dev-notes'])
    expect(gameRepoFolders(['mayou'], '')).toEqual([])
  })

  it('matches branches that name the task', () => {
    const t = task()
    expect(branchMatchesTask('feature/20261201-brade-v0.1', t)).toBe(true)
    expect(branchMatchesTask('mayou-brade', t)).toBe(true)
    expect(branchMatchesTask('feature/brade-client', t)).toBe(true)
    expect(branchMatchesTask('main', t)).toBe(false)
    expect(branchMatchesTask('feature/bradex', t)).toBe(false)
    expect(branchMatchesTask(null, t)).toBe(false)
    // Too short to identify a task.
    expect(branchMatchesTask('feature/ui', task({ task: 'ui' }))).toBe(false)
  })

  it('prefers a session cwd inside a checkout, deepest first', () => {
    const picked = pickRepoCandidate(task({ cwds: [`${DL}\\mayou-client\\wt\\brade\\src`] }), [
      { path: `${DL}/mayou-client`, branch: 'main' },
      { path: `${DL}/mayou-client/wt/brade`, branch: 'other' }
    ])
    expect(picked).toEqual({ path: `${DL}/mayou-client/wt/brade`, source: 'cwd' })
  })

  it('uses the single branch match, the only checkout, or nothing when ambiguous', () => {
    const main = { path: `${DL}/mayou`, branch: 'main' }
    const brade = { path: `${DL}/mayou-wt/brade`, branch: 'feature/brade' }
    expect(pickRepoCandidate(task(), [main, brade])).toEqual({ path: brade.path, source: 'folder' })
    expect(pickRepoCandidate(task(), [main])).toEqual({ path: main.path, source: 'folder' })
    expect(pickRepoCandidate(task(), [main, { path: `${DL}/mayou-server`, branch: 'dev' }])).toBe(
      null
    )
    expect(
      pickRepoCandidate(task(), [
        brade,
        { path: `${DL}/mayou-server`, branch: 'feature/20261201-brade' }
      ])
    ).toBeNull()
    expect(pickRepoCandidate(task(), [])).toBeNull()
  })
})

type FakeRepo = {
  branch?: string
  status?: string
  diff?: string
  cached?: string
  upstream?: string | null
  worktrees?: string
}

function fakeGit(repos: Record<string, FakeRepo>) {
  const calls: { cwd: string; args: string[] }[] = []
  const run: GitRunner = async (cwd, args) => {
    calls.push({ cwd, args })
    const repo = repos[gitPathKey(cwd)]
    if (!repo) {
      throw new Error('fatal: not a git repository')
    }
    const cmd = args.join(' ')
    if (cmd === 'rev-parse --abbrev-ref HEAD') {
      return `${repo.branch ?? 'main'}\n`
    }
    if (cmd === 'status --porcelain') {
      return repo.status ?? ''
    }
    if (cmd === 'diff --shortstat') {
      return repo.diff ?? ''
    }
    if (cmd === 'diff --cached --shortstat') {
      return repo.cached ?? ''
    }
    if (cmd.startsWith('rev-list')) {
      if (repo.upstream === null || repo.upstream === undefined) {
        throw new Error('fatal: no upstream configured')
      }
      return repo.upstream
    }
    if (cmd === 'worktree list --porcelain') {
      return (
        repo.worktrees ?? `worktree ${cwd}\nHEAD abc\nbranch refs/heads/${repo.branch ?? 'main'}\n`
      )
    }
    throw new Error(`unexpected git ${cmd}`)
  }
  return { run, calls }
}

function inspector(
  repos: Record<string, FakeRepo>,
  dirs: Record<string, string[]>,
  over: { now?: () => number; onUpdate?: () => void } = {}
) {
  const git = fakeGit(repos)
  const gitDirs = new Set(Object.keys(repos))
  const link = new TaskStagesGitLink({
    run: git.run,
    listDirs: async (path) => dirs[gitPathKey(path)] ?? [],
    hasGitDir: async (path) => gitDirs.has(gitPathKey(path)),
    ...over
  })
  return { link, calls: git.calls }
}

const key = (path: string): string => gitPathKey(path)

describe('TaskStagesGitLink', () => {
  it('reads branch, dirty count, summed shortstat and ahead/behind', async () => {
    const { link, calls } = inspector(
      {
        [key(`${DL}/mayou`)]: {
          branch: 'feature/brade',
          status: ' M a.ts\n?? b.ts\n',
          diff: ' 1 file changed, 10 insertions(+), 2 deletions(-)\n',
          cached: ' 1 file changed, 3 insertions(+)\n',
          upstream: '1\t4\n'
        }
      },
      { [key(DL)]: ['mayou', 'mayou-dev-notes', 'lele'] }
    )
    expect(await link.inspect(task(), settings())).toEqual({
      path: `${DL}/mayou`,
      branch: 'feature/brade',
      dirty: 2,
      insertions: 13,
      deletions: 2,
      ahead: 4,
      behind: 1,
      source: 'folder'
    })
    for (const call of calls) {
      expect(() => assertGitLinkCommand(call.args)).not.toThrow()
    }
  })

  it('finds the task worktree through git worktree list and treats a missing upstream as unknown', async () => {
    const repo = key(`${DL}/mayou-client`)
    const wt = `${DL}/mayou-client-wt/brade`
    const { link } = inspector(
      {
        [repo]: {
          worktrees: [
            `worktree ${DL}/mayou-client`,
            'branch refs/heads/main',
            '',
            `worktree ${wt}`,
            'branch refs/heads/feature/20261201-brade',
            ''
          ].join('\n')
        },
        [key(wt)]: { branch: 'feature/20261201-brade', upstream: null }
      },
      { [key(DL)]: ['mayou-client', 'mayou-client-wt'] }
    )
    const status = await link.inspect(task(), settings())
    expect(status).toMatchObject({ path: wt, branch: 'feature/20261201-brade', ahead: null })
    expect(status?.behind).toBeNull()
  })

  it('reports detached HEAD as a null branch', async () => {
    const { link } = inspector(
      { [key(`${DL}/mayou`)]: { branch: 'HEAD' } },
      { [key(DL)]: ['mayou'] }
    )
    expect((await link.inspect(task(), settings()))?.branch).toBeNull()
  })

  it('links nothing when several checkouts exist and none or several match', async () => {
    const { link } = inspector(
      { [key(`${DL}/mayou-client`)]: {}, [key(`${DL}/mayou-server`)]: {} },
      { [key(DL)]: ['mayou-client', 'mayou-server'] }
    )
    expect(await link.inspect(task(), settings())).toBeNull()
  })

  it('uses an explicit repoPaths entry first, even off the dlRoot', async () => {
    const { link } = inspector({ [key('D:\\repos\\brade')]: { branch: 'x' } }, {})
    const status = await link.inspect(
      task(),
      settings({ dlRoot: null, repoPaths: { 'mayou/brade': 'D:\\repos\\brade' } })
    )
    expect(status).toMatchObject({ path: 'D:\\repos\\brade', source: 'config' })
  })

  it('uses the matched Orca worktree path when it is a git checkout', async () => {
    const wt = '/home/me/orca/workspaces/brade'
    const { link } = inspector({ [key(wt)]: {} }, {})
    expect(
      await link.inspect(task({ worktreePath: wt }), settings({ dlRoot: null }))
    ).toMatchObject({ path: wt, source: 'worktree' })
  })

  it('skips remote-machine tasks and remote Herdr unless repoPaths gives a local path', async () => {
    const { link, calls } = inspector({ [key(`${DL}/mayou`)]: {} }, { [key(DL)]: ['mayou'] })
    const remote = task({ key: 'mac-mini:mayou/brade', machine: 'mac-mini', cwds: [`${DL}/mayou`] })
    expect(await link.inspect(remote, settings())).toBeNull()
    expect(await link.inspect(task(), settings({ herdrIsLocal: false }))).toBeNull()
    expect(calls).toEqual([])
    expect(
      await link.inspect(remote, settings({ repoPaths: { 'mac-mini:mayou/brade': `${DL}/mayou` } }))
    ).toMatchObject({ source: 'config' })
  })

  it('peek never waits for git: answers from cache and refreshes in the background', async () => {
    let now = 1_000
    const onUpdate = vi.fn()
    const { link, calls } = inspector(
      { [key(`${DL}/mayou`)]: { status: ' M a\n' } },
      { [key(DL)]: ['mayou'] },
      { now: () => now, onUpdate }
    )
    expect(link.peek(task(), settings())).toBeNull()
    await vi.waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1))
    expect(link.peek(task(), settings())).toMatchObject({ dirty: 1 })
    const runs = calls.length
    // Within the TTL: cached, no git.
    now += GIT_STATUS_TTL_MS - 1
    link.peek(task(), settings())
    expect(calls.length).toBe(runs)
    // Stale: old value returned at once, one refresh started, no update when nothing changed.
    now += GIT_STATUS_TTL_MS
    expect(link.peek(task(), settings())).toMatchObject({ dirty: 1 })
    link.peek(task(), settings())
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(runs))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(onUpdate).toHaveBeenCalledTimes(1)
  })

  it('reports a burst of refreshes with one update', async () => {
    const onUpdate = vi.fn()
    const { link } = inspector(
      { [key(`${DL}/mayou`)]: {}, [key(`${DL}/lele`)]: {}, [key(`${DL}/fanqie`)]: {} },
      { [key(DL)]: ['mayou', 'lele', 'fanqie'] },
      { onUpdate }
    )
    for (const game of ['mayou', 'lele', 'fanqie']) {
      link.peek(task({ key: `${game}/x`, game, task: 'x', stem: 'x' }), settings())
    }
    await vi.waitFor(() => expect(onUpdate).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(onUpdate).toHaveBeenCalledTimes(1)
    expect(
      link.peek(task({ key: 'lele/x', game: 'lele', task: 'x', stem: 'x' }), settings())
    ).toMatchObject({
      path: `${DL}/lele`
    })
  })

  it('never lets a hung git hold up peek', async () => {
    const link = new TaskStagesGitLink({
      run: () => new Promise<string>(() => {}),
      listDirs: async () => ['mayou'],
      hasGitDir: async () => true
    })
    expect(link.peek(task(), settings())).toBeNull()
    expect(link.peek(task(), settings())).toBeNull()
  })
})
