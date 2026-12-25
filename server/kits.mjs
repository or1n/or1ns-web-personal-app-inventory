// Scripts that run on a PC and talk back to this server with a one-time code. Hosted on a domain, the server cannot
// run anything on your PC, so:
//   - Scan: the page gives a one-line command (or a .ps1 to download). It runs App Inventory's read-only collector on
//     the PC, sends its progress lines while it runs, and uploads the scan when done. The page follows it live.
//   - Updates and clean-ups: the page downloads the same script the local app runs; it reports each step and the
//     results, so the page shows them as if it had run them itself.
// A code works for one scan or one script, for two hours. Nothing else can be sent with it.
import { readFile } from "node:fs/promises";
import { COLLECTOR, PUBLIC_URL } from "./config.mjs";
import { newToken } from "./access.mjs";
import { startJob, endJob, updateJob, getJob } from "./progress.mjs";
import { saveScan } from "./store.mjs";
import { planFor } from "./cleanup.mjs";
import { safeName } from "../js/core/names.mjs";
import { scriptFor } from "./script.mjs";
import { psq } from "../js/core/cleanup.mjs";
import { log } from "./log.mjs";

const LIFETIME_MS = 2 * 60 * 60 * 1000;
const tokens = new Map(); // code -> { kind, job, name, expires, used }
const fail = (status, message) => Object.assign(new Error(message), { status });

/** The base address scripts call back to: the public address, or this server's own address on this PC. */
function baseUrl(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  // In the Personal suite the app sits under /app-inventory, which the page that asks (the Referer) shows.
  const mount = String(req.headers.referer || "").includes("/app-inventory/") ? "/app-inventory" : "";
  return `http://${String(req.headers.host || "localhost")}${mount}`;
}

function take(code, kind) {
  const t = tokens.get(code);
  if (!t || t.kind !== kind) throw fail(404, "This code is not known. Make a new one in App Inventory.");
  if (Date.now() > t.expires) { tokens.delete(code); endJob(t.job, false, "The code expired before the script finished. Make a new one."); throw fail(410, "This code has expired. Make a new one in App Inventory."); }
  return t;
}

// Codes that were never used end with a clear message, not a job that waits forever.
setInterval(() => {
  for (const [code, t] of tokens) if (Date.now() > t.expires) { tokens.delete(code); endJob(t.job, false, "The code expired before the script ran. Make a new one."); }
}, 60000).unref();

/** Makes a scan code. Returns what the page shows: the one-line command and the script's address. */
export function createScanKit(req, name) {
  const code = newToken();
  const profile = safeName(name, "PC");
  const job = startJob("scan", `Waiting for the scan of ${profile}`, {
    remote: true, lines: [], name: profile, detail: "Run the command on that PC (in PowerShell); the progress shows here.",
    doneTitle: `Scanned ${profile}`, failedTitle: `The scan of ${profile} did not arrive`,
  });
  tokens.set(code, { kind: "scan", job, name: profile, expires: Date.now() + LIFETIME_MS });
  const url = `${baseUrl(req)}/api/kit/${code}`;
  log(`scan code made for "${profile}" (valid two hours)`, "job");
  return { code, url, command: `irm ${url} | iex`, expires: new Date(Date.now() + LIFETIME_MS).toISOString(), job };
}

/** The scan script for a code: the collector itself (base64), run read-only, with progress and the upload. */
export async function scanKitScript(req, code) {
  const t = take(code, "scan");
  const collector = await readFile(COLLECTOR);
  const base = baseUrl(req);
  return `# App Inventory: read-only scan of this PC for ${t.name}, sent to ${base}
# Made ${new Date().toISOString()}. The code below works once, for two hours. Nothing on this PC is changed.
& {
$ErrorActionPreference = 'Stop'
$base = ${psq(base)}
$code = ${psq(code)}
$name = ${psq(t.name)}
$headers = @{ 'X-App-Inventory' = '1' }
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
$tmp = Join-Path $env:TEMP ('app-inventory-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp | Out-Null
$collector = Join-Path $tmp 'Collect-Inventory.ps1'
$out = Join-Path $tmp 'scan.json'
$logFile = Join-Path $tmp 'scan.log'
[IO.File]::WriteAllBytes($collector, [Convert]::FromBase64String('${collector.toString("base64")}'))
function Send-Lines([string[]]$Lines) {
  try { Invoke-RestMethod -Method Post -Uri "$base/api/upload/$code/progress" -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes((@{ lines = @($Lines) } | ConvertTo-Json -Compress))) | Out-Null } catch { }
}
Write-Host ''
Write-Host "  App Inventory scan of this PC for '$name' (read-only). The web page shows the progress too." -ForegroundColor Cyan
Send-Lines @('[00:00:00] Scan script started on ' + $env:COMPUTERNAME)
$collectorArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $collector + '"'), '-Machine', $env:COMPUTERNAME, '-ProfileName', ('"' + $name + '"'), '-OutFile', ('"' + $out + '"'), '-LogFile', ('"' + $logFile + '"'))
$p = Start-Process -FilePath powershell.exe -ArgumentList $collectorArgs -NoNewWindow -PassThru
while (-not $p.HasExited) {
  Start-Sleep -Seconds 3
  if (Test-Path -LiteralPath $logFile) { Send-Lines @(Get-Content -LiteralPath $logFile -Tail 40 -ErrorAction SilentlyContinue) }
}
if (-not (Test-Path -LiteralPath $out)) {
  Send-Lines @('[00:00:00] SCAN FAILED: the collector stopped without a result (exit code ' + $p.ExitCode + ').')
  Write-Host "The scan did not finish. Its log: $logFile" -ForegroundColor Red
  return
}
Write-Host "Sending the scan to $base ..." -ForegroundColor Cyan
$json = [IO.File]::ReadAllText($out)
Invoke-RestMethod -Method Post -Uri "$base/api/upload/$code" -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) | Out-Null
Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
Write-Host 'Done: the scan is in App Inventory now. You can close this window.' -ForegroundColor Green
}
`;
}

