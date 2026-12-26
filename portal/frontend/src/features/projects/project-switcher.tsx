import { useDashboardQuery } from "@/lib/dashboard-query"
import { ChevronsUpDown } from "lucide-react"
import { Link, useSearchParams } from "react-router"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { projectsQuery } from "./api"

export function ProjectSwitcher({ id, section }: { id: string; section?: string }) {
  const { data, isError } = useDashboardQuery({ ...projectsQuery, staleTime: 30000, refetchInterval: false })
  const [params] = useSearchParams()
  const env = params.get("env")
  const suffix = section && ["resources","deployments","workspaces","members","settings"].includes(section)
    ? "/" + section + (["resources","deployments"].includes(section) && (env==="dev" || env==="prod") ? "?env="+env : "")
    : ""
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
          .map((p) => (
            <DropdownMenuItem key={p.id} asChild>
              <Link to={"/projects/" + encodeURIComponent(p.id) + suffix}>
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
