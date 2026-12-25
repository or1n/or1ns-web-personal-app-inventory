# App Inventory

**What is installed on a Windows PC, how big it is and what has an update**

![Node 26](https://img.shields.io/badge/Node_26-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white) ![PowerShell](https://img.shields.io/badge/PowerShell-5391FE?style=flat-square&logo=powershell&logoColor=white) ![no build step](https://img.shields.io/badge/no_build_step-555555?style=flat-square) [![Apache 2.0](https://img.shields.io/badge/licence-Apache_2.0-blue?style=flat-square)](LICENSE)

[What it does](#what-it-does) · [Features](#features) · [How it is built](#how-it-is-built) · [Run](#run) · [Security](#security) · [Credits](#credits-and-licence)

<img src="docs/screenshots/app-inventory.png" width="900" alt="App Inventory">

## What it does

- Scans programs from the registry, files and winget.
- Compares two PCs and keeps a history.
- Builds a clean-up and update script you read before it runs.

Screenshots use an invented "Demo PC"; dark theme.

<details>
<summary><b>More screenshots (3)</b></summary>
<br>

Compare (the second profile is covered with a black box), Profiles and Clean up:

<img src="docs/screenshots/compare.png" width="900" alt="App Inventory">

<img src="docs/screenshots/profiles.png" width="900" alt="App Inventory">

<img src="docs/screenshots/cleanup.png" width="900" alt="App Inventory">

</details>

## Features

| Feature | What you get |
| --- | --- |
| **Filters** | Search across programs, publishers, folders and locations; filter by latest status, folder activity and flags. |
| **Programs grouped by company and job** | Version, install date, latest version and action, size and activity, how it was installed and where it lives. |
| **Compare two PCs** | Pick two scanned PCs and see what differs between them. |
| **Profiles and history** | One profile per scanned PC, with the scan history. |
| **Clean up** | Leftovers, caches and folders to check first, reviewed before anything runs. |

<details>
<summary><b>Feature screenshots (5)</b></summary>
<br>

**Filters**

<img src="docs/screenshots/f1-filters.png" width="900" alt="Filters">

**Programs grouped by company and job**

<img src="docs/screenshots/f2-programs.png" width="900" alt="Programs grouped by company and job">

**Compare two PCs**

<img src="docs/screenshots/f3-compare.png" width="900" alt="Compare two PCs">

**Profiles and history**

<img src="docs/screenshots/f4-profiles.png" width="900" alt="Profiles and history">

**Clean up**

<img src="docs/screenshots/f5-cleanup.png" width="900" alt="Clean up">

</details>

## How it is built

<img src="docs/diagrams/how-it-works.svg" width="900" alt="How App Inventory works">

| Layer | How |
| --- | --- |
| **Front end** | Plain ES modules drawn with lit-html; Trusted Types and a strict Content-Security-Policy; styling from the shared library only; flat theme, English and Dutch |
| **Back end** | Personal suite server on port 8780, plain `node:http`, no packages |
| **Data** | Profiles and scans as JSON, written through a temp file and rename; nothing is committed |
| **Speed** | Fingerprinted files cached for a year, ETag revalidation (304), gzip and brotli |
| **Safety** | Shared server guard: security headers, cross-site write check, rate limit with timed blocks; hosted mode needs an app key, compared in constant time, with a lock after ten wrong tries |
| **Quality** | `node:test` files next to the code; type check, lint, raw-HTML and secret scan before every release |

<details>
<summary><b>Coding notes</b></summary>
<br>

- **It is the only personal app that runs PowerShell.** `collector/Collect-Inventory.ps1` and `powershell/` read the registry, files and winget; `server/scan.mjs` and `server/jobs.mjs` run them as jobs with a progress log, and `server/script.mjs` builds the clean-up and update script you read before it runs.
- **Server code is split by job** (`server/routes.mjs`, `access.mjs`, `store.mjs`, `history.mjs`, `cleanup.mjs`, `verify.mjs`, `datasets.mjs`, `kits.mjs`), not one handler file; rules (what is a driver, a twin, a system item) are data in `rules/*.json` and tested.
- **Your own rules stay yours.** Entries for your own programs and hardware go in `data/local-rules/<same file name>`, in the same shape and with only the extra parts; they are laid over the public rules and are not part of the repository.
- **Own access control** on top of the shared guard: in hosted mode every call needs an `X-App-Key` compared in constant time, ten wrong keys from one address lock it for ten minutes (`server/access.mjs`).
- **Scans are data, not code.** Profiles and scans are JSON written through a temp file and rename, so a crash never leaves half a file; they live in `data/`, which is git-ignored. A scan keeps no account name, domain or network address, and only its ten newest copies are kept.
- **Tests:** `npm test` runs the suites (rules, model, cleanup, collector, PowerShell output, progress and more) with Node's `assert` only; no packages.
- Plain ES modules, no build step; shared web styling.

</details>

<details>
<summary><b>PowerShell or Python for the collector</b></summary>
<br>

The collector is PowerShell, on purpose.

| | PowerShell | Python |
|---|---|---|
| Pros | Built into Windows 11, nothing to install; reads the registry, winget and file ACLs directly; the clean-up script you review is the same language that runs | Nicer parsing and testing, one language across platforms |
| Cons | Slower start, awkward text handling and quoting | Needs a Python install or a bundled runtime; registry and winget need wrappers, and a second language to review |

The rest (server, rules, maths) stays plain Node with built-ins only, so the only extra language is the one Windows already ships.

</details>

## Run

Needs Windows 11 or any OS with **Node 26**, inside the [web apps checkout](https://github.com/or1n/or1ns-web-apps) (it provides `shared/`).

Double-click `Start App Inventory.cmd`, or start the Personal suite, then open `http://localhost:8780/app-inventory/`:

```powershell
node personal/tray/server.mjs
```

Then press **Scan this PC** (about 2 minutes).

## Security

Scans stay on your PC. After a scan or import, online lookups send program names to winget, Wikipedia and publisher sites (Steam app ids to Steam); the box next to Rescan switches them off. The script never runs without you reading and starting it, runs only for a scan of this PC, and removes a program's remains only when you choose that.

Report a problem privately through this repository's GitHub security advisories.

## Related

**Personal suite:** [Planner](https://github.com/or1n/or1ns-web-personal-planner) · [Resume Builder](https://github.com/or1n/or1ns-web-personal-resume) · [Invoices](https://github.com/or1n/or1ns-web-personal-invoices) · [Expense Splitter](https://github.com/or1n/or1ns-web-personal-splitter) · [Home Inventory](https://github.com/or1n/or1ns-web-personal-home-inventory) · [Tray](https://github.com/or1n/or1ns-web-personal-tray)

[All repositories](https://github.com/or1n/or1ns-web-apps) · [Shared UI library](https://github.com/or1n/or1ns-web-shared)

## Credits and licence

Code and design by or1n, under the [Apache License 2.0](LICENSE) ([NOTICE](NOTICE)). Third-party material is listed in [CREDITS.md](CREDITS.md) and keeps its own terms.

<!-- shared:begin -->
> [!NOTE]
> **How this is made.** I'm a software developer (or1n). I build and learn in the open and use AI coding assistants, mainly Claude (Anthropic), to draft, review and explain code. I design, test and decide every change myself.
<!-- shared:end -->
