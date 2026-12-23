#!/usr/bin/env bash
# Fails when a change leaves the app with more high or critical advisories than
# before. Usage: check-new-vulnerabilities.sh <base> <head>
#
# Both sides are checked against today's advisories, so a newly published one
# never fails a change that did not cause it. The total decides, so that an
# update may bring in an advisory when it removes more.
set -euo pipefail

base=$1
head=$2
files=(package.json pnpm-lock.yaml pnpm-workspace.yaml)

if git diff --quiet "$base" "$head" -- "${files[@]}"; then
  echo "No dependency changes."
  exit 0
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Lists the advisories of one commit as "<package> <link>".
advisories() {
  mkdir "$work/$2"
  for file in "${files[@]}"; do git show "$1:$file" > "$work/$2/$file"; done
  # pnpm exits with 1 when it finds anything, so the output decides.
  (cd "$work/$2" && pnpm audit --json > audit.json) || true
  jq -r '
    if (.advisories | type) != "object" or .metadata == null then error("pnpm audit gave no result") else . end
    | [.advisories[]
        | select(.severity == "high" or .severity == "critical")
        | "\(.module_name) https://github.com/advisories/\(.github_advisory_id)"]
    | unique[]
  ' "$work/$2/audit.json" > "$work/$2.txt"
}

advisories "$base" base
advisories "$head" head

before=$(wc -l < "$work/base.txt")
after=$(wc -l < "$work/head.txt")
echo "High or critical advisories: $before before, $after now."

echo "New ones:"
jq -rn --rawfile before "$work/base.txt" --rawfile after "$work/head.txt" \
  '($after | split("\n")) - ($before | split("\n")) | if . == [] then "none" else .[] end'

if [ "$after" -gt "$before" ]; then
  echo "::error::This change adds more high or critical vulnerabilities than it removes."
  exit 1
fi
