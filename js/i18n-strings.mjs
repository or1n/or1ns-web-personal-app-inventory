// App Inventory page strings, English and Dutch, keyed. English is the source; every key exists in both languages with the same {placeholders}.
// Drawn with t("key") (js/i18n.mjs, shared/js/i18n-app.mjs); static markup uses data-i18n="key". The user's own data (names, notes) is never translated.
import { EN } from "./i18n-strings-en.mjs";
import { NL } from "./i18n-strings-nl.mjs";
import { FILTERS_EN, FILTERS_NL } from "./i18n-strings-filters.mjs";

export const STRINGS = { en: { ...EN, ...FILTERS_EN }, nl: { ...NL, ...FILTERS_NL } };
