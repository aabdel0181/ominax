#!/usr/bin/env bash
# Publishes the OminaX pre-release from release-assets/, uploading only the assets it lacks,
# so a rerun after a network failure resumes instead of sending ~1.2 GB again (REL-107).
# A release that is already published (not a pre-release) is never changed.
# Needs TAG, COMMIT, VERSION, and GH_TOKEN/GH_REPO for gh; run from the directory holding
# release-assets/ and release-notes.md.
set -euo pipefail

retry() {
  local waits=(${RETRY_WAITS:-60 300}) i
  for ((i = 0; ; i++)); do
    "$@" && return 0
    [ "$i" -lt "${#waits[@]}" ] || return 1
    echo "::warning::'$*' failed; retrying in ${waits[i]}s." >&2
    sleep "${waits[i]}"
  done
}

# Prints true or false (isPrerelease), or missing; fails on any other error.
state() {
  local out err
  err=$(mktemp)
  if out=$(gh release view "$TAG" --json isPrerelease --jq .isPrerelease 2>"$err"); then
    echo "$out"
  elif grep -q "release not found" "$err"; then
    echo missing
  else
    cat "$err" >&2
    return 1
  fi
}

# A create whose reply was lost still counts once the pre-release exists.
create() {
  gh release create "$TAG" --target "$COMMIT" --title "OminaX $VERSION" \
    --notes-file release-notes.md --prerelease --latest=false || [ "$(state)" = true ]
}

s=$(retry state)
case "$s" in
  missing) retry create ;;
  true) retry gh release edit "$TAG" --notes-file release-notes.md ;;
  *) echo "::error::$TAG is already published; not changing it."; exit 1 ;;
esac

have=$(retry gh api "repos/$GH_REPO/releases/tags/$TAG" \
  --jq '.assets[] | select(.state == "uploaded") | "\(.name) \(.digest)"')
shopt -s nullglob
# Feeds and checksums go last, so they never name an installer the release lacks.
files=(release-assets/*.dmg release-assets/*.zip release-assets/*.AppImage release-assets/*.deb
  release-assets/*.exe release-assets/t3-*.tar.gz release-assets/*.blockmap
  release-assets/install.sh release-assets/install.ps1 release-assets/*.yml release-assets/SHA256SUMS)
for f in "${files[@]}"; do
  [ -e "$f" ] || continue
  if grep -qxF "${f##*/} sha256:$(sha256sum "$f" | cut -d' ' -f1)" <<< "$have"; then
    echo "${f##*/} is already on $TAG"
    continue
  fi
  retry timeout 1800 gh release upload "$TAG" "$f" --clobber
done
