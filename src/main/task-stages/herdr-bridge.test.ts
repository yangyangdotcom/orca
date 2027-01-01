import { describe, expect, it } from 'vitest'
import { normalizeTaskStagesConfig } from './task-stages-config'
import {
  herdrStateToSessionState,
  parseHcGet,
  parseHerdrAppLs,
  readHerdrSessions,
  type CommandRunner
} from './herdr-bridge'
import { groupHerdrTabsIntoTasks } from '../../shared/task-stages/task-stages-roles'
import {
  assertReadOnlyHerdrInvocation,
  assertSafeHerdrInvocation,
  herdrFocusTerminalInvocation,
  herdrRaiseWindowInvocation,
  isValidHerdrTerminalId,
  parseJsonDocuments
} from './herdr-commands'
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
        status: 'working',
        machine: null
      },
      {
        space: 'zhangxin',
        tab: 'zhangxin-stats-review',
        terminal: 't3w',
        app: 'claude-code',
        status: 'done',
        machine: null
      }
    ])
  })
  it('keeps the machine on each terminal (null = this computer)', () => {
    expect(parseHerdrAppLs(remoteLs, ['lele']).map((t) => [t.terminal, t.machine])).toEqual([
      ['t1', null],
      ['desktop/t8', 'desktop']
    ])
  })
  it('carries an ls unreachable marker onto that space only', () => {
    const doc = {
      spaces: [
        {
          name: 'a',
          machine: 'laptop',
          offline: true,
          tabs: [{ name: 'a-x', terminals: [{ terminal: 'laptop/t1' }] }]
        },
        {
          name: 'b',
          machine: 'mac-mini',
          tabs: [{ name: 'b-x', terminals: [{ terminal: 'mac-mini/t2' }] }]
        }
      ]
    }
    expect(parseHerdrAppLs(doc, []).map((t) => [t.terminal, t.unreachable])).toEqual([
      ['laptop/t1', true],
      ['mac-mini/t2', undefined]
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
    ).toEqual({
      cwd: 'C:/y',
      state: 'done',
      statusMs: 5,
      live: true,
      statusMsg: null,
      turn: null
    })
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
      terminals: [],
      machines: {}
    })
  })

  describe('several machines', () => {
    const multiLs = {
      spaces: [
        {
          name: 'lele',
          machine: null,
          tabs: [{ name: 'lele-a', terminals: [{ terminal: 't1', status: 'idle' }] }]
        },
        {
          name: 'lele',
          machine: 'laptop',
          tabs: [{ name: 'lele-a', terminals: [{ terminal: 'laptop/t1', status: 'working' }] }]
        },
        {
          name: 'duricor',
          machine: 'macbook',
          tabs: [{ name: 'duricor-a', terminals: [{ terminal: 'macbook/t3', status: 'idle' }] }]
        },
        {
          name: 'queji',
          machine: 'mac-mini',
          tabs: [
            {
              name: 'queji-a',
              terminals: [
                { terminal: 'mac-mini/t4', status: 'idle' },
                { terminal: 'mac-mini/t5', status: 'idle' }
              ]
            }
          ]
        }
      ]
    }
    const all = normalizeTaskStagesConfig({ enabled: true, herdr: { enabled: true } })
    const get = JSON.stringify({ ...hcGetT1, state: 'live' })

    function runner(fail: (args: string[]) => 'reject' | 'timeout' | null): CommandRunner {
      return async ({ args }) => {
        if (args.includes('ls')) {
          return JSON.stringify(multiLs)
        }
        const failure = fail(args)
        if (failure === 'reject') {
          throw new Error('ssh: connect to host laptop: Connection refused')
        }
        if (failure === 'timeout') {
          throw Object.assign(new Error('timed out'), { killed: true, signal: 'SIGTERM' })
        }
        return args.includes('get') ? get : 'ok'
      }
    }

    it('keeps every machine and reports them all reachable', async () => {
      const result = await readHerdrSessions(
        all,
        runner(() => null)
      )
      expect(result.online).toBe(true)
      expect(result.terminals.map((t) => [t.terminal, t.machine])).toEqual([
        ['t1', null],
        ['laptop/t1', 'laptop'],
        ['macbook/t3', 'macbook'],
        ['mac-mini/t4', 'mac-mini'],
        ['mac-mini/t5', 'mac-mini']
      ])
      expect(result.machines).toEqual({ '': true, laptop: true, macbook: true, 'mac-mini': true })
    })

    it.each(['reject', 'timeout'] as const)(
      'an unreachable machine (%s) is marked without dropping the others or going offline',
      async (mode) => {
        const result = await readHerdrSessions(
          all,
          runner((args) => (args.some((a) => a.startsWith('laptop/')) ? mode : null))
        )
        expect(result.online).toBe(true)
        expect(result.terminals).toHaveLength(5)
        expect(result.machines).toEqual({
          '': true,
          laptop: false,
          macbook: true,
          'mac-mini': true
        })
        expect(result.terminals.filter((t) => t.unreachable).map((t) => t.terminal)).toEqual([
          'laptop/t1'
        ])
      }
    )

    it('a single failing terminal does not make its machine unreachable', async () => {
      const result = await readHerdrSessions(
        all,
        runner((args) => (args.includes('mac-mini/t5') ? 'reject' : null))
      )
      expect(result.machines['mac-mini']).toBe(true)
      expect(result.terminals.some((t) => t.unreachable)).toBe(false)
      expect(result.terminals.find((t) => t.terminal === 'mac-mini/t5')).toMatchObject({
        status: 'idle',
        live: true
      })
    })

    it('does not run hc against a space that ls marks unreachable', async () => {
      const calls: string[] = []
      const flagged = {
        spaces: [{ ...multiLs.spaces[1]!, unreachable: true }, multiLs.spaces[0]!]
      }
      const run: CommandRunner = async ({ args }) => {
        calls.push(args.join(' '))
        return args.includes('ls') ? JSON.stringify(flagged) : get
      }
      const result = await readHerdrSessions(all, run)
      expect(calls.some((c) => c.includes('laptop/'))).toBe(false)
      expect(result.machines).toEqual({ laptop: false, '': true })
      expect(result.terminals.map((t) => t.terminal)).toEqual(['laptop/t1', 't1'])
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

describe('user-triggered Herdr commands', () => {
  const settings = { herdrApp: 'herdr-app', hc: 'hc', commandPrefix: [] as string[] }
  const prefixed = { ...settings, commandPrefix: ['ssh', 'desk'] }

  it('builds focus and raise invocations', () => {
    expect(herdrFocusTerminalInvocation(settings, 'mac-mini/t6')).toEqual({
      command: 'herdr-app',
      args: ['do', 'pane.focus', '--terminal', 'mac-mini/t6']
    })
    expect(herdrRaiseWindowInvocation(prefixed)).toEqual({
      command: 'ssh',
      args: ['desk', 'herdr-app']
    })
    expect(() => herdrFocusTerminalInvocation(settings, 't1; rm')).toThrow()
    expect(() => herdrFocusTerminalInvocation(settings, '--force')).toThrow()
    expect(isValidHerdrTerminalId('mac-mini/t6')).toBe(true)
    expect(isValidHerdrTerminalId('t6 ')).toBe(false)
  })

  it('allowlists only the safe commands, including the prefix', () => {
    for (const inv of [
      herdrFocusTerminalInvocation(settings, 't45'),
      herdrFocusTerminalInvocation(prefixed, 'mac-mini/t6'),
      herdrRaiseWindowInvocation(settings),
      { command: 'hc', args: ['read', 't1', '--lines', '25'] }
    ]) {
      const s = inv.command === 'ssh' ? prefixed : settings
      expect(() => assertSafeHerdrInvocation(s, inv)).not.toThrow()
    }
    const bad = [
      { command: 'hc', args: ['send', 't1', 'hi'] },
      { command: 'herdr-app', args: ['do', 'pane.send', '--terminal', 't1'] },
      { command: 'herdr-app', args: ['do', 'pane.focus', '--terminal', 't1', 'keys'] },
      { command: 'herdr-app', args: ['do', 'pane.focus', '--terminal', 't1;rm'] },
      { command: 'herdr-app', args: ['kill', 't1'] },
      { command: 'herdr-app', args: ['run', 'rm'] },
      { command: 'herdr-app', args: ['raise'] },
      { command: 'herdr-app', args: ['ls', '--force'] },
      { command: 'other', args: ['ls'] }
    ]
    for (const inv of bad) {
      expect(() => assertSafeHerdrInvocation(settings, inv)).toThrow()
    }
    // The prefix must really be there, and the argv after it is what gets checked.
    expect(() =>
      assertSafeHerdrInvocation(prefixed, herdrRaiseWindowInvocation(settings))
    ).toThrow()
    expect(() =>
      assertSafeHerdrInvocation(prefixed, { command: 'ssh', args: ['desk', 'hc', 'send', 't1'] })
    ).toThrow()
  })

  it('keeps polling read-only: focus and raise are refused there', () => {
    expect(() =>
      assertReadOnlyHerdrInvocation(settings, herdrFocusTerminalInvocation(settings, 't1'))
    ).toThrow()
    expect(() =>
      assertReadOnlyHerdrInvocation(settings, herdrRaiseWindowInvocation(settings))
    ).toThrow()
  })
})

describe('numeric tab names and plain shells', () => {
  const term = (
    terminal: string,
    name: string | null,
    app: string | null,
    status: string | null
  ) => ({
    terminal,
    pane: `p:${terminal}`,
    status,
    app,
    name,
    sub_agents: []
  })
  const numericLs = {
    spaces: [
      {
        name: 'xiaoyao',
        machine: null,
        tabs: [
          { name: '1', terminals: [term('t43', 'xiaoyao-checklist-backend', 'claude', 'idle')] },
          { name: '2', terminals: [term('t44', null, 'pwsh', null)] },
          { name: 'xiaoyao-plan', terminals: [term('t45', 'ignored-name', null, null)] }
        ]
      },
      {
        name: 'zv40',
        machine: 'mac-mini',
        tabs: [
          { name: '3', terminals: [term('mac-mini/t6', 'zv40-tidy', 'zsh', null)] },
          { name: '4', terminals: [term('mac-mini/t7', 'e30-code', 'codex', null)] },
          { name: '5', terminals: [term('mac-mini/t9', null, 'zsh', null)] }
        ]
      }
    ]
  }
  const config = normalizeTaskStagesConfig({ enabled: true, herdr: { enabled: true } })

  it('falls back to the terminal name for blank or numeric tab names', () => {
    const tabs = parseHerdrAppLs(numericLs, []).map((t) => [t.terminal, t.tab])
    expect(tabs).toEqual([
      ['t43', 'xiaoyao-checklist-backend'],
      ['t44', '2'],
      ['t45', 'xiaoyao-plan'],
      ['mac-mini/t6', 'zv40-tidy'],
      ['mac-mini/t7', 'e30-code'],
      ['mac-mini/t9', '5']
    ])
    const blank = parseHerdrAppLs(
      { spaces: [{ name: 's', tabs: [{ terminals: [term('t1', 'real-name', 'claude', null)] }] }] },
      []
    )
    expect(blank[0]).toMatchObject({ tab: 'real-name', app: 'claude', status: null })
  })

  it('turns those sessions into task cards', () => {
    const tabs = parseHerdrAppLs(numericLs, []).map((t) => ({
      space: t.space,
      tab: t.tab,
      terminal: t.terminal,
      machine: t.machine
    }))
    const keys = [...groupHerdrTabsIntoTasks(tabs).keys()]
    expect(keys).toContain('xiaoyao/xiaoyao-checklist-backend')
    expect(keys).toContain('mac-mini:zv40/zv40-tidy')
    expect(keys).toContain('mac-mini:zv40/e30-code')
    expect(keys.some((k) => k.endsWith('/2') || k.endsWith('/5'))).toBe(false)
  })

  it('skips idle plain shells but keeps agents, named tasks and legacy data', async () => {
    const calls: string[] = []
    const run: CommandRunner = async ({ args }) => {
      calls.push(args.join(' '))
      if (args[0] === 'ls') {
        return JSON.stringify(numericLs)
      }
      if (args[0] === 'get') {
        return JSON.stringify({ ...hcGetT1, status: { state: 'idle' } })
      }
      return 'screen'
    }
    const result = await readHerdrSessions(config, run)
    const gets = calls.filter((c) => c.startsWith('get')).map((c) => c.split(' ')[1])
    expect(gets.sort()).toEqual(['mac-mini/t6', 'mac-mini/t7', 't43', 't45'].sort())
    expect(calls.some((c) => c.includes('t44') || c.includes('mac-mini/t9'))).toBe(false)
    expect(result.terminals).toHaveLength(6)
    expect(result.machines).toEqual({ '': true, 'mac-mini': true })

    const legacy = {
      spaces: [{ name: 's', tabs: [{ name: '1', terminals: [{ terminal: 't1' }] }] }]
    }
    const legacyCalls: string[] = []
    await readHerdrSessions(config, async ({ args }) => {
      legacyCalls.push(args[0]!)
      return args[0] === 'ls' ? JSON.stringify(legacy) : '{}'
    })
    expect(legacyCalls).toContain('get')
  })

  it('does not mark a machine offline for skipped shells, nor hide failed polling', async () => {
    const onlyShells = {
      spaces: [
        {
          name: 's',
          machine: 'm',
          tabs: [{ name: '1', terminals: [term('m/t1', null, 'bash', null)] }]
        }
      ]
    }
    const shells = await readHerdrSessions(config, async () => JSON.stringify(onlyShells))
    expect(shells.machines).toEqual({ m: true })

    const mixed = {
      spaces: [
        {
          name: 's',
          machine: 'm',
          tabs: [
            { name: '1', terminals: [term('m/t1', null, 'bash', null)] },
            { name: 's-task', terminals: [term('m/t2', null, 'claude', 'working')] }
          ]
        }
      ]
    }
    const failed = await readHerdrSessions(config, async ({ args }) => {
      if (args[0] === 'ls') {
        return JSON.stringify(mixed)
      }
      throw new Error('timeout')
    })
    expect(failed.machines).toEqual({ m: false })
  })
})
