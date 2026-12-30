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

/**
 * Squirrel.Mac refuses to install updates into an unsigned app, so unsigned Borca on macOS only reports the
 * update and sends the person to the release page to install the .dmg themselves.
 */
export function isBorcaManualInstall(platform: NodeJS.Platform = process.platform): boolean {
  return isBorcaUpdater() && platform === 'darwin'
}

export function openBorcaReleasePage(): void {
  shell.openExternal(BORCA_LATEST_RELEASE_URL).catch((error: unknown) => {
    console.warn('[updater] failed to open the Borca release page:', error)
  })
}
