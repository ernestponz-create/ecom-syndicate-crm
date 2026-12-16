import { mergeTranslations } from "ra-core";
import polyglotI18nProvider from "ra-i18n-polyglot";
import englishMessages from "ra-language-english";
import frenchMessages from "ra-language-french";
import { raSupabaseEnglishMessages } from "ra-supabase-language-english";
import { raSupabaseFrenchMessages } from "ra-supabase-language-french";
import { englishCrmMessages } from "./englishCrmMessages";
import { frenchCrmMessages } from "./frenchCrmMessages";
import { hebrewCrmMessages, hebrewRaMessages } from "../../i18n/hebrewMessages";
import { heText } from "../../i18n/heText";
import { getUiLocale } from "../../i18n/tx";

const raSupabaseEnglishMessagesOverride = {
  "ra-supabase": {
    auth: {
      password_reset: "Check your emails for a Reset Password message.",
    },
  },
};

const raSupabaseFrenchMessagesOverride = {
  "ra-supabase": {
    auth: {
      password_reset:
        "Consultez vos emails pour trouver le message de reinitialisation du mot de passe.",
    },
  },
};

const englishCatalog = mergeTranslations(
  englishMessages,
  raSupabaseEnglishMessages,
  raSupabaseEnglishMessagesOverride,
  englishCrmMessages,
);

const frenchCatalog = mergeTranslations(
  englishCatalog,
  frenchMessages,
  raSupabaseFrenchMessages,
  raSupabaseFrenchMessagesOverride,
  frenchCrmMessages,
);

// Hebrew (Gavriel, 2026-12-16): react-admin and CRM keys, plus our English UI texts as keys so
// react-admin labels given as plain English text are translated too.
const hebrewCatalog = mergeTranslations(
  englishCatalog,
  hebrewRaMessages,
  hebrewCrmMessages,
  heText,
);

/** English by default; Hebrew when the user picked it with the top-bar language switch. */
export const getInitialLocale = (): "en" | "he" => getUiLocale();

export const i18nProvider = polyglotI18nProvider(
  (locale) => {
    if (locale === "he") {
      return hebrewCatalog;
    }
    if (locale === "fr") {
      return frenchCatalog;
    }
    return englishCatalog;
  },
  getInitialLocale(),
  [
    { locale: "en", name: "English" },
    { locale: "he", name: "עברית" },
  ],
  { allowMissing: true },
);

export const testI18nProvider = polyglotI18nProvider(
  () => englishCatalog,
  "en",
  [{ locale: "en", name: "English" }],
  { allowMissing: true },
);
