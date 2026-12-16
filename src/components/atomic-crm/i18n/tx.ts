// UI translation helper for The Ecom Syndicate CRM custom screens (Gavriel, 2026-12-16).
// English text is the key, so English mode always shows the exact original text.
// The language is read once at startup (the language switch reloads the page), so
// module-level labels are translated too.
import { heText } from "./heText";

export type UiLocale = "en" | "he";
// Our own key survives logout (react-admin clears its store on logout); the react-admin store
// key is kept in sync so react-admin's own locale state agrees.
const UI_KEY = "crm.uiLocale";
const RA_STORE_KEY = "RaStoreCRM.locale";

const readLocale = (): UiLocale => {
  try {
    if (typeof localStorage === "undefined") return "en";
    return localStorage.getItem(UI_KEY) === "he" ? "he" : "en";
  } catch {
    return "en";
  }
};

let current: UiLocale = readLocale();

if (typeof document !== "undefined" && current === "he") {
  document.documentElement.setAttribute("dir", "rtl");
  document.documentElement.setAttribute("lang", "he");
}

export const getUiLocale = (): UiLocale => current;
export const isRtl = (): boolean => current === "he";

/** Locale for display-only date and number formatting. */
export const dateLocale = (english = "en-US"): string =>
  current === "he" ? "he-IL" : english;

/**
 * Date/time for display. English: exactly toLocaleString("en-US", opts). Hebrew: he-IL format, but the
 * time-zone label stays the same as in English (e.g. "EST", "ET"), as Gavriel asked.
 */
export const formatDateTime = (
  d: Date,
  opts: Intl.DateTimeFormatOptions,
  english = "en-US",
): string => {
  if (current !== "he" || !opts.timeZoneName)
    return d.toLocaleString(dateLocale(english), opts);
  const { timeZoneName, ...rest } = opts;
  const zone =
    new Intl.DateTimeFormat("en-US", { timeZone: opts.timeZone, timeZoneName })
      .formatToParts(d)
      .find((x) => x.type === "timeZoneName")?.value ?? "";
  return d.toLocaleString("he-IL", rest) + (zone ? " " + zone : "");
};

/** Switch language and reload so every screen (and module-level label) picks it up. */
export const setUiLocale = (locale: UiLocale) => {
  try {
    localStorage.setItem(UI_KEY, locale);
    localStorage.setItem(RA_STORE_KEY, JSON.stringify(locale));
  } catch {
    // ignore
  }
  current = locale;
  window.location.reload();
};

const interpolate = (s: string, vars?: Record<string, unknown>) =>
  vars
    ? s.replace(/%\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))
    : s;

/** Translate an English UI string. Returns the English text unchanged in English mode. */
export function tx(english: string, vars?: Record<string, unknown>): string {
  if (current === "he") {
    const he = heText[english];
    if (he !== undefined) return interpolate(he, vars);
  }
  return interpolate(english, vars);
}
