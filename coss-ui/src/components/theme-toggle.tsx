import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import { Monitor, Moon, Sun } from "lucide-react"
import { translate } from "@/i18n"

export function ThemeToggleButton() {
  const { theme, setTheme } = useTheme()

  const nextTheme =
    theme === "light" ? "dark" : theme === "dark" ? "system" : "light"
  const label =
    theme === "light"
      ? translate("浅色")
      : theme === "dark"
        ? translate("深色")
        : translate("跟随系统")
  const ariaLabel = `${translate("外观")}：${label}`

  return (
    <Button
      aria-label={ariaLabel}
      onClick={() => setTheme(nextTheme)}
      size="icon-sm"
      title={ariaLabel}
      variant="ghost"
    >
      {theme === "light" ? <Sun /> : theme === "dark" ? <Moon /> : <Monitor />}
    </Button>
  )
}
