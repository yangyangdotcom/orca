import { describe, expect, it } from 'vitest'
import {
  BOT_AVATAR_PALETTE,
  BOT_MARK_PATH,
  UNASSIGNED_BOT_AVATAR,
  avatarForeground,
  botAvatarLooks,
  botColorHash,
  botInitials,
  contrastRatio,
  normalizeAvatarColor,
  parseBotAvatarOverride
} from './task-stages-bot-avatar'
import { BUNDLED_BOT_AVATAR_IMAGES } from './task-stages-bot-avatar-images'
import { UNASSIGNED_LANE_ID, buildBotBoard } from './task-stages-bot-board'
import {
  DEFAULT_BOTS,
  DEFAULT_BOTS_CONFIG,
  DURICOR_EMC_TOOL_BOT_ID,
  DURICOR_WPT_5G_BOT_ID,
  parseBotsConfig,
  resolveTaskStagesBots,
  type BotDefinition
} from './task-stages-bots'

const bot = (id: string, over: Partial<BotDefinition> = {}): BotDefinition => ({
  id,
  name: id,
  project: 'p',
  spaces: [],
  ...over
})

describe('botInitials', () => {
  it('derives the seeded bots’ initials, ignoring "@" and the "zhy " prefix', () => {
    const looks = botAvatarLooks(DEFAULT_BOTS)
    expect(Object.fromEntries(DEFAULT_BOTS.map((b) => [b.id, looks.get(b.id)!.initials]))).toEqual({
      zhy: 'Z',
      fanqie: 'Fa',
      xiaoyao: 'Xi',
      zhangxin: 'Zh',
      mayou: 'Ma',
      lele: 'Le',
      jinbaolai: 'Ji',
      vision: 'Vi',
      duricor: 'Du',
      [DURICOR_WPT_5G_BOT_ID]: 'DW',
      [DURICOR_EMC_TOOL_BOT_ID]: 'DE',
      ditlo: 'Di',
      whippets: 'Wh'
    })
  })

  it('handles bare names, prefixes in any case, two words and CJK', () => {
    expect(botInitials('Mayou')).toBe('Ma')
    expect(botInitials('ZHY  mayou')).toBe('Ma')
    expect(botInitials('@@jinbaolai')).toBe('Ji')
    expect(botInitials('zhy')).toBe('Z')
    expect(botInitials('@zhy Mayou 麻友圈')).toBe('Ma')
    expect(botInitials('Ben lee')).toBe('BL')
    expect(botInitials('麻友圈')).toBe('麻')
    expect(botInitials('X')).toBe('X')
    expect(botInitials('zhybot')).toBe('Zh')
  })

  it('falls back to the id, then "?"', () => {
    expect(botInitials('@ !!', 'mayou')).toBe('Ma')
    expect(botInitials('', '')).toBe('?')
    expect(botInitials('---')).toBe('?')
  })
})

