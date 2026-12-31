import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  borcaMacArtifacts,
  codesignShowsBorcaDeveloperId,
  macUpdateManifestProblems,
  parseMacUpdateManifest,
  resolveBorcaSignedVersion,
  resolveNotarizationCredentials,
  spctlShowsNotarizedDeveloperId,
  stripDeveloperIdPrefix,
  updateMacManifestFileEntry
} from './build-borca-mac-signed.mjs'

const require = createRequire(import.meta.url)
const CONFIG = '../../../electron-builder.config.cjs'
const SIGNING = './borca-mac-signing.cjs'
const SIGNING_ENV = [
  'ORCA_BORCA_MAC_SIGNED',
  'ORCA_MAC_RELEASE',
  'ORCA_MAC_HOURLY',
  'ORCA_MAC_ADHOC',
  'ORCA_LOCAL_BUILD_VERSION'
]

function loadConfig(env) {
  for (const key of SIGNING_ENV) {
    vi.stubEnv(key, env[key])
  }
  delete require.cache[require.resolve(CONFIG)]
  delete require.cache[require.resolve(SIGNING)]
  return require(CONFIG)
}

afterEach(() => {
  vi.unstubAllEnvs()
  delete require.cache[require.resolve(CONFIG)]
})

describe('electron-builder config', () => {
  it('keeps default (unsigned) mac builds without release signing and honours the local version', () => {
    const config = loadConfig({ ORCA_LOCAL_BUILD_VERSION: '1.4.215-borca.4' })
    expect(config.mac.hardenedRuntime).toBe(false)
    expect(config.mac.notarize).toBe(false)
    expect(config.forceCodeSigning).toBe(false)
    expect(config.mac).not.toHaveProperty('sign')
    expect(config.extraMetadata.version).toBe('1.4.215-borca.4')
  })

  it('applies the release signing policy for ORCA_BORCA_MAC_SIGNED=1 and keeps ORCA_LOCAL_BUILD_VERSION', () => {
    const config = loadConfig({
      ORCA_BORCA_MAC_SIGNED: '1',
      ORCA_LOCAL_BUILD_VERSION: '1.4.215-borca.4'
    })
    expect(config.mac.hardenedRuntime).toBe(true)
    expect(config.mac.notarize).toBe(true)
    expect(config.forceCodeSigning).toBe(true)
    expect(config.mac.sign).toMatch(/sign-mac-app\.mjs$/)
    expect(config.mac.entitlements).toBe('resources/build/entitlements.mac.plist')
    expect(config.mac.entitlementsInherit).toBe('resources/build/entitlements.mac.plist')
    expect(config.extraMetadata.version).toBe('1.4.215-borca.4')
    expect(config.dmg.artifactName).toBe('orca-macos-${arch}.${ext}')
  })

  it('leaves the upstream release path ignoring ORCA_LOCAL_BUILD_VERSION', () => {
    const config = loadConfig({ ORCA_MAC_RELEASE: '1', ORCA_LOCAL_BUILD_VERSION: '9.9.9-x.1' })
    expect(config.mac.notarize).toBe(true)
    expect(config.extraMetadata).not.toHaveProperty('version')
  })

  it('verifies the terminal host against the Borca team only on the Borca signed path', () => {
    const source = readFileSync(
      new URL('../../../electron-builder.config.cjs', import.meta.url),
      'utf8'
    )
    expect(source).toContain(
      "const ORCA_MAC_TEAM_ID = isBorcaMacSigned ? BORCA_MAC_TEAM_ID : '6CX3WHS9HZ'"
    )
    expect(source).toContain('expectedTeamId: isMacRelease ? ORCA_MAC_TEAM_ID : null')
  })

  it('uses the same Developer ID team as the in-app updater trusts', () => {
    const { BORCA_MAC_TEAM_ID } = require(SIGNING)
    const updater = readFileSync(
      new URL('../../../../src/main/updater/borca/borca-updates.ts', import.meta.url),
      'utf8'
    )
    expect(BORCA_MAC_TEAM_ID).toBe('92R85X8ATX')
    expect(updater).toContain(`export const BORCA_MAC_TEAM_ID = '${BORCA_MAC_TEAM_ID}'`)
    const publish = readFileSync(
      new URL('../../../../scripts/borca-publish-mac.sh', import.meta.url),
      'utf8'
    )
    expect(publish).toContain(`readonly TEAM_ID='${BORCA_MAC_TEAM_ID}'`)
  })

  it('exposes pnpm build:mac:signed', () => {
    const pkg = JSON.parse(
      readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8')
    )
    expect(pkg.scripts['build:mac:signed']).toBe(
      'node config/scripts/desktop-distribution/macos/build-borca-mac-signed.mjs'
    )
  })
})

