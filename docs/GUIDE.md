# App Inventory

<!-- shared:begin -->
> **How this is made.** I'm a software developer (or1n). I build and learn in the open and use AI coding assistants, mainly Claude (Anthropic), to draft, review and explain code. I design, test and decide every change myself. This is stated openly.
<!-- shared:end -->

See what is installed on each PC: programs grouped by company and job, how much space each one takes, whether a folder
is in use or left over, which programs have updates, and how two PCs differ. Then clean up and update from one window,
with a script you can read before it runs.

## Run

Requires Windows, Node.js 18 or newer, PowerShell and winget (both built into Windows 11). No packages are installed.

Double-click **`Start App Inventory.cmd`**. It starts the local server in its own window (titled "App Inventory server")
and opens http://localhost:8780/app-inventory/ (the Personal suite). Keep that window open while you use the page: every button that scans, updates or
cleans up talks to it. If the server stops unexpectedly, the window starts it again after 3 seconds (up to 5 times) and
the reason is in `data/logs/server-*.log`. If App Inventory already runs, the launcher just opens the page.
`"Start App Inventory.cmd" /noopen` starts the server without opening the page (when the page is already open).

Without the launcher, the same from a terminal (no automatic restart):

```bash
npm start
```

When the server is not running, the page says so in a red bar at the top (instead of the browser's "Failed to fetch"),
checks every 5 seconds, and the bar goes away when the server is back.

Press **Scan this PC**. The scan opens in its own PowerShell window with a progress bar
and a line per step (time, step number, percentage, what it found) and takes about 2 minutes, mostly for folder sizes.
The page shows the same progress under the header (see below), so you can keep working. Folders are measured deepest
first, and a parent folder reuses what its subfolders already measured, so no file is read twice. Only one scan runs
at a time.

Tests: `npm test` runs nine suites: the rule datasets (every pattern compiles), the core logic, an end-to-end build,
cases from real scans, the clean-up planner (with PowerShell's own parser, winget's answers and the folder database's
advice), the details page, the HTML helpers (paths, versions, group summaries), the progress panel's reading of job
logs and live status, and the collector.

### On a server with a domain (hosted mode)

A web page cannot run programs on the PC that opens it, so on a server App Inventory works through scripts that run on
the PC and report back with a one-time code:

- **Scan:** the page gives a one-line command (`irm https://…/api/kit/<code> | iex`) to paste into PowerShell on the
  PC, or a .ps1 to download. It runs the same read-only collector, sends its progress lines while it runs (the page
  shows the steps and folder counts live) and uploads the scan; the list shows it as soon as it arrives.
- **Update, Update all, Clean up:** **Download and run** saves the same script the local app runs (with your choices
  as its defaults). Run it on the PC with a right-click, Run with PowerShell; it reports every step, its live status
  and the results, so the page shows progress and the outcome as when it runs on this PC.
- A code works once, for two hours. Online details (winget) and Look inside are not available, because they need
  App Inventory on the PC itself.

Settings (environment variables; the server refuses to start with settings that would leave it unprotected):

| Setting | Meaning |
| --- | --- |
| `APP_PUBLIC_URL` | The address people use, for example `https://inventory.example.com`. Turns hosted mode on. |
| `APP_ACCESS_KEY` | The key the page asks for once (kept on that device). At least 16 characters. Every API call needs it; ten wrong keys from one address block it for ten minutes. |
| `APP_HOST`, `PORT` | Where the server listens (alone for testing: default `127.0.0.1:8781`; normally inside the Personal suite on 8780). Behind a reverse proxy keep `127.0.0.1`. |
| `APP_DATA` | Where profiles, scans, scripts and logs are kept (default `./data`). |

```bash
APP_PUBLIC_URL=https://inventory.example.com APP_ACCESS_KEY=<a long random key> node server.mjs
```

Put a reverse proxy with HTTPS in front of it (Caddy, nginx, IIS) that forwards the domain to the Personal suite, `127.0.0.1:8780`, and
keeps the `Host` header; let the proxy add `Strict-Transport-Security`. Only requests for the public host name are
answered, and changes must come from the page's own origin with its request header.

## Using the page

The page always shows what it is doing, quietly:

- **Hover** over a button, filter, badge or column title for a short explanation (after a moment; moving on to the next
  control shows its explanation at once). The keyboard focus shows it too. Esc closes it.
- **Buttons** lighten under the pointer and sink a little when pressed. A filter or view that is on is filled with the
  accent colour; on/off filters (Built-in, Critical, ...) also get a check mark. A filter that would show nothing is
  quieter. A button that cannot be used now is faded, and its explanation says why (for example "Preview the script
  first").
- **While something runs**, its button says so ("Scanning…", "Updating…") with a thin moving bar, and ignores further
  clicks. Scans, updates and online lookups appear **under the header** with their step, a progress bar, the time
  taken and the time left; this also works for a scan started before the page was opened. Requests that take more than
  a moment show a thin bar along the top of the window.
- **When it is done**, a message at the bottom right says what happened (errors stay until you close them; others go
  after a few seconds, but not while the pointer is on them), and the status bar keeps the last one with its time.
- **Keyboard:** `/` jumps to the search box, the arrow keys move between the Programs, Compare, Profiles and Clean up
  tabs, Ctrl+Home and Ctrl+End go to the top and the bottom of the page, Esc closes a tooltip, a menu or a dialog, and
  Enter means OK in a dialog.
- **The header stays at the top** of a wide window, with the tabs, **Back to top** (↑), **To the bottom** (↓), the
  theme and Scan. The column titles stay right under it while you scroll a list.
- People who ask Windows for less motion get no animations (progress bars stand still and the words say how far);
  Windows' high-contrast mode keeps the chosen and busy states visible; touch screens get bigger buttons.

## Visible progress and logs

Every long job runs in its own titled window and writes a log to `data/logs/` (git-ignored):

| Job | Window | Log |
| --- | --- | --- |
| The server | App Inventory server: every API call with its result and time (the page's regular health and progress checks only when they fail) | `server-YYYY.MM.DD.log` |
| A scan | App Inventory scan: 11 steps with percentages; every folder measured with [n/N], %, size and time left | `<stamp>-scan.log` |
| Online details, Steam details, winget catalogue | One line per program with [n/N], % and time left; the percentage is in the window title | `<stamp>-lookup.log`, `-steam.log`, `-catalogue.log` |
| Updates and clean-ups | Every program's own output line by line; every second two progress bars (the whole run: task n of N, how many after it, overall %, time so far and left; the task now: its %, phase, download size and speed or the installer's disk activity, its time left); each step's result in colour and a summary table | `cleanup-<stamp>/log.txt`, `status.json` (live) and `results.json` next to the script |
| Look inside folders | One line per folder with [n/N] and %: its files, kinds and programs | `<stamp>-folders.log` |

## What a scan reads

The scan is read-only. Nothing is installed, changed or uploaded.

| Source | What it gives |
| --- | --- |
| Programs and Features (registry Uninstall keys) | Name, version, publisher, install folder, uninstall commands, Windows' size estimate |
| Microsoft Store (package manifests) | Readable name, publisher, package folder; frameworks and Windows' own packages are flagged |
| winget list and winget upgrade | IDs, versions, updates |
| Steam libraries (`libraryfolders.vdf`, `appmanifest_*.acf`) | Each game's folder (`steamapps\common\<installdir>`), size on disk, build and last update. The Steam account id is not read. |
| Start menu shortcuts | The program each shortcut starts, so its folder |
| Program folders (Program Files, ProgramData, AppData, one level of Vendor\Program) | Folder names and sizes |
| Services, drivers and startup items | What runs from which folder |
| Hardware and Windows | Computer, processor, memory, graphics, disks, BIOS, Windows build |

## The list

Eight columns, so the table fits from about 1220px wide (below that, every program shows as a card with the same values).
Every cell is aligned left. At the top of the list: **Grouped / Flat list**, **Open all groups** and **Close all groups**.
A group opens and closes with its arrow (it turns when open). Locations wrap only between folders, so a folder name such
as `Chipset_Software` starts a new line instead of being split; versions wrap only after a dot.

| Column | Holds |
| --- | --- |
| Program | Name, winget ID, a three-line description and where it came from. Two programs with one name show which install each is: (Store package), (installer), x64 or the version |
| Publisher | The company (spellings merged: Adobe Inc. and Adobe Systems Incorporated are Adobe) and its page |
| Category | The kind of program, with tags: Built-in, Critical, Older release, Installed twice |
| Installed | The version on this PC |
| Latest and action | The newest version, whether this PC has it, and what you can do. A **?** opens where we looked, and a form to give a page that shows the version |
| Size and activity | The size (hover: measured, Steam manifest or Windows' estimate) and whether the folder is Active, a Remnant, Unmatched, Shared, Program data or a Windows part. A group shows its total (with + when some programs have no size) and a count per activity, leftovers first |
| Installed via and found in | How it got here (winget, Store, Steam, Creative Cloud app, installer) and every place the scan saw it |
| Location | The full folder, and how it was found |

**Groups.** Programs are grouped by company and by job, in this order:

1. **Families** (`rules/families.json`): one kind of install, such as every Visual C++ runtime or every Windows App SDK version.
2. **Brands and topics** (`rules/brands.json`): Adobe Creative Cloud (Beta apps, Creative Cloud apps, Acrobat, the app and its helpers), Canon (printing and scanning), GitHub (CLI and Desktop), NVIDIA, Intel, AMD, Realtek, Python, Sony, Proton, Microsoft (Windows security; developer tools; Visual Studio, VS Code and SDKs; winget and App Installer; Microsoft 365 and Office; OneDrive; photo and video formats; languages, speech and handwriting; Windows updates; gaming; Windows apps and helpers).
3. **Shared words**: three or more programs of one brand that share a distinctive word.
4. **Shared top folder** (`rules/folder-groups.json`): programs that live in one launcher's or vendor's folder. Everything in the Steam folder is **Steam games**; Epic, GOG, Ubisoft, EA, Riot, Battle.net and Xbox are known too.

A group needs two programs; a company with a single group shows that group's programs directly. A group's header row
shows its own value in every column: the shared publisher, the categories, update and leftover counts, the total size,
how the programs were installed, and the folder they share. Hover over anything for an explanation.

**Folders.** When an installer records a shared vendor folder (for example `C:\Program Files\Adobe`), the program's own
folder inside it is used. A folder that holds other programs (Steam's folder holds its game library) does not count their size.
A general folder (Downloads, Desktop, the user profile, a drive, Program Files itself) is never taken as a program's folder:
a portable program run from Downloads would otherwise "weigh" everything in Downloads. Windows' own size estimate is shown instead.

**One program, several entries.** The scan merges what belongs together:

- A Store package and its winget line are one program, also when the package updated while the scan ran (the newer version wins).
- A tiny Store package with a desktop program's name (Acrobat's 40 KB `AdobeAcrobatDCCoreApp`) is that program's Windows
  integration, not a second install: it is listed as evidence under the program.
- Frameworks (VCLibs, UI Xaml, .NET Native, Windows App Runtime) and Windows' own packages are **Windows parts**. Their
  publisher comes from the package id (`8wekyb3d8bbwe` is Microsoft, from `rules/publishers.json`). Their names are the
  ones Windows shows (the package `c5e2524a-…` is File Explorer), read through Windows' own package manager. Windows'
  own packages that no other group takes are one group, **Windows system packages**, and their latest version says
  **With Windows**: Windows Update keeps them current (a status filter of its own, "Windows").
- A runtime with no folder of its own (DirectX, OpenAL) puts its files in Windows' folders: it is a Windows part, not unknown.
- The same program installed twice in two ways (Telegram from the Store and with its installer) stays two rows, tagged
  **Installed twice**, with a filter in the list and in the clean-up window.

## Clean up and update

The **Clean up** tab has three tabs of its own, each a wide table that sorts by any column title. Its own toolbar
(tabs, search, filters, Select all, Select none and what is selected) stays under the page's header while you scroll:

- **Update:** programs winget can update.
- **Uninstall:** the best method is chosen for each one: winget, the Store package, the program's silent uninstaller,
  Windows Installer, the program's own uninstaller (it opens), or Steam (it asks to confirm). Quick filters: older
  releases, leftovers, installed twice, Steam games, over 1 GB. Windows parts are not listed.
- **Remove leftovers:** uninstall entries whose program is gone, orphan Steam entries, and folders no installed program
  owns, each with what it is and what removing it deletes (see "Folders that no program claims" below). Filters: safe
  to remove, caches, check first, uninstall entries. A folder is never offered when it holds or sits inside an
  installed program, when a service, driver or startup item runs from it, when the folder database marks it as
  Windows' or in use, or when it is gone already.

**Selecting** works like a file manager: click a row to select it, **Shift+click** selects every row between the last
one you clicked and this one, and **pressing the mouse button on a row and moving over others** selects them all (or
clears them all, when the first row was selected). **Select all** names what it selects ("Select all 51 caches",
following the filter and the search); **Select none** clears every choice in that tab. The keyboard works on the
check boxes (Tab, Space).

The plan bar at the bottom of the window says how many steps you chose and how much space they free, with **Restore
point first**, **Dry run**, **Reinstall when an update needs it**, **Preview script**, **Copy**, **Download .ps1** and
**Run in PowerShell** (the page lists every step in a dialog first; nothing runs until you confirm there).

How a script runs: removals first, with administrator rights after a restore point (Windows asks once, in a second
window); then the updates, as you, the way winget expects (installers that need more rights ask themselves). winget's
answers are handled: an install winget does not find by its ID is updated by the name winget lists it under; a network
problem is tried once more after 20 seconds; a new version that installs another way is uninstalled and installed again
when you ticked Reinstall, otherwise the script says exactly what to do; every other code is explained in plain words.
Folders go to the Recycle Bin, registry entries are backed up to a .reg file first, every step is logged, and the
results come back to the page.

Every step tries A, then B, then C before it gives up (learned from real runs):

| Step | A | B | C |
| --- | --- | --- | --- |
| winget update | by ID | by the listed name (0x8A150014); once more after 20 s on a network error | install fresh with `--force`; then the vendor's page from `winget show` |
| winget uninstall (also before a reinstall) | by ID | `--all-versions` (0x8A150016) | by the listed name |
| Store app | for you | for every user (`-AllUsers`, 0x80073CF1) | the copy kept for new users (provisioned) |
| Folder | Recycle Bin after `icacls` gives Administrators ownership | stop services and programs running from it, `takeown`, clear read-only, try again | delete what can be deleted, the rest at the next restart (MoveFileEx) |
| Program's uninstaller | silent / MSI / its own | remove the folder and the entry it left | Adobe: points to the Creative Cloud Cleaner Tool |

**History** (Clean up tab, bottom): every run is read back from `data/scripts/cleanup-*/` (`plan.json`, `results.json`),
with what failed, what the next run tries, and a "Still to fix" list of items whose latest run failed. The **Update** buttons in the list use the same script (updates only, no restore point).
The server builds every script from its own scan; see [SECURITY.md](SECURITY.md).

**More fallbacks.** Adobe CC apps are removed with the Creative Cloud uninstaller (`HDBox\Uninstaller.exe --sapCode=…`) when their own uninstaller leaves files. When winget fails (for example 0x800401F5), the script uses the MSI product code, then the program's own uninstall command. `icacls` and `takeown` run through `Invoke-Quiet`, so their error text cannot stop Windows PowerShell 5.1. Vendor folders under Program Files (Autodesk, AMD) are listed as leftovers when no program of that vendor is installed.

**Drivers and services** (fourth tab): update a driver (Windows Update, then the Microsoft Update Catalog website, then the vendor's winget tool, then its page), remove a third-party driver package (`pnputil`, after an export as a backup), and turn off or delete a service that runs from outside Windows (after a `.reg` backup). The Update Catalog works through a VPN that blocks the Windows Update service; the scan also uses it (read-only) to find newer drivers.

Each driver and service row says what it is and what removing it changes (`js/core/system-items.mjs`). It shows a verdict (Keep, Optional, Not needed, Check first), the program it comes with, and whether that program is installed. It also lists the facts the scan read: Windows' description, the file's description and product, maker, signer, account, dependent services, whether the device is connected, and the driver package. Sizes come from the driver store folder (`pnputil /enum-drivers`, with the largest files) or the service's folder, plus the memory it uses. Known items are in `rules/system-items.json`, matched by regex. Other items are described from the scan and looked up automatically after every scan by `scripts/research-system.mjs` (winget manifest, then Wikipedia; only product and maker names are sent), cached in `data/system-research.json`.

**Locked folders.** Before a folder is deleted again, plan B frees it. It stops services that run from the folder and turns off scheduled tasks that start a program from it. It closes programs that run from the folder or loaded one of its DLLs. It unregisters shell extensions Explorer loaded and restarts Explorer once. A step is never reported done while the folder is still there.

**Installed twice** (its own tab): one program installed twice is grouped by its base name, one row per copy. Each row shows the verdict (Keep, Remove, or Check first for versions meant side by side), the kind (Store, per user, for everyone), what uses the copy (Start menu, startup, services), your files in it, where your data lives, and the safe order of steps (`rules/twins.json`). Ticking a copy adds its uninstall; the copy to keep has no checkbox.

## Folders that no program claims

Under the programs, **Folders that may be programs or leftovers** lists every folder and uninstall entry no installed
program claims. For each one:

- **What it is**, from `rules/folders.json`: who made it, what it holds, what removing it deletes, a recommendation
  (Leftover, safe to remove · Cache, safe to clear · Check first · Keep · Windows or shared), a source link and how
  sure that is. For example `AppData\Local\Larian Studios` is Baldur's Gate 3: its saved games, mods and settings.
- **What is inside now**, read by `scripts/inspect.mjs` after every scan (or **Look inside again**): how many save
  files, mod files, logs, cache files and programs it holds, when anything in it last changed, who made the programs in
  it (the company and product names written inside each .exe), and its first files and subfolders. Read-only; the
  result (`data/folder-facts.json`) is git-ignored because file names can be personal.
- **Check first** is decided from use: a folder stays "check first" when a program of its maker is installed, it
  changed in the last 180 days, or it holds saves or mods; otherwise it is unused (for example AMD StoreMI or Autodesk
  parts with nothing installed) and listed as a leftover, which says so.
- Folders removed since the scan move to their own table, **Gone since the scan**, with why: the clean-up run that
  removed it and when (from the history), or "removed another way".

## Latest versions

Windows' own packages are updated by Windows Update and Store apps by the Store. For everything else, sources are
tried in order, and the trail is kept: winget upgrade, your saved source, winget's public catalogue
(`scripts/catalogue.mjs`), then `rules/latest-versions.json` (vendor pages with the page and date). A version is shown
only when a source gave one; otherwise the answer is **?**.

## Datasets (rules/)

| File | Holds |
| --- | --- |
| `categories.json` | Category keywords and publisher rules |
| `families.json` | Families (one kind of install), the reason they are needed, and older-release rules |
| `brands.json` | Companies, their topics, the reason each topic belongs together, and how they install |
| `folder-groups.json` | Launcher and vendor folders (Steam, Epic, GOG, ...) |
| `publishers.json` | Publisher aliases, name-prefix fallbacks, exact entries with sources, and Store package publisher ids |
| `curated.json` | Readable names for package IDs (Microsoft.ScreenSketch is Snipping Tool), publishers, pages and descriptions, each with its source |
| `expected-sizes.json` | Typical installed sizes with sources and a confidence level |
| `latest-versions.json` | Latest versions read from vendor pages, with the page and the date checked |
| `folders.json` | What each folder no program claims is, what removing it deletes, the advice, the source and its confidence |

Every value carries its source and check date. A value without a verified source is left empty or marked low
confidence, so it never drives a decision.

## Profiles, history and comparison

- Each scan is saved as a profile in `data/profiles/`; a rescan replaces it, so removed programs do not stay.
- Each scan is also kept in `data/scans/<profile>/<YYYY.MM.DD.HH.MM.SS>/scan.json`.
- **Profiles** shows "Is this PC set up smartly?": BIOS age, memory speed against what the sticks are made for (XMP/EXPO
  off shows as Fix), one stick (single channel), graphics, network, chipset and sound driver ages, each drive's file
  system, SSD or HDD, when Windows last optimised it and whether the weekly task is on, free space; then the hardware
  cards, a bar per drive of what takes the space (programs, caches, leftovers, check first, other, free), device
  drivers, services with version and install date, and what starts with Windows with **Turn off / Turn on** (a one-step
  script that flips Task Manager's switch; reversible). Fragmentation itself needs administrator rights: Optimize
  Drives (dfrgui) shows it.
- **Drivers and BIOS** (`rules/drivers.json`, `js/core/drivers.mjs`), the same steps for any PC:
  1. the scan asks Windows Update (read-only) which newer drivers it offers; an offer gets an **Install** button;
  2. the driver's vendor rule (matched by provider, class and device name) gives the newest release with its source,
     compared with the vendor's package in the program list (Intel Network Connections 30.5 against 31.3) or the
     driver's own version (NVIDIA 32.0.16.2124 is release 621.24);
  3. a driver that comes with a program (G HUB, Voicemeeter) follows that program's update status;
  4. the vendor's tool on winget (Intel Driver & Support Assistant, Logitech G HUB) gets a **Get …** button;
  5. otherwise the vendor's download page, the motherboard maker's driver page (onboard Realtek and the like), or a
     search for the device, with the exact steps.
  Buttons open a one-step script in a PowerShell window (Windows Update: A online, B restart the service and ask
  again, C what to allow in a firewall). The **BIOS and memory settings** panel compares the BIOS with the newest one
  for the board, links the support page, and says how to enter the BIOS, flash it (EZ Flash, M-Flash, Q-Flash,
  Instant Flash, or the PC maker's update tool) and where the memory profile is (D.O.C.P./EXPO/XMP). A BIOS is never
  flashed by a script.
- Compare shows programs missing on one PC, different versions, and updates needed on either.
- Export the list as CSV (Excel), JSON, Word or Print/PDF, with the rows as shown.

## Files

```
app-inventory/
├── Start App Inventory.cmd       Launcher: the server in its own window, restarted after a crash, page opened
├── index.html                    Page shell
├── server.mjs                    Entry point: allowlisted static files and the API (127.0.0.1 only), crash logging
├── server/                       config, http, access (keys, hosted mode), routes, store, scan, jobs, progress, kits (scripts that report back), cleanup, script (the clean-up script), verify, history, datasets, log
├── powershell/                   The clean-up script's functions as plain PowerShell 5.1: progress, winget, files, drivers-services, uninstall
├── collector/Collect-Inventory.ps1   Read-only Windows scan with progress (JSON, schema 2)
├── js/
│   ├── model.mjs                 Public entry point for the pure logic
│   ├── core/                     names, publishers, activity, location, latest, grouping, build, tree, cleanup (planner), outcomes, history, twins, system-items, drivers, health, folders, compare
│   ├── export.mjs                CSV, JSON, Word and print output
│   ├── app.mjs                   Page state and wiring
│   └── ui/                       cells, columns, latest, filters, cleanup, picks (row selection), system-actions, history, details, views, actions, api, dom
├── css/app.css                   App layout (the shared look comes from ../../shared)
├── rules/                        Datasets
├── scripts/                      lookup, enrich, catalogue, steam, inspect, research-system (each with progress and a log)
├── data/                         Profiles, scans, scripts, logs and caches (personal parts git-ignored)
└── tests/                        rules, model, build, cases, cleanup, details, ui, progress, collector, health, drivers, twins, system-items, outcomes, powershell (runs the library for real on temp folders)
```

**Repositories.** This app, `../../shared` (the common look and helpers every app uses) and each other app are their own
local git repository (no remote yet). An app uses the shared files through `/shared/...` paths that its server serves
from `../../shared`; give each repository its own remote when it is published.

**The clean-up script** is made by `server/script.mjs`: the steps come from the planner (`js/core/cleanup.mjs`), and
the functions they call are the files in `powershell/`, pasted in. Edit those as normal PowerShell; `npm test` parses
them in Windows PowerShell 5.1 and runs them on throw-away folders in %TEMP% (a folder held by a running program is
freed and deleted, quiet commands return their exit code, failures get the right outcome code).

**Outcome codes.** Every step's result carries a code (done, dry, locked, restart, network, admin, reinstall, versions,
other-user, uninstaller, running, not-found, disk-full, other) from one table, `js/core/outcomes.mjs`, which the script
and the history both use. The history shows the code and gives advice by it.

**Verify** (Clean-up history, first row of each run): checks now, read-only and in a few seconds, whether each step
really worked: the folder, program, entry, service or driver is gone, or the startup item or service is switched off.
Updates say "Rescan to check".

**Installed twice: Keep this copy, remove the other.** Shows the safe order (open the copy you keep and check it, the
program's own advice, copy out your files), asks you to tick that you checked, then adds the uninstall of the other
copies to the plan. Nothing runs until Run.

## Limits

- Expected sizes cover three programs; others are judged by their folder alone.
- Many programs still have no latest version (shown as ?). Save a page with the ? to fill them in.
- Scheduled tasks are not scanned yet.

## Licence, security, contributing

Attribution License ([LICENSE](LICENSE)). Security notes in [SECURITY.md](SECURITY.md). How to help in [CONTRIBUTING.md](CONTRIBUTING.md).
