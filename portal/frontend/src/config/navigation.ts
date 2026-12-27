import {
  Workflow,
  LayoutGrid,
  Unplug,
  Users,
  ScrollText,
  ChartColumn,
  Activity,
  Container,
  Rocket,
  FolderKanban,
  LayoutDashboard,
  Server,
  Terminal,
  type LucideIcon,
} from "lucide-react"
import type { PortalUser } from "@/features/auth/api"

type NavigationItem = {
  label: string
  href: string
  icon: LucideIcon
  adminOnly?: boolean
  group?: string
}

export const navigation: NavigationItem[] = [
  { label: "Overview", href: "/", icon: LayoutDashboard },
  { label: "Projects", href: "/projects", icon: FolderKanban, group: "Work" },
  { label: "Workspaces", href: "/workspaces", icon: Terminal },
  { label: "Pipelines", href: "/pipelines", icon: Workflow },
  { label: "Deployments", href: "/deployments", icon: Rocket },
  { label: "Activity", href: "/activity", icon: Activity },
  { label: "Applications", href: "/applications", icon: LayoutGrid },
  { label: "Infrastructure", href: "/infrastructure", icon: Server, adminOnly: true, group: "Platform" },
  { label: "Registries", href: "/registries", icon: Container, adminOnly: true },
  { label: "Reports", href: "/reports", icon: ChartColumn, adminOnly: true },
  { label: "Users & groups", href: "/directory", icon: Users, adminOnly: true, group: "Administration" },
  { label: "Integrations", href: "/integrations", icon: Unplug, adminOnly: true },
  { label: "Audit logs", href: "/audit", icon: ScrollText, adminOnly: true },
]

export function hasWorkspaceRole(user?: PortalUser | null, project?: string) {
  const roles = project ? [user?.roles?.[project]] : Object.values(user?.roles ?? {})
  return roles.some((role) => role === "developer" || role === "owner")
}

export function visibleNavigation(user?: PortalUser | null) {
  return navigation.filter(
    (item) =>
      (!["/activity", "/pipelines", "/applications"].includes(item.href) || !!user) &&
      (!item.adminOnly || user?.admin) &&
      (item.href !== "/workspaces" || hasWorkspaceRole(user)),
  )
}

export function canManageServices(user: PortalUser | null | undefined, project: string) {
  return !!user?.admin || user?.roles?.[project] === "owner"
}

export function canOperateRelease(user: PortalUser | null | undefined, project: string, environment: string) {
  return canManageServices(user, project) || (environment === "dev" && user?.roles?.[project] === "developer")
}

export const resourceSections = ["usage", "workloads", "pods", "storage", "events"]
export const projectSections = [
  "overview",
  "workspaces",
  "pipelines",
  "deployments",
  "resources",
  "activity",
] as const
export function canOpenSection(user: PortalUser | null | undefined, project: string, section: string) {
  if (section === "members" || section === "integrations") return canManageServices(user, project)
  if (section === "settings") return !!user?.admin
  if (section === "workspaces") return hasWorkspaceRole(user, project)
  return projectSections.some((key) => key === section)
}
export function projectPath(project: string, section: string, params: URLSearchParams) {
  const base = "/projects/" + encodeURIComponent(project)
  if (section === "overview") return base
  const next = new URLSearchParams()
  const env = params.get("env")
  if (["deployments","pipelines", "resources"].includes(section) && (env === "dev" || env === "prod")) next.set("env", env)
  const resource = params.get("section")
  if (section === "resources" && resource && resourceSections.includes(resource)) next.set("section", resource)
  return base + "/" + section + (next.size ? "?" + next : "")
}
