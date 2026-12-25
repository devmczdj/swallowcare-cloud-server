import { currentLocale } from "@/i18n"
export function SiteRegistration() {
  const englishDemo =
    import.meta.env.MODE === "portfolio" && currentLocale() === "en"
  return (
    <a
      className="text-xs whitespace-nowrap text-muted-foreground underline-offset-4 hover:text-primary hover:underline focus-visible:underline print:hidden"
      href="https://beian.miit.gov.cn/"
      lang={englishDemo ? "en" : "zh-CN"}
      target="_blank"
      rel="noopener noreferrer"
    >
      {englishDemo ? "Beijing ICP 2026092562-1" : "京ICP备2026092562号-1"}
    </a>
  )
}
