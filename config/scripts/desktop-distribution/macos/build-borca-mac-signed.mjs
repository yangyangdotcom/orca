#!/usr/bin/env node
// Borca: signed (Developer ID) + notarized macOS build so installs update in-app via Squirrel.Mac.
// Usage: pnpm build:mac:signed [--skip-prebuild]   (see docs/borca-releases.md)
//
// Env:
//   ORCA_LOCAL_BUILD_VERSION   version to stamp (default: package.json version); must end in -borca.N
//   BORCA_MAC_SIGN_IDENTITY    signing identity (default: "Benjamin Ci Young Tan (92R85X8ATX)"); CSC_NAME also works
//   APPLE_KEYCHAIN_PROFILE     notarytool keychain profile (default: "borca"), optional APPLE_KEYCHAIN
//   APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER, or APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID
//                              alternative notarization credentials
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const { BORCA_MAC_TEAM_ID } = require('./borca-mac-signing.cjs')

export const BORCA_MAC_ARCH = 'arm64'
export const DEFAULT_BORCA_SIGN_IDENTITY = `Benjamin Ci Young Tan (${BORCA_MAC_TEAM_ID})`
export const DEFAULT_BORCA_NOTARY_PROFILE = 'borca'
const DEVELOPER_ID_PREFIX = 'Developer ID Application:'

/** electron-builder rejects CSC_NAME values that keep the certificate-type prefix. */
export function stripDeveloperIdPrefix(identity) {
  const trimmed = identity.trim()
  return trimmed.startsWith(DEVELOPER_ID_PREFIX)
    ? trimmed.slice(DEVELOPER_ID_PREFIX.length).trim()
    : trimmed
}

export function resolveBorcaSignedVersion(env, packageVersion) {
  const version = env.ORCA_LOCAL_BUILD_VERSION?.trim() || packageVersion
  if (!/^\d+\.\d+\.\d+-borca\.\d+$/.test(version)) {
    throw new Error(
      `Borca version must look like <major>.<minor>.<patch>-borca.<N>, got "${version}" (set ORCA_LOCAL_BUILD_VERSION).`
    )
  }
  return version
}

const API_KEY_VARS = ['APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER']
const APPLE_ID_VARS = ['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID']

function isSet(env, key) {
  return typeof env[key] === 'string' && env[key].trim().length > 0
}

/**
 * Picks the notarization credentials electron-builder (@electron/notarize) will use. Builder silently skips
 * notarization when it finds none, so a partial set is an error and "none" defaults to the `borca` profile.
 */
export function resolveNotarizationCredentials(env) {
  for (const group of [API_KEY_VARS, APPLE_ID_VARS]) {
    const present = group.filter((key) => isSet(env, key))
    if (present.length > 0 && present.length < group.length) {
      const missing = group.filter((key) => !isSet(env, key))
      throw new Error(`Incomplete notarization credentials: ${missing.join(', ')} missing.`)
    }
  }
  if (API_KEY_VARS.every((key) => isSet(env, key))) {
    return {
      method: 'api-key',
      env: {},
      notarytoolArgs: [
        '--key',
        env.APPLE_API_KEY,
        '--key-id',
        env.APPLE_API_KEY_ID,
        '--issuer',
        env.APPLE_API_ISSUER
      ]
    }
  }
  if (isSet(env, 'APPLE_KEYCHAIN_PROFILE') || !APPLE_ID_VARS.every((key) => isSet(env, key))) {
    const profile = isSet(env, 'APPLE_KEYCHAIN_PROFILE')
      ? env.APPLE_KEYCHAIN_PROFILE.trim()
      : DEFAULT_BORCA_NOTARY_PROFILE
    const keychainArgs = isSet(env, 'APPLE_KEYCHAIN') ? ['--keychain', env.APPLE_KEYCHAIN] : []
    return {
      method: `keychain profile "${profile}"`,
      env: { APPLE_KEYCHAIN_PROFILE: profile },
      notarytoolArgs: ['--keychain-profile', profile, ...keychainArgs]
    }
  }
  return {
    method: 'Apple ID',
    env: {},
    notarytoolArgs: [
      '--apple-id',
      env.APPLE_ID,
      '--password',
      env.APPLE_APP_SPECIFIC_PASSWORD,
      '--team-id',
      env.APPLE_TEAM_ID
    ]
  }
}

export function borcaMacArtifacts(version, distDir = 'dist') {
  const dmgName = `orca-macos-${BORCA_MAC_ARCH}.dmg`
  const zipName = `Borca-${version}-${BORCA_MAC_ARCH}-mac.zip`
  return {
    appPath: join(distDir, `mac-${BORCA_MAC_ARCH}`, 'Borca.app'),
    dmgName,
    zipName,
    dmg: join(distDir, dmgName),
    dmgBlockmap: join(distDir, `${dmgName}.blockmap`),
    zip: join(distDir, zipName),
    zipBlockmap: join(distDir, `${zipName}.blockmap`),
    manifest: join(distDir, 'latest-mac.yml')
  }
}

