// App Inventory in English and Dutch on the shared i18n module (shared/js/i18n-app.mjs); the language is the suite's (<html lang>, set before first paint).
// Importing this file translates the static markup (data-i18n) once; a language switch in the suite bar reloads the page.
import { appI18n, applyStatic, watchLang } from '../../../shared/js/i18n-app.mjs';
import { STRINGS } from './i18n-strings.mjs';

export const { t, i18n, locale } = appI18n(STRINGS);
if (globalThis.document) { applyStatic(t); watchLang(); }
