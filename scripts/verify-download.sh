#!/usr/bin/env bash
# Run from the extracted download. All test data is local and synthetic.
set -euo pipefail
cd "$(dirname "$0")"
sha256sum -c SHA256SUMS
download="$PWD"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
cd "$scratch"
tar -xzf "$download/locktrail-0.4.0-source.tar.gz"
source_dir="$scratch/locktrail-0.4.0"
cmp "$source_dir/locktrail.html" "$download/locktrail.html"
cmp "$source_dir/docs/releases/0.4.0.md" "$download/0.4.0.md"
mkdir consumer
cd consumer
npm install --prefix "$PWD" --offline --no-audit --no-fund --ignore-scripts "$download/locktrail-0.4.0.tgz"
smoke() (
  local cli=$1
  echo "Checking $cli"
  cd "$(mktemp -d "$scratch/project.XXXXXX")"
  test "$("$cli" --version)" = 0.4.0
  "$cli" --demo --format html > rebuilt.html
  cmp rebuilt.html "$download/locktrail.html"

  git init -q
  git config user.name Fixture
  git config user.email fixture@example.invalid
  git config commit.gpgsign false
  cat > package-lock.json <<'JSON'
{"lockfileVersion":3,"packages":{"":{"dependencies":{"demo":"*"}},"node_modules/demo":{"version":"2.0.0"}}}
JSON
  git add package-lock.json
  git commit -qm baseline
  mkdir 'new app'
  file='new app/package-lock.json'
  git mv package-lock.json "$file"
  cat > "$file" <<'JSON'
{"lockfileVersion":3,"packages":{"":{"dependencies":{"demo":"*","sample":"*"}},"node_modules/demo":{"version":"1.0.0"},"node_modules/sample":{"version":"1.0.0","hasInstallScript":true}}}
JSON
  git add "$file"
  git show HEAD:package-lock.json > "$file"

  expect() {
    local wanted=$1 got=0
    shift
    "$@" > output 2> errors || got=$?
    if [[ $got != "$wanted" ]]; then
      cat output errors >&2
      echo "Expected exit $wanted, got $got for $*" >&2
      exit 1
    fi
  }
  move=(--base-path package-lock.json)
  expect 0 "$cli" "${move[@]}" --fail-on any "$file"
  grep -F 'No dependency changes detected' output
  expect 1 "$cli" --staged "${move[@]}" --limit 1 --fail-on script,downgrade --fail-on source "$file"
  grep -F 'Policy failed · script, downgrade' output
  grep -F 'Matches only beyond the row limit · downgrade' output
  expect 2 "$cli" --staged --fail-on script --fail-on typo "${move[@]}" "$file"
  grep -F 'Unknown --fail-on rule' errors
  git commit -qm moved
  expect 1 "$cli" --base HEAD^ --at HEAD "${move[@]}" --fail-on downgrade "$file"
  grep -F 'Policy failed · downgrade' output
  expect 2 "$cli" --base HEAD^ --at HEAD "$file"
  grep -F 'at the base commit' errors
  expect 1 "$cli" --base HEAD^ --at HEAD --allow-missing-base --fail-on script "$file"
  grep -F '2 added' output
  grep -F 'Policy failed · script' output
  expect 2 "$cli" --base nonexistent --at HEAD --allow-missing-base "$file"
  grep -F 'Cannot resolve the base commit' errors
)
smoke "$source_dir/bin/locktrail.js"
smoke "$PWD/node_modules/.bin/locktrail"
echo 'Verified source and offline package at 0.4.0, viewer, staged move, revisions, new file and combined policies.'
