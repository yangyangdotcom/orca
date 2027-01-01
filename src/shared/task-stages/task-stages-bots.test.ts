import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BOTS,
  DEFAULT_BOTS_CONFIG,
  DURICOR_EMC_TOOL_BOT_ID,
  DURICOR_WPT_5G_BOT_ID,
  botForHerdrSpace,
  herdrMachineOfHostname,
  parseBotsConfig,
  resolveTaskStagesBots,
  type TaskStagesBots
} from './task-stages-bots'

const onMachine = (localMachine: string | null, config = DEFAULT_BOTS_CONFIG): TaskStagesBots =>
  resolveTaskStagesBots({ ...config, localMachine }, null)

const owner = (bots: TaskStagesBots, machine: string | null, space: string, stem = '') =>
  botForHerdrSpace(bots, machine, space, stem)?.id ?? null

describe('seeded mapping', () => {
  const macbook = onMachine('macbook')

  it('maps every seeded machine + space to its bot and project', () => {
    const cases: [string, string, string, string][] = [
      ['mac-mini', 'cloud_poker_ai', 'zhy', 'zhy'],
      ['mac-mini', 'queji', 'zhy', 'zhy'],
      ['mac-mini', 'PokerAssistorService', 'zhy', 'zhy'],
      ['desktop', 'fanqie', 'fanqie', 'zhy'],
      ['desktop', 'xiaoyao', 'xiaoyao', 'zhy'],
      ['desktop', 'zhangxin', 'zhangxin', 'zhy'],
      ['desktop', 'mayou', 'mayou', 'zhy'],
      ['desktop', 'lele', 'lele', 'zhy'],
      ['desktop', 'jinbaolai', 'jinbaolai', 'zhy'],
      ['mac-mini', 'majsoul', 'vision', 'zhy'],
      ['macbook', 'duricor', 'duricor', 'duricor'],
      ['macbook', 'ditlo', 'ditlo', 'ditlo'],
      ['macbook', 'whippets', 'whippets', 'whippets']
    ]
    for (const [machine, space, bot, project] of cases) {
      const hit = botForHerdrSpace(macbook, machine, space)
      expect([machine, space, hit?.id, hit?.project]).toEqual([machine, space, bot, project])
    }
  })

  it('keeps the laptop (work PC) and desktop User unmapped', () => {
    expect(owner(macbook, 'laptop', 'cloud_poker_ai')).toBeNull()
    expect(owner(macbook, 'laptop', 'PokerAssistorService')).toBeNull()
    expect(owner(macbook, 'laptop', 'aibotplatform')).toBeNull()
    expect(owner(macbook, 'desktop', 'User')).toBeNull()
  })

  it('is keyed by machine: a space of the same name on another machine does not join', () => {
    expect(owner(macbook, 'desktop', 'majsoul')).toBeNull()
    expect(owner(macbook, 'mac-mini', 'mayou')).toBeNull()
    expect(owner(macbook, 'desktop', 'duricor')).toBeNull()
  })

  it('matches machine and space case-insensitively', () => {
    expect(owner(macbook, 'Mac-Mini', 'pokerassistorservice')).toBe('zhy')
    expect(owner(macbook, 'DESKTOP', 'Mayou')).toBe('mayou')
  })

  it('unknown spaces are unassigned', () => {
    expect(owner(macbook, 'desktop', 'scratch')).toBeNull()
    expect(owner(macbook, 'desktop', '')).toBeNull()
  })
  it('lists the Duricor sub-bots under Duricor with no spaces; MacBook duricor stays @Duricor', () => {
    const duricor = DEFAULT_BOTS.filter((b) => b.project === 'duricor')
    expect(duricor.map((b) => [b.id, b.name, b.spaces])).toEqual([
      ['duricor', '@Duricor', [{ machine: 'macbook', space: 'duricor' }]],
      ['78de0b09-f5e2-41a2-9e43-a5413ae7ac77', '@Duricor WPT & 5G', []],
      ['dc4cbd99-dc2c-4768-8a5c-9c7283029de0', '@Duricor EMC Tool', []]
    ])
    expect([DURICOR_WPT_5G_BOT_ID, DURICOR_EMC_TOOL_BOT_ID]).toEqual([
      '78de0b09-f5e2-41a2-9e43-a5413ae7ac77',
      'dc4cbd99-dc2c-4768-8a5c-9c7283029de0'
    ])
    for (const stem of ['', 'emc-scan', 'wpt-5g-antenna', 'duricor-x']) {
      expect(owner(macbook, 'macbook', 'duricor', stem)).toBe('duricor')
      expect(owner(macbook, null, 'duricor', stem)).toBe('duricor')
    }
  })
})

