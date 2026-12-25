# Security

## Scope

App Inventory runs on your own Windows PC. It reads installed-software data, keeps it on this PC, and changes the PC
only when you choose a step and confirm it.

## What the server does

- Listens on 127.0.0.1 only, so other devices on your network cannot reach it.
- Answers only to the host names of this PC (blocks DNS rebinding). Requests that change something must come from the
  app's own page: the same origin and the app's own request header (`X-App-Inventory`), so another website open in
  your browser cannot use the API.
- Serves only an allowlist of files (`index.html`, `css/`, `js/`, `rules/`, `shared/design`, `shared/js`, `shared/vendor/lit-html`, `shared/apps.json`). Profiles,
  scans, scripts, server code and `shared/node` are never served as files. An address with `..` (also encoded, as
  `%2e%2e`), a backslash or a null character is refused before any file is looked up.
- Runs one scan at a time; a second request while a scan window is open gets a clear "already running" answer.
- Sends a strict content policy (scripts only from this server, no framing), `nosniff`, and no-store caching.
- Scans run read-only PowerShell and winget queries in a visible window.
- Updates run `winget upgrade` for one package ID at a time. IDs must match a strict pattern, and each run needs your confirmation.
- Text you save (descriptions, latest-version sources) is length-limited, web addresses must be http or https, and all
  output is escaped before it goes into the page. Files are written atomically.

## Clean-up scripts

- The page sends only which programs and actions you chose. The server rebuilds the plan from its own copy of the
  scan and the rules (`js/core/cleanup.mjs`); a choice the planner does not allow is refused with a reason.
- Windows parts are never offered for removal. Folders are offered only inside Program Files, ProgramData and AppData,
  never a top folder, never Windows' own folders or shared runtimes, never a folder that holds or sits inside an
  installed program, and never one a Windows service, driver or startup item runs from.
- Every value in a script is single-quoted, so no name or path can run as a command. The script is checked by
  PowerShell's own parser in the tests.
- Each script tries a restore point first, moves folders to the Recycle Bin (Windows asks before deleting one that is
  too big for it), exports a registry entry to a .reg file before removing it, logs every step, and supports `-DryRun`.
- Running a script opens it in a visible PowerShell window; Windows asks for administrator rights (UAC) for the steps that need them.

## What is sent to the internet

Only the lookup scripts contact the internet:

- `scripts/lookup.mjs`, `scripts/catalogue.mjs`, `scripts/enrich.mjs`: winget's public source, Wikipedia and publisher websites, with program names only.
- `scripts/steam.mjs`: Steam's public store API, with each game's app id only.

They send no personal data, no scan contents and no Steam account details (the scan does not read the account id).
Requests carry a generic client name (`AppInventory/0.1; local inventory tool`), nothing about you or this PC.
A web address read from a winget manifest or Wikipedia is fetched only when it is a public http or https site. Every
address its name resolves to must be public (loopback, private, link-local, unique-local and IPv4-mapped IPv6 are
refused), the check is part of the connection itself, and every redirect is checked the same way
(`scripts/public-get.mjs`).

## Reporting a problem

Open an issue on GitHub, or contact the maintainer through github.com/or1n. Do not post scan files, profiles or scripts publicly.
