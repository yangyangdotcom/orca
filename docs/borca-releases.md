# Borca releases and auto-update

Borca updates only from GitHub Releases on `yangyangdotcom/orca` (never `stablyai/orca`). Builds are unsigned.

1. Pick the version `<base>-borca.N` (for example `1.4.215-borca.1`). `<base>` must be higher than every version already installed, because `1.4.214-borca.1` sorts _below_ `1.4.214`. Reuse the base and bump `N` for later releases; after merging a newer upstream, use its base with `N = 1`.
2. Set `version` in `package.json` to it and commit it.
3. Tag that commit `borca-v<version>` (for example `borca-v1.4.215-borca.1`) and push the tag. The tag must match the built version or the publish job fails. Alternatively run **Borca Pack** manually with `publish_release: true`; it creates the same tag at the run's commit.
4. `.github/workflows/borca-pack.yml` builds Windows and macOS, then `publish-release` (the only job with `contents: write`) uploads `*.exe`, `*.blockmap`, `latest.yml` and the macOS `.dmg`/`.zip`/`latest-mac.yml` as a normal (non-prerelease, non-draft) release, so `/releases/latest/download/` resolves to it. It still publishes if the macOS leg failed.
5. `borca-pack-*` tags and plain manual runs only upload artifacts and never publish.

How the app updates: Windows installs in-app from `latest.yml` (generic feed on `.../releases/latest/download`, no signature check because `app-update.yml` carries no `publisherName`). macOS reports the update and the Download button opens `https://github.com/yangyangdotcom/orca/releases/latest`; install the `.dmg` by hand (Squirrel.Mac cannot update unsigned apps). The macOS job stamps the plain package version (`ORCA_LOCAL_BUILD_VERSION`), not `-local.<timestamp>`, which would sort above `-borca.N`. A release whose macOS leg failed has no `latest-mac.yml`, so Mac checks fail until the next release that includes it.
