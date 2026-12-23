#!/usr/bin/env bash
# Fails when the change from BASE to HEAD adds a high or critical vulnerability.
#
# It compares advisories, not versions: an update that fixes some advisories of a
# package but not all of them passes, because the ones left were there before.
set -euo pipefail

# Assigned first, so that a failed request stops the script.
changes=$(gh api --paginate "repos/${GITHUB_REPOSITORY}/dependency-graph/compare/${BASE}...${HEAD}")

found=$(jq -rs '
  add // []
  | def advisories(type):
      [.[] | select(.change_type == type) | . as $package | .vulnerabilities[]
        | select(.severity == "high" or .severity == "critical")
        | { key: "\($package.name) \(.advisory_ghsa_id)",
            line: "\($package.name)@\($package.version) (\(.severity)): \(.advisory_summary) \(.advisory_url)" }];
  (advisories("removed") | map(.key)) as $before
  | advisories("added") | map(select(.key | IN($before[]) | not)) | unique_by(.key)[].line
' <<< "$changes")

if [ -n "$found" ]; then
  echo "::error::This change adds packages with known high or critical vulnerabilities."
  echo "$found"
  exit 1
fi
echo "No new high or critical vulnerabilities."
