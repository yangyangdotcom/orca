import type * as ChildProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { app, powerMonitor } from 'electron'
import { UpdaterSetup } from '../lifecycle/updater-setup'
import { beginMacUpdateDownload } from '../mac-install/updater-mac-install'
import { resetBorcaMacSignatureProbeForTests } from './borca-updates'

const BORCA_FEED = 'https://github.com/yangyangdotcom/orca/releases/latest/download'
const feedOptions: Record<string, unknown>[] = []
const downloads: number[] = []
const openExternal = vi.fn(async (_url: string) => {})
const upstreamLookups = vi.fn()
// What `codesign -dv --verbose=2` prints for the running bundle; null makes the probe fail (no codesign).
let codesignStderr: string | null = null
const codesignCalls = vi.fn()
const DEVELOPER_ID_STDERR = [
  'Identifier=com.yangyangdotcom.borca',
  'Authority=Developer ID Application: Benjamin Ci Young Tan (92R85X8ATX)',
  'Authority=Developer ID Certification Authority',
  'Authority=Apple Root CA',
  'TeamIdentifier=92R85X8ATX'
].join('\n')

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcess>()
  return {
    ...actual,
    spawnSync: (command: string, args: readonly string[], options: unknown) => {
      if (command !== '/usr/bin/codesign') {
        return actual.spawnSync(command, args, options as never)
      }
      codesignCalls(args)
      return codesignStderr === null
        ? { status: null, stdout: '', stderr: '', error: new Error('ENOENT') }
        : { status: 0, stdout: '', stderr: codesignStderr }
    }
  }
})

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    app: Object.assign(new EventEmitter(), {
      isPackaged: true,
      getVersion: () => '1.4.214',
      quit: vi.fn()
    }),
    autoUpdater: new EventEmitter(),
    powerMonitor: new EventEmitter(),
    shell: { openExternal: (url: string) => openExternal(url) }
  }
})
vi.mock('../mac-install/shipit-leftover-recovery', () => ({
  prepareThisProcessShipItStaging: () => null
}))
vi.mock('../mac-install/macos-shipit-scheduling', () => ({
  configureMacShipItScheduling: () => {}
}))
vi.mock('../lifecycle/electron-updater-proxy-session')
vi.mock('../electron-updater-loader', () => ({ loadElectronAutoUpdater: () => jsUpdater }))
// Any upstream tag/atom lookup fails the test: Borca must never resolve releases from stablyai/orca.
vi.mock('../releases/resolve-default-release-feed', () => ({
  resolveDefaultReleaseFeed: (...args: unknown[]) => {
    upstreamLookups(...args)
    throw new Error('upstream lookup')
  }
}))
vi.mock('../releases/updater-pinned-remote-target', () => ({
  resolveHostPinnedRemoteTarget: (...args: unknown[]) => {
    upstreamLookups(...args)
    throw new Error('upstream lookup')
  }
}))
vi.mock('../releases/updater-changelog', () => ({
  fetchChangelog: (...args: unknown[]) => {
    upstreamLookups(...args)
    return Promise.resolve(null)
  }
}))

const jsUpdater = Object.assign(new EventEmitter(), {
  allowPrerelease: false,
  setFeedURL: (options: Record<string, unknown>) => {
    feedOptions.push(options)
  },
  checkForUpdates: async () => {
    jsUpdater.emit('checking-for-update')
    jsUpdater.emit('update-available', { version: '1.4.215-borca.1' })
  },
  downloadUpdate: async () => {
    downloads.push(Date.now())
    return []
  },
  quitAndInstall: vi.fn()
})

const originalPlatform = process.platform
const originalExecPath = process.execPath
let updater: UpdaterSetup

async function flushAsync(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
  await Promise.resolve()
  await vi.advanceTimersByTimeAsync(0)
}

async function startOn(
  platform: NodeJS.Platform,
  {
    background = false,
    mode = 'notify'
  }: { background?: boolean; mode?: 'auto' | 'notify' | 'off' } = {}
): Promise<void> {
  Object.defineProperty(process, 'platform', { value: platform })
  updater = new UpdaterSetup()
  updater.setupAutoUpdater(null, {
    getLastUpdateCheckAt: () => Date.now(),
    getAutomaticUpdateMode: () => mode
  })
  if (background) {
    updater.checkForUpdates()
  } else {
    updater.checkForUpdatesFromMenu()
  }
  await flushAsync()
}

function runAsMacBundle(codesignOutput: string | null): void {
  Object.defineProperty(process, 'execPath', {
    value: '/Applications/Borca.app/Contents/MacOS/Borca',
    configurable: true
  })
  codesignStderr = codesignOutput
}

beforeEach(() => {
  vi.stubEnv('VITEST', undefined)
  vi.useFakeTimers({ now: 0 })
  feedOptions.length = 0
  downloads.length = 0
  codesignStderr = null
  resetBorcaMacSignatureProbeForTests()
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  jsUpdater.removeAllListeners()
  app.removeAllListeners()
  powerMonitor.removeAllListeners()
  vi.clearAllMocks()
  beginMacUpdateDownload()
  Object.defineProperty(process, 'platform', { value: originalPlatform })
  Object.defineProperty(process, 'execPath', { value: originalExecPath, configurable: true })
  vi.restoreAllMocks()
})

