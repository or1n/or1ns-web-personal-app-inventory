// The Compare and Profiles views.
import { esc, badge, button, dataView, mountDataView, fmt } from "/shared/js/kit.mjs";
import { CHEV } from "/shared/js/ui.mjs";

/** The list of saved profiles, with the actions for each one. */
export function renderProfiles(host, profiles) {
  mountDataView(host, dataView({
    columns: [
      { key: "m", label: "Profile", cls: "clip", width: "16%", cell: (p) => `<strong>${esc(p.machine)}</strong>` },
      { key: "c", label: "Computer", cls: "clip", width: "12%", cell: (p) => esc(p.computerName || "—") },
      { key: "s", label: "Scanned", cls: "clip", width: "15%", cell: (p) => esc(new Date(p.scannedAt).toLocaleString()) },
      { key: "o", label: "Windows", cls: "clip", width: "20%", cell: (p) => esc(p.os || "—") },
      { key: "h", label: "Processor and memory", cls: "clip", width: "18%", cell: (p) => esc(`${p.cpu || "—"}${p.ramGB ? ` · ${p.ramGB} GB` : ""}`) },
      { key: "r", label: "Programs (registry / store / winget)", cls: "num", width: "11%", cell: (p) => `${fmt(p.counts.registry, 0)} / ${fmt(p.counts.store, 0)} / ${fmt(p.counts.winget, 0)}` },
      { key: "x", label: "Actions", width: "8%", cell: (p) => `${button("Open", { size: "sm", attrs: `data-open="${esc(p.id)}" title="Show this profile's programs"` })} ${button("Delete", { variant: "danger", size: "sm", attrs: `data-del="${esc(p.id)}" title="Delete this profile (asks first; its scan history is kept)"` })}` },
    ],
    rows: profiles,
    rowKey: (p) => p.id,
    cardTitle: (p) => `<strong class="clip">${esc(p.machine)}</strong>`,
    cardMeta: [
      { label: "Computer", cell: (p) => esc(p.computerName || "—") },
      { label: "Scanned", cell: (p) => esc(new Date(p.scannedAt).toLocaleString()) },
      { label: "Windows", cell: (p) => esc(p.os || "—") },
      { label: "Processor and memory", cell: (p) => esc(`${p.cpu || "—"}${p.ramGB ? ` · ${p.ramGB} GB` : ""}`) },
    ],
    cardFoot: (p) => `${button("Open", { size: "sm", attrs: `data-open="${esc(p.id)}" title="Show this profile's programs"` })} ${button("Delete", { variant: "danger", size: "sm", attrs: `data-del="${esc(p.id)}" title="Delete this profile (asks first; its scan history is kept)"` })}`,
    empty: "No profiles yet. Scan this PC to create one.",
  }));
}

/** The comparison of two profiles: the summary chips and one table per kind of difference. */
export function renderCompare(summaryHost, bodyHost, c) {
  const s = c.summary;
  summaryHost.innerHTML = [
    `<span class="chip">${esc(s.a)} programs <strong>${s.countA}</strong></span>`,
    `<span class="chip">${esc(s.b)} programs <strong>${s.countB}</strong></span>`,
    `<span class="chip">Missing on ${esc(s.b)} <strong>${s.missingOnB}</strong></span>`,
    `<span class="chip">Missing on ${esc(s.a)} <strong>${s.missingOnA}</strong></span>`,
    `<span class="chip chip--warn">Different versions <strong>${s.differentVersions}</strong></span>`,
    `<span class="chip chip--good">Same <strong>${s.same}</strong></span>`,
  ].join("");
  const section = (title, rows, columns) => {
    const view = dataView({ columns, rows, rowKey: (r) => r.key, cardTitle: (r) => `<strong class="clip">${esc(r.name)}</strong>`, cardMeta: [], empty: "None." });
    return `<details class="tile-surface panel"${rows.length ? " open" : ""}><summary class="tile__head panel__head" title="Open or close this list">${CHEV}<div class="panel__title"><h2 class="tile__title">${title} <span class="panel__count">${rows.length}</span></h2></div></summary><div class="tile__body data-host"><div class="data-table">${view.table}</div><div class="data-cards">${view.cards}</div></div></details>`;
  };
  const basic = [{ key: "name", label: "Program", cell: (r) => esc(r.name) }, { key: "v", label: "Version", cell: (r) => esc(r.version || "—") }, { key: "cat", label: "Category", cell: (r) => esc(r.category) }];
  const upd = [{ key: "name", label: "Program", cell: (r) => esc(r.name) }, { key: "i", label: "Installed", cell: (r) => esc(r.version || "—") }, { key: "l", label: "Latest", cell: (r) => esc(r.latest) }];
  bodyHost.innerHTML = [
    section(`Only on ${esc(s.a)}`, c.onlyA, basic),
    section(`Only on ${esc(s.b)}`, c.onlyB, basic),
    section("Different versions", c.versionDiff, [
      { key: "name", label: "Program", cell: (r) => esc(r.name) },
      { key: "a", label: esc(s.a), cell: (r) => `${esc(r.a || "—")}${r.newer === "a" ? ` ${badge("newer", "good")}` : ""}` },
      { key: "b", label: esc(s.b), cell: (r) => `${esc(r.b || "—")}${r.newer === "b" ? ` ${badge("newer", "good")}` : ""}` },
    ]),
    section(`Updates needed on ${esc(s.a)}`, c.outdatedA, upd),
    section(`Updates needed on ${esc(s.b)}`, c.outdatedB, upd),
  ].join("");
}
