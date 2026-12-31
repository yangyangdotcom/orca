import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const openExternal = vi.fn(async (_url: string) => {})
vi.mock('electron', () => ({ shell: { openExternal: (url: string) => openExternal(url) } }))
const spawnSync = vi.fn()
vi.mock('node:child_process', () => ({
  spawnSync: (...args: unknown[]) => spawnSync(...args)
}))

const {
  BORCA_LATEST_RELEASE_URL,
  BORCA_MAC_TEAM_ID,
  BORCA_RELEASE_FEED_URL,
  getBorcaFeedOptions,
  isBorcaDeveloperIdSignature,
  isBorcaManualInstall,
  isBorcaUpdater,
  isRunningBorcaMacDeveloperIdSigned,
  macAppBundlePath,
  openBorcaReleasePage,
  probeBorcaMacDeveloperIdSignature,
  resetBorcaMacSignatureProbeForTests
} = await import('./borca-updates')

const BUNDLE_EXEC = '/Applications/Borca.app/Contents/MacOS/Borca'
const SIGNED_OUTPUT = [
  'Executable=/Applications/Borca.app/Contents/MacOS/Borca',
  'Identifier=com.yangyangdotcom.borca',
  'Format=app bundle with Mach-O thin (arm64)',
  'CodeDirectory v=20500 size=1234 flags=0x10000(runtime) hashes=27+7 location=embedded',
  'Signature size=9000',
  'Authority=Developer ID Application: Benjamin Ci Young Tan (92R85X8ATX)',
  'Authority=Developer ID Certification Authority',
  'Authority=Apple Root CA',
  'Timestamp=31 Dec 2026 at 10:00:00',
  'Notarization Ticket=stapled',
  'TeamIdentifier=92R85X8ATX',
  'Runtime Version=15.0.0',
  ''
].join('\n')
const ADHOC_OUTPUT = [
  'Executable=/Applications/Borca.app/Contents/MacOS/Borca',
  'Identifier=Borca',
  'CodeDirectory v=20400 size=500 flags=0x20002(adhoc,linker-signed) hashes=10+0 location=embedded',
  'Signature=adhoc',
  'TeamIdentifier=not set',
  ''
].join('\n')
const OTHER_TEAM_OUTPUT = SIGNED_OUTPUT.replaceAll('92R85X8ATX', '6CX3WHS9HZ')

function codesignResult(stderr: string, status = 0): unknown {
  return { status, stdout: '', stderr, signal: null, pid: 1, output: [] }
}

