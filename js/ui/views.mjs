// The Compare and Profiles views.
import { fmt } from "/shared/js/kit.mjs";
import { html, nothing, fresh } from "/shared/js/view.mjs";
import { badge, button, dataView, mountDataView, CHEV } from "./parts.mjs";
import { t as tl, locale } from "../i18n.mjs";

/** The list of saved profiles, with the actions for each one. */
export function renderProfiles(host, profiles) {
  mountDataView(host, dataView({
    columns: [
      { key: "m", label: tl("profile"), cls: "clip", width: "16%", cell: (p) => html`<strong>${p.machine}</strong>` },
      { key: "c", label: tl("computer"), cls: "clip", width: "12%", cell: (p) => (p.computerName || "—") },
      { key: "s", label: tl("scanned"), cls: "clip", width: "15%", cell: (p) => (new Date(p.scannedAt).toLocaleString(locale())) },
      { key: "o", label: tl("windows"), cls: "clip", width: "20%", cell: (p) => (p.os || "—") },
      { key: "h", label: tl("processorAndMemory"), cls: "clip", width: "18%", cell: (p) => (`${p.cpu || "—"}${p.ramGB ? ` · ${p.ramGB} GB` : ""}`) },
      { key: "r", label: tl("programsRegistryStoreWinget"), cls: "num", width: "11%", cell: (p) => `${fmt(p.counts.registry, 0)} / ${fmt(p.counts.store, 0)} / ${fmt(p.counts.winget, 0)}` },
      { key: "x", label: tl("actions"), width: "8%", cell: (p) => html`${button("Open", { size: "sm", at: { "data-open": p.id, title: tl("showThisProfileSPrograms") } })} ${button("Delete", { variant: "danger", size: "sm", at: { "data-del": p.id, title: tl("deleteThisProfileAsksFirst") } })}` },
    ],
    rows: profiles,
    rowKey: (p) => p.id,
    cardTitle: (p) => html`<strong class="clip">${p.machine}</strong>`,
    cardMeta: [
      { label: tl("computer"), cell: (p) => (p.computerName || "—") },
      { label: tl("scanned"), cell: (p) => (new Date(p.scannedAt).toLocaleString(locale())) },
      { label: tl("windows"), cell: (p) => (p.os || "—") },
      { label: tl("processorAndMemory"), cell: (p) => (`${p.cpu || "—"}${p.ramGB ? ` · ${p.ramGB} GB` : ""}`) },
    ],
    cardFoot: (p) => html`${button("Open", { size: "sm", at: { "data-open": p.id, title: tl("showThisProfileSPrograms") } })} ${button("Delete", { variant: "danger", size: "sm", at: { "data-del": p.id, title: tl("deleteThisProfileAsksFirst") } })}`,
    empty: "No profiles yet. Scan this PC to create one.",
  }));
}

/** The comparison of two profiles: the summary chips and one table per kind of difference. */
export function renderCompare(summaryHost, bodyHost, c) {
  const s = c.summary;
  fresh([
    html`<span class="chip">${s.a} ${tl("programs2")} <strong>${s.countA}</strong></span>`,
    html`<span class="chip">${s.b} ${tl("programs2")} <strong>${s.countB}</strong></span>`,
    html`<span class="chip">${tl("missingOn")} ${s.b} <strong>${s.missingOnB}</strong></span>`,
    html`<span class="chip">${tl("missingOn")} ${s.a} <strong>${s.missingOnA}</strong></span>`,
    html`<span class="chip chip--warn">${tl("differentVersions")} <strong>${s.differentVersions}</strong></span>`,
    html`<span class="chip chip--good">${tl("same")} <strong>${s.same}</strong></span>`,
  ], summaryHost);
  const section = (title, rows, columns) => {
    const view = dataView({ columns, rows, rowKey: (r) => r.key, cardTitle: (r) => html`<strong class="clip">${r.name}</strong>`, cardMeta: [], empty: "None." });
    return html`<details class="tile-surface panel no-collapse" ?open=${rows.length}><summary class="tile__head panel__head" title="${tl("openOrCloseThisList")}">${CHEV}<div class="panel__title"><h2 class="tile__title">${title} <span class="panel__count">${rows.length}</span></h2></div></summary><div class="tile__body data-host"><div class="data-table">${view.table}</div><div class="data-cards">${view.cards}</div></div></details>`;
  };
  const basic = [{ key: "name", label: tl("program"), cell: (r) => (r.name) }, { key: "v", label: tl("version"), cell: (r) => (r.version || "—") }, { key: "cat", label: tl("category"), cell: (r) => (r.category) }];
  const upd = [{ key: "name", label: tl("program"), cell: (r) => (r.name) }, { key: "i", label: tl("installed"), cell: (r) => (r.version || "—") }, { key: "l", label: tl("latest2"), cell: (r) => (r.latest) }];
  fresh([
    section(`Only on ${(s.a)}`, c.onlyA, basic),
    section(`Only on ${(s.b)}`, c.onlyB, basic),
    section("Different versions", c.versionDiff, [
      { key: "name", label: tl("program"), cell: (r) => (r.name) },
      { key: "a", label: (s.a), cell: (r) => html`${(r.a || "—")}${r.newer === "a" ? html` ${badge("newer", "good")}` : ""}` },
      { key: "b", label: (s.b), cell: (r) => html`${(r.b || "—")}${r.newer === "b" ? html` ${badge("newer", "good")}` : ""}` },
    ]),
    section(`Updates needed on ${(s.a)}`, c.outdatedA, upd),
    section(`Updates needed on ${(s.b)}`, c.outdatedB, upd),
  ], bodyHost);
}
