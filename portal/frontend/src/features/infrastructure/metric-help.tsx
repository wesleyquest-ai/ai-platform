import { Info } from "lucide-react"
import { Popover } from "radix-ui"

export function MetricHelp({ label, children }: { label: string; children: string }) {
  return <Popover.Root>
    <Popover.Trigger aria-label={label} type="button"
      className="focus-ring inline-flex size-7 items-center justify-center rounded-md align-middle text-muted-foreground hover:bg-muted hover:text-foreground">
      <Info aria-hidden size={15} />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content aria-label={label} sideOffset={5} collisionPadding={12}
        className="z-50 w-80 max-w-[calc(100vw-24px)] rounded-lg border bg-popover p-4 text-sm leading-relaxed text-popover-foreground shadow-md">
        {children}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>
}