function unquote(value) {
  return value.trim().replace(/^(['"])(.*)\1$/, '$2')
}

/** Reads the fields of latest-mac.yml the updater relies on (electron-builder's flat layout). */
export function parseMacUpdateManifest(text) {
  const manifest = { version: null, path: null, files: [] }
  let current = null
  for (const line of text.split(/\r?\n/)) {
    const top = /^([A-Za-z]+):\s*(.*)$/.exec(line)
    if (top) {
      current = null
      if (top[1] === 'version') {
        manifest.version = unquote(top[2])
      }
      if (top[1] === 'path') {
        manifest.path = unquote(top[2])
      }
      continue
    }
    const entry = /^\s+-\s+url:\s*(.+)$/.exec(line)
    if (entry) {
      current = { url: unquote(entry[1]) }
      manifest.files.push(current)
      continue
    }
    const field = /^\s+(sha512|size):\s*(.+)$/.exec(line)
    if (field && current) {
      current[field[1]] = field[1] === 'size' ? Number(unquote(field[2])) : unquote(field[2])
    }
  }
  return manifest
}

/** Problems that would make Squirrel.Mac miss or reject this release; empty when the manifest is usable. */
export function macUpdateManifestProblems(text, { version, zipName }) {
  const manifest = parseMacUpdateManifest(text)
  const problems = []
  if (manifest.version !== version) {
    problems.push(`version is ${manifest.version ?? '(missing)'}, expected ${version}`)
  }
  if (manifest.path !== zipName) {
    problems.push(`path is ${manifest.path ?? '(missing)'}, expected ${zipName}`)
  }
  if (!manifest.files.some((file) => file.url === zipName && file.sha512 && file.size > 0)) {
    problems.push(`files do not list ${zipName} with sha512 and size`)
  }
  return problems
}

/** Rewrites one `files` entry's sha512/size after its file changed (the .dmg gains a staple ticket). */
export function updateMacManifestFileEntry(text, url, { sha512, size }) {
  const lines = text.split('\n')
  let inEntry = false
  let found = false
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const entry = /^(\s+)-\s+url:\s*(.+)$/.exec(line)
    if (entry) {
      inEntry = unquote(entry[2]) === url
      found ||= inEntry
      continue
    }
    if (!/^\s/.test(line)) {
      inEntry = false
      continue
    }
    if (inEntry) {
      lines[index] = line
        .replace(/^(\s+sha512:\s*).*$/, `$1${sha512}`)
        .replace(/^(\s+size:\s*).*$/, `$1${size}`)
    }
  }
  return { text: lines.join('\n'), found }
}

/** `codesign -dv --verbose=2` output for a Developer ID signature from the Borca team (mirrors the app's probe). */
export function codesignShowsBorcaDeveloperId(output) {
  const lines = output.split(/\r?\n/).map((line) => line.trim())
  return (
    !lines.includes('Signature=adhoc') &&
    lines.some(
      (line) =>
        line.startsWith(`Authority=${DEVELOPER_ID_PREFIX}`) &&
        line.endsWith(`(${BORCA_MAC_TEAM_ID})`)
    ) &&
    lines.includes(`TeamIdentifier=${BORCA_MAC_TEAM_ID}`)
  )
}

/** `spctl --assess -vv` output that Gatekeeper accepts as notarized Developer ID. */
export function spctlShowsNotarizedDeveloperId(output) {
  return /: accepted\b/.test(output) && /source=Notarized Developer ID/.test(output)
}

// ---------------------------------------------------------------------------------------------------------

function run(command, args, options = {}) {
  console.log(`$ ${command} ${args.join(' ')}`)
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.signal) {
    process.kill(process.pid, result.signal)
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args[0] ?? ''} failed with exit code ${result.status}`)
  }
}

/** Runs a check and returns its combined output; codesign/spctl report on stderr. */
function capture(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  return { ok: result.status === 0, output: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

function check(results, label, ok, detail = '') {
  results.push({ label, ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail && !ok ? `\n${detail}` : ''}`)
}

