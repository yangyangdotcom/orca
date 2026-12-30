import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { app } from 'electron'
import { UpdaterSetup } from '../lifecycle/updater-setup'
import { beginMacUpdateDownload } from '../mac-install/updater-mac-install'

const BORCA_FEED = 'https://github.com/yangyangdotcom/orca/releases/latest/download'
const feedOptions: Record<string, unknown>[] = []
const downloads: number[] = []
const openExternal = vi.fn(async (_url: string) => {})
const upstreamLookups = vi.fn()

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
let updater: UpdaterSetup

async function flushAsync(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
  await Promise.resolve()
  await vi.advanceTimersByTimeAsync(0)
}

async function startOn(platform: NodeJS.Platform): Promise<void> {
  Object.defineProperty(process, 'platform', { value: platform })
  updater = new UpdaterSetup()
  updater.setupAutoUpdater(null, { getLastUpdateCheckAt: () => Date.now() })
  updater.checkForUpdatesFromMenu()
  await flushAsync()
}

beforeEach(() => {
  vi.stubEnv('VITEST', undefined)
  vi.useFakeTimers({ now: 0 })
  feedOptions.length = 0
  downloads.length = 0
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  jsUpdater.removeAllListeners()
  app.removeAllListeners()
  vi.clearAllMocks()
  beginMacUpdateDownload()
  Object.defineProperty(process, 'platform', { value: originalPlatform })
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

it('opens the release page instead of using Squirrel on macOS, and keeps the offer', async () => {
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

it('does not download automatically on macOS', async () => {
  await startOn('darwin')
  updater.applyAutomaticUpdatesSetting()
  await flushAsync()
  expect(downloads).toHaveLength(0)
  expect(openExternal).not.toHaveBeenCalled()
})