describe('avatar overrides', () => {
  it('accepts short letter/digit initials and #hex colours, normalised', () => {
    expect(parseBotAvatarOverride({ initials: ' zhy ', color: '#ABC' })).toEqual({
      initials: 'zhy',
      color: '#aabbcc'
    })
    expect(parseBotAvatarOverride({ initials: '麻' })).toEqual({ initials: '麻' })
    expect(parseBotAvatarOverride({ color: '#0F766E' })).toEqual({ color: '#0f766e' })
  })

  it('ignores unsafe or malformed values one by one', () => {
    for (const color of [
      'red',
      'rgb(1,2,3)',
      'url(x)',
      '#12',
      '#1234',
      '#gggggg',
      '#aabbcc; background:url(x)',
      '#aabbccdd',
      12,
      null
    ]) {
      expect(normalizeAvatarColor(color)).toBeNull()
    }
    for (const initials of ['', '   ', 'ABCD', '<b>', 'a"b', 'A B', '😀', 7, {}]) {
      expect(parseBotAvatarOverride({ initials })).toBeNull()
    }
    expect(parseBotAvatarOverride({ initials: '<i>', color: '#00ff00' })).toEqual({
      color: '#00ff00'
    })
    expect(parseBotAvatarOverride({ initials: 'Mx', color: 'javascript:1' })).toEqual({
      initials: 'Mx'
    })
    expect(parseBotAvatarOverride('Ma')).toBeNull()
    expect(parseBotAvatarOverride(['Ma'])).toBeNull()
  })

  it('comes through task-stages.json bots.list; a bad avatar never drops the bot', () => {
    const parsed = parseBotsConfig({
      list: [
        {
          id: 'mayou',
          name: '@zhy Mayou',
          project: 'zhy',
          spaces: ['desktop/mayou'],
          avatar: { initials: 'MY', color: '#fde047' }
        },
        { id: 'lele', name: '@zhy Lele', project: 'zhy', spaces: [], avatar: 'red' },
        {
          id: 'vision',
          name: '@zhy Vision',
          project: 'zhy',
          spaces: [],
          avatar: { initials: '<script>', color: 'expression(1)' }
        }
      ]
    })
    const get = (id: string) => parsed.bots.find((b) => b.id === id)!
    expect(get('mayou').avatar).toEqual({ initials: 'MY', color: '#fde047' })
    expect(get('lele')).not.toHaveProperty('avatar')
    expect(get('vision')).not.toHaveProperty('avatar')
    const looks = botAvatarLooks(parsed.bots)
    // A light override gets dark initials; ignored overrides fall back to derived ones. The
    // replaced seeded bot keeps its bundled icon (looked up by id), so the badge is the fallback.
    expect(looks.get('mayou')).toEqual({
      initials: 'MY',
      background: '#fde047',
      foreground: '#0f172a',
      mark: false,
      image: BUNDLED_BOT_AVATAR_IMAGES.mayou
    })
    expect(looks.get('lele')!.initials).toBe('Le')
    expect(looks.get('vision')!.initials).toBe('Vi')
    expect(BOT_AVATAR_PALETTE).toContain(looks.get('vision')!.background)
  })
})

