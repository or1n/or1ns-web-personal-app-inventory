# App Inventory (or1ns-web-personal-app-inventory)

<!-- shared:begin -->
> **How this is made.** I'm a software developer (or1n). I build and learn in the open and use AI coding assistants, mainly Claude (Anthropic), to draft, review and explain code. I design, test and decide every change myself. This is stated openly.
<!-- shared:end -->

See what is installed on your PC, what each program takes up, and which ones have updates. Clean up and update from one page, with a script you can read before it runs.

## Quick start
1. Windows 11 and Node.js 18 or newer (PowerShell and winget are built in).
2. Double-click **`Start App Inventory.cmd`**. The page opens at http://localhost:8780/app-inventory/ (the Personal suite).
3. Press **Scan this PC** (about 2 minutes).

## Features
- Programs grouped by company and job
- Space used per program, and folders nobody uses
- Update check through winget and vendor sources
- Two-PC comparison, profiles and change history

## What is different in this repo
- **It is the only personal app that runs PowerShell.** `collector/Collect-Inventory.ps1` and `powershell/` read the registry, files and winget; `server/scan.mjs` and `server/jobs.mjs` run them as jobs with a progress log, and `server/script.mjs` builds the clean-up and update script you read before it runs.
- **Server code is split by job** (`server/routes.mjs`, `access.mjs`, `store.mjs`, `history.mjs`, `cleanup.mjs`, `verify.mjs`, `datasets.mjs`, `kits.mjs`), not one handler file; rules (what is a driver, a twin, a system item) are data in `rules/*.json` and tested.
- **Own access control** on top of the shared guard: in hosted mode every call needs an `X-App-Key` compared in constant time, ten wrong keys from one address lock it for ten minutes (`server/access.mjs`).
- **Scans are data, not code.** Profiles and scans are JSON written through a temp file and rename, so a crash never leaves half a file; they live in `data/`, which is git-ignored.
- **Tests:** `npm test` runs fifteen suites (rules, model, cleanup, collector, PowerShell output, progress and more) with Node's `assert` only; no packages.
- Plain ES modules, no build step; shared web styling.

## More
Full guide (run modes, scan details, clean-up rules, datasets, files, limits): [docs/GUIDE.md](docs/GUIDE.md)

## Security and licence

- Your data stays on your computer: the data folder, databases, logs, tokens and exports are git-ignored and never committed. Report a problem privately through GitHub security advisories.
- Code is (c) or1n under the Attribution License in [LICENSE](LICENSE).
