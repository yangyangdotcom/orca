import { spawnSync } from 'node:child_process'
import { shell } from 'electron'

// Borca updates come only from GitHub Releases on this fork, never from upstream stablyai/orca.
export const BORCA_RELEASE_REPO = 'yangyangdotcom/orca'
// Generic provider on the latest release: reads latest.yml / latest-mac.yml and resolves installers beside them.
// It never parses release tags, so tag names need not be semver; only the version inside the manifest is compared.
export const BORCA_RELEASE_FEED_URL = `https://github.com/${BORCA_RELEASE_REPO}/releases/latest/download`
export const BORCA_LATEST_RELEASE_URL = `https://github.com/${BORCA_RELEASE_REPO}/releases/latest`

/** Borca builds use the Borca feed. Vitest keeps the upstream updater behaviour so its suites still cover it. */
export function isBorcaUpdater(): boolean {
  return process.env.VITEST === undefined
}

export type BorcaFeedOptions = {
  provider: 'generic'
  url: string
  useMultipleRangeRequest: false
}

/** No `channel`: the manifest is `latest.yml`, not the `stable.yml` that upstream Windows builds read. */
export function getBorcaFeedOptions(): BorcaFeedOptions {
  return {
    provider: 'generic',
    url: BORCA_RELEASE_FEED_URL,
    // GitHub's release CDN rejects multipart ranges with 501, forcing a full download instead of a differential one.
    useMultipleRangeRequest: false
  }
}

// Developer ID team that signs Borca macOS builds (pnpm build:mac:signed). Kept equal to
// BORCA_MAC_TEAM_ID in config/scripts/desktop-distribution/macos/borca-mac-signing.cjs by a config test.
export const BORCA_MAC_TEAM_ID = '92R85X8ATX'
const CODESIGN_PROBE_TIMEOUT_MS = 3000

/** `/Applications/Borca.app/Contents/MacOS/Borca` -> `/Applications/Borca.app`; null outside a bundle. */
export function macAppBundlePath(execPath: string): string | null {
  return /^(.+?\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath)?.[1] ?? null
}

/** Reads `codesign -dv --verbose=2` output (stderr): Developer ID Application for the Borca team, never adhoc. */
export function isBorcaDeveloperIdSignature(codesignOutput: string): boolean {
  const lines = codesignOutput.split(/\r?\n/).map((line) => line.trim())
  if (lines.some((line) => line === 'Signature=adhoc')) {
    return false
  }
  return (
    lines.some(
      (line) =>
        line.startsWith('Authority=Developer ID Application:') &&
        line.endsWith(`(${BORCA_MAC_TEAM_ID})`)
    ) && lines.includes(`TeamIdentifier=${BORCA_MAC_TEAM_ID}`)
  )
}

/** Probes the running bundle's signature; any failure (no bundle, timeout, non-zero exit) counts as unsigned. */
export function probeBorcaMacDeveloperIdSignature(execPath: string = process.execPath): boolean {
  const bundle = macAppBundlePath(execPath)
  if (!bundle) {
    return false
  }
  try {
    const result = spawnSync('/usr/bin/codesign', ['-dv', '--verbose=2', bundle], {
      encoding: 'utf8',
      timeout: CODESIGN_PROBE_TIMEOUT_MS,
      windowsHide: true
    })
    const signed =
      result.error === undefined &&
      result.status === 0 &&
      isBorcaDeveloperIdSignature(`${result.stderr ?? ''}\n${result.stdout ?? ''}`)
    console.info(
      `[updater] Borca macOS signature probe: ${signed ? `Developer ID ${BORCA_MAC_TEAM_ID}` : 'not Developer ID signed'}`
    )
    return signed
  } catch (error) {
    console.warn('[updater] Borca macOS signature probe failed:', error)
    return false
  }
}

let cachedMacDeveloperIdSigned: boolean | undefined

/** The bundle cannot change signature while running, so probe once per process. */
export function isRunningBorcaMacDeveloperIdSigned(): boolean {
  cachedMacDeveloperIdSigned ??= probeBorcaMacDeveloperIdSignature()
  return cachedMacDeveloperIdSigned
}

export function resetBorcaMacSignatureProbeForTests(): void {
  cachedMacDeveloperIdSigned = undefined
}

/**
 * Squirrel.Mac refuses to install updates into an unsigned or adhoc-signed app, so only those Borca macOS builds
 * report the update and send the person to the release page to install the .dmg themselves. Builds signed with
 * the Borca Developer ID (and notarized) download and install in-app like Windows.
 */
export function isBorcaManualInstall(
  platform: NodeJS.Platform = process.platform,
  isDeveloperIdSigned: () => boolean = isRunningBorcaMacDeveloperIdSigned
): boolean {
  return isBorcaUpdater() && platform === 'darwin' && !isDeveloperIdSigned()
}

export function openBorcaReleasePage(): void {
  shell.openExternal(BORCA_LATEST_RELEASE_URL).catch((error: unknown) => {
    console.warn('[updater] failed to open the Borca release page:', error)
  })
}
