#!/usr/bin/env bash
# Create an isolated, versioned download. Never tag, publish or edit the checkout.
set -euo pipefail
cd "$(dirname "$0")/.."
out=${1:-dist/locktrail-0.4.0}
mkdir -p "$(dirname "$out")"
mkdir "$out"
out=$(cd "$out" && pwd)
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
name=locktrail-0.4.0
mkdir "$scratch/$name"
git archive HEAD | tar -x -C "$scratch/$name"
cd "$scratch/$name"
npm version 0.4.0 --no-git-tag-version --ignore-scripts --offline
npm test
npm run build
npm pack --offline --ignore-scripts --pack-destination "$out"
cp locktrail.html docs/releases/0.4.0.md scripts/verify-download.sh "$out/"
cd "$scratch"
tar -czf "$out/$name-source.tar.gz" "$name"
cd "$out"
sha256sum locktrail.html "$name.tgz" "$name-source.tar.gz" 0.4.0.md verify-download.sh > SHA256SUMS
