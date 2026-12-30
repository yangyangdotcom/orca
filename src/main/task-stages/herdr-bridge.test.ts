import { describe, expect, it } from 'vitest'
import { normalizeTaskStagesConfig } from './task-stages-config'
import {
  herdrStateToSessionState,
  parseHcGet,
  parseHerdrAppLs,
  readHerdrSessions,
  type CommandRunner
} from './herdr-bridge'
import { assertReadOnlyHerdrInvocation, parseJsonDocuments } from './herdr-commands'
import { screenShowsPermissionPrompt } from './herdr-permission-screen'

const ls = {
  spaces: [
    {
      name: 'zhangxin',
      tabs: [
        {
          name: 'zhangxin-stats-align',
          terminals: [{ terminal: 't3v', status: 'working', app: 'claude-code' }]
        },
        {
          name: 'zhangxin-stats-review',
          terminals: [{ terminal: 't3w', status: 'done', app: 'claude-code' }]
        }
      ]
    },
    { name: '~', tabs: [{ name: '1', terminals: [{ terminal: 't2', status: null, app: null }] }] }
  ]
}

// Shape of `herdr-app ls` on a computer that also shows another machine's spaces (app.txt sample).
const remoteLs = {
  spaces: [
    {
      id: 'sp1',
      name: 'lele',
      folder: '/Users/ben/lele',
      machine: null,
      tabs: [
        { name: 'lele-plan', terminals: [{ terminal: 't1', status: 'done', app: 'claude-code' }] }
      ]
    },
    {
      id: 'desktop/sp2',
      name: 'lele',
      folder: 'C:\\Users\\User\\Documents\\DL\\lele',
      machine: 'desktop',
      tabs: [
        {
          id: 'desktop/tb1',
          name: 'lele-plan',
          terminals: [
            {
              terminal: 'desktop/t8',
              pane: 'desktop/adopt:p:t8',
              status: 'blocked',
              app: 'claude-code',
              name: null,
              sub_agents: []
            }
          ]
        }
      ]
    }
  ],
  recent: []
}

const hcGetT1 = {
  address: 't1',
  cwd: 'C:\\Users\\User\\Documents\\DL',
  foreground: { cwd: 'C:\\Users\\User\\Documents\\DL\\lele-wt', name: 'claude.EXE', pid: 27228 },
  state: 'live',
  status: { app: 'claude-code', state: 'done' },
  status_ms: 1797493930794,
  title: 'Greeting Ben in Herdr'
}

describe('herdr bridge parsing', () => {
  it('lists terminals in configured spaces only', () => {
    expect(parseHerdrAppLs(ls, ['zhangxin'])).toEqual([
      {
        space: 'zhangxin',
        tab: 'zhangxin-stats-align',
        terminal: 't3v',
        app: 'claude-code',
        status: 'working'
      },
      {
        space: 'zhangxin',
        tab: 'zhangxin-stats-review',
        terminal: 't3w',
        app: 'claude-code',
        status: 'done'
      }
    ])
  })
  it('filters by Herdr machine and keeps machine-qualified terminal ids', () => {
    expect(parseHerdrAppLs(remoteLs, ['lele'], 'desktop').map((t) => t.terminal)).toEqual([
      'desktop/t8'
    ])
    expect(parseHerdrAppLs(remoteLs, ['lele'], '').map((t) => t.terminal)).toEqual(['t1'])
    expect(parseHerdrAppLs(remoteLs, ['lele']).map((t) => t.terminal)).toEqual(['t1', 'desktop/t8'])
  })
  it('returns empty on unexpected shape', () => {
    expect(parseHerdrAppLs({ nope: 1 }, ['zhangxin'])).toEqual([])
  })
  it('reads hc get details', () => {
    expect(
      parseHcGet({
        cwd: 'C:/x',
        state: 'live',
        status: { state: 'done' },
        status_ms: 5,
        foreground: { cwd: 'C:/y' }
      })
    ).toEqual({ cwd: 'C:/y', state: 'done', statusMs: 5, live: true })
    expect(parseHcGet(hcGetT1).cwd).toBe('C:\\Users\\User\\Documents\\DL\\lele-wt')
  })
  it('splits concatenated JSON documents', () => {
    const text = `${JSON.stringify(ls)}\n{"zoom":1,"note":"a } brace"}\n`
    expect(parseJsonDocuments(text)).toHaveLength(2)
  })
  it('maps states', () => {
    expect(herdrStateToSessionState('working', false)).toBe('working')
    expect(herdrStateToSessionState('done', false)).toBe('done')
    expect(herdrStateToSessionState('idle', true)).toBe('permission')
    expect(herdrStateToSessionState('blocked', false)).toBe('permission')
    expect(herdrStateToSessionState(null, false)).toBe('unknown')
  })
  it('detects permission prompts on screen', () => {
    expect(screenShowsPermissionPrompt('Do you want to run this command?\n❯ 1. Yes')).toBe(true)
    expect(screenShowsPermissionPrompt('✻ Worked for 1m 9s')).toBe(false)
  })
})

describe('readHerdrSessions', () => {
  const config = normalizeTaskStagesConfig({
    enabled: true,
    herdr: { enabled: true, spaces: ['lele'], machine: 'desktop', commandPrefix: ['ssh', 'desk'] }
  })

  it('runs only the three read-only commands through the configured prefix', async () => {
    const calls: string[] = []
    const run: CommandRunner = async ({ command, args }) => {
      calls.push([command, ...args].join(' '))
      if (args.includes('ls')) {
        return JSON.stringify(remoteLs)
      }
      if (args.includes('get')) {
        return JSON.stringify({ ...hcGetT1, status: { state: 'blocked' } })
      }
      return 'Bash command\n  git push origin feature/x\nDo you want to proceed?\n❯ 1. Yes'
    }
    const result = await readHerdrSessions(config, run)
    expect(calls).toEqual([
      'ssh desk herdr-app ls',
      'ssh desk hc get desktop/t8 --json',
      'ssh desk hc read desktop/t8 --lines 25'
    ])
    expect(result.online).toBe(true)
    expect(result.terminals[0]).toMatchObject({ terminal: 'desktop/t8', permission: true })
  })

  it('reports offline when herdr-app cannot be run', async () => {
    const run: CommandRunner = async () => {
      throw Object.assign(new Error('spawn herdr-app ENOENT'), { code: 'ENOENT' })
    }
    expect(await readHerdrSessions(config, run)).toEqual({
      online: false,
      shapeMismatch: false,
      terminals: []
    })
  })

  it('flags a shape mismatch instead of throwing', async () => {
    const run: CommandRunner = async () => '{"windows":[]}'
    expect((await readHerdrSessions(config, run)).shapeMismatch).toBe(true)
  })

  it('refuses anything that could type into Herdr', () => {
    const settings = { herdrApp: 'herdr-app', hc: 'hc', commandPrefix: [] }
    expect(() =>
      assertReadOnlyHerdrInvocation(settings, { command: 'hc', args: ['send', 't1', 'hi'] })
    ).toThrow()
    expect(() =>
      assertReadOnlyHerdrInvocation(settings, {
        command: 'hc',
        args: ['read', 't1', '--lines', '25', '--force']
      })
    ).toThrow()
    expect(() =>
      assertReadOnlyHerdrInvocation(settings, { command: 'hc', args: ['get', 't1;rm', '--json'] })
    ).toThrow()
  })
})