describe('null machine = this computer', () => {
  it('on the MacBook, local spaces are the macbook ones', () => {
    const bots = onMachine('macbook')
    expect(owner(bots, null, 'duricor')).toBe('duricor')
    expect(owner(bots, '', 'whippets')).toBe('whippets')
    expect(owner(bots, null, 'mayou')).toBeNull()
  })

  it('on the desktop, local spaces are the desktop ones', () => {
    const bots = onMachine('desktop')
    expect(owner(bots, null, 'mayou')).toBe('mayou')
    expect(owner(bots, null, 'User')).toBeNull()
    expect(owner(bots, null, 'duricor')).toBeNull()
    // The MacBook seen from the desktop is remote "macbook".
    expect(owner(bots, 'macbook', 'duricor')).toBe('duricor')
  })

  it('on the laptop, local spaces stay unassigned', () => {
    const bots = onMachine('laptop')
    expect(owner(bots, null, 'cloud_poker_ai')).toBeNull()
    expect(owner(bots, null, 'aibotplatform')).toBeNull()
  })

  it('unknown computer: matches by space name only when exactly one bot has that name', () => {
    const bots = onMachine(null)
    expect(owner(bots, null, 'mayou')).toBe('mayou')
    expect(owner(bots, null, 'majsoul')).toBe('vision')
    expect(owner(bots, null, 'User')).toBeNull()
    const twoOwners = parseBotsConfig({
      list: [{ id: 'other', project: 'ditlo', spaces: ['macbook/mayou'] }]
    })
    expect(owner(onMachine(null, twoOwners), null, 'mayou')).toBeNull()
    // A machine-qualified space still matches exactly.
    expect(owner(onMachine(null, twoOwners), 'macbook', 'mayou')).toBe('other')
  })
})

describe('herdrMachineOfHostname', () => {
  it('knows Ben’s computers', () => {
    expect(herdrMachineOfHostname('DESKTOP-DR4BFHS')).toBe('desktop')
    expect(herdrMachineOfHostname('desktop-dr4bfhs')).toBe('desktop')
    expect(herdrMachineOfHostname('DESKTOP-LRKEDIB')).toBe('laptop')
    expect(herdrMachineOfHostname('Bens-MacBook-Pro.local')).toBe('macbook')
    expect(herdrMachineOfHostname('MacBook-Pro')).toBe('macbook')
    expect(herdrMachineOfHostname('Bens-Mac-mini.local')).toBe('mac-mini')
    expect(herdrMachineOfHostname('macmini')).toBe('mac-mini')
    expect(herdrMachineOfHostname('MAC02XYZ')).toBe('mac-mini')
  })

  it('anything else is unknown', () => {
    expect(herdrMachineOfHostname('box')).toBeNull()
    expect(herdrMachineOfHostname('')).toBeNull()
    expect(herdrMachineOfHostname(undefined)).toBeNull()
  })
})

describe('resolveTaskStagesBots', () => {
  it('config localMachine wins over the host name', () => {
    const config = parseBotsConfig({ localMachine: 'Desktop' })
    expect(resolveTaskStagesBots(config, 'Bens-MacBook-Pro')).toMatchObject({
      localMachine: 'desktop',
      localMachineSource: 'config'
    })
  })

  it('falls back to the host name, then unknown', () => {
    expect(resolveTaskStagesBots(DEFAULT_BOTS_CONFIG, 'Bens-MacBook-Pro')).toMatchObject({
      localMachine: 'macbook',
      localMachineSource: 'hostname'
    })
    expect(resolveTaskStagesBots(DEFAULT_BOTS_CONFIG, 'box')).toMatchObject({
      localMachine: null,
      localMachineSource: 'unknown'
    })
  })
})

