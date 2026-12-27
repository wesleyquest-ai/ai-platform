import { Users, ScrollText, ChartColumn, Activity, Container, Rocket, FolderKanban, LayoutDashboard, Server, Terminal, type LucideIcon } from "lucide-react"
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
  { label: "Deployments", href: "/deployments", icon: Rocket },
  { label: "Activity", href: "/activity", icon: Activity },
  { label: "Infrastructure", href: "/infrastructure", icon: Server, adminOnly: true, group: "Platform" },
  { label: "Registries", href: "/registries", icon: Container, adminOnly: true },
  { label: "Reports", href: "/reports", icon: ChartColumn, adminOnly: true },
  { label: "Users & groups", href: "/directory", icon: Users, adminOnly: true, group:"Administration" },
  { label: "Audit logs", href: "/audit", icon: ScrollText, adminOnly: true },
]

export function hasWorkspaceRole(user?: PortalUser | null, project?: string) {
  const roles = project ? [user?.roles?.[project]] : Object.values(user?.roles ?? {})
  return roles.some(role => role === "developer" || role === "owner")
}

export function visibleNavigation(user?: PortalUser | null) {
  return navigation.filter(item => (item.href !== "/activity" || !!user) && (!item.adminOnly || user?.admin) &&
    (item.href !== "/workspaces" || hasWorkspaceRole(user)))
}

export function canManageServices(user: PortalUser | null | undefined, project: string) {
  return !!user?.admin || user?.roles?.[project] === "owner"
}

export function canOperateRelease(user: PortalUser | null | undefined, project: string, environment: string) {
  return canManageServices(user, project) || (environment === "dev" && user?.roles?.[project] === "developer")
}