/** Progress lines from a scan script. */
export function scanKitProgress(code, lines) {
  const t = take(code, "scan");
  if (t.used) throw fail(409, "This scan was already sent.");
  const list = (Array.isArray(lines) ? lines : []).map((l) => String(l).slice(0, 400)).slice(-60);
  if (list.some((l) => /SCAN FAILED/.test(l))) { endJob(t.job, false, list.find((l) => /SCAN FAILED/.test(l)).replace(/^.*SCAN FAILED:\s*/, "")); return; }
  updateJob(t.job, { lines: list, title: `Scanning ${t.name}` });
}

/** The uploaded scan: saved as a profile, and the code is used up. */
export async function scanKitUpload(code, scan) {
  const t = take(code, "scan");
  if (t.used) throw fail(409, "This scan was already sent.");
  if (!scan || !Array.isArray(scan.registry) || !scan.machine) throw fail(400, "Not an inventory scan.");
  scan.machine = t.name;
  const id = await saveScan(scan);
  t.used = true;
  tokens.delete(code);
  endJob(t.job, true, `Found ${scan.registry.length} installed programs and ${scan.store?.length || 0} Store packages.`);
  updateJob(t.job, { profileId: id });
  log(`scan of "${t.name}" received from its PC and saved`, "ok");
  return { id, machine: scan.machine };
}

/** Makes a clean-up or update script that reports back with a code. opts: { dryRun, noRestorePoint, allowReinstall }. */
export async function createCleanupKit(req, profileId, items, opts = {}) {
  const { plan, scan } = await planFor(profileId, items);
  if (!plan.steps.length) throw fail(400, "Nothing to run: none of the choices is allowed.");
  const code = newToken();
  const updatesOnly = plan.steps.every((s) => s.action === "update");
  const what = updatesOnly ? (plan.steps.length === 1 ? plan.steps[0].name : `${plan.steps.length} programs`) : `${plan.steps.length} step(s)`;
  const job = startJob("cleanup", updatesOnly ? `Waiting for the update of ${what}` : `Waiting for the clean-up (${what})`, {
    remote: true, lines: [], detail: "Run the downloaded script on the PC (right-click it, Run with PowerShell); the progress shows here.",
    runTitle: updatesOnly ? `Updating ${what} with winget` : `Clean-up running: ${what}`,
    doneTitle: updatesOnly ? `Update of ${what} finished` : `Clean-up finished: ${what}`, failedTitle: updatesOnly ? `Update of ${what}: some steps failed` : "Clean-up: some steps failed",
  });
  tokens.set(code, { kind: "report", job, expires: Date.now() + LIFETIME_MS });
  const script = scriptFor(plan, {
    profile: scan.machine, computer: scan.computerName, scannedAt: scan.scannedAt,
    report: `${baseUrl(req)}/api/report/${code}`, defaults: opts,
  });
  return { script, steps: plan.steps.length, rejected: plan.rejected, code, job, updatesOnly };
}

/** A report from a running script: progress lines, then the results. */
export function cleanupReport(code, body) {
  const t = take(code, "report");
  const j = getJob(t.job);
  if (!j) throw fail(410, "This run has ended. Make a new script in App Inventory.");
  if (Array.isArray(body?.lines)) updateJob(j.id, { lines: [...(j.lines || []), ...body.lines.map((l) => String(l).slice(0, 400))].slice(-80), started: true, ...(j.started ? {} : { title: j.runTitle || j.title }) });
  // The live status (every two seconds): numbers and short texts only.
  if (body?.status && typeof body.status === "object") {
    const s = body.status;
    const txt = (v) => String(v ?? "").slice(0, 200);
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
    updateJob(j.id, { started: true, status: {
      task: num(s.task), tasks: num(s.tasks), tasksLeft: num(s.tasksLeft), name: txt(s.name), phase: txt(s.phase), detail: txt(s.detail), speed: txt(s.speed),
      taskPct: num(s.taskPct), taskPctKnown: !!s.taskPctKnown, taskLeftS: num(s.taskLeftS), overallPct: num(s.overallPct), overallLeftS: num(s.overallLeftS), at: new Date().toISOString(),
    } });
  }
  if (Array.isArray(body?.results)) {
    updateJob(j.id, { results: body.results.slice(0, 300).map((r) => ({ step: String(r.Step ?? r.step ?? "").slice(0, 200), result: String(r.Result ?? r.result ?? "").slice(0, 600) })) });
    // The script's last lines come right after its results: the code stays valid for one more minute.
    t.expires = Math.min(t.expires, Date.now() + 60000);
  }
}
