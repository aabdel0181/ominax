#!/usr/bin/env bash
# Prints a T3 Learn release's notes: "What's new" from each merged PR's body
# `What's new:` lines since <since>, then every change and the install steps
# under "Full changelog". The release job copies the part before <details>
# into the updater manifests, so only learner-facing words belong there.
set -euo pipefail

since="${1:?usage: ominax-release-notes.sh <previous release tag> <commit>}"
commit="${2:?usage: ominax-release-notes.sh <previous release tag> <commit>}"
repo="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY must name the repo}"

shas="$(git rev-list --reverse --first-parent "$since..$commit")"
new=()
all=()
smaller=0
while read -r sha; do
  [[ -n "$sha" ]] || continue
  subject="$(git log -1 --format=%s "$sha")"
  title="$subject"
  pr=""
  if [[ "$subject" =~ ^Merge\ pull\ request\ \#([0-9]+) ]]; then
    pr="${BASH_REMATCH[1]}"
    title="$(git log -1 --format=%b "$sha" | sed -n '/./{p;q;}')"
    [[ -n "$title" ]] || title="$subject"
  fi
  all+=("- $title${pr:+ (#$pr)}")
  if [[ "$title" =~ sync\ with\ upstream ]]; then
    new+=("- The latest changes from T3 Code")
    continue
  fi
  if [[ "$title" =~ ^([a-z]+)(\(([^\)]*)\))?!?: ]]; then
    type="${BASH_REMATCH[1]}"
    scope="${BASH_REMATCH[3]}"
    [[ "$type" =~ ^(chore|ci|build|test|tests|docs|refactor|style)$ ]] && continue
    [[ "$scope" =~ ^(release|ci)$ ]] && continue
  fi
  # Bodies stay editable after merge, so only those of PRs by people with write access count.
  body=""
  if [[ -n "$pr" ]] && ! body="$(gh api "repos/$repo/pulls/$pr" \
    --jq 'select(.author_association | test("^(OWNER|MEMBER|COLLABORATOR)$")) | .body // ""')"; then
    body=""
    echo "::warning::Could not read PR #$pr; its change shows as a smaller fix" >&2
  fi
  lines="$(tr -d '\r' <<<"$body" | sed -n "s/^[[:space:]]*What's new:[[:space:]]*\([^[:space:]].*\)/- \1/p")"
  if [[ -n "$lines" ]]; then
    mapfile -t -O "${#new[@]}" new <<<"$lines"
  else
    smaller=1
  fi
done <<<"$shas"
# First, because the update prompt lists a release's lines newest (last) first.
((smaller)) && new=("- Smaller fixes and improvements" "${new[@]}")

echo "### What's new"
echo
if ((${#new[@]})); then
  printf '%s\n' "${new[@]}"
else
  echo "- Maintenance and build fixes."
fi
cat <<'EOF'

<details>
<summary>Full changelog</summary>

EOF
((${#all[@]})) && printf '%s\n' "${all[@]}"
# shortcut: REL-87, Mac in-app updates are unproven; drop the Mac sentence once a Mac updates itself.
cat <<'EOF'

**Install.** OminaX installs next to T3 Code and keeps its own projects and settings, so an existing T3 Code stays exactly as it is.

macOS and Linux:

```sh
curl -fsSL https://github.com/aabdel0181/ominax/releases/latest/download/install.sh | sh
```

Windows (PowerShell):

```powershell
irm https://github.com/aabdel0181/ominax/releases/latest/download/install.ps1 | iex
```

Run the same command again to update. Installed apps also update themselves; on a Mac, if OminaX is still on an older version after Update, run the command again.

</details>
EOF
