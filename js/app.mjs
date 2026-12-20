// App Inventory: the browser side, wired together. Data and logic live in js/core, drawing in js/ui and the shared
// layer. State and tree: app-state.mjs; drawing: app-render.mjs; actions and jobs: app-actions.mjs; events: app-events.mjs.
import { startLoad } from "/shared/js/loader.mjs";
import { api } from "./ui/api.mjs";
import { bindEvents } from "./app-events.mjs";
import { loadProfiles, loadReference, openProfile, state } from "./app-state.mjs";
import { render, renderFilterControls, updatePlanPanel } from "./app-render.mjs";
import { applyMode, pollJobs } from "./app-actions.mjs";

bindEvents();
// ---- Start ---------------------------------------------------------------------------------
renderFilterControls();
updatePlanPanel();
applyMode(await api("/api/health", { quiet: true }).catch(() => null));
pollJobs();
const bootLoad = startLoad({ label: "App Inventory" }); bootLoad.step("Reading the reference lists", 0, 3, "Server: reference data");
try {
  await loadReference(); bootLoad.step("Reading your saved scans", 1, 3, "Server: saved profiles");
  await loadProfiles(); bootLoad.step("Opening the newest scan", 2, 3);
  if (state.profiles.length) await openProfile(state.profiles[0].id);
  else render();
  bootLoad.done();
} catch (e) { bootLoad.fail(e); throw e; }
