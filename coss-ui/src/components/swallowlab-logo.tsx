import { cn } from "@/lib/utils"

type Props = {
  className: string
  wordmark?: boolean
}

export function SwallowLabLogo({ className, wordmark = false }: Props) {
  const name = wordmark ? "SwallowLab-Logo" : "SwallowLab-Mark"
  const src = import.meta.env.BASE_URL + "brand/" + name
  const alt = wordmark ? "SwallowLab" : ""

  return (
    <span
      className={cn("shrink-0", wordmark && "aspect-[1056/210]", className)}
    >
      <img alt={alt} className="w-full dark:hidden" src={src + ".svg"} />
      <img
        alt={alt}
        className="hidden w-full dark:block"
        src={src + "-Reverse.svg"}
      />
    </span>
  )
}
