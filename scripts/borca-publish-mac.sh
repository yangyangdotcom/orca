#!/usr/bin/env bash
# Borca: upload the signed + notarized macOS build (pnpm build:mac:signed) to an EXISTING GitHub Release
# on yangyangdotcom/orca, replacing any unsigned Mac assets there. See docs/borca-releases.md.
#
# Usage: scripts/borca-publish-mac.sh <tag> [--dry-run]
#   <tag>      e.g. borca-v1.4.215-borca.4 (the release must already exist)
#   --dry-run  run every check and print what would be uploaded, upload nothing
# Env: BORCA_DIST_DIR (default: dist)
set -euo pipefail

readonly REPO='yangyangdotcom/orca'
readonly TEAM_ID='92R85X8ATX'
readonly ARCH='arm64'

die() {
  echo "borca-publish-mac: $*" >&2
  exit 1
}

usage() {
  sed -n '5,8p' "$0" | sed 's/^# \{0,1\}//'
  exit "${1:-0}"
}

tag=''
dry_run=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) dry_run=1 ;;
    -h | --help) usage 0 ;;
    -*) echo "unknown option: $arg" >&2; usage 1 ;;
    *)
      [[ -z "$tag" ]] || die "only one tag may be given"
      tag="$arg"
      ;;
  esac
done
[[ -n "$tag" ]] || usage 1
[[ "$tag" =~ ^borca-v([0-9]+\.[0-9]+\.[0-9]+-borca\.[0-9]+)$ ]] ||
  die "tag must look like borca-v<major>.<minor>.<patch>-borca.<N>, got '$tag'"
version="${BASH_REMATCH[1]}"

dist="${BORCA_DIST_DIR:-dist}"
app="$dist/mac-$ARCH/Borca.app"
dmg="$dist/orca-macos-$ARCH.dmg"
zip_name="Borca-$version-$ARCH-mac.zip"
zip="$dist/$zip_name"
manifest="$dist/latest-mac.yml"
assets=("$dmg" "$dmg.blockmap" "$zip" "$zip.blockmap" "$manifest")

for file in "${assets[@]}"; do
  [[ -f "$file" ]] || die "missing $file (run: ORCA_LOCAL_BUILD_VERSION=$version pnpm build:mac:signed)"
done

manifest_field() {
  sed -n "s/^$1: *//p" "$manifest" | head -n1 | tr -d "\"' \r"
}
manifest_version="$(manifest_field version)"
[[ "$manifest_version" == "$version" ]] ||
  die "latest-mac.yml version is '$manifest_version', but the tag is for $version"
[[ "$(manifest_field path)" == "$zip_name" ]] || die "latest-mac.yml path does not name $zip_name"
grep -Eq "^ +- url: ['\"]?$zip_name['\"]?\$" "$manifest" || die "latest-mac.yml files do not list $zip_name"
if grep -Eq "^ +- url: .*x64" "$manifest"; then
  die "latest-mac.yml lists x64 files; this script only publishes the $ARCH build"
fi
echo "ok   latest-mac.yml: version $version, path $zip_name"

# Squirrel.Mac only installs the update into a signed app, and Gatekeeper wants the notarization ticket.
verify_app() {
  local label="$1" path="$2" show
  codesign --verify --deep --strict "$path" 2>/dev/null || die "$label: codesign --verify --deep --strict failed"
  show="$(codesign -dv --verbose=2 "$path" 2>&1)" || die "$label: codesign -dv failed"
  grep -qx 'Signature=adhoc' <<<"$show" && die "$label: adhoc signature"
  grep -Eq "^Authority=Developer ID Application: .*\($TEAM_ID\)\$" <<<"$show" ||
    die "$label: not signed with Developer ID Application for team $TEAM_ID"
  grep -qx "TeamIdentifier=$TEAM_ID" <<<"$show" || die "$label: team is not $TEAM_ID"
  xcrun stapler validate "$path" >/dev/null 2>&1 || die "$label: notarization ticket is not stapled"
  echo "ok   $label: Developer ID $TEAM_ID, stapled"
}

if [[ "$(uname -s)" == Darwin ]]; then
  [[ -d "$app" ]] || die "missing $app"
  verify_app 'Borca.app' "$app"
  gatekeeper="$(spctl --assess --type execute -vv "$app" 2>&1)" ||
    die "Borca.app: Gatekeeper rejects it: $gatekeeper"
  grep -q 'source=Notarized Developer ID' <<<"$gatekeeper" ||
    die "Borca.app: Gatekeeper does not accept it as Notarized Developer ID"
  unpacked="$(mktemp -d "${TMPDIR:-/tmp}/borca-publish-mac.XXXXXX")"
  trap 'rm -rf "$unpacked"' EXIT
  ditto -x -k "$zip" "$unpacked"
  verify_app "$zip_name Borca.app" "$unpacked/Borca.app"
  xcrun stapler validate "$dmg" >/dev/null 2>&1 || die "$dmg: notarization ticket is not stapled"
  gatekeeper="$(spctl --assess --type open --context context:primary-signature -vv "$dmg" 2>&1)" ||
    die "$dmg: Gatekeeper rejects it: $gatekeeper"
  grep -q 'source=Notarized Developer ID' <<<"$gatekeeper" ||
    die "$dmg: Gatekeeper does not accept it as Notarized Developer ID"
  echo "ok   $(basename "$dmg"): notarized, stapled"
elif [[ "$dry_run" == 1 ]]; then
  echo "warn not on macOS: signature and notarization checks skipped (a real upload would refuse)"
else
  die "run this on macOS: it must verify the signature and notarization before uploading"
fi

command -v gh >/dev/null 2>&1 || die "gh (GitHub CLI) is not installed"
gh auth status >/dev/null 2>&1 || die "gh is not logged in (run: gh auth login)"
gh release view "$tag" --repo "$REPO" --json tagName >/dev/null 2>&1 ||
  die "release $tag does not exist on $REPO (create it first, e.g. by pushing the tag so Borca Pack publishes it)"
echo "ok   release $tag exists on $REPO"

if [[ "$dry_run" == 1 ]]; then
  echo "dry run: would run gh release upload $tag --repo $REPO --clobber with:"
  printf '  %s\n' "${assets[@]}"
  exit 0
fi
gh release upload "$tag" "${assets[@]}" --repo "$REPO" --clobber
echo "Uploaded the signed macOS build to https://github.com/$REPO/releases/tag/$tag"
