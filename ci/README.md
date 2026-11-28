# GitHub Actions workflows (not yet active)

The token used to publish this repository had no `workflow` scope, so GitHub refused files under `.github/workflows/`.
To activate them: `mkdir -p .github/workflows && git mv ci/*.yml .github/workflows/` and push with a token that has the
`workflow` scope (`gh auth refresh -s workflow`).

- `ci.yml`: `forge test` (with submodules) and `tsc` + `vitest` for the app.
- `pages.yml`: builds the app with `VITE_BASE=/quire-aevum/ VITE_NETWORK=aevum` and deploys it to GitHub Pages.

Until then, Pages is served from the `gh-pages` branch, built with `scripts/publish-pages.sh`.