describe('build-borca-mac-signed helpers', () => {
  it('strips the certificate-type prefix electron-builder rejects in CSC_NAME', () => {
    expect(
      stripDeveloperIdPrefix('Developer ID Application: Benjamin Ci Young Tan (92R85X8ATX)')
    ).toBe('Benjamin Ci Young Tan (92R85X8ATX)')
    expect(stripDeveloperIdPrefix(' Benjamin Ci Young Tan (92R85X8ATX) ')).toBe(
      'Benjamin Ci Young Tan (92R85X8ATX)'
    )
  })

  it('requires a -borca.N version, preferring ORCA_LOCAL_BUILD_VERSION over package.json', () => {
    expect(resolveBorcaSignedVersion({}, '1.4.215-borca.3')).toBe('1.4.215-borca.3')
    expect(
      resolveBorcaSignedVersion({ ORCA_LOCAL_BUILD_VERSION: '1.4.215-borca.4' }, '1.4.215-borca.3')
    ).toBe('1.4.215-borca.4')
    expect(() => resolveBorcaSignedVersion({}, '1.4.215')).toThrow(/borca/)
    expect(() =>
      resolveBorcaSignedVersion(
        { ORCA_LOCAL_BUILD_VERSION: '1.4.215-borca.4-local.1.abc' },
        '1.4.215-borca.3'
      )
    ).toThrow()
  })

  it('defaults notarization to the borca keychain profile and rejects partial credentials', () => {
    expect(resolveNotarizationCredentials({})).toMatchObject({
      env: { APPLE_KEYCHAIN_PROFILE: 'borca' },
      notarytoolArgs: ['--keychain-profile', 'borca']
    })
    expect(
      resolveNotarizationCredentials({ APPLE_KEYCHAIN_PROFILE: 'mine', APPLE_KEYCHAIN: 'k.db' })
        .notarytoolArgs
    ).toEqual(['--keychain-profile', 'mine', '--keychain', 'k.db'])
    expect(
      resolveNotarizationCredentials({
        APPLE_API_KEY: '/k.p8',
        APPLE_API_KEY_ID: 'ID',
        APPLE_API_ISSUER: 'ISS'
      })
    ).toMatchObject({
      method: 'api-key',
      env: {},
      notarytoolArgs: ['--key', '/k.p8', '--key-id', 'ID', '--issuer', 'ISS']
    })
    expect(
      resolveNotarizationCredentials({
        APPLE_ID: 'a@b.c',
        APPLE_APP_SPECIFIC_PASSWORD: 'pw',
        APPLE_TEAM_ID: '92R85X8ATX'
      })
    ).toMatchObject({ method: 'Apple ID', env: {} })
    expect(() => resolveNotarizationCredentials({ APPLE_API_KEY: '/k.p8' })).toThrow(
      /APPLE_API_KEY_ID, APPLE_API_ISSUER missing/
    )
    expect(() => resolveNotarizationCredentials({ APPLE_ID: 'a@b.c' })).toThrow(/Incomplete/)
  })

  it('names the arm64 artifacts the publish script uploads', () => {
    expect(borcaMacArtifacts('1.4.215-borca.4')).toMatchObject({
      appPath: 'dist/mac-arm64/Borca.app',
      dmg: 'dist/orca-macos-arm64.dmg',
      dmgBlockmap: 'dist/orca-macos-arm64.dmg.blockmap',
      zip: 'dist/Borca-1.4.215-borca.4-arm64-mac.zip',
      zipBlockmap: 'dist/Borca-1.4.215-borca.4-arm64-mac.zip.blockmap',
      manifest: 'dist/latest-mac.yml'
    })
  })

  const zip = 'Borca-1.4.215-borca.4-arm64-mac.zip'
  const manifest = [
    'version: 1.4.215-borca.4',
    'files:',
    `  - url: ${zip}`,
    '    sha512: zipsha',
    '    size: 100',
    '  - url: orca-macos-arm64.dmg',
    '    sha512: oldsha',
    '    size: 200',
    `path: ${zip}`,
    'sha512: zipsha',
    "releaseDate: '2026-12-31T00:00:00.000Z'",
    'minimumSystemVersion: 22.5.0',
    ''
  ].join('\n')

  it('checks latest-mac.yml version and that it points at the arm64 zip', () => {
    expect(parseMacUpdateManifest(manifest)).toMatchObject({
      version: '1.4.215-borca.4',
      path: zip,
      files: [
        { url: zip, sha512: 'zipsha', size: 100 },
        { url: 'orca-macos-arm64.dmg', sha512: 'oldsha', size: 200 }
      ]
    })
    expect(
      macUpdateManifestProblems(manifest, { version: '1.4.215-borca.4', zipName: zip })
    ).toEqual([])
    expect(
      macUpdateManifestProblems(manifest, {
        version: '1.4.215-borca.5',
        zipName: 'Borca-1.4.215-borca.5-arm64-mac.zip'
      })
    ).toHaveLength(3)
  })

  it('refreshes only the stapled dmg entry in latest-mac.yml', () => {
    const { text, found } = updateMacManifestFileEntry(manifest, 'orca-macos-arm64.dmg', {
      sha512: 'newsha',
      size: 321
    })
    expect(found).toBe(true)
    const parsed = parseMacUpdateManifest(text)
    expect(parsed.files).toEqual([
      { url: zip, sha512: 'zipsha', size: 100 },
      { url: 'orca-macos-arm64.dmg', sha512: 'newsha', size: 321 }
    ])
    expect(text).toContain('\nsha512: zipsha\n')
    expect(
      updateMacManifestFileEntry(manifest, 'missing.dmg', { sha512: 'x', size: 1 }).found
    ).toBe(false)
  })

  it('recognises Developer ID signatures and notarized Gatekeeper assessments', () => {
    const signed = [
      'Authority=Developer ID Application: Benjamin Ci Young Tan (92R85X8ATX)',
      'TeamIdentifier=92R85X8ATX'
    ].join('\n')
    expect(codesignShowsBorcaDeveloperId(signed)).toBe(true)
    expect(codesignShowsBorcaDeveloperId(signed.replaceAll('92R85X8ATX', '6CX3WHS9HZ'))).toBe(false)
    expect(codesignShowsBorcaDeveloperId(`${signed}\nSignature=adhoc`)).toBe(false)
    expect(
      spctlShowsNotarizedDeveloperId(
        'dist/mac-arm64/Borca.app: accepted\nsource=Notarized Developer ID\norigin=Developer ID Application: Benjamin Ci Young Tan (92R85X8ATX)'
      )
    ).toBe(true)
    expect(
      spctlShowsNotarizedDeveloperId('dist/mac-arm64/Borca.app: accepted\nsource=Developer ID')
    ).toBe(false)
    expect(
      spctlShowsNotarizedDeveloperId('Borca.app: rejected\nsource=Unnotarized Developer ID')
    ).toBe(false)
  })
})
