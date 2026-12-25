import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/ui/segmented-control"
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
  const ariaLabel = translate("外观：{{label}}", { label })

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

export function ThemeSelector() {
  const { theme, setTheme } = useTheme()
  return (
    <SegmentedControl
      className="w-full"
      role="group"
      aria-label={translate("外观")}
    >
      {(
        [
          ["light", Sun, translate("浅色")],
          ["dark", Moon, translate("深色")],
          ["system", Monitor, translate("跟随系统")],
        ] as const
      ).map(([value, Icon, label]) => (
        <SegmentedControlItem
          key={value}
          className="flex-1 px-1 text-xs text-muted-foreground aria-pressed:text-foreground sm:text-xs"
          aria-pressed={theme === value}
          data-pressed={theme === value ? "" : undefined}
          onClick={() => setTheme(value)}
          type="button"
        >
          <Icon />
          {label}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  )
}
