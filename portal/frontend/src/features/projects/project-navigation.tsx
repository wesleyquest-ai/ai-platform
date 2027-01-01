import { ViewTabs } from "@/components/common/view-tabs"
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
import { TabsTrigger } from "@/components/ui/tabs"

export function ProjectMenu({ admin, base, section }: { admin: boolean; base: string; section: string }) {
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
            <Link aria-current={section === key ? "page" : undefined} className="capitalize" to={base + "/" + key + (!admin && key === "settings" ? "?section=connections" : "")}>
              {key}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
export function ProjectTabs({ section, workspaces }: { section: string; workspaces: boolean }) {
  return (
    <ViewTabs wrap label="Project sections" value={section}>
      {projectSections
        .filter((key) => key !== "workspaces" || workspaces)
        .map((key) => (
          <TabsTrigger key={key} value={key}>
            {key[0].toUpperCase() + key.slice(1)}
          </TabsTrigger>
        ))}
    </ViewTabs>
  )
}
