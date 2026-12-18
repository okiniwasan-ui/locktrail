#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${LOCKTRAIL_BASE:-}" ]]; then
  echo "Set the base input when running outside a pull request." >&2
  exit 2
fi

args=(--base "$LOCKTRAIL_BASE" --format markdown --limit "$LOCKTRAIL_LIMIT")
case "${LOCKTRAIL_ALLOW_MISSING_BASE:-false}" in
  true) args+=(--allow-missing-base) ;;
  false) ;;
  *) echo "Set allow-missing-base to true or false." >&2; exit 2 ;;
esac
if [[ -n "${LOCKTRAIL_BASE_PATH:-}" ]]; then
  args+=("--base-path=$LOCKTRAIL_BASE_PATH")
fi
if [[ -n "${LOCKTRAIL_AT:-}" ]]; then
  args+=(--at "$LOCKTRAIL_AT")
fi
if [[ -n "${LOCKTRAIL_RULES:-}" ]]; then
  args+=(--fail-on "$LOCKTRAIL_RULES")
fi
node "$GITHUB_ACTION_PATH/bin/locktrail.js" "${args[@]}" -- "$LOCKTRAIL_FILE" >> "$GITHUB_STEP_SUMMARY"