beforeEach(() => {
  openExternal.mockClear()
  spawnSync.mockReset()
  resetBorcaMacSignatureProbeForTests()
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

it('requires a manual install only for unsigned Borca on macOS', () => {
  vi.stubEnv('VITEST', undefined)
  const unsigned = (): boolean => false
  const signed = (): boolean => true
  expect(isBorcaManualInstall('darwin', unsigned)).toBe(true)
  expect(isBorcaManualInstall('darwin', signed)).toBe(false)
  expect(isBorcaManualInstall('win32', unsigned)).toBe(false)
  expect(isBorcaManualInstall('linux', unsigned)).toBe(false)
  vi.unstubAllEnvs()
  expect(isBorcaManualInstall('darwin', unsigned)).toBe(false)
})

it('only probes the signature on macOS', () => {
  vi.stubEnv('VITEST', undefined)
  const probe = vi.fn(() => false)
  isBorcaManualInstall('win32', probe)
  isBorcaManualInstall('linux', probe)
  expect(probe).not.toHaveBeenCalled()
})

it('derives the app bundle from the running executable', () => {
  expect(macAppBundlePath(BUNDLE_EXEC)).toBe('/Applications/Borca.app')
  expect(macAppBundlePath('/Users/b/My Apps/Borca.app/Contents/MacOS/Borca')).toBe(
    '/Users/b/My Apps/Borca.app'
  )
  expect(macAppBundlePath('/usr/local/bin/node')).toBeNull()
  expect(macAppBundlePath('/Applications/Borca.app/Contents/Frameworks/x')).toBeNull()
})

it('accepts only a Developer ID Application signature for the Borca team', () => {
  expect(BORCA_MAC_TEAM_ID).toBe('92R85X8ATX')
  expect(isBorcaDeveloperIdSignature(SIGNED_OUTPUT)).toBe(true)
  expect(isBorcaDeveloperIdSignature(SIGNED_OUTPUT.replaceAll('\n', '\r\n'))).toBe(true)
  expect(isBorcaDeveloperIdSignature(ADHOC_OUTPUT)).toBe(false)
  expect(isBorcaDeveloperIdSignature(OTHER_TEAM_OUTPUT)).toBe(false)
  expect(isBorcaDeveloperIdSignature(`${SIGNED_OUTPUT}Signature=adhoc\n`)).toBe(false)
  // Apple Development certificates are not accepted by Gatekeeper for distribution.
  expect(
    isBorcaDeveloperIdSignature(
      SIGNED_OUTPUT.replace('Developer ID Application:', 'Apple Development:')
    )
  ).toBe(false)
  expect(
    isBorcaDeveloperIdSignature('/Applications/Borca.app: code object is not signed at all')
  ).toBe(false)
  expect(isBorcaDeveloperIdSignature('')).toBe(false)
})

it('probes the bundle with codesign and treats every failure as unsigned', () => {
  vi.spyOn(console, 'info').mockImplementation(() => {})
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

  spawnSync.mockReturnValueOnce(codesignResult(SIGNED_OUTPUT))
  expect(probeBorcaMacDeveloperIdSignature(BUNDLE_EXEC)).toBe(true)
  expect(spawnSync).toHaveBeenCalledWith(
    '/usr/bin/codesign',
    ['-dv', '--verbose=2', '/Applications/Borca.app'],
    expect.objectContaining({ encoding: 'utf8', timeout: expect.any(Number) })
  )

  spawnSync.mockReturnValueOnce(codesignResult(ADHOC_OUTPUT))
  expect(probeBorcaMacDeveloperIdSignature(BUNDLE_EXEC)).toBe(false)
  spawnSync.mockReturnValueOnce(codesignResult(OTHER_TEAM_OUTPUT))
  expect(probeBorcaMacDeveloperIdSignature(BUNDLE_EXEC)).toBe(false)
  spawnSync.mockReturnValueOnce(codesignResult('code object is not signed at all', 1))
  expect(probeBorcaMacDeveloperIdSignature(BUNDLE_EXEC)).toBe(false)
  // Signed output but a failing exit (e.g. a damaged seal) is not trusted.
  spawnSync.mockReturnValueOnce(codesignResult(SIGNED_OUTPUT, 1))
  expect(probeBorcaMacDeveloperIdSignature(BUNDLE_EXEC)).toBe(false)
  // Timeout or missing codesign: spawnSync reports `error` with a null status.
  spawnSync.mockReturnValueOnce({
    ...(codesignResult('', 0) as object),
    status: null,
    error: new Error('ETIMEDOUT')
  })
  expect(probeBorcaMacDeveloperIdSignature(BUNDLE_EXEC)).toBe(false)
  spawnSync.mockImplementationOnce(() => {
    throw new Error('spawn failed')
  })
  expect(probeBorcaMacDeveloperIdSignature(BUNDLE_EXEC)).toBe(false)
  expect(warn).toHaveBeenCalled()

  spawnSync.mockClear()
  expect(probeBorcaMacDeveloperIdSignature('/usr/local/bin/node')).toBe(false)
  expect(spawnSync).not.toHaveBeenCalled()
  vi.restoreAllMocks()
})

it('probes the running app once and caches the answer', () => {
  vi.spyOn(console, 'info').mockImplementation(() => {})
  const execPath = process.execPath
  Object.defineProperty(process, 'execPath', { value: BUNDLE_EXEC, configurable: true })
  try {
    spawnSync.mockReturnValue(codesignResult(SIGNED_OUTPUT))
    expect(isRunningBorcaMacDeveloperIdSigned()).toBe(true)
    expect(isRunningBorcaMacDeveloperIdSigned()).toBe(true)
    vi.stubEnv('VITEST', undefined)
    expect(isBorcaManualInstall('darwin')).toBe(false)
    expect(spawnSync).toHaveBeenCalledTimes(1)
  } finally {
    Object.defineProperty(process, 'execPath', { value: execPath, configurable: true })
    vi.restoreAllMocks()
  }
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
