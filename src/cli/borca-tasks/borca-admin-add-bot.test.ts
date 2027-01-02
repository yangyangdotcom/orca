import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  BOT_AVATAR_PALETTE,
  botAvatarColors,
  isPngDataUri
} from '#shared/task-stages/task-stages-bot-avatar-core'
import { DEFAULT_BOTS } from '#shared/task-stages/task-stages-bots'
import { parseStoreRegistry } from '#shared/task-stages/task-store/task-store-registry'
import { fixtureRegistry } from '#shared/task-stages/task-store/task-store.test-fixture'
import { asPlainRecord } from '#shared/validation/plain-record'
import { runBorcaTaskCli } from './borca-task-cli'

/**
 * `orca borca-task admin add-bot` against a store folder on disk (no Borca running). The store
 * side of it (a running Borca picking the bot up) is in borca-add-bot-board.test.ts.
 */

const PARATANT_GROK_ID = '2b015486-52ab-4d43-9986-25b1920c76bc'
// A 1x1 transparent PNG.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
)

let tmp: string
let store: string

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'borca-add-bot-'))
  store = join(tmp, 'profile', 'borca-tasks')
  await mkdir(join(store, 'projects', 'ditlo'), { recursive: true })
  await writeFile(join(store, 'host.json'), '{"schemaVersion":1}')
  await writeFile(
    join(store, 'projects', 'ditlo', 'registry.json'),
    JSON.stringify(fixtureRegistry('ditlo'))
  )
})

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

const PARATANT = [
  'admin',
  'add-bot',
  '--bot',
  'paratant',
  '--name',
  '@Paratant',
  '--project',
  'paratant',
  '--prefix',
  'PAR',
  '--machine',
  'macbook',
  '--account',
  'personal',
  '--roots',
  '/Users/bnai/Documents/paratant*',
  '--grokbot-id',
  PARATANT_GROK_ID,
  '--initials',
  'PA',
  '--token-file',
  '/Users/bnai/.borca/paratant.token'
]

async function run(
  args: string[],
  json = true
): Promise<{ code: number; out: Record<string, unknown>; text: string; err: string }> {
  let out = ''
  let err = ''
  const code = await runBorcaTaskCli(
    [
      ...args,
      ...(json ? ['--json'] : []),
      ...(args.includes('--store-dir') ? [] : ['--store-dir', store])
    ],
    tmp,
    { env: {}, stdout: (t) => (out += t), stderr: (t) => (err += t), readStdin: () => '' }
  )
  let parsed: Record<string, unknown> = {}
  try {
    parsed = asPlainRecord(JSON.parse(out)) ?? {}
  } catch {
    parsed = {}
  }
  return { code, out: parsed, text: out, err }
}

async function registryOf(project: string) {
  return parseStoreRegistry(
    JSON.parse(await readFile(join(store, 'projects', project, 'registry.json'), 'utf8')),
    project
  )
}

