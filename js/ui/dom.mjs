// Small DOM helpers shared by the UI modules.
import { toast } from "/shared/js/feedback.mjs";
export { esc } from "/shared/js/ui.mjs";

/** The page element by id: one of the form controls this page uses (input, checkbox, details), so .value, .checked and .open read as typed.
 * @param {string} id @returns {HTMLInputElement & HTMLDetailsElement} */
export const $ = (id) => /** @type {HTMLInputElement & HTMLDetailsElement} */ (document.getElementById(id));

/** The status line under the header: the last thing that happened, with the time. Errors are marked for styling. */
export function setStatus(msg, isError = false) {
  const el = $("status");
  const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  el.textContent = msg ? `${time} · ${msg}` : "";
  el.classList.toggle("status--error", isError);
}

/**
 * The result of an action: a message at the bottom right (read out by screen readers) and the same words in the
 * status line. tone: good | info | warn | bad (errors stay until they are closed).
 */
export function notify(msg, tone = "good", opts = {}) {
  setStatus(msg, tone === "bad");
  return toast(msg, { tone, ...opts });
}

/** Local time as YYYY.MM.DD.HH.MM.SS for file names, the same form as the scan folders. */
export function localStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}.${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
}

/** Starts a file download from text, then frees the object URL. */
export function download(name, body, type) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
