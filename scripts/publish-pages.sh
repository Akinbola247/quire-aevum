#!/usr/bin/env bash
# Builds the app for GitHub Pages and force-pushes it to the gh-pages branch (Pages source: gh-pages, /).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/app"
VITE_BASE=/quire-aevum/ VITE_NETWORK=aevum npx vite build
cp dist/index.html dist/404.html
touch dist/.nojekyll
TMP="$(mktemp -d)"
cp -R dist/. "$TMP/"
cd "$TMP"
git init -q -b gh-pages
git add -A
git commit -qm "Publish Quire app $(date -u +%Y-%m-%dT%H:%MZ)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
git push -q -f "$(cd "$ROOT" && git remote get-url origin)" gh-pages
echo "published to gh-pages"
