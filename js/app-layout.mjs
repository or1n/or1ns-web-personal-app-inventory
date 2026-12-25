// App Inventory page sticky header and top/bottom buttons (split from app.mjs).
import { setEnabled } from "/shared/js/feedback.mjs";
import { $ } from "./ui/dom.mjs";

export const header = document.querySelector(".topbar");
const syncHeader = () => {
  // A menu on the left or right is not above the table, so nothing has to stick below it.
  const side = /left|right/.test(/** @type {HTMLElement} */ (document.querySelector(".frame")).dataset.nav || "");
  const sticky = !side && getComputedStyle(header).position === "sticky";
  document.documentElement.style.setProperty("--stick-top", `${sticky ? /** @type {any} */ (header).offsetHeight : 0}px`);
};
new ResizeObserver(syncHeader).observe(header);
addEventListener("resize", syncHeader);
syncHeader();
// Back to top and to the bottom: always in the header; at either end the button says so instead of doing nothing.
export const syncTop = () => {
  const atTop = scrollY < 120;
  const atBottom = scrollY + innerHeight >= document.documentElement.scrollHeight - 120;
  header.classList.toggle("is-scrolled", !atTop);
  setEnabled($("top-btn"), !atTop, "You are at the top of the page.");
  setEnabled($("bottom-btn"), !atBottom, "You are at the bottom of the page.");
};
addEventListener("scroll", syncTop, { passive: true });
addEventListener("resize", syncTop);
new ResizeObserver(syncTop).observe(document.body);
syncTop();
