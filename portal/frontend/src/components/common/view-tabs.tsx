import { useActiveScroll } from "@/hooks/use-active-scroll"
import { type ReactNode } from "react"
import { TabsList } from "@/components/ui/tabs"

export function ViewTabs({ label, value, children }: { label: string; value?: string; children: ReactNode }) {
  const tabs = useActiveScroll<HTMLDivElement>(value)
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
