import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FIXTURE_NOW, fixtureBots } from '#shared/task-stages/task-store/task-store.test-fixture'
import {
  TaskStoreController,
  TASK_STORE_DIR
} from '../../main/task-stages/task-store/task-store-controller'
import { DEFAULT_TASK_STORE_CONFIG } from '../../main/task-stages/task-store/task-store-config'
import { parseTaskCliArgs, runBorcaTaskCli } from './borca-task-cli'
import { defaultStoreDir, resolveTaskApiTarget } from './borca-task-client'

let profileDir: string
let storeDir: string
let work: string
let controller: TaskStoreController

beforeEach(async () => {
  profileDir = await mkdtemp(join(tmpdir(), 'borca-task-cli-'))
  work = await mkdtemp(join(tmpdir(), 'borca-task-cli-work-'))
  storeDir = join(profileDir, TASK_STORE_DIR)
  controller = new TaskStoreController({
    profileDir,
    log: () => {},
    onChange: () => {},
    now: () => FIXTURE_NOW
  })
  await controller.sync({
    config: {
      ...DEFAULT_TASK_STORE_CONFIG,
      enabled: true,
      api: { enabled: true, port: 0, tailscale: false }
    },
    bots: fixtureBots(),
    importOptions: () => ({})
  })
})

afterEach(async () => {
  await controller.stop()
  await rm(profileDir, { recursive: true, force: true })
  await rm(work, { recursive: true, force: true })
})

async function cli(
  args: string[],
  stdin = ''
): Promise<{ code: number; out: string; err: string }> {
  let out = ''
  let err = ''
  const code = await runBorcaTaskCli([...args, '--store-dir', storeDir], work, {
    env: {},
    stdout: (t) => (out += t),
    stderr: (t) => (err += t),
    readStdin: () => stdin
  })
  return { code, out, err }
}

