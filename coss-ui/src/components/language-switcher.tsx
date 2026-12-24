import { useState } from "react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  applyLocalePreference,
  currentLocale,
  getLocaleDisplayName,
  hasLocalePreferenceChange,
  O3_LOCALE_STORAGE_KEY,
  SESSION_LOCALE_STORAGE_KEY,
  SUPPORTED_LOCALES,
  translate,
  type SupportedLocale,
} from "@/i18n"

type LanguageDialogProps = {
  requestSafeAction: (action: () => void) => void
  onOpenChange: (open: boolean) => void
}

function readStoredPreference(
  scope: "local" | "session",
  key: string
): string | null {
  try {
    const storage =
      scope === "local" ? window.localStorage : window.sessionStorage
    return storage.getItem(key)
  } catch {
    return null
  }
}

// Mirrors O3 ChangeLanguageModal (title, radio list, default-locale checkbox, footer).
// Mounted on demand by the caller so each open starts from a fresh selection.
export function LanguageDialog({
  onOpenChange,
  requestSafeAction,
}: LanguageDialogProps) {
  const [selectedLocale, setSelectedLocale] = useState<SupportedLocale>(() =>
    currentLocale()
  )
  const [saveAsDefault, setSaveAsDefault] = useState(true)
  const canApply = hasLocalePreferenceChange({
    selected: selectedLocale,
    saveAsDefault,
    current: currentLocale(),
    savedDefault: readStoredPreference("local", O3_LOCALE_STORAGE_KEY),
    sessionLocale: readStoredPreference("session", SESSION_LOCALE_STORAGE_KEY),
  })

  return (
    <Dialog onOpenChange={onOpenChange} open>
      <DialogPopup className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{translate("更改语言")}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div
            aria-label={translate("更改语言")}
            className="space-y-2"
            role="radiogroup"
          >
            {SUPPORTED_LOCALES.map((locale) => {
              const id = `locale-option-${locale}`
              return (
                <label
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 text-sm has-checked:border-primary/40 has-checked:bg-primary/5"
                  htmlFor={id}
                  key={locale}
                >
                  <input
                    checked={selectedLocale === locale}
                    className="size-4 accent-primary"
                    id={id}
                    name="Language options"
                    onChange={() => setSelectedLocale(locale)}
                    type="radio"
                    value={locale}
                  />
                  <span>{getLocaleDisplayName(locale)}</span>
                </label>
              )
            })}
          </div>
          <div className="mt-4 rounded-lg bg-muted/45 p-3">
            <label
              className="flex cursor-pointer items-center gap-2 text-xs leading-5 font-medium"
              htmlFor="change-default-locale"
            >
              <input
                checked={saveAsDefault}
                className="size-4 accent-primary"
                id="change-default-locale"
                onChange={(event) => setSaveAsDefault(event.target.checked)}
                type="checkbox"
              />
              <span>{translate("更新您的默认语言环境")}</span>
            </label>
            <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
              {translate("取消选中此项仅可更改本次会话的语言。")}
            </p>
          </div>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {translate("取消")}
          </DialogClose>
          <Button
            disabled={!canApply}
            onClick={() => {
              onOpenChange(false)
              requestSafeAction(() =>
                applyLocalePreference(selectedLocale, saveAsDefault)
              )
            }}
            type="button"
          >
            {translate("更改")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  )
}