describe('admin add-bot: a new project and its first bot', () => {
  it('creates the registry, mints the token and picks a colour no other bot shows', async () => {
    const r = await run(PARATANT)
    expect(r.code, r.err).toBe(0)
    expect(r.out).toMatchObject({
      bot: 'paratant',
      project: 'paratant',
      prefix: 'PAR',
      projectCreated: true,
      botAdded: true,
      lead: true,
      machine: 'macbook',
      account: 'personal',
      tokenCreated: true,
      tokenOnMachine: '/Users/bnai/.borca/paratant.token',
      restart: false
    })
    const registry = await registryOf('paratant')
    expect(registry).toMatchObject({
      project: { id: 'paratant', name: 'Paratant', prefix: 'PAR', leadBot: 'paratant' },
      bots: [
        {
          id: 'paratant',
          name: '@Paratant',
          spaces: [{ machine: 'macbook', space: 'paratant' }],
          herdrPrefix: 'paratant',
          grokBotId: PARATANT_GROK_ID,
          avatar: { initials: 'PA', color: expect.stringMatching(/^#[0-9a-f]{6}$/) }
        }
      ]
    })
    // The colour is in the palette and no seeded bot's lane shows it.
    const color = registry!.bots[0]!.avatar!.color!
    expect(BOT_AVATAR_PALETTE).toContain(color)
    expect([...botAvatarColors(DEFAULT_BOTS).values()]).not.toContain(color)
    // The value docs/borca-rollout.md pins for Paratant (--color "#1d4ed8").
    expect(color).toBe('#1d4ed8')
    // The token: 256 bits, 0600, never printed.
    const tokenPath = String(r.out.tokenPath)
    expect(tokenPath).toBe(join(store, 'tokens', 'bots', 'paratant.token'))
    const token = (await readFile(tokenPath, 'utf8')).trim()
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    if (process.platform !== 'win32') {
      expect((await stat(tokenPath)).mode & 0o777).toBe(0o600)
      expect((await stat(join(store, 'projects', 'paratant', 'registry.json'))).mode & 0o777).toBe(
        0o600
      )
    }
    expect(r.text).not.toContain(token)
  })

  it('prints the snippets for DR4BFHS and the MacBook', async () => {
    const r = await run(PARATANT)
    expect(r.out.config).toEqual({
      central: {
        machine: 'desktop',
        snippet: { taskStore: { satellites: { macbook: { projects: ['paratant'] } } } },
        note: expect.stringContaining('central (desktop)')
      },
      machine: {
        machine: 'macbook',
        snippet: {
          claudeAccounts: { personal: { projects: ['<projects already listed>', 'paratant'] } },
          sessions: {
            enabled: true,
            machine: 'macbook',
            bots: { paratant: 'borca' },
            projects: {
              paratant: {
                machines: ['macbook'],
                roots: { macbook: ['/Users/bnai/Documents/paratant*'] },
                claudeAccount: 'personal',
                models: ['opus', 'fable']
              }
            }
          }
        },
        note: expect.stringContaining('/Users/bnai/.borca/paratant.token')
      }
    })
    const text = await run([...PARATANT], false)
    expect(text.code).toBe(0)
    // Second run: the project exists now, the bot is updated in place.
    expect(text.text).toContain('project paratant (prefix PAR)')
    expect(text.text).toContain('updated bot paratant "@Paratant" (lead bot) on macbook')
    expect(text.text).toContain('(no restart)')
    expect(text.text).toContain('— macbook task-stages.json —')
    expect(text.text).toContain('"paratant": "borca"')
  })

  it("extends the satellite's project list read from DR4BFHS's task-stages.json", async () => {
    await writeFile(
      join(store, '..', 'task-stages.json'),
      JSON.stringify({
        enabled: true,
        taskStore: {
          enabled: true,
          satellites: {
            'mac-mini': { projects: ['zhy'] },
            macbook: { projects: ['duricor', 'ditlo', 'whippets'] }
          }
        }
      })
    )
    const r = await run(PARATANT)
    expect(asPlainRecord(asPlainRecord(r.out.config)?.central)?.snippet).toEqual({
      taskStore: {
        satellites: { macbook: { projects: ['duricor', 'ditlo', 'whippets', 'paratant'] } }
      }
    })
  })

  it('is idempotent: a second run keeps the token and updates the entry', async () => {
    const first = await run(PARATANT)
    const token = await readFile(String(first.out.tokenPath), 'utf8')
    const second = await run(PARATANT)
    expect(second.out).toMatchObject({
      projectCreated: false,
      botAdded: false,
      tokenCreated: false
    })
    expect(await readFile(String(second.out.tokenPath), 'utf8')).toBe(token)
    expect((await registryOf('paratant'))!.bots).toHaveLength(1)
  })

  it('writes a token copy with --token-dir', async () => {
    const r = await run([...PARATANT, '--token-dir', join(tmp, 'usb')])
    expect(r.out.tokenCopy).toBe(join(tmp, 'usb', 'paratant.token'))
    expect(await readFile(join(tmp, 'usb', 'paratant.token'), 'utf8')).toBe(
      await readFile(String(r.out.tokenPath), 'utf8')
    )
  })
})

describe('admin add-bot: an existing project', () => {
  it('adds a second bot to it, keeps the lead and the prefix', async () => {
    const r = await run([
      'admin',
      'add-bot',
      '--bot',
      'ditlo-qa',
      '--name',
      '@Ditlo QA',
      '--project',
      'ditlo',
      '--machine',
      'macbook',
      '--account',
      'personal'
    ])
    expect(r.code, r.err).toBe(0)
    expect(r.out).toMatchObject({ projectCreated: false, prefix: 'DIT', lead: false })
    const registry = (await registryOf('ditlo'))!
    expect(registry.project).toMatchObject({ prefix: 'DIT', leadBot: 'ditlo' })
    expect(registry.bots.map((b) => b.id)).toEqual(['ditlo', 'ditlo-qa'])
    expect(registry.bots[1]!.avatar).toMatchObject({ initials: 'DQ' })
  })

  it('refuses another prefix for it', async () => {
    const r = await run([
      'admin',
      'add-bot',
      '--bot',
      'ditlo-qa',
      '--name',
      'QA',
      '--project',
      'ditlo',
      '--prefix',
      'DTL',
      '--machine',
      'macbook',
      '--account',
      'personal'
    ])
    expect(r.code).toBe(4)
  })
})

describe('admin add-bot: refusals (nothing is written)', () => {
  const base = (over: Record<string, string>): string[] => {
    const args = new Map([
      ['bot', 'paratant'],
      ['name', '@Paratant'],
      ['project', 'paratant'],
      ['prefix', 'PAR'],
      ['machine', 'macbook'],
      ['account', 'personal'],
      ...Object.entries(over)
    ])
    return ['admin', 'add-bot', ...[...args].flatMap(([k, v]) => (v === '' ? [] : [`--${k}`, v]))]
  }

  it.each([
    ['a bad bot id', { bot: 'Para tant' }, 2],
    ['a bad project id', { project: '../x' }, 2],
    ['a missing prefix for a new project', { prefix: '' }, 2],
    ['a bad prefix', { prefix: '1PA' }, 2],
    ["a default project's prefix", { prefix: 'DIT' }, 4],
    ['a bot id of another project', { bot: 'ditlo' }, 4],
    ['a seeded bot id of another project', { bot: 'mayou' }, 4],
    ['a bad machine', { machine: 'mac book' }, 2],
    ['a bad account', { account: 'x y' }, 2],
    ['a bad Grok Bot id', { 'grokbot-id': 'not-a-uuid' }, 2],
    ['a bad colour', { color: 'red' }, 2],
    ['bad initials', { initials: 'ABCD' }, 2],
    ['a relative root', { roots: 'Documents/paratant' }, 2],
    ['a missing name', { name: '' }, 2]
  ])('refuses %s', async (_label, over, code) => {
    const r = await run(base(over))
    expect(r.code, r.err).toBe(code)
    await expect(stat(join(store, 'projects', 'paratant'))).rejects.toThrow()
    await expect(stat(join(store, 'tokens', 'bots', 'paratant.token'))).rejects.toThrow()
  })

  it('refuses a prefix another store project uses', async () => {
    await mkdir(join(store, 'projects', 'other'), { recursive: true })
    await writeFile(
      join(store, 'projects', 'other', 'registry.json'),
      JSON.stringify({
        schemaVersion: 1,
        project: { id: 'other', name: 'Other', prefix: 'PAR', leadBot: 'o' },
        bots: [{ id: 'o', name: 'o', spaces: [] }]
      })
    )
    expect((await run(PARATANT)).code).toBe(4)
  })

  it("refuses a satellite's store folder (exit 5)", async () => {
    await writeFile(join(store, 'central-mirror.json'), '{}')
    const r = await run(PARATANT)
    expect(r.code).toBe(5)
    expect(r.err).toContain('central store')
  })

  it('refuses a missing store folder', async () => {
    const r = await run([...PARATANT, '--store-dir', join(tmp, 'nowhere')])
    expect(r.code).toBe(2)
    expect(r.err).toContain('no task store')
  })

  it('refuses an unknown admin command and shows the usage', async () => {
    expect((await run(['admin', 'remove-bot'])).code).toBe(2)
    let out = ''
    expect(
      await runBorcaTaskCli(['admin', '--help'], tmp, {
        env: {},
        stdout: (t) => (out += t),
        stderr: () => {}
      })
    ).toBe(0)
    expect(out).toContain('admin add-bot --bot <id>')
  })
})

describe('admin add-bot: avatars', () => {
  it('stores a PNG file as the icon', async () => {
    await writeFile(join(tmp, 'paratant.png'), TINY_PNG)
    const r = await run([...PARATANT, '--avatar', 'paratant.png'])
    expect(r.code, r.err).toBe(0)
    expect(asPlainRecord(r.out.avatar)?.image).toBe('png')
    const image = (await registryOf('paratant'))!.bots[0]!.avatar!.image!
    expect(isPngDataUri(image)).toBe(true)
    expect(r.text).not.toContain(image.slice(30, 60))
  })

  it('names a bundled icon, or none', async () => {
    const r = await run([...PARATANT, '--avatar', 'Whippets'])
    expect((await registryOf('paratant'))!.bots[0]!.avatar!.image).toBe('whippets')
    expect(asPlainRecord(r.out.avatar)?.image).toBe('whippets')
  })

  it('refuses a file that is not a PNG, a huge PNG, or a path that is not .png', async () => {
    await writeFile(join(tmp, 'fake.png'), 'not a png')
    expect((await run([...PARATANT, '--avatar', join(tmp, 'fake.png')])).code).toBe(2)
    const huge = Buffer.concat([TINY_PNG.subarray(0, 33), Buffer.alloc(200_000)])
    await writeFile(join(tmp, 'huge.png'), huge)
    expect((await run([...PARATANT, '--avatar', join(tmp, 'huge.png')])).code).toBe(2)
    expect((await run([...PARATANT, '--avatar', join(tmp, 'x.svg')])).code).toBe(2)
    expect((await run([...PARATANT, '--avatar', 'https://example.com/a.png'])).code).toBe(2)
    await expect(stat(join(store, 'projects', 'paratant'))).rejects.toThrow()
  })
})