describe('orca borca-task', () => {
  it('starts a task from UTF-8 files, idempotently, and prints JSON', async () => {
    await writeFile(join(work, 'brief.md'), '﻿说明：对齐 "brade" 结果\n第二行', 'utf8')
    await writeFile(join(work, 'title.txt'), 'Align brade 结果', 'utf8')
    const args = [
      'start',
      '--as',
      'mayou',
      '--title-file',
      'title.txt',
      '--key',
      'mayou-20270101-brade',
      '--desc-file',
      'brief.md',
      '--json'
    ]
    const first = await cli(args)
    expect(first.err).toBe('')
    expect(first.code).toBe(0)
    const task = JSON.parse(first.out)
    expect(task).toMatchObject({
      id: 'ZHY-1',
      project: 'zhy',
      ownerBot: 'mayou',
      created: true,
      title: 'Align brade 结果'
    })
    expect(task.description).toBe('说明：对齐 "brade" 结果\n第二行')
    const again = JSON.parse((await cli(args)).out)
    expect(again).toMatchObject({ id: 'ZHY-1', created: false })
  })

  it('updates, lists, closes and reopens, with notes from stdin', async () => {
    await cli(['start', '--as', 'mayou', '--title', 'T', '--key', 'k'])
    const upd = await cli(
      [
        'update',
        'ZHY-1',
        '--as',
        'mayou',
        '--stage',
        'review',
        '--note-file',
        '-',
        '--pr',
        'https://github.com/example/r/pull/1',
        '--pin'
      ],
      '进展：完成'
    )
    expect(upd.code).toBe(0)
    expect(upd.out).toMatch(/^updated ZHY-1 \[open\/review\] @mayou r2 T/)
    const got = JSON.parse((await cli(['get', 'ZHY-1', '--as', 'mayou', '--json'])).out)
    expect(got).toMatchObject({
      pinned: true,
      notes: [{ text: '进展：完成' }],
      prs: [{ url: 'https://github.com/example/r/pull/1' }]
    })
    expect((await cli(['needs-you', 'ZHY-1', '--as', 'mayou', '--text', 'Merge?'])).code).toBe(0)
    expect((await cli(['update', 'ZHY-1', '--as', 'mayou', '--clear-needs-you'])).code).toBe(0)
    expect((await cli(['list', '--as', 'mayou'])).out).toMatch(/ZHY-1 \[open\/review\]/)
    expect((await cli(['close', 'ZHY-1', '--as', 'mayou', '--summary', 'Shipped'])).out).toMatch(
      /^closed ZHY-1 \[done\]/
    )
    expect((await cli(['list', '--as', 'mayou'])).out.trim()).toBe('(no tasks)')
    expect((await cli(['list', '--as', 'mayou', '--state', 'done', '--search', 'T'])).out).toMatch(
      /ZHY-1/
    )
    expect((await cli(['reopen', 'ZHY-1', '--as', 'mayou'])).code).toBe(0)
    const events = await cli(['events', 'ZHY-1', '--as', 'mayou'])
    expect(
      events.out
        .split('\n')
        .filter(Boolean)
        .map((l) => l.split(' ')[3])
    ).toEqual(['created', 'updated', 'updated', 'updated', 'closed', 'reopened'])
  })

  it('links and unlinks a Herdr tab', async () => {
    await cli(['start', '--as', 'lele', '--title', 'T', '--key', 'k'])
    const linked = await cli([
      'link',
      'ZHY-1',
      '--as',
      'lele',
      '--machine',
      'desktop',
      '--space',
      'lele',
      '--terminal',
      't40',
      '--tab',
      'lele-client',
      '--role',
      'client',
      '--json'
    ])
    expect(JSON.parse(linked.out).links).toMatchObject([{ terminal: 't40', role: 'client' }])
    expect((await cli(['unlink', 'ZHY-1', '--as', 'lele', '--terminal', 't40'])).code).toBe(0)
  })

  it('maps API errors to exit codes and prints JSON errors with --json', async () => {
    await cli(['start', '--as', 'mayou', '--title', 'T', '--key', 'k'])
    expect((await cli(['get', 'ZHY-99', '--as', 'mayou'])).code).toBe(3)
    expect((await cli(['get', 'ZHY-1', '--as', 'ditlo'])).code).toBe(3)
    const stale = await cli([
      'update',
      'ZHY-1',
      '--as',
      'mayou',
      '--stage',
      'build',
      '--if-revision',
      '5',
      '--json'
    ])
    expect(stale.code).toBe(4)
    expect(JSON.parse(stale.err).error).toMatchObject({ code: 'revision-conflict', exitCode: 4 })
    expect((await cli(['update', 'ZHY-1', '--as', 'mayou', '--stage', 'nope'])).code).toBe(2)
    expect(
      (await cli(['start', '--as', 'mayou', '--title', 'T', '--key', 'x', '--project', 'ditlo']))
        .code
    ).toBe(5)
    expect((await cli(['get', 'ZHY-1', '--as', 'nobody'])).code).toBe(5)
    expect((await cli(['frobnicate', '--as', 'mayou'])).code).toBe(2)
    expect((await cli(['get', 'ZHY-1', '--as', 'mayou', '--bogus'])).code).toBe(2)
  })

  it('fails with exit 6 and a Herdr hint when Borca is not running', async () => {
    await controller.stop()
    const res = await cli(['get', 'ZHY-1', '--as', 'mayou', '--url', 'http://127.0.0.1:9'])
    expect(res.code).toBe(6)
    expect(res.err).toMatch(/keep using Herdr directly/)
  })

  it('keeps exit 6 and the Herdr hint for task commands even on a timeout', async () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a test double with only the members the code under test calls.
    const slow = (async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
    }) as unknown as typeof fetch
    for (const args of [
      ['get', 'ZHY-1', '--as', 'mayou'],
      ['start', '--as', 'mayou', '--title', 'T', '--key', 'x']
    ]) {
      let err = ''
      const code = await runBorcaTaskCli([...args, '--store-dir', storeDir], work, {
        env: {},
        stdout: () => {},
        stderr: (t) => (err += t),
        readStdin: () => '',
        fetch: slow
      })
      expect(code).toBe(6)
      expect(err).toMatch(/keep using Herdr directly/)
    }
  })

  it('imports through the admin token, and dry-runs offline without writing', async () => {
    const exp = {
      format: 'borca-linear-export',
      project: 'ditlo',
      workspace: 'ws',
      issues: [
        {
          id: 'a',
          identifier: 'DIT-5',
          title: 'Open one',
          state: { name: 'Todo', type: 'unstarted' }
        },
        {
          id: 'b',
          identifier: 'DIT-9',
          title: 'Closed one',
          state: { name: 'Done', type: 'completed' }
        }
      ]
    }
    await writeFile(join(work, 'ditlo.json'), JSON.stringify(exp), 'utf8')
    const offline = await cli([
      'import',
      '--file',
      'ditlo.json',
      '--dry-run',
      '--offline',
      '--json'
    ])
    expect(JSON.parse(offline.out)).toMatchObject({
      dryRun: true,
      total: 2,
      open: 1,
      done: 1,
      highestKey: 'DIT-9',
      // The store folder has Ditlo's registry (one bot): that bot gets both issues.
      unassigned: 0,
      byBot: { ditlo: 2 }
    })
    // No registry.json (a folder Borca never opened): the default bots stand in (Ditlo has one),
    // and the report says Herdr links were not used.
    let bareOut = ''
    const bare = await runBorcaTaskCli(
      [
        'import',
        '--file',
        'ditlo.json',
        '--dry-run',
        '--offline',
        '--json',
        '--store-dir',
        join(work, 'none')
      ],
      work,
      { env: {}, stdout: (t) => (bareOut += t), stderr: () => {}, readStdin: () => '' }
    )
    expect(bare).toBe(0)
    expect(JSON.parse(bareOut)).toMatchObject({ unassigned: 0, byBot: { ditlo: 2 } })
    expect(JSON.parse(bareOut).gaps.join(' ')).toMatch(/default bots and game names/)
    expect((await cli(['import', '--file', 'ditlo.json', '--as', 'ditlo'])).code).toBe(5)
    const dry = await cli(['import', '--file', 'ditlo.json', '--dry-run', '--as', 'admin'])
    expect(dry.out).toMatch(/^DRY RUN \(nothing written\): project ditlo/)
    expect((await cli(['list', '--as', 'ditlo', '--state', 'all'])).out.trim()).toBe('(no tasks)')
    const real = await cli(['import', '--file', 'ditlo.json', '--as', 'admin', '--json'])
    expect(JSON.parse(real.out)).toMatchObject({ dryRun: false, create: 2, nextNumber: 10 })
    expect((await cli(['list', '--as', 'ditlo', '--state', 'all'])).out).toMatch(
      /DIT-5[\s\S]*DIT-9/
    )
  })
})

