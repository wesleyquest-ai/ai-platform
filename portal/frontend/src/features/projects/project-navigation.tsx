import { useEffect, useRef } from "react"
import { Link } from "react-router"
import { ChevronDown, Settings2 } from "lucide-react"
import { projectSections } from "@/config/navigation"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { TabsList, TabsTrigger } from "@/components/ui/tabs"

export function ProjectMenu({ admin, base, section }: { admin: boolean; base: string; section: string }) {
  if (!admin)
    return (
      <Button asChild size="sm" variant="outline">
        <Link to={base + "/members"}>Members</Link>
      </Button>
    )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline">
          <Settings2 />
          Manage
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {["members", "settings"].map((key) => (
          <DropdownMenuItem key={key} asChild>
            <Link aria-current={section === key ? "page" : undefined} className="capitalize" to={base + "/" + key}>
              {key}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
export function ProjectTabs({ section, workspaces }: { section: string; workspaces: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const ensure = () => {
      const active = node.querySelector<HTMLElement>('[data-state="active"]')
      if (!active) return
      const previous = active.previousElementSibling
      const left = previous instanceof HTMLElement ? previous.offsetLeft : active.offsetLeft
      node.scrollLeft = active.offsetLeft + active.offsetWidth - left <= node.clientWidth ? left : active.offsetLeft
    }
    const resize = new ResizeObserver(ensure)
    resize.observe(node)
    ensure()
    return () => resize.disconnect()
  }, [section, workspaces])
  return (
    <TabsList
      ref={ref}
      variant="line"
      aria-label="Project sections"
      className="relative w-full min-w-0 justify-start overflow-x-auto overflow-y-hidden border-b group-data-[orientation=horizontal]/tabs:h-12 [&_button]:h-9 [&_button]:flex-none"
    >
      {projectSections
        .filter((key) => key !== "workspaces" || workspaces)
        .map((key) => (
          <TabsTrigger key={key} value={key}>
            {key[0].toUpperCase() + key.slice(1)}
          </TabsTrigger>
        ))}
    </TabsList>
  )
}
