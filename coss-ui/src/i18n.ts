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
  return normalizeLocale(i18n.resolvedLanguage || i18n.language) ?? "zh"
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
  // Explicit Chinese keys never collide with O3 keys; zh bundle falls back to key.
  fallbackLng: "zh",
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
          // Return unsupported codes unchanged so getBestMatchFromCodes skips them
          // and continues to saved/session preferences before zh fallback.
          convertDetectedLanguage: (lng: string) => normalizeLocale(lng) ?? lng,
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

export function hasLocalePreferenceChange(input: {
  selected: SupportedLocale
  saveAsDefault: boolean
  current: SupportedLocale
  savedDefault: string | null
  sessionLocale: string | null
}): boolean {
  const { selected, saveAsDefault, current } = input
  const savedDefault = normalizeLocale(input.savedDefault)
  const sessionLocale = normalizeLocale(input.sessionLocale)
  if (selected !== current) return true
  if (saveAsDefault) {
    return savedDefault !== selected || sessionLocale !== null
  }
  return savedDefault !== selected && sessionLocale !== selected
}

export function applyLocalePreference(
  locale: SupportedLocale,
  saveAsDefault: boolean
): void {
  if (typeof window === "undefined") return

  let persisted: boolean
  try {
    if (saveAsDefault) {
      window.localStorage.setItem(O3_LOCALE_STORAGE_KEY, locale)
      window.sessionStorage.removeItem(SESSION_LOCALE_STORAGE_KEY)
      persisted = window.localStorage.getItem(O3_LOCALE_STORAGE_KEY) === locale
    } else {
      window.sessionStorage.setItem(SESSION_LOCALE_STORAGE_KEY, locale)
      persisted =
        window.sessionStorage.getItem(SESSION_LOCALE_STORAGE_KEY) === locale
    }
  } catch {
    persisted = false
  }

  // Storage unavailable or write blocked: fall back to ?lang= in URL.
  const url = new URL(window.location.href)
  if (persisted) {
    url.searchParams.delete("lang")
  } else {
    url.searchParams.set("lang", locale)
  }
  window.history.replaceState(window.history.state, "", url.toString())
  window.location.reload()
}

// Only the isolated portfolio build substitutes known seed labels.
export function demoLabel(value: string): string {
  return import.meta.env?.MODE === "portfolio" && currentLocale() === "en"
    ? (demoLabels.get(value) ?? value)
    : value
}
const demoLabels = new Map([
  ["张*国", "Zhang *G."],
  ["黄*兰", "Huang *L."],
  ["林*远", "Lin *Y."],
  ["吴*强", "Wu *Q."],
  ["陈*芳", "Chen *F."],
  ["梁*明", "Liang *M."],
  ["赵*华", "Zhao *H."],
  ["苏*清", "Su *Q."],
  ["李哲康主任医师", "Dr. Li"],
  ["陈思涵 言语治疗师", "Chen, SLP"],
  ["林清婉 延续护师", "Lin, RN"],
  ["周明远副主任医师", "Dr. Zhou"],
  ["中心信息管理员", "Admin"],
  [
    "华南康复随访中心 · 吞咽康复科",
    "South China Rehab Center · Dysphagia Dept.",
  ],
  ["华南康复随访中心", "South China Rehab Center"],
  ["李哲康诊疗组", "Dr. Li’s team"],
  ["华南理工康复实验室", "SCUT Rehab Lab"],
  ["华工神经调控课题组", "SCUT Neuromodulation Group"],
  ["平台运维部", "Operations"],
])

// Earlier English portfolio builds saved the translated label in the location ID.
export function restoreDemoLocation(id: string): string {
  if (import.meta.env?.MODE !== "portfolio") return id
  for (const [original, english] of demoLabels) {
    if (id === "hospital:" + english) return "hospital:" + original
    if (id === "mdt:" + english) return "mdt:" + original
  }
  return id
}

export { i18n }
