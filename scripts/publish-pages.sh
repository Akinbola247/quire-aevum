#!/usr/bin/env bash
# Builds the app for GitHub Pages and adds it as a normal (non-force) commit on the gh-pages branch.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/app"
VITE_BASE=/quire-aevum/ VITE_NETWORK=aevum npx vite build
cp dist/index.html dist/404.html
touch dist/.nojekyll
cd "$ROOT"
git fetch -q origin gh-pages
WT="$(mktemp -d)/gh-pages"
git worktree add -q "$WT" origin/gh-pages --detach
find "$WT" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -R app/dist/. "$WT/"
( cd "$WT" && git add -A && git commit -qm "Publish Quire app $(date -u +%Y-%m-%dT%H:%MZ)" && git push -q origin HEAD:gh-pages )
git worktree remove --force "$WT"
echo "published to gh-pages"
