import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const openExternal = vi.fn(async (_url: string) => {})
vi.mock('electron', () => ({ shell: { openExternal: (url: string) => openExternal(url) } }))

const {
  BORCA_LATEST_RELEASE_URL,
  BORCA_RELEASE_FEED_URL,
  getBorcaFeedOptions,
  isBorcaManualInstall,
  isBorcaUpdater,
  openBorcaReleasePage
} = await import('./borca-updates')

beforeEach(() => {
  openExternal.mockClear()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

it('keeps upstream updater behaviour under Vitest and uses Borca outside it', () => {
  expect(isBorcaUpdater()).toBe(false)
  vi.stubEnv('VITEST', undefined)
  expect(isBorcaUpdater()).toBe(true)
})

it('selects the Borca generic feed with no channel and nothing upstream', () => {
  const options = getBorcaFeedOptions()
  expect(options).toEqual({
    provider: 'generic',
    url: 'https://github.com/yangyangdotcom/orca/releases/latest/download',
    useMultipleRangeRequest: false
  })
  // A `channel` would make Windows read stable.yml, which Borca never publishes.
  expect(options).not.toHaveProperty('channel')
  expect(JSON.stringify([BORCA_RELEASE_FEED_URL, BORCA_LATEST_RELEASE_URL])).not.toContain(
    'stablyai'
  )
})

it('requires a manual install only for Borca on macOS', () => {
  vi.stubEnv('VITEST', undefined)
  expect(isBorcaManualInstall('darwin')).toBe(true)
  expect(isBorcaManualInstall('win32')).toBe(false)
  expect(isBorcaManualInstall('linux')).toBe(false)
  vi.unstubAllEnvs()
  expect(isBorcaManualInstall('darwin')).toBe(false)
})

it('opens the Borca release page in the browser and swallows open failures', async () => {
  openBorcaReleasePage()
  expect(openExternal).toHaveBeenCalledWith(
    'https://github.com/yangyangdotcom/orca/releases/latest'
  )

  openExternal.mockRejectedValueOnce(new Error('no browser'))
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  openBorcaReleasePage()
  await Promise.resolve()
  await Promise.resolve()
  expect(warn).toHaveBeenCalled()
  warn.mockRestore()
})
