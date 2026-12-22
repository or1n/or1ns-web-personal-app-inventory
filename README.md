# App Inventory (or1ns-web-personal-app-inventory)

**An inventory of the programs on a PC, their size and updates**

<!-- shared:begin -->
> **How this is made.** I'm a software developer (or1n). I build and learn in the open and use AI coding assistants, mainly Claude (Anthropic), to draft, review and explain code. I design, test and decide every change myself. This is stated openly.
<!-- shared:end -->

<!-- showcase:begin -->

[![Open repo](https://img.shields.io/badge/Open%20repo-or1ns--web--personal--app--inventory-2ea043?style=for-the-badge&logo=github)](https://github.com/or1n/or1ns-web-personal-app-inventory)

**MSClassic:** [Hub (Wiki)](https://github.com/or1n/or1ns-web-msclassic-hub) · [Sin Builder](https://github.com/or1n/or1ns-web-msclassic-sin-builder) · [Scroll Lab](https://github.com/or1n/or1ns-web-msclassic-scroll-lab) · [Market](https://github.com/or1n/or1ns-web-msclassic-market) · [NX Portfolio](https://github.com/or1n/or1ns-web-msclassic-nx-portfolio) · [Chrome extension](https://github.com/or1n/or1ns-web-msclassic-market-chromium-extension) · [Tray](https://github.com/or1n/or1ns-web-msclassic-tray)  
**Personal:** [Planner](https://github.com/or1n/or1ns-web-personal-planner) · [Resume Builder](https://github.com/or1n/or1ns-web-personal-resume) · [Invoices](https://github.com/or1n/or1ns-web-personal-invoices) · [Expense Splitter](https://github.com/or1n/or1ns-web-personal-splitter) · [App Inventory](https://github.com/or1n/or1ns-web-personal-app-inventory) · [Tray](https://github.com/or1n/or1ns-web-personal-tray)  
**Monoframe:** [Monoframe site](https://github.com/or1n/or1ns-web-monoframe)  
**Shared base:** [Shared UI/UX library](https://github.com/or1n/or1ns-web-shared)

**Theme.** A flat, non-pixel theme with its own loading screen (percent, time left). The pixel-art style is only for the MapleStory Classic web apps, MWatch and the Chrome extension.

### How App Inventory works

![How App Inventory works](docs/diagrams/how-it-works.svg)

### Screenshots

All screenshots use an invented example PC ("Demo PC", made by `scripts/demo-scan.mjs`): well-known programs only, no real machine name, address or serial number.

<!-- showcase:end -->

See what is installed on your PC, what each program takes up, and which ones have updates. Clean up and update from one page, with a script you can read before it runs.

## Quick start
1. Windows 11 and Node.js 18 or newer (PowerShell and winget are built in).
2. Double-click **`Start App Inventory.cmd`**. The page opens at http://localhost:8780/app-inventory/ (the Personal suite).
3. Press **Scan this PC** (about 2 minutes).

## Screenshots

Dark theme, menu on the left, 1440 x 900. The page shows the invented "demo-pc" profile (made by `node scripts/demo-scan.mjs`): well-known programs, nothing from a real PC.

Programs: grouped list with the column titles stuck at the top of the table.

<img src="docs/screenshots/app-inventory.png" width="900" alt="App Inventory, Programs tab">

Compare (the second profile is covered with a black box), Profiles and Clean up:

<img src="docs/screenshots/compare.png" width="900" alt="App Inventory, Compare tab">
<img src="docs/screenshots/profiles.png" width="900" alt="App Inventory, Profiles tab">
<img src="docs/screenshots/cleanup.png" width="900" alt="App Inventory, Clean up tab">

## Features

### Filters
Search across programs, publishers, folders and locations; filter by latest status, folder activity and flags.

<img src="docs/screenshots/f1-filters.png" width="900" alt="Filters">

### Programs grouped by company and job
Version, install date, latest version and action, size and activity, how it was installed and where it lives.

<img src="docs/screenshots/f2-programs.png" width="900" alt="Programs">

### Compare two PCs
<img src="docs/screenshots/f3-compare.png" width="900" alt="Compare">

### Profiles and history
One profile per scanned PC, with the scan history.

<img src="docs/screenshots/f4-profiles.png" width="900" alt="Profiles">

### Clean up
Leftovers, caches and folders to check first, reviewed before anything runs.

<img src="docs/screenshots/f5-cleanup.png" width="900" alt="Clean up">

## How it works and how it is coded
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

## PowerShell or Python for the collector

The collector is PowerShell, on purpose.

| | PowerShell | Python |
|---|---|---|
| Pros | Built into Windows 11, nothing to install; reads the registry, winget and file ACLs directly; the clean-up script you review is the same language that runs | Nicer parsing and testing, one language across platforms |
| Cons | Slower start, awkward text handling and quoting | Needs a Python install or a bundled runtime; registry and winget need wrappers, and a second language to review |

The rest (server, rules, maths) stays plain Node with built-ins only, so the only extra language is the one Windows already ships.

## Your data and the example profile
A fresh clone needs no real data: the app opens the shipped example profile **demo-pc** (an invented PC with well-known programs only). Your own data is saved outside this repository, in the Personal user data folder on your computer, and is never committed (`data/` is git-ignored; `tests/profile-guard.test.mjs` fails if a tracked file looks like saved profile data).


Layout: page width and breakpoints come from the shared library; the app sets no width of its own.

Language: the page text is in `js/i18n-strings.mjs` (English and Dutch, one key per string) and drawn with `t("key")` on the shared i18n module; the language is the suite's (`suite_lang` cookie, set before first paint by `/shared/js/boot-prefs.js`). `tests/i18n.test.mjs` checks that every key exists in both languages with the same placeholders, that none is unused, and that no new hard-coded English appears in the templates (`tests/i18n-allowlist.json`, may only shrink). Your own data is never translated.
