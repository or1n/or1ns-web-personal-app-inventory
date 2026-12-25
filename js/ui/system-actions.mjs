import { t as tl } from "../i18n.mjs";
// Actions on drivers and startup items from the Profiles view: each opens a one-purpose script in a visible
// PowerShell window; hosted on a server, the script is downloaded to run on the PC instead.
// deps: { state, post, ask, withBusy, notify, pollJobsSoon, rescan, downloadScript }.
export function systemActions({ state, post, ask, withBusy, notify, pollJobsSoon, rescan, downloadScript }) {
  const ctx = { rescan };
  /** Runs the chosen steps here, or (hosted) downloads them; says which. */
  async function open(items, opts, message) {
    if (state.mode === "hosted") {
      await downloadScript(items, { ...opts, name: "cleanup" });
      notify("Downloaded the script. Run it on the PC with a right-click, Run with PowerShell.", "good");
      return;
    }
    await post("/api/cleanup/run", { profile: state.currentId, items, ...opts });
    pollJobsSoon();
    notify(message, "good", { action: { label: tl("rescanNow"), run: () => ctx.rescan() } });
  }
  /** Installs a driver update (Windows Update, or a vendor's tool with winget) in a visible PowerShell window. */
  async function updateDriver(btn) {
    const name = btn.dataset.driverName;
    const wu = btn.dataset.driverKey.startsWith("driver:wu:");
    const ok = await ask({ title: `Update ${name}?`, text: wu ? "Windows Update downloads and installs it, with administrator rights (Windows asks once). A restart may be needed." : `winget installs or updates ${name} (administrator rights; Windows asks once). Open it afterwards: it finds and installs the drivers it covers.`, ok: tl("openTheScript") });
    if (!ok) return;
    await withBusy(btn, "Opening…", async () => {
      await open([{ key: btn.dataset.driverKey, action: "driver" }], { noRestorePoint: false }, `Opened in a PowerShell window: ${name}. Rescan afterwards to see the new version.`);
    }).catch((e) => notify(`Could not start it: ${e.message}`, "bad"));
  }
  
  /** Turns a startup item off or on: a one-step script in a visible PowerShell window (Task Manager's switch). */
  async function switchStartup(btn) {
    const off = btn.dataset.startupAction === "startup-off";
    const name = btn.dataset.startupName;
    const ok = await ask({ title: `${off ? "Turn off" : "Turn on"} ${name} at startup?`, text: off ? `${name} stays installed, but no longer starts when you sign in. You can turn it on again here or in Task Manager > Startup apps.` : `${name} starts again when you sign in.`, ok: off ? "Turn off" : "Turn on" });
    if (!ok) return;
    await withBusy(btn, off ? "Turning off…" : "Turning on…", async () => {
      await open([{ key: btn.dataset.startupKey, action: btn.dataset.startupAction }], { noRestorePoint: true }, `Opened in a PowerShell window: ${off ? "turning off" : "turning on"} ${name}. Rescan to see it here.`);
    }).catch((e) => notify(`Could not ${off ? "turn off" : "turn on"} ${name}: ${e.message}`, "bad"));
  }
  
  /** One script that looks for and installs the newest version of every driver (restore point first). */
  async function updateAllDrivers(btn) {
    const infs = btn.dataset.driversAll.split(",").filter(Boolean);
    const ok = await ask({ title: `Find and install the newest drivers (${infs.length})?`, text: tl("aPowershellWindowOpensWith"), ok: tl("openTheScript") });
    if (!ok) return;
    await withBusy(btn, "Opening…", async () => {
      await open(infs.map((inf) => ({ key: `driver:best:${inf}`, action: "driver" })), {}, `Opened in a PowerShell window: checking ${infs.length} drivers. Rescan afterwards to see the new versions.`);
    }).catch((e) => notify(`Could not start it: ${e.message}`, "bad"));
  }
  return { updateDriver, switchStartup, updateAllDrivers };
}