it('only ever points electron-updater at the Borca feed, with no upstream tag pre-pinning', async () => {
  await startOn('win32')
  // Pinned tags, channels, perf and prerelease requests all target upstream releases; they are ignored.
  updater.checkForUpdatesFromMenu({ channel: 'stable', targetTag: 'v1.4.400' })
  updater.checkForUpdatesFromMenu({ includePrerelease: true, includePerfPrerelease: true })
  await flushAsync()

  expect(feedOptions.length).toBeGreaterThan(0)
  for (const options of feedOptions) {
    expect(options).toEqual({
      provider: 'generic',
      url: BORCA_FEED,
      useMultipleRangeRequest: false
    })
  }
  expect(upstreamLookups).not.toHaveBeenCalled()
  expect(updater.getUpdateStatus()).toMatchObject({
    state: 'available',
    version: '1.4.215-borca.1',
    releaseUrl: 'https://github.com/yangyangdotcom/orca/releases/latest'
  })
})

it('lists no upstream release builds for the build picker', async () => {
  await startOn('win32')
  await expect(updater.listAvailableReleaseBuilds('stable')).resolves.toEqual([])
})

it('downloads and installs in-app on Windows (unsigned, no publisherName in app-update.yml)', async () => {
  await startOn('win32')
  updater.downloadUpdate()
  await flushAsync()

  expect(downloads).toHaveLength(1)
  expect(openExternal).not.toHaveBeenCalled()
  expect(updater.getUpdateStatus()).toMatchObject({ state: 'downloading' })
})

it('opens the release page instead of using Squirrel on unsigned macOS, and keeps the offer', async () => {
  await startOn('darwin')
  expect(updater.getUpdateStatus()).toMatchObject({
    state: 'available',
    version: '1.4.215-borca.1'
  })

  updater.downloadUpdate()
  updater.downloadUpdate()
  await flushAsync()

  expect(downloads).toHaveLength(0)
  expect(openExternal).toHaveBeenCalledTimes(2)
  expect(openExternal).toHaveBeenCalledWith(
    'https://github.com/yangyangdotcom/orca/releases/latest'
  )
  // No error state or download loop: the offer stays so the person can click again after installing.
  expect(updater.getUpdateStatus()).toMatchObject({
    state: 'available',
    version: '1.4.215-borca.1'
  })
})

it('does not download automatically on unsigned macOS', async () => {
  await startOn('darwin', { background: true, mode: 'auto' })
  updater.applyAutomaticUpdatesSetting()
  await flushAsync()
  expect(downloads).toHaveLength(0)
  expect(openExternal).not.toHaveBeenCalled()
})

it('downloads in-app on macOS when the running app is signed with the Borca Developer ID', async () => {
  runAsMacBundle(DEVELOPER_ID_STDERR)
  await startOn('darwin')
  updater.downloadUpdate()
  await flushAsync()

  expect(codesignCalls).toHaveBeenCalledWith(['-dv', '--verbose=2', '/Applications/Borca.app'])
  expect(downloads).toHaveLength(1)
  expect(openExternal).not.toHaveBeenCalled()
  expect(updater.getUpdateStatus()).toMatchObject({ state: 'downloading' })
})

it('downloads automatically on signed macOS, like Windows', async () => {
  runAsMacBundle(DEVELOPER_ID_STDERR)
  await startOn('darwin', { background: true, mode: 'auto' })
  await flushAsync()

  expect(downloads).toHaveLength(1)
  expect(openExternal).not.toHaveBeenCalled()
  // One probe per process, however many download decisions consult it.
  expect(codesignCalls).toHaveBeenCalledTimes(1)
})

it('downloads automatically on Windows', async () => {
  await startOn('win32', { background: true, mode: 'auto' })
  await flushAsync()
  expect(downloads).toHaveLength(1)
  expect(codesignCalls).not.toHaveBeenCalled()
})

it('leaves signed macOS downloads to the person when automatic updates only notify', async () => {
  runAsMacBundle(DEVELOPER_ID_STDERR)
  await startOn('darwin', { background: true, mode: 'notify' })
  await flushAsync()
  expect(downloads).toHaveLength(0)
  expect(updater.getUpdateStatus()).toMatchObject({ state: 'available' })
})

it.each([
  ['adhoc', 'Identifier=Borca\nSignature=adhoc\nTeamIdentifier=not set'],
  ['unsigned', 'code object is not signed at all'],
  ['another team', DEVELOPER_ID_STDERR.replaceAll('92R85X8ATX', '6CX3WHS9HZ')],
  ['a failed probe', null]
])('opens the release page on macOS when the app is %s', async (_label, codesignOutput) => {
  runAsMacBundle(codesignOutput)
  await startOn('darwin', { background: true, mode: 'auto' })
  await flushAsync()
  expect(downloads).toHaveLength(0)

  updater.downloadUpdate()
  await flushAsync()
  expect(downloads).toHaveLength(0)
  expect(openExternal).toHaveBeenCalledWith(
    'https://github.com/yangyangdotcom/orca/releases/latest'
  )
  expect(updater.getUpdateStatus()).toMatchObject({ state: 'available' })
})
