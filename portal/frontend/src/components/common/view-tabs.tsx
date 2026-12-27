import { useLayoutEffect, useRef, type ReactNode } from "react"
import { TabsList } from "@/components/ui/tabs"

export function ViewTabs({ label, value, children }: { label: string; value?: string; children: ReactNode }) {
  const tabs = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const list = tabs.current
    if (!list) return
    function ensure(list: HTMLDivElement) {
      const active = list.querySelector('[aria-selected="true"]')
      if (!active) return
      const bounds = list.getBoundingClientRect()
      const item = active.getBoundingClientRect()
      if (item.right > bounds.right) list.scrollLeft += item.right - bounds.right + 4
      else if (item.left < bounds.left) list.scrollLeft -= bounds.left - item.left + 4
    }
    ensure(list)
    const resize = new ResizeObserver(() => ensure(list))
    resize.observe(list)
    return () => resize.disconnect()
  }, [value])
  return (
    <TabsList
      ref={tabs}
      variant="line"
      aria-label={label}
      className="w-full min-w-0 shrink-0 justify-start overflow-x-auto overflow-y-hidden border-b [&_button]:after:bg-primary [&_button[data-state=active]]:text-primary group-data-[orientation=horizontal]/tabs:h-auto [&_button]:h-9 [&_button]:flex-none"
    >
      {children}
    </TabsList>
  )
}
