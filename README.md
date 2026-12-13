# App Inventory (or1ns-web-personal-app-inventory)

<!-- shared:begin -->
> **How this is made.** I'm a software developer (or1n). I build and learn in the open and use AI coding assistants, mainly Claude (Anthropic), to draft, review and explain code. I design, test and decide every change myself. This is stated openly.
<!-- shared:end -->

See what is installed on your PC, what each program takes up, and which ones have updates. Clean up and update from one page, with a script you can read before it runs.

## Quick start
1. Requires Windows 11, Node.js 18+ (PowerShell and winget are built in).
2. Double-click **`Start App Inventory.cmd`**. The page opens at http://localhost:8780/app-inventory/ (App Inventory is part of the Personal suite).
3. Press **Scan this PC** (about 2 minutes).

## Features
- Programs grouped by company and job
- Space used per program, and folders nobody uses
- Update check through winget
- Two-PC comparison
- Profiles and change history

## How it is built
- **Language:** JavaScript (ES modules), Node.js built-ins only, no packages installed.
- **Scanning:** PowerShell for registry, file and winget reads, with a progress log per job.
- **Interface:** a local server and a plain HTML/CSS page, with the shared web styling.
- **Tests:** `npm test` (nine suites).

## More
Full guide (run modes, scan details, clean-up rules, datasets, files, limits): [docs/GUIDE.md](docs/GUIDE.md)
