import { ChevronDown, Plus } from "lucide-react"
import { Link } from "react-router"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"

export function ProjectAction({ projects, action, secondary }: {
  projects: { id: string; name: string }[]
  action: "workspace" | "service"
  secondary?: boolean
}) {
  if (!projects.length) return null
  const label = action === "workspace" ? "New workspace" : "Register service"
  const route = action === "workspace" ? "workspaces" : "deployments"
  const path = (id: string) => `/projects/${encodeURIComponent(id)}/${route}?create=${action}`
  const variant = secondary ? "outline" : "default"
  if (projects.length === 1) return <Button asChild variant={variant}>
    <Link to={path(projects[0].id)}><Plus aria-hidden />{label}</Link>
  </Button>
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button variant={variant}><Plus aria-hidden />{label}<ChevronDown aria-hidden /></Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="max-h-72 max-w-[85vw] overflow-auto">
      <DropdownMenuLabel>Choose a project</DropdownMenuLabel>
      {projects.map(({ id, name }) => <DropdownMenuItem key={id} asChild>
        <Link to={path(id)} className="flex-col items-start gap-0 break-all">
          {name}{name !== id && <span className="text-xs text-muted-foreground">{id}</span>}
        </Link>
      </DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>
}
