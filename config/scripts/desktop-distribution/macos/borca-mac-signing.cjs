// Borca: signed + notarized local macOS builds (pnpm build:mac:signed, see docs/borca-releases.md).

// Developer ID team that signs Borca macOS builds. Kept equal to BORCA_MAC_TEAM_ID in
// src/main/updater/borca/borca-updates.ts (the in-app updater only trusts this team) by a config test.
const BORCA_MAC_TEAM_ID = '92R85X8ATX'

/** ORCA_BORCA_MAC_SIGNED=1 turns on the upstream release signing policy for Borca's team, keeping ORCA_LOCAL_BUILD_VERSION. */
function isBorcaMacSignedBuild(env = process.env) {
  return env.ORCA_BORCA_MAC_SIGNED === '1'
}

module.exports = { BORCA_MAC_TEAM_ID, isBorcaMacSignedBuild }
