import { useDashboardQuery } from "@/lib/dashboard-query"
import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "../auth/api"
import { canManageServices, hasWorkspaceRole } from "@/config/navigation"
import { ChevronsUpDown } from "lucide-react"
import { Link, useSearchParams } from "react-router"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { projectOrder, usePreferences } from "./preferences"
import { projectsQuery } from "./api"

export function ProjectSwitcher({ id, section }: { id: string; section?: string }) {
  const { data, isError } = useDashboardQuery({ ...projectsQuery, staleTime: 30000, refetchInterval: false })
  const prefs = usePreferences(!!data && !data.demo)
  const [params] = useSearchParams()
  const env = params.get("env")
  const user = useQuery(sessionQuery).data?.user
  function destination(project: string) {
    if (section === "workspaces" && !hasWorkspaceRole(user, project)) return ""
    if ((section === "settings" && !user?.admin) || (section === "members" && !canManageServices(user, project)))
      return ""
    return section && ["resources", "deployments", "workspaces", "members", "settings"].includes(section)
      ? "/" +
          section +
          (["resources", "deployments"].includes(section) && (env === "dev" || env === "prod")
            ? "?env=" + env
            : "")
      : ""
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="focus-ring flex min-w-0 items-center gap-1 rounded px-1 text-foreground hover:bg-muted"
        aria-label={"Switch project, current " + id}
      >
        <span className="truncate">{id}</span>
        <ChevronsUpDown size={14} className="shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 w-64 overflow-y-auto">
        <DropdownMenuItem asChild>
          <Link to={"/projects/" + encodeURIComponent(id)}>Project overview</Link>
        </DropdownMenuItem>
        {data?.items
          .filter((p) => p.id !== id)
          .sort(projectOrder(prefs.data))
          .map((p) => (
            <DropdownMenuItem key={p.id} asChild>
              <Link to={"/projects/" + encodeURIComponent(p.id) + destination(p.id)}>
                <span className="truncate">
                  {p.name}
                  {p.name !== p.id && " · " + p.id}
                </span>
              </Link>
            </DropdownMenuItem>
          ))}
        <DropdownMenuItem asChild>
          <Link to="/projects">{isError ? "Open project directory" : "All projects"}</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
