import type { ComponentProps } from "react"
import { cn } from "./lib"

/**
 * A label on a dither fill, with no plate behind it: the text carries a soft
 * halo in the opposite colour, so it reads on the dither in both themes without
 * cutting a box out of it. `invert` is for main actions: light text with a dark
 * halo in both themes.
 */
export function DitherPlate({
  invert = false,
  className,
  children,
  ...props
}: ComponentProps<"span"> & { invert?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 px-2 py-1 leading-none",
        invert
          ? "text-white [text-shadow:0_0_2px_rgba(0,0,0,0.9),0_1px_6px_rgba(0,0,0,0.6)]"
          : "text-black [text-shadow:0_0_2px_rgba(255,255,255,0.95),0_0_6px_rgba(255,255,255,0.7)] dark:text-white dark:[text-shadow:0_0_2px_rgba(0,0,0,0.9),0_1px_6px_rgba(0,0,0,0.6)]",
        className
      )}
      {...props}
    >
      {children}
    </span>
  )
}