describe('avatar colours', () => {
  it('every palette colour reads with white initials (WCAG 4.5:1)', () => {
    expect(new Set(BOT_AVATAR_PALETTE).size).toBe(BOT_AVATAR_PALETTE.length)
    for (const colour of [...BOT_AVATAR_PALETTE, UNASSIGNED_BOT_AVATAR.background]) {
      expect(normalizeAvatarColor(colour)).toBe(colour)
      expect(contrastRatio(colour, '#ffffff')).toBeGreaterThanOrEqual(4.5)
      expect(avatarForeground(colour)).toBe('#ffffff')
    }
    expect(avatarForeground('#ffffff')).toBe('#0f172a')
    expect(avatarForeground('#000000')).toBe('#ffffff')
  })

  it('is deterministic and keyed by the id, case-insensitively', () => {
    expect(botColorHash('Mayou')).toBe(botColorHash('mayou'))
    expect(botColorHash('mayou')).not.toBe(botColorHash('lele'))
    const a = botAvatarLooks(DEFAULT_BOTS)
    const b = botAvatarLooks(DEFAULT_BOTS.map((x) => ({ ...x })))
    expect([...a.entries()]).toEqual([...b.entries()])
  })

  it('gives the seeded bots these colours, none shared within a project', () => {
    const looks = botAvatarLooks(DEFAULT_BOTS)
    expect(
      Object.fromEntries(DEFAULT_BOTS.map((x) => [x.id, looks.get(x.id)!.background]))
    ).toEqual({
      zhy: '#be185d',
      fanqie: '#15803d',
      xiaoyao: '#a21caf',
      zhangxin: '#0f766e',
      mayou: '#92400e',
      lele: '#c2410c',
      jinbaolai: '#b91c1c',
      vision: '#a16207',
      duricor: '#0e7490',
      [DURICOR_WPT_5G_BOT_ID]: '#6d28d9',
      [DURICOR_EMC_TOOL_BOT_ID]: '#15803d',
      ditlo: '#15803d',
      whippets: '#c2410c'
    })
    for (const project of ['zhy', 'duricor']) {
      const colours = DEFAULT_BOTS.filter((x) => x.project === project).map(
        (x) => looks.get(x.id)!.background
      )
      expect(new Set(colours).size).toBe(colours.length)
    }
  })

  it('moves a later bot off a taken slot, and an override colour reserves its slot', () => {
    const size = BOT_AVATAR_PALETTE.length
    const slot = (id: string) => botColorHash(id) % size
    // Find two ids that want the same slot.
    const ids = Array.from({ length: 200 }, (_, i) => `bot${i}`)
    const first = ids[0]!
    const twin = ids.find((id) => id !== first && slot(id) === slot(first))!
    const looks = botAvatarLooks([bot(first), bot(twin)])
    expect(looks.get(first)!.background).toBe(BOT_AVATAR_PALETTE[slot(first)])
    expect(looks.get(twin)!.background).toBe(BOT_AVATAR_PALETTE[(slot(first) + 1) % size])
    // Other projects do not push each other.
    const apart = botAvatarLooks([bot(first), bot(twin, { project: 'q' })])
    expect(apart.get(twin)!.background).toBe(BOT_AVATAR_PALETTE[slot(twin)])
    // A later bot pinned to the first one's colour takes that slot from it.
    const pinned = botAvatarLooks([
      bot(first),
      bot('pin', { avatar: { color: BOT_AVATAR_PALETTE[slot(first)]! } })
    ])
    expect(pinned.get('pin')!.background).toBe(BOT_AVATAR_PALETTE[slot(first)])
    expect(pinned.get(first)!.background).not.toBe(BOT_AVATAR_PALETTE[slot(first)])
  })

  it('shares colours again only when a project has more bots than the palette', () => {
    const many = Array.from({ length: BOT_AVATAR_PALETTE.length + 3 }, (_, i) => bot(`b${i}`))
    const looks = botAvatarLooks(many)
    const firstTwelve = many.slice(0, BOT_AVATAR_PALETTE.length).map((b) => looks.get(b.id)!)
    expect(new Set(firstTwelve.map((l) => l.background)).size).toBe(BOT_AVATAR_PALETTE.length)
    for (const b of many) {
      expect(BOT_AVATAR_PALETTE).toContain(looks.get(b.id)!.background)
    }
  })
})

describe('lanes carry the avatar', () => {
  it('bot lanes get their look; Unassigned gets the neutral "?" without the mark', () => {
    const bots = resolveTaskStagesBots({ ...DEFAULT_BOTS_CONFIG, localMachine: 'desktop' }, null)
    const board = buildBotBoard(
      [],
      bots,
      () => ({ needsYou: false, working: false, lastActiveAt: null, since: null, hidden: false }),
      { showHidden: false }
    )
    const mayou = board.sections[0]!.lanes.find((l) => l.id === 'mayou')!
    expect(mayou.avatar).toEqual({
      initials: 'Ma',
      background: '#92400e',
      foreground: '#ffffff',
      mark: false,
      image: BUNDLED_BOT_AVATAR_IMAGES.mayou
    })
    expect(board.unassigned.id).toBe(UNASSIGNED_LANE_ID)
    expect(board.unassigned.avatar).toEqual({
      initials: '?',
      background: '#64748b',
      foreground: '#ffffff',
      mark: false
    })
  })

  it('the robot mark is one plain path (no markup, no url or script)', () => {
    expect(BOT_MARK_PATH).toMatch(/^[MmHhVvAaZz0-9 .-]+$/)
  })
})
