import i18n from "i18next"
import LanguageDetector from "i18next-browser-languagedetector"
import { initReactI18next } from "react-i18next"

import { enMessages } from "./locales/en.ts"

export type SupportedLocale = "en" | "zh"

export const SUPPORTED_LOCALES: readonly SupportedLocale[] = ["en", "zh"]
// Same localStorage key as OpenMRS 3 (i18next-browser-languagedetector default).
export const O3_LOCALE_STORAGE_KEY = "i18nextLng"
// Session-only override corresponds to O3's unchecked "Update your default locale".
export const SESSION_LOCALE_STORAGE_KEY = "swallowcare.locale.session"

export function normalizeLocale(
  value: string | null | undefined
): SupportedLocale | null {
  if (!value) return null
  const tag = value.trim().toLowerCase().replace(/_/g, "-")
  if (tag === "zh" || tag.startsWith("zh-")) return "zh"
  if (tag === "en" || tag.startsWith("en-")) return "en"
  return null
}

export function currentLocale(): SupportedLocale {
  return (
    normalizeLocale(i18n.resolvedLanguage || i18n.language) ?? "zh"
  )
}

export function getLocaleDisplayName(locale: SupportedLocale): string {
  // Matches O3 getLocaleDisplayName: self-language name via Intl.DisplayNames.
  const name =
    new Intl.DisplayNames([locale], { type: "language" }).of(locale) ?? locale
  return name.charAt(0).toUpperCase() + name.slice(1)
}

const isBrowser = typeof window !== "undefined"

if (isBrowser) {
  i18n.use(LanguageDetector)
}

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: enMessages },
    zh: { translation: {} },
  },
  // Explicit Chinese keys never collide with O3 keys; missing keys stay Chinese.
  fallbackLng: false,
  supportedLngs: ["en", "zh"],
  load: "currentOnly",
  keySeparator: false,
  nsSeparator: false,
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
  ...(isBrowser
    ? {
        detection: {
          order: ["querystring", "sessionStorage", "localStorage", "navigator"],
          lookupQuerystring: "lang",
          lookupLocalStorage: O3_LOCALE_STORAGE_KEY,
          lookupSessionStorage: SESSION_LOCALE_STORAGE_KEY,
          caches: [],
          convertDetectedLanguage: (lng: string) =>
            normalizeLocale(lng) ?? "zh",
        },
      }
    : { lng: "zh" }),
})

function syncDocumentLanguage(lng: string): void {
  if (typeof document === "undefined") return
  const normalized = normalizeLocale(lng) ?? "zh"
  document.documentElement.lang = normalized === "zh" ? "zh-CN" : "en"
  document.documentElement.dir = i18n.dir(normalized)
}

syncDocumentLanguage(i18n.resolvedLanguage || i18n.language || "zh")
i18n.on("languageChanged", syncDocumentLanguage)

export function translate(
  key: string,
  options?: Record<string, unknown>
): string {
  return i18n.t(key, { ...options, defaultValue: key }) as string
}

export function applyLocalePreference(
  locale: SupportedLocale,
  saveAsDefault: boolean
): void {
  if (saveAsDefault) {
    window.localStorage.setItem(O3_LOCALE_STORAGE_KEY, locale)
    window.sessionStorage.removeItem(SESSION_LOCALE_STORAGE_KEY)
  } else {
    // Session-only switch must not overwrite the saved default locale.
    window.sessionStorage.setItem(SESSION_LOCALE_STORAGE_KEY, locale)
  }

  // O3 reloads after locale persistence so every label and API-driven state renders
  // in the selected locale. Drop a stale ?lang= override before reloading.
  const url = new URL(window.location.href)
  url.searchParams.delete("lang")
  window.history.replaceState(window.history.state, "", url.toString())
  window.location.reload()
}

export { i18n }
