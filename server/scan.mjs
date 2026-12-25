// Runs the Windows collector in its own visible PowerShell window (progress bar, a line per step with the percentage)
// and reads back the scan it writes to a temp file. The window's output is also kept in data/logs/<stamp>-scan.log.
import { spawn } from "node:child_process";
import { openWindow } from "../../../shared/node/window.mjs";
import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COLLECTOR, SCAN_TIMEOUT_MS } from "./config.mjs";
import { LOG_DIR, log } from "./log.mjs";
import { stampOf } from "./store.mjs";
import { startJob, endJob } from "./progress.mjs";
import { safeName } from "../js/core/names.mjs";

export function runCollector(name, computer = process.env.COMPUTERNAME) {
  // Both go through cmd /c start as arguments, so only harmless characters are passed on.
  const profileName = safeName(name, "Desktop"), machine = safeName(computer, "PC");
  return new Promise((ok, fail) => {
    if (process.platform !== "win32") return fail(Object.assign(new Error("Scanning works on Windows only. Import a profile JSON instead."), { status: 400 }));
    const outFile = join(tmpdir(), `app-inventory-${process.pid}-${Date.now()}.json`);
    const logFile = join(LOG_DIR, `${stampOf()}-scan.log`);
    const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", COLLECTOR, "-Machine", machine, "-ProfileName", profileName, "-OutFile", outFile, "-LogFile", logFile];
    // Its own titled console window (start /wait), so its progress is not mixed into the server's window.
    const ps = openWindow(`App Inventory scan: ${profileName}`, "powershell.exe", args, { wait: true });
    const started = Date.now();
    // The page's progress panel reads the same log the window writes (server/progress.mjs).
    const job = startJob("scan", `Scanning this PC (${profileName})`, {
      logFile, name: profileName, doneTitle: `Scanned this PC (${profileName})`, failedTitle: `The scan of ${profileName} stopped`,
    });
    log(`scan started for profile "${profileName}" in its own window. Log: ${logFile}`, "job");
    // The whole tree: killing only cmd.exe would leave the scan window running.
    const timer = setTimeout(() => { spawn("taskkill", ["/T", "/F", "/PID", String(ps.pid)], { windowsHide: true, stdio: "ignore" }).on("error", () => ps.kill()); log("scan timed out", "error"); endJob(job, false, "The scan took too long and was stopped."); fail(new Error("Scan timed out")); }, SCAN_TIMEOUT_MS);
    ps.on("error", (e) => { clearTimeout(timer); log(`scan could not start: ${e.message}`, "error"); endJob(job, false, `The scan window could not open: ${e.message}`); fail(e); });
    ps.on("close", async (code) => {
      clearTimeout(timer);
      try {
        if (code !== 0) throw new Error(`Collector exited with code ${code}`);
        const text = (await readFile(outFile, "utf8")).replace(/^﻿/, "");
        const scan = JSON.parse(text);
        log(`scan finished in ${Math.round((Date.now() - started) / 1000)} s: ${scan.registry?.length || 0} registry programs, ${scan.store?.length || 0} Store packages`, "ok");
        endJob(job, true, `Found ${scan.registry?.length || 0} installed programs and ${scan.store?.length || 0} Store packages.`);
        ok(scan);
      } catch (err) {
        log(`scan failed: ${err.message}. See ${logFile}`, "error");
        endJob(job, false, `The scan did not finish (${err.message}). The log is in data/logs.`);
        fail(new Error(`The scan did not finish. See ${logFile}`));
      } finally {
        await unlink(outFile).catch(() => {});
      }
    });
  });
}
