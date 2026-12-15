// Selecting rows in the clean-up lists, like a file manager (click, Shift+click, drag, Space on a box).
// initPicks({ state, changed }) wires the listeners once; changed() is called after every change of state.picks.
export function initPicks({ state, changed: picksChanged }) {
  // ---- Selecting in the clean-up lists ------------------------------------------------------------
  // Like a file manager: a click on a row selects it (or clears it), Shift+click selects everything between the last
  // row you clicked and this one, and pressing the mouse button on a row and moving over others selects them all (or
  // clears them all, when the first row was selected). The keyboard works on the check boxes (Tab, Space).
  
  /** Sets one row's choice (box, row colour and the plan) without redrawing the list. */
  function setPick(row, on) {
    const box = row?.querySelector("[data-pick-key]");
    if (!box) return false;
    const id = `${box.dataset.pickAction}:${box.dataset.pickKey}`;
    if (box.checked === on && state.picks.has(id) === on) return false;
    box.checked = on;
    row.classList.toggle("is-picked", on);
    if (on) state.picks.set(id, { key: box.dataset.pickKey, action: box.dataset.pickAction });
    else state.picks.delete(id);
    return true;
  }
  
  
  const pickRows = () => [...document.querySelectorAll(".cu-table .pick-row")];
  let pickAnchor = null;     // the row index Shift+click selects from
  let drag = null;           // { on, last, moved } while the mouse button is down on the list
  let pointerPicked = false; // the mouse already did what the following click would do
  
  document.addEventListener("pointerdown", (e) => {
    const row = /** @type {any} */ (e.target).closest(".cu-table .pick-row");
    if (!row || e.pointerType !== "mouse" || e.button !== 0) return;
    if (/** @type {any} */ (e.target).closest("a, button, summary, details, select, textarea, input:not([data-pick-key])")) return;
    const rows = pickRows();
    const i = rows.indexOf(row);
    const on = !row.querySelector("[data-pick-key]")?.checked;
    e.preventDefault(); // no text selection while selecting rows
    pointerPicked = true;
    if (e.shiftKey && pickAnchor != null && rows[pickAnchor]) {
      const [a, b] = pickAnchor < i ? [pickAnchor, i] : [i, pickAnchor];
      for (let k = a; k <= b; k++) setPick(rows[k], on);
      picksChanged();
      return;
    }
    setPick(row, on);
    pickAnchor = i;
    drag = { on, last: i, moved: false };
    document.body.classList.add("is-picking");
    picksChanged();
  });
  
  document.addEventListener("pointerover", (e) => {
    if (!drag) return;
    if (!(e.buttons & 1)) { endDrag(); return; }
    const row = /** @type {any} */ (e.target).closest(".cu-table .pick-row");
    if (!row) return;
    const rows = pickRows();
    const i = rows.indexOf(row);
    if (i < 0 || i === drag.last) return;
    // Every row between the last one and this one, so a fast move skips none.
    const [a, b] = drag.last < i ? [drag.last, i] : [i, drag.last];
    let changed = false;
    for (let k = a; k <= b; k++) changed = setPick(rows[k], drag.on) || changed;
    drag.last = i;
    drag.moved = true;
    if (changed) picksChanged();
  });
  
  function endDrag() {
    // The click that follows the release (same task) still sees pointerPicked; anything later does not.
    if (pointerPicked) setTimeout(() => { pointerPicked = false; }, 0);
    if (!drag) return;
    if (drag.moved) pickAnchor = drag.last;
    drag = null;
    document.body.classList.remove("is-picking");
  }
  addEventListener("pointerup", endDrag);
  addEventListener("blur", endDrag);
  
  // The click that follows a mouse press is already handled; a tap (touch, pen) or Space on a box toggles here.
  document.addEventListener("click", (e) => {
    const row = /** @type {any} */ (e.target).closest(".cu-table .pick-row");
    if (!row) return;
    if (pointerPicked) {
      pointerPicked = false;
      if (/** @type {any} */ (e.target).matches("[data-pick-key]")) e.preventDefault(); // the box keeps the state the press gave it
      return;
    }
    pointerPicked = false;
    if (/** @type {any} */ (e.target).matches("[data-pick-key]") || /** @type {any} */ (e.target).closest("a, button, summary, details, label")) return;
    const box = row.querySelector("[data-pick-key]");
    if (box) { setPick(row, !box.checked); pickAnchor = pickRows().indexOf(row); picksChanged(); }
  });
  
  // Space on a focused box (keyboard): the box changes by itself; the plan follows.
  document.addEventListener("change", (e) => {
    const box = /** @type {any} */ (e.target).closest(".cu-table [data-pick-key]");
    if (!box) return;
    const row = box.closest(".pick-row");
    const id = `${box.dataset.pickAction}:${box.dataset.pickKey}`;
    if (box.checked) state.picks.set(id, { key: box.dataset.pickKey, action: box.dataset.pickAction });
    else state.picks.delete(id);
    row?.classList.toggle("is-picked", box.checked);
    pickAnchor = pickRows().indexOf(row);
    picksChanged();
  });
  return { resetAnchor: () => { pickAnchor = null; } };
}