describe('parseBotsConfig', () => {
  it('missing or broken block gives the defaults', () => {
    for (const value of [undefined, null, 'x', 3, [], { list: 'nope' }]) {
      const parsed = parseBotsConfig(value)
      expect(parsed.bots.map((b) => b.id)).toEqual(DEFAULT_BOTS.map((b) => b.id))
      expect(parsed.projects.map((p) => p.id)).toEqual(['zhy', 'duricor', 'ditlo', 'whippets'])
      expect(parsed.localMachine).toBeNull()
    }
  })

  it('a bot with a seeded id replaces it; new ids are added; defaults stay otherwise', () => {
    const parsed = parseBotsConfig({
      list: [
        {
          id: 'mayou',
          name: '@zhy Mayou 麻友圈',
          project: 'zhy',
          spaces: ['desktop/mayou', { machine: 'mac-mini', space: 'mayou' }]
        },
        { id: 'newbot', name: '@zhy New', project: 'zhy', spaces: ['desktop/newgame'] }
      ]
    })
    const mayou = parsed.bots.find((b) => b.id === 'mayou')!
    expect(mayou.name).toBe('@zhy Mayou 麻友圈')
    expect(mayou.spaces).toEqual([
      { machine: 'desktop', space: 'mayou' },
      { machine: 'mac-mini', space: 'mayou' }
    ])
    // Replaced whole: the seeded herdrPrefix is gone because the entry did not set one.
    expect(mayou.herdrPrefix).toBeUndefined()
    expect(parsed.bots.map((b) => b.id)).toEqual([...DEFAULT_BOTS.map((b) => b.id), 'newbot'])
    expect(owner(onMachine('macbook', parsed), 'desktop', 'newgame')).toBe('newbot')
  })

  it('remove drops a seeded bot; replaceDefaults starts from nothing', () => {
    const removed = parseBotsConfig({ list: [{ id: 'vision', remove: true }] })
    expect(removed.bots.some((b) => b.id === 'vision')).toBe(false)
    expect(owner(onMachine('macbook', removed), 'mac-mini', 'majsoul')).toBeNull()

    const replaced = parseBotsConfig({
      replaceDefaults: true,
      projects: [{ id: 'solo', name: 'Solo' }],
      list: [{ id: 'me', project: 'solo', spaces: ['macbook/me'] }]
    })
    expect(replaced.projects).toEqual([{ id: 'solo', name: 'Solo' }])
    expect(replaced.bots.map((b) => b.id)).toEqual(['me'])
  })

  it('adds and renames projects by id', () => {
    const parsed = parseBotsConfig({
      projects: [
        { id: 'zhy', name: 'ZHY games' },
        { id: 'extra', name: 'Extra' }
      ],
      list: [{ id: 'x', project: 'extra', spaces: ['desktop/x'] }]
    })
    expect(parsed.projects).toEqual([
      { id: 'zhy', name: 'ZHY games' },
      { id: 'duricor', name: 'Duricor' },
      { id: 'ditlo', name: 'Ditlo' },
      { id: 'whippets', name: 'Whippets' },
      { id: 'extra', name: 'Extra' }
    ])
    expect(parsed.bots.at(-1)?.project).toBe('extra')
  })

  it('ignores bad entries one by one, never throws', () => {
    const parsed = parseBotsConfig({
      localMachine: 'not a machine!',
      projects: [null, { id: '' }, { id: 'bad id' }, 'zhy'],
      list: [
        null,
        'mayou',
        { id: 'noproject', spaces: ['desktop/a'] },
        { id: 'unknownproject', project: 'nope', spaces: ['desktop/a'] },
        { id: 'nospaces', project: 'zhy' },
        { id: 'bad id', project: 'zhy', spaces: [] },
        {
          id: 'partial',
          project: 'zhy',
          spaces: ['nomachine', '/space', 'desktop/', 'a/b/c', { machine: 'x' }, 42, 'desktop/ok']
        }
      ]
    })
    expect(parsed.localMachine).toBeNull()
    expect(parsed.projects.map((p) => p.id)).toEqual(['zhy', 'duricor', 'ditlo', 'whippets'])
    expect(parsed.bots.map((b) => b.id)).toEqual([...DEFAULT_BOTS.map((b) => b.id), 'partial'])
    expect(parsed.bots.at(-1)?.spaces).toEqual([{ machine: 'desktop', space: 'ok' }])
  })

  it('a bot whose project was replaced away is dropped', () => {
    const parsed = parseBotsConfig({ replaceDefaults: true, list: [{ id: 'mayou', remove: true }] })
    expect(parsed.bots).toEqual([])
    expect(parsed.projects).toEqual([])
  })
})

describe('shared spaces', () => {
  it('picks the bot whose herdrPrefix starts the task stem, else the first listed', () => {
    const parsed = parseBotsConfig({
      list: [
        {
          id: 'duricor-wpt',
          name: '@Duricor WPT & 5G',
          project: 'duricor',
          spaces: ['macbook/duricor'],
          herdrPrefix: 'wpt'
        }
      ]
    })
    const bots = onMachine('desktop', parsed)
    expect(owner(bots, 'macbook', 'duricor', 'wpt-5g-fix')).toBe('duricor-wpt')
    expect(owner(bots, 'macbook', 'duricor', 'duricor-emc')).toBe('duricor')
    expect(owner(bots, 'macbook', 'duricor', 'other')).toBe('duricor')
  })
})