function verifySignedApp(results, label, appPath) {
  const verify = capture('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath])
  check(results, `${label}: codesign --verify --deep --strict`, verify.ok, verify.output)
  const show = capture('codesign', ['-dv', '--verbose=2', appPath])
  check(
    results,
    `${label}: Developer ID Application, team ${BORCA_MAC_TEAM_ID}, hardened runtime`,
    show.ok &&
      codesignShowsBorcaDeveloperId(show.output) &&
      /flags=0x[0-9a-f]+\([^)]*runtime/.test(show.output),
    show.output
  )
  const staple = capture('xcrun', ['stapler', 'validate', appPath])
  check(results, `${label}: stapler validate`, staple.ok, staple.output)
}

async function rebuildBlockmap(file, blockmapFile) {
  const builderRequire = createRequire(require.resolve('electron-builder'))
  const { buildBlockMap } = builderRequire('app-builder-lib/out/targets/blockmap/blockmap')
  rmSync(blockmapFile, { force: true })
  return buildBlockMap(file, 'gzip', blockmapFile)
}

function hasAnyNotarizationEnv(env) {
  return [...API_KEY_VARS, ...APPLE_ID_VARS, 'APPLE_KEYCHAIN_PROFILE'].some((key) =>
    isSet(env, key)
  )
}

async function main(argv) {
  if (process.platform !== 'darwin') {
    throw new Error(
      'build:mac:signed must run on macOS (it signs with the login keychain and notarizes).'
    )
  }
  const skipPrebuild = argv.includes('--skip-prebuild')
  const env = { ...process.env }
  // CI sets this to keep unsigned builds unsigned; a signed build needs keychain discovery.
  if (env.CSC_IDENTITY_AUTO_DISCOVERY === 'false') {
    console.log('[borca-mac] clearing CSC_IDENTITY_AUTO_DISCOVERY=false')
    delete env.CSC_IDENTITY_AUTO_DISCOVERY
  }
  if (!hasAnyNotarizationEnv(env)) {
    console.log(
      `[borca-mac] no notarization credentials set; using APPLE_KEYCHAIN_PROFILE=${DEFAULT_BORCA_NOTARY_PROFILE}`
    )
  }
  const notarization = resolveNotarizationCredentials(env)
  Object.assign(env, notarization.env)

  // Fail before a long build if the notary profile is missing (also catches a locked/absent keychain item).
  if (env.APPLE_KEYCHAIN_PROFILE && notarization.method.startsWith('keychain')) {
    const history = capture('xcrun', ['notarytool', 'history', ...notarization.notarytoolArgs])
    if (!history.ok) {
      throw new Error(
        `Notarization credentials (${notarization.method}) are not usable:\n${history.output}\n` +
          `Store them with: xcrun notarytool store-credentials ${env.APPLE_KEYCHAIN_PROFILE} --apple-id <id> --team-id ${BORCA_MAC_TEAM_ID}`
      )
    }
  }

  const identity = stripDeveloperIdPrefix(
    env.BORCA_MAC_SIGN_IDENTITY ?? env.CSC_NAME ?? DEFAULT_BORCA_SIGN_IDENTITY
  )
  if (!env.CSC_LINK) {
    env.CSC_NAME = identity
    const identities = capture('security', ['find-identity', '-v', '-p', 'codesigning'])
    if (!identities.output.includes(`"${DEVELOPER_ID_PREFIX} ${identity}"`)) {
      throw new Error(
        `No "${DEVELOPER_ID_PREFIX} ${identity}" identity in the keychain:\n${identities.output}`
      )
    }
  }
  if (!identity.includes(`(${BORCA_MAC_TEAM_ID})`)) {
    throw new Error(
      `Signing identity "${identity}" is not for team ${BORCA_MAC_TEAM_ID}; the app only updates in-app for that team.`
    )
  }

  const packageVersion = JSON.parse(readFileSync(resolve('package.json'), 'utf8')).version
  const version = resolveBorcaSignedVersion(env, packageVersion)
  const commit = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
    encoding: 'utf8'
  }).trim()
  Object.assign(env, {
    ORCA_BORCA_MAC_SIGNED: '1',
    ORCA_LOCAL_BUILD_VERSION: version,
    ORCA_BUILD_COMMIT: env.ORCA_BUILD_COMMIT?.trim() || commit
  })
  console.log(
    `[borca-mac] version ${version}, identity "${DEVELOPER_ID_PREFIX} ${identity}", notarization via ${notarization.method}`
  )

  const pnpm = 'pnpm'
  if (!skipPrebuild) {
    for (const script of ['build:desktop', 'build:native', 'ensure:electron-runtime']) {
      run(pnpm, ['run', script], { env })
    }
  }
  const artifacts = borcaMacArtifacts(version)
  // A failed build must not leave an older manifest or installer to be uploaded.
  for (const stale of [
    artifacts.manifest,
    artifacts.dmg,
    artifacts.dmgBlockmap,
    artifacts.zip,
    artifacts.zipBlockmap
  ]) {
    rmSync(stale, { force: true })
  }
  run(
    pnpm,
    [
      'exec',
      'electron-builder',
      '--config',
      'config/electron-builder.config.cjs',
      '--mac',
      'dmg',
      'zip',
      `--${BORCA_MAC_ARCH}`,
      '--publish',
      'never'
    ],
    { env }
  )
  run(
    process.execPath,
    ['config/scripts/desktop-distribution/macos/gate-mac-update-manifests.mjs', 'dist'],
    { env }
  )

  const results = []
  for (const file of [
    artifacts.appPath,
    artifacts.dmg,
    artifacts.zip,
    artifacts.zipBlockmap,
    artifacts.manifest
  ]) {
    check(results, `exists: ${file}`, existsSync(file))
  }
  if (results.some((result) => !result.ok)) {
    throw new Error('electron-builder did not produce the expected artifacts.')
  }

  verifySignedApp(results, 'Borca.app', artifacts.appPath)
  const gatekeeper = capture('spctl', ['--assess', '--type', 'execute', '-vv', artifacts.appPath])
  check(
    results,
    'Borca.app: spctl accepted, Notarized Developer ID',
    gatekeeper.ok && spctlShowsNotarizedDeveloperId(gatekeeper.output),
    gatekeeper.output
  )

  // The .zip is what Squirrel.Mac installs; check the app inside it, not just the one in dist.
  const unpacked = mkdtempSync(join(tmpdir(), 'borca-mac-zip-'))
  try {
    run('ditto', ['-x', '-k', artifacts.zip, unpacked])
    verifySignedApp(results, 'zip Borca.app', join(unpacked, 'Borca.app'))
  } finally {
    rmSync(unpacked, { recursive: true, force: true })
  }

  // electron-builder notarizes the app only. Sign, notarize and staple the .dmg too so Gatekeeper
  // accepts the download offline, then refresh its blockmap and manifest entry, which stapling invalidates.
  run('codesign', [
    '--force',
    '--sign',
    `${DEVELOPER_ID_PREFIX} ${identity}`,
    '--timestamp',
    artifacts.dmg
  ])
  run('xcrun', ['notarytool', 'submit', artifacts.dmg, '--wait', ...notarization.notarytoolArgs])
  run('xcrun', ['stapler', 'staple', artifacts.dmg])
  const dmgStaple = capture('xcrun', ['stapler', 'validate', artifacts.dmg])
  check(results, 'dmg: stapler validate', dmgStaple.ok, dmgStaple.output)
  const dmgGatekeeper = capture('spctl', [
    '--assess',
    '--type',
    'open',
    '--context',
    'context:primary-signature',
    '-vv',
    artifacts.dmg
  ])
  check(
    results,
    'dmg: spctl accepted, Notarized Developer ID',
    dmgGatekeeper.ok && spctlShowsNotarizedDeveloperId(dmgGatekeeper.output),
    dmgGatekeeper.output
  )
  const dmgInfo = await rebuildBlockmap(artifacts.dmg, artifacts.dmgBlockmap)
  const refreshed = updateMacManifestFileEntry(
    readFileSync(artifacts.manifest, 'utf8'),
    artifacts.dmgName,
    {
      sha512: dmgInfo.sha512,
      size: statSync(artifacts.dmg).size
    }
  )
  if (refreshed.found) {
    writeFileSync(artifacts.manifest, refreshed.text)
  }

  const manifestText = readFileSync(artifacts.manifest, 'utf8')
  const manifestProblems = macUpdateManifestProblems(manifestText, {
    version,
    zipName: artifacts.zipName
  })
  check(
    results,
    `latest-mac.yml: version ${version}, path ${artifacts.zipName}`,
    manifestProblems.length === 0,
    manifestProblems.join('\n')
  )

  const failed = results.filter((result) => !result.ok)
  console.log('\n[borca-mac] Summary')
  console.log(`  version   ${version} (package.json ${packageVersion})`)
  console.log(`  identity  ${DEVELOPER_ID_PREFIX} ${identity}`)
  console.log(`  notarized via ${notarization.method}`)
  for (const file of [
    artifacts.dmg,
    artifacts.dmgBlockmap,
    artifacts.zip,
    artifacts.zipBlockmap,
    artifacts.manifest
  ]) {
    console.log(`  ${file}${existsSync(file) ? ` (${statSync(file).size} bytes)` : ' (missing)'}`)
  }
  console.log(`  checks    ${results.length - failed.length}/${results.length} passed`)
  if (failed.length > 0) {
    for (const result of failed) {
      console.log(`  FAILED: ${result.label}`)
    }
    throw new Error('Signed macOS build failed verification; do not publish it.')
  }
  console.log(`\nNext: scripts/borca-publish-mac.sh borca-v${version} --dry-run`)
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`[borca-mac] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