describe('argument and target parsing', () => {
  it('parses --flag value, --flag=value, repeatable --pr and refuses duplicates', () => {
    const args = parseTaskCliArgs([
      'update',
      'ZHY-1',
      '--pr=https://a/1',
      '--pr',
      'https://a/2',
      '--json'
    ])
    expect(args.command).toBe('update')
    expect(args.positionals).toEqual(['ZHY-1'])
    expect(args.values.get('pr')).toEqual(['https://a/1', 'https://a/2'])
    expect(args.bools.has('json')).toBe(true)
    expect(() => parseTaskCliArgs(['x', '--stage', 'a', '--stage', 'b'])).toThrow(/twice/)
    expect(() => parseTaskCliArgs(['x', '--note'])).toThrow(/needs a value/)
  })

  it('finds the token in the store folder by --as, or uses explicit files and env', async () => {
    await writeFile(join(work, 'tok'), `${'a'.repeat(43)}\n`)
    expect(
      resolveTaskApiTarget(
        { as: 'X', tokenFile: join(work, 'tok'), url: 'http://h:1/', storeDir: null },
        {}
      )
    ).toEqual({
      url: 'http://h:1',
      token: 'a'.repeat(43),
      as: 'x'
    })
    expect(
      resolveTaskApiTarget(
        { as: null, tokenFile: null, url: null, storeDir: null },
        { BORCA_BOT: 'mayou', BORCA_TASK_TOKEN: 't' }
      )
    ).toMatchObject({
      as: 'mayou',
      token: 't',
      url: 'http://127.0.0.1:6791'
    })
    expect(() =>
      resolveTaskApiTarget({ as: null, tokenFile: null, url: null, storeDir: null }, {})
    ).toThrow(/--as/)
  })

  it('finds the default store folder of the active profile', async () => {
    const userData = join(work, 'borca')
    const dir = join(userData, 'profiles', 'p1', 'borca-tasks')
    await import('node:fs/promises').then((fs) => fs.mkdir(dir, { recursive: true }))
    await writeFile(
      join(userData, 'orca-profile-index.json'),
      JSON.stringify({ activeProfileId: 'p1', profiles: [] })
    )
    expect(defaultStoreDir({ XDG_CONFIG_HOME: work }, 'linux', work)).toBe(dir)
    expect(defaultStoreDir({ APPDATA: work }, 'win32', work)).toBe(dir)
    expect(defaultStoreDir({}, 'linux', join(work, 'nowhere'))).toBeNull()
  })
})
