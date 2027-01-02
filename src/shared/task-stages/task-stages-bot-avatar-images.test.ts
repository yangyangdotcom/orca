import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  MAX_AVATAR_DATA_URI,
  NO_AVATAR_IMAGE,
  botAvatarImage,
  botAvatarLooks,
  isPngDataUri,
  normalizeAvatarImage,
  parseBotAvatarOverride
} from './task-stages-bot-avatar'
import {
  BUNDLED_BOT_AVATAR_IMAGES,
  DEFAULT_BOT_AVATAR_IMAGES
} from './task-stages-bot-avatar-images'
import { BUNDLED_BOT_AVATAR_NAMES } from './task-stages-bot-avatar-core'
import {
  DEFAULT_BOTS,
  DURICOR_EMC_TOOL_BOT_ID,
  DURICOR_WPT_5G_BOT_ID,
  parseBotsConfig
} from './task-stages-bots'

const ASSET_DIR = join(process.cwd(), 'resources/borca/bot-avatars')
const PREFIX = 'data:image/png;base64,'
const mayou = BUNDLED_BOT_AVATAR_IMAGES.mayou!
/** A 1x1 transparent PNG. */
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

describe('bundled bot icons', () => {
  it('are exactly the PNGs in resources/borca/bot-avatars, inlined byte for byte', () => {
    const files = readdirSync(ASSET_DIR).sort()
    expect(
      Object.keys(BUNDLED_BOT_AVATAR_IMAGES)
        .map((n) => `${n}.png`)
        .sort()
    ).toEqual(files)
    for (const [name, uri] of Object.entries(BUNDLED_BOT_AVATAR_IMAGES)) {
      expect(uri.startsWith(PREFIX)).toBe(true)
      const bytes = Buffer.from(uri.slice(PREFIX.length), 'base64')
      expect(bytes.equals(readFileSync(join(ASSET_DIR, `${name}.png`)))).toBe(true)
      // 96x96, 8-bit RGBA (transparent background).
      expect(bytes.readUInt32BE(16)).toBe(96)
      expect(bytes.readUInt32BE(20)).toBe(96)
      expect([bytes[24], bytes[25]]).toEqual([8, 6])
      expect(isPngDataUri(uri)).toBe(true)
    }
  })

  it('cover the 13 work bots, one per seeded bot', () => {
    expect(Object.keys(DEFAULT_BOT_AVATAR_IMAGES).sort()).toEqual(
      DEFAULT_BOTS.map((b) => b.id).sort()
    )
    expect(DEFAULT_BOTS).toHaveLength(13)
    expect(DEFAULT_BOT_AVATAR_IMAGES[DURICOR_WPT_5G_BOT_ID]).toBe('duricor-wpt-5g')
    expect(DEFAULT_BOT_AVATAR_IMAGES[DURICOR_EMC_TOOL_BOT_ID]).toBe('duricor-emc-tool')
    for (const name of Object.values(DEFAULT_BOT_AVATAR_IMAGES)) {
      expect(BUNDLED_BOT_AVATAR_IMAGES).toHaveProperty(name)
    }
  })

  it('replace the initials badge: image set, no robot mark; initials and colour stay as fallback', () => {
    const looks = botAvatarLooks(DEFAULT_BOTS)
    for (const bot of DEFAULT_BOTS) {
      const look = looks.get(bot.id)!
      expect(look.image).toBe(BUNDLED_BOT_AVATAR_IMAGES[DEFAULT_BOT_AVATAR_IMAGES[bot.id]!])
      expect(look.mark).toBe(false)
      expect(look.initials).not.toBe('')
      expect(look.background).toMatch(/^#[0-9a-f]{6}$/)
    }
    const other = botAvatarLooks([{ id: 'newbot', name: '@New Bot', project: 'zhy' }])
    expect(other.get('newbot')).toEqual({
      initials: 'NB',
      background: expect.stringMatching(/^#[0-9a-f]{6}$/),
      foreground: '#ffffff',
      mark: true
    })
  })
})

describe('avatar.image override', () => {
  it('accepts a bundled name (any case), "none", or a self-contained PNG data URI', () => {
    expect(normalizeAvatarImage(' Mayou ')).toBe('mayou')
    expect(normalizeAvatarImage('duricor-emc-tool')).toBe('duricor-emc-tool')
    expect(normalizeAvatarImage('NONE')).toBe(NO_AVATAR_IMAGE)
    expect(normalizeAvatarImage(TINY_PNG)).toBe(TINY_PNG)
    expect(normalizeAvatarImage(mayou)).toBe(mayou)
  })

  it('rejects paths, URLs, other data URIs, non-PNG bytes, prototype keys and oversize', () => {
    const bad: unknown[] = [
      'mayou.png',
      '../bot-avatars/mayou',
      '../../../../etc/passwd',
      '/etc/passwd',
      'C:\\Users\\tanci\\icon.png',
      'resources/borca/bot-avatars/mayou.png',
      'file:///home/box/icon.png',
      'https://example.com/icon.png',
      '//example.com/icon.png',
      'javascript:alert(1)',
      'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      'data:image/png,iVBORw0KGgo',
      'data:image/png;base64,R0lGODlhAQABAAAAACw=',
      `${TINY_PNG.slice(0, 40)} ${TINY_PNG.slice(40)}`,
      `${TINY_PNG}"`,
      `${TINY_PNG.slice(0, -1)}`,
      `${PREFIX}iVBORw0KGgo${'A'.repeat(MAX_AVATAR_DATA_URI)}`,
      'constructor',
      '__proto__',
      'toString',
      '',
      42,
      null,
      { image: 'mayou' }
    ]
    for (const value of bad) {
      expect(normalizeAvatarImage(value)).toBeNull()
    }
  })

  it('picks the icon: own choice, "none" for initials, else the bundled icon of the id', () => {
    expect(botAvatarImage({ id: 'mayou' })).toBe(mayou)
    expect(botAvatarImage({ id: 'mayou', avatar: { image: 'none' } })).toBeNull()
    expect(botAvatarImage({ id: 'newbot', avatar: { image: 'mayou' } })).toBe(mayou)
    expect(botAvatarImage({ id: 'newbot', avatar: { image: TINY_PNG } })).toBe(TINY_PNG)
    expect(botAvatarImage({ id: 'newbot' })).toBeNull()
    // A stale or hand-built value that never went through validation is not trusted.
    expect(botAvatarImage({ id: 'newbot', avatar: { image: '/etc/passwd' } })).toBeNull()
    expect(botAvatarImage({ id: 'newbot', avatar: { image: 'https://x.test/a.png' } })).toBeNull()
    const none = botAvatarLooks([
      { id: 'mayou', name: '@zhy Mayou', project: 'zhy', avatar: { image: 'none' } }
    ]).get('mayou')!
    expect(none).not.toHaveProperty('image')
    expect(none.mark).toBe(true)
  })

  it('comes through task-stages.json; a bad image is dropped alone and never drops the bot', () => {
    const parsed = parseBotsConfig({
      list: [
        {
          id: 'helper',
          name: '@Helper',
          project: 'zhy',
          spaces: [],
          avatar: { image: 'fanqie', initials: 'He' }
        },
        {
          id: 'pathbot',
          name: '@Path',
          project: 'zhy',
          spaces: [],
          avatar: { image: '/etc/x.png' }
        },
        {
          id: 'urlbot',
          name: '@Url',
          project: 'zhy',
          spaces: [],
          avatar: { image: 'https://example.com/a.png', color: '#0f766e' }
        },
        { id: 'lele', name: '@zhy Lele', project: 'zhy', spaces: ['desktop/lele'] }
      ]
    })
    const get = (id: string) => parsed.bots.find((b) => b.id === id)!
    expect(get('helper').avatar).toEqual({ initials: 'He', image: 'fanqie' })
    expect(get('pathbot')).not.toHaveProperty('avatar')
    expect(get('urlbot').avatar).toEqual({ color: '#0f766e' })
    const looks = botAvatarLooks(parsed.bots)
    expect(looks.get('helper')!.image).toBe(BUNDLED_BOT_AVATAR_IMAGES.fanqie)
    expect(looks.get('pathbot')).not.toHaveProperty('image')
    expect(looks.get('urlbot')).not.toHaveProperty('image')
    // A config entry that replaces a seeded bot keeps its icon (looked up by id).
    expect(looks.get('lele')!.image).toBe(BUNDLED_BOT_AVATAR_IMAGES.lele)
    expect(parseBotAvatarOverride({ image: 'none' })).toEqual({ image: 'none' })
  })
})

describe('bundled icon names without the icons (CLI-safe core)', () => {
  it('lists exactly the bundled icons', () => {
    expect([...BUNDLED_BOT_AVATAR_NAMES].sort()).toEqual(
      Object.keys(BUNDLED_BOT_AVATAR_IMAGES).sort()
    )
  })
})
