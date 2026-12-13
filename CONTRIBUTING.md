# Contributing

Thanks for helping. Please keep changes small and tested.

## Setup
1. Install Node.js 18 or newer.
2. Run `npm test`. All tests must pass before you open a pull request.
3. Start the Personal suite and open http://localhost:8780/app-inventory/ to check the page.

## Rules
- No build step and no runtime dependencies. Use plain HTML, CSS and ES modules.
- Logic goes in `js/core/` (no DOM, no Node built-ins, with a test); drawing goes in `js/ui/`; the server in `server/`.
- Shared look and helpers live in `../../shared/` (design, js, node). Change them there, not in each app.
- Every long job shows its progress in its own window (step, [n/N], percentage, time) and writes a log to `data/logs/`.
  Use `shared/node/progress.mjs` in Node scripts, `shared/node/window.mjs` to open a window, and `Write-Progress`
  plus a timestamped line per step in PowerShell.
- Anything that changes the PC is planned in `js/core/cleanup.mjs`, rebuilt by the server, quoted for PowerShell,
  and tested with PowerShell's parser (`tests/cleanup.test.mjs`).
- Every button, badge and column title has a short tooltip in plain words.
- Never commit anything under `data/profiles/`, `data/scans/`, `data/scripts/`, `data/logs/`, `data/imports/`,
  `data/history.json` or `data/prefs.json`. They are personal.
- Each value in `rules/*.json` carries its source and the date it was checked. Patterns are JSON strings, so a regex
  backslash is written twice (`"\\bSDK\\b"`); `tests/rules.test.mjs` fails on a pattern that lost one.
- A case found in a real scan gets a test in `tests/cases.test.mjs`, written from the scan's own values.
- Descriptions are short: two sentences, 50 words at most.
- Keep the page usable on phones and desktops.

## Adding a category, publisher, brand or launcher
Edit `rules/categories.json`, `rules/publishers.json`, `rules/brands.json` or `rules/folder-groups.json`, then run `npm test`.
